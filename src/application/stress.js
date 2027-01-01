'use strict';

const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const judge = require('../core/judge');
const { stressConfig, roundParameters, checkInput, compareRound } = require('../core/stress');
const { createPerformance } = require('../core/stress-performance');
const { independent } = require('./verification');
const { redact } = require('../infrastructure/logging');

const roles = ['generator', 'reference', 'actual'];
const elapsed = start => Math.round(performance.now() - start);
const skipped = Object.freeze({ verdict: 'SKIPPED' });

function prepareSnapshots(programs, settings, activeRoles) {
  const snapshots = {};
  for (const role of activeRoles) {
    const program = programs?.[role];
    if (typeof program?.sourceCode !== 'string' || !program.sourceCode.trim()) {
      throw new TypeError('缺少对拍程序。');
    }
    const { language, sourceCode } = program;
    snapshots[role] = { language, sourceCode, compileOptions: judge.buildCompileOptions(language, settings) };
  }
  independent(programs.actual, programs.reference, programs.generator);
  return snapshots;
}

function newRecord(params) {
  return { params, input: null, generator: skipped, reference: skipped, actual: skipped };
}

// 普通事件只带最近判定与有限诊断，不把整份输入和三份输出交给进度订阅者。
function recentRound(record) {
  const { params, stage, verdict, reference, actual } = record;
  const failure = record[stage];
  const reason = record.error || (failure?.verdict !== 'OK' && failure?.stderr) || '';
  const error = redact(reason);
  return {
    round: params.round, stage, verdict, actualMs: actual.time, referenceMs: reference.time,
    error: error.length > 2048 ? error.slice(0, 2048) + '…（已截断）' : error,
  };
}

async function evaluate(record, run, mode, measure = (_, execute) => execute()) {
  if (record.input === null) {
    const generator = record.generator = Object.freeze(await measure('generator', () => run('generator', record.params.stdin)));
    record.input = generator.stdout;
    if (generator.verdict !== 'OK') return { stage: 'generator', verdict: generator.verdict };
    const error = checkInput(generator);
    if (error) return { stage: 'generator', verdict: 'INVALID_INPUT', error };
  }
  record.reference = Object.freeze(await measure('reference', () => run('reference', record.input)));
  record.actual = Object.freeze(await measure('actual', () => run('actual', record.input)));
  return compareRound(record.reference, record.actual, mode);
}

// 串行阶段墙钟包括失败和中断。配对样本另用执行器返回的进程耗时。
function phaseClock(started) {
  const times = { prepare: 0, generator: 0, reference: 0, actual: 0, wait: 0, other: 0 };
  let phase = 'other', since = started;
  function switchTo(next) {
    const now = performance.now();
    times[phase] += now - since;
    since = now;
    phase = next;
  }
  return {
    async measure(key, run) {
      switchTo(key);
      try { return await run(); }
      finally { switchTo('other'); }
    },
    snapshot() {
      switchTo(phase);
      return { wallMs: Math.round(since - started),
        phases: Object.fromEntries(Object.entries(times).map(([key, ms]) => [key, Math.round(ms)])) };
    },
  };
}

// 仅一个等待者。任务截止时间和中止也必须能释放暂停，不依赖下一次用户操作。
async function boundary(job, signal) {
  signal.throwIfAborted();
  if (job.state !== 'pausing') return;
  await new Promise(resolve => {
    job.wake = () => {
      signal.removeEventListener('abort', job.wake);
      job.wake = null;
      resolve();
    };
    signal.addEventListener('abort', job.wake, { once: true });
    job.change('paused');
  });
  signal.throwIfAborted();
}

class StressSession {
  #job;

