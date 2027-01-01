'use strict';

const { performance } = require('node:perf_hooks');
const { randomUUID } = require('node:crypto');
const judge = require('../core/judge');
const { checkInput, compareRound, stressConfig } = require('../core/stress');
const { shrinkConfig, parseArray, reduceArray } = require('../core/shrink');
const { CandidateError } = require('../core/test-candidates');
const { complete, reliable, replaySetup, makeRecord } = require('./counterexamples');
const { prepareSnapshots, evaluate } = require('./stress');

function shrinkSetup(parent, options) {
  const shrink = shrinkConfig(options);
  if (parent.stage !== 'compare' || parent.verdict !== 'WA' || !reliable(parent) || !complete(parent.actual) ||
      compareRound(parent.reference, parent.actual, parent.config.mode).verdict !== 'WA') {
    throw new CandidateError('只能缩减双方正常退出、输出完整且比较不一致的 WA。');
  }
  if (shrink.format === 'array' && !parseArray(parent.input, shrink)) {
    throw new CandidateError('原输入不符合声明的数组格式、长度或元素范围，已保留原件。');
  }
  return { ...replaySetup(parent, true), shrink };
}

const preview = text => text.length <= 2048 ? text : text.slice(0, 2048) + '…（预览截断）';
const budget = '已用完尝试次数';
const timeout = '已用完总时间';

// 自定义程序占用空闲的生成器执行槽，既不运行原生成器，也不把缩减器冒充成历史生成器。
async function customCall(task, command, input) {
  const request = command + '\n' + input;
  if (checkInput({ stdout: request })) throw new CandidateError('自定义缩减请求超过输入限制。');
  const row = await task.round(run => run('generator', request));
  if (!complete(row)) throw new CandidateError('自定义缩减器执行失败或输出不完整。');
  return row.stdout;
}

async function validateCustom(task, input) {
  if (checkInput({ stdout: input })) throw new CandidateError('自定义输入无效。');
  for (let i = 0; i < 2; i++) {
    if ((await customCall(task, 'check', input)).trim() !== 'VALID') {
      throw new CandidateError('自定义校验未通过，无法确认输入合法。');
    }
  }
}

// 只接受同一候选连续两次逐字一致的双方输出。原件还需与保存时的输出相符。
async function verify(task, input, mode, original, active) {
  let previous = original;
  for (let repeat = 0; repeat < 2; repeat++) {
    active();
    const row = { input, generator: { verdict: 'SKIPPED' } };
    const outcome = await task.round(run => evaluate(row, run, mode));
    active();
    if (!complete(row.reference)) throw new CandidateError('参考解失败或输出不完整。');
    if (!complete(row.actual) || outcome.verdict !== 'WA') {
      if (!previous) return { rejected: complete(row.actual) ? 'pass' : 'abnormal' };
      throw new CandidateError('原错误未稳定复现，判定已变化。');
    }
    if (previous && (previous.reference.stdout !== row.reference.stdout || previous.actual.stdout !== row.actual.stdout)) {
      throw new CandidateError('两解输出不稳定或与历史不一致。');
    }
    previous = { ...row, ...outcome };
  }
  return { verified: previous };
}