  get state() { return this.#job?.state ?? 'idle'; }

  pause() {
    if (this.state !== 'running') return false;
    this.#job.change('pausing');
    return true;
  }

  resume() {
    const job = this.#job;
    if (!['pausing', 'paused'].includes(job?.state)) return false;
    job.wake?.();
    job.change('running');
    return true;
  }

  stop() {
    const job = this.#job;
    if (!job || job.state === 'stopping') return false;
    job.controller.abort();
    job.change('stopping');
    return true;
  }

  start(options) { return this.#run(options); }

  replay(options, round) {
    if (round == null) throw new RangeError('请指定重放轮次。');
    return this.#run(options, round);
  }

  reproduce(options, round, input) {
    if (round == null || typeof input !== 'string' || checkInput({ stdout: input })) {
      throw new RangeError('缺少可复现的完整输入或轮次。');
    }
    const { actual, reference } = options.programs;
    return this.#run({ ...options, programs: { actual, reference } }, round, input);
  }

  async #run({ trusted, programs, config, problem, settings, signal, onEvent }, replayRound, savedInput) {
    if (this.#job) throw new Error('已有对拍任务，请先结束当前任务。');
    if (trusted !== true) throw new Error('仅可在受信任的工作区运行对拍。');
    signal?.throwIfAborted();
    config = stressConfig(config);
    const first = roundParameters(config, replayRound ?? 1);
    const activeRoles = savedInput === undefined ? roles : ['reference', 'actual'];
    const snapshots = prepareSnapshots(programs, settings, activeRoles);
    const meta = {
      id: randomUUID(), config, replay: replayRound !== undefined, startRound: first.round,
      problem: Object.freeze({ key: problem.key, id: problem.id }),
      programs: Object.freeze(Object.fromEntries(activeRoles.map(role => {
        const { name, language, version } = programs[role];
        return [role, Object.freeze({ name, language, version })];
      }))),
    };
    const started = performance.now();
    const clock = phaseClock(started);
    const metrics = createPerformance(meta.replay ? [first.size] : config.sizes || [config.size]);
    const counts = { completed: 0, passed: 0, failed: 0, total: meta.replay ? 1 : config.rounds };
    let firstFailure = null;
    let lastRound = null;
    let recent;
    let terminal = null;
    const createRound = params => ({ ...newRecord(params), input: savedInput ?? null });
    let record = createRound(first);
    let since = started;
    const job = this.#job = {
      state: 'running', controller: new AbortController(),
      change(state) {
        job.state = state;
        emit(state);
      },
    };
    function timing() {
      const wall = clock.snapshot();
      return { timeMs: wall.wallMs, performance: { ...wall, ...metrics.snapshot() } };
    }
    function emit(type, detail = {}) {
      onEvent?.({ type, id: meta.id, state: job.state, ...counts, round: record.params.round,
        roundSeed: record.params.roundSeed, size: record.params.size, recent,
        ...(type === 'finish' ? {} : timing()), ...detail });
    }
    function capture(failure) {
      if (firstFailure) return;
      firstFailure = Object.freeze({ ...meta, ...failure });
      emit('firstFailure', { firstFailure });
    }
    const cancel = () => this.stop();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      emit(meta.replay ? 'replay' : 'start', meta);
      await judge.withProgramTask({
        trusted, signal: job.controller.signal, timeoutMs: config.timeoutMs, memoryLimitMB: problem.memory_limit,
      }, async task => {
        for (const role of activeRoles) {
          since = performance.now();
          await clock.measure('prepare', () => task.prepare(role, snapshots[role]));
          record[role] = { verdict: 'READY', time: elapsed(since) };
        }
        let reported = -Infinity;
        let announced = -Infinity;
        while (counts.completed < counts.total) {
          record = createRound(roundParameters(config, first.round + counts.completed));
          since = performance.now();
          if (since - announced >= 150) {
            announced = since;
            emit('round');
          }
          if (job.state === 'pausing') await clock.measure('wait', () => boundary(job, task.signal));
          task.signal.throwIfAborted();
          since = performance.now();
          const outcome = await task.round(run => evaluate(record, run, config.mode, clock.measure));
          task.signal.throwIfAborted();
          lastRound = Object.freeze({ ...record, ...outcome, timeMs: elapsed(since) });
          metrics.add(lastRound);
          recent = recentRound(lastRound);
          counts.completed++;
          if (outcome.verdict === 'PASS') counts.passed++;
          else {
            counts.failed++;
            capture(lastRound);
          }
          const end = counts.completed === counts.total || (counts.failed && config.stopOnFailure);
          const now = performance.now();
          if (end || now - reported >= 150) {
            reported = now;
            emit('progress', { stage: outcome.stage, verdict: outcome.verdict });
          }
          if (end) break;
        }
      });
    } catch (error) {
      if (!job.controller.signal.aborted) {
        const known = error instanceof judge.ProgramError;
        terminal = {
          stage: known ? error.stage : 'task', verdict: known ? error.verdict : 'ERROR',
          error: known ? error.message : '执行失败，请检查本机工具链与临时目录。',
        };
        if (error.role) {
          terminal.role = error.role;
          record[error.role] = { verdict: terminal.verdict, error: terminal.error, time: elapsed(since) };
        }
        capture({ ...record, ...terminal, timeMs: elapsed(since) });
      }
    } finally {
      signal?.removeEventListener('abort', cancel);
      this.#job = null;
    }
    const state = job.controller.signal.aborted ? 'cancelled' : terminal ? 'error' :
      counts.failed && config.stopOnFailure ? 'stopped' : 'completed';
    const result = { ...meta, state, ...counts, firstFailure, lastRound, terminal, ...timing() };
    emit('finish', result);
    return result;
  }
}

module.exports = { StressSession, prepareSnapshots, evaluate };