async function shrinkFailure({ trusted, parent, programs, settings, problem, options, signal, onProgress }) {
  if (trusted !== true) throw new CandidateError('仅可在受信任的工作区运行缩减。');
  const started = performance.now();
  const { shrink } = shrinkSetup(parent, options);
  const config = stressConfig(parent.config);
  const custom = shrink.format === 'custom';
  const roles = custom ? ['reference', 'actual', 'generator'] : ['reference', 'actual'];
  const snapshots = prepareSnapshots(programs, settings, roles);
  for (const role of ['reference', 'actual']) {
    if (programs[role].version !== parent.programs[role].version || programs[role].language !== parent.programs[role].language) {
      throw new CandidateError('两解版本已变化，请先重跑原始输入，选择新的 WA 再缩减。');
    }
  }
  let attempts = 0, accepted = 0, best = null, stopped = '已完成本轮搜索';
  const rejected = { pass: 0, abnormal: 0 };
  const elapsed = () => Math.ceil(performance.now() - started);
  const progress = () => ({
    original: preview(parent.input), best: preview(best?.input ?? parent.input),
    attempts, accepted, limit: shrink.attempts, timeMs: elapsed(), totalMs: shrink.timeMs,
  });
  const publish = () => onProgress?.(progress());
  class Limit extends Error {}
  try {
    signal?.throwIfAborted();
    publish();
    if (elapsed() >= shrink.timeMs) throw new Limit(timeout);
    await judge.withProgramTask({
      trusted, signal, timeoutMs: config.timeoutMs, memoryLimitMB: problem.memory_limit,
      taskTimeoutMs: Math.max(1, shrink.timeMs - elapsed()),
    }, async task => {
      function active() {
        task.signal.throwIfAborted();
        signal?.throwIfAborted();
        if (elapsed() >= shrink.timeMs) throw new Limit(timeout);
      }
      function available() {
        active();
        if (attempts >= shrink.attempts) throw new Limit(budget);
      }
      for (const role of roles) {
        active();
        await task.prepare(role, snapshots[role]);
      }
      async function attempt(input, original) {
        available();
        attempts++;
        publish();
        if (custom) await validateCustom(task, input);
        else if (!parseArray(input, shrink)) throw new CandidateError('候选不符合数组约束。');
        const result = await verify(task, input, config.mode, original, active);
        if (result.rejected) rejected[result.rejected]++;
        if (!result.verified || original) return false;
        best = result.verified;
        accepted++;
        publish();
        return true;
      }
      await attempt(parent.input, parent);
      if (!custom) return reduceArray(parseArray(parent.input, shrink), shrink, attempt);
      let index = 0;
      for (;;) {
        available();
        const current = best?.input ?? parent.input;
        const next = await customCall(task, 'next ' + index, current);
        if (next === '') break;
        if (Buffer.byteLength(next) >= Buffer.byteLength(current)) {
          throw new CandidateError('自定义缩减器未返回更短的输入。');
        }
        index = await attempt(next) ? 0 : index + 1;
      }
    });
  } catch (error) {
    if (signal?.aborted) stopped = '已取消';
    else if (error instanceof Limit) stopped = error.message;
    else if (error instanceof judge.ProgramError && error.stage === 'task' && error.verdict === 'TLE') stopped = timeout;
    else {
      best = null;
      stopped = error instanceof CandidateError ? error.message :
        error instanceof judge.ProgramError ? '程序执行失败（' + error.verdict + '）' : '缩减失败，请检查程序与本地执行环境。';
    }
  }
  if (signal?.aborted) {
    best = null;
    stopped = '已取消';
  }
  const constraints = custom ? '依赖用户审阅的自定义校验器 SHA-256 ' + programs.generator.version :
    '整数数组 n ∈ [' + shrink.minN + ', ' + shrink.maxN + ']，元素 ∈ [' + shrink.min + ', ' + shrink.max + ']';
  const summary = constraints + '。尝试 ' + attempts + ' 次（含原件），接受 ' + accepted + ' 次。' +
    (rejected.pass ? '未复现 ' + rejected.pass + ' 次。' : '') +
    (rejected.abnormal ? '待测异常或输出无效 ' + rejected.abnormal + ' 次，已拒绝。' : '') + stopped +
    (best ? ' · 两次稳定 WA，仅在声明的约束内验证，不保证全局最小。' : ' · 保留原始输入。');
  const reduction = { ...shrink, attemptsUsed: attempts, accepted, rejected, stopped, summary };
  const record = best && makeRecord(parent.scope, {
    ...best, id: randomUUID(), config, problem, params: parent.params, timeMs: elapsed(), reduction,
  }, { actual: programs.actual, reference: programs.reference }, { parent, kind: 'shrink' });
  return { record, progress: { ...progress(), stopped, summary } };
}

module.exports = { shrinkSetup, shrinkFailure };
