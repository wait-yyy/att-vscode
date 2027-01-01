'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const evaluator = require('../src/engine/services/evaluator');
const judge = require('../src/core/judge');
const { stressConfig, roundParameters } = require('../src/core/stress');
const { preparePrograms, checkPrograms } = require('../src/application/verification');
const { StressSession } = require('../src/application/stress');
const { TaskScope, taskSignal } = require('../src/application/tasks');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-stress-'));
const workspace = path.join(root, 'runs');
evaluator.setTmpDirectory(workspace);
test.afterEach(() => assert.deepEqual(fs.readdirSync(workspace), []));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

const python = process.platform === 'win32' ? 'python' : 'python3';
const skip = spawnSync(python, ['--version'], { stdio: 'ignore' }).status === 0 ? false : '缺少 Python';
const generator = 'seed, r, n, s = map(int, input().split())\nprint(r, s % n)';
const reference = 'r, x = map(int, input().split())\nprint(r+x)';
const actual = 'r, x = map(int, input().split())\nprint(r+x+int(r>=3))';
const problem = { id: 9, key: 'work:example' };
function options(changes = {}, config = {}) {
  const programs = {};
  for (const [role, sourceCode] of Object.entries({ generator, reference, actual, ...changes })) {
    programs[role] = { sourceCode, language: 'python', name: role + '.py' };
  }
  return { trusted: true, problem, programs, config: { rounds: 5, seed: 42, size: 100, ...config } };
}

test('参数边界与第 N 轮固定协议，0 和 uint32 最大值不丢失', () => {
  const cfg = stressConfig({ seed: 42, size: 100 });
  assert.equal(roundParameters(cfg, 3).stdin, '42 3 100 3668340053\n');
  assert.equal(roundParameters(stressConfig({ seed: 0xffffffff }), 1).roundSeed, 2654435768);
  assert.equal(roundParameters(stressConfig({ seed: 0 }), 1000000).round, 1000000);
  for (const config of [{ seed: -1 }, { size: 0 }, { rounds: 0 }, { rounds: 1.1 }, { seed: 2 ** 32 },
    { mode: 'trim' }, { timeoutMs: 199 }, { timeoutMs: 15001 }, { stopOnFailure: 'false' }]) {
    assert.throws(() => stressConfig(config));
  }
  for (const round of [0, 1.1, 1000001, '1']) assert.throws(() => roundParameters(cfg, round));
});

test('信任、预取消与相同待测源在准备任何程序前拒绝', async () => {
  const session = new StressSession();
  await assert.rejects(session.start({ ...options(), trusted: false }), /受信任/);
  await assert.rejects(session.start({ ...options(), signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(session.start(options({ reference: '\uFEFF' + actual.replace(/\n/g, '  \r\n') + '\n' })), /相同/);
  await assert.rejects(session.replay(options(), 0), /轮次/);
  const opts = options();
  opts.programs.reference.real = opts.programs.actual.real = path.join(root, 'same.py');
  await assert.rejects(session.start(opts), /同一文件/);
  assert.equal(session.state, 'idle');
});

test('从磁盘读取三份源码，确认后生成器也必须仍是已展示的版本', async () => {
  const files = ['a.py', 'b.py', 'g.py'].map(name => path.join(root, name));
  files.forEach((file, i) => fs.writeFileSync(file, [actual, reference, generator][i]));
  const read = file => fs.readFileSync(file, 'utf8');
  const programs = await preparePrograms(read, ...files);
  await checkPrograms(read, files[0], programs);
  fs.appendFileSync(files[2], '\n# edited');
  await assert.rejects(checkPrograms(read, files[0], programs), /重新预览/);
});

test('真实对拍在第 3 轮即停，继续模式跑满仍保留第 3 轮，直接重放只跑一轮', { skip }, async () => {
  const session = new StressSession();
  const events = [];
  const stop = await session.start({ ...options(), onEvent: event => events.push(event) });
  assert.equal(stop.state, 'stopped');
  assert.deepEqual([stop.completed, stop.passed, stop.failed], [3, 2, 1]);
  const first = stop.firstFailure;
  assert.equal(first.params.round, 3);
  assert.equal(first.input.replace(/\r/g, ''), '3 53\n');
  assert.equal(first.input, first.generator.stdout);
  assert.equal(first.actual.stdout.trim(), '57');
  assert.equal(first.reference.stdout.trim(), '56');
  assert.equal(first.verdict, 'WA');
  assert.equal(first.firstDifference.actual.column, 2);
  assert.deepEqual(first.problem, problem);
  assert.ok(first.timeMs >= 0 && first.actual.time >= 0 && first.generator.time >= 0);
  assert.equal(events.filter(e => e.type === 'firstFailure').length, 1);
  assert.equal(events[0].type, 'start');
  assert.equal(events.at(-1).type, 'finish');
  assert.equal(events.at(-2).completed, 3);
  assert.equal(events.at(-1).firstFailure, first);
  for (const event of events) {
    assert.equal(event.completed, event.failed + event.passed);
    assert.equal(event.id, stop.id);
  }
  const all = await session.start(options({}, { stopOnFailure: false }));
  assert.deepEqual([all.completed, all.passed, all.failed, all.lastRound.params.round], [5, 2, 3, 5]);
  assert.equal(all.firstFailure.input, first.input);
  assert.equal(all.firstFailure.params.round, 3);
  const replay = await session.replay({ ...options({}, { rounds: 1 }), onEvent: e => events.push(e) }, 3);
  assert.deepEqual([replay.total, replay.completed, replay.failed], [1, 1, 1]);
  assert.equal(replay.lastRound.input, first.input);
  assert.deepEqual(replay.lastRound.params, first.params);
  assert.ok(events.some(e => e.type === 'replay' && e.round === 3));
  assert.doesNotMatch(JSON.stringify(all), /sourceCode|map\(int/);
});

test('真实双规模轮转，逐轮验证相同输入，指定全局轮号重放恢复规模、种子和输入', { skip }, async () => {
  const session = new StressSession();
  const opts = options({
    generator: 'seed,r,n,s=map(int,input().split())\nprint(*[(s+i)%17 for i in range(n)])',
    reference: 'print(sum(map(int, input().split())))',
    actual: 'total=0\nfor x in input().split(): total+=int(x)\nprint(total)',
  }, { rounds: 6, sizes: [256, 8] });
  const result = await session.start(opts);
  assert.equal(result.passed, 6, result.terminal?.error);
  const { all, groups, wallMs, phases } = result.performance;
  assert.deepEqual(groups.map(g => [g.size, g.samples]), [[8, 3], [256, 3]]);
  assert.equal(result.lastRound.input.trim().split(' ').length, 256);
  for (const role of ['actual', 'reference']) {
    const series = all[role];
    assert.equal(series.totalMs, groups[0][role].totalMs + groups[1][role].totalMs);
    assert.equal(series.meanMs, series.totalMs / 6);
    assert.ok(series.minMs <= series.meanMs && series.meanMs <= series.maxMs);
  }
  assert.equal(wallMs, result.timeMs);
  assert.ok(Math.abs(Object.values(phases).reduce((a, b) => a + b) - wallMs) <= 4);
  const replay = await session.replay(opts, 6);
  assert.deepEqual(replay.lastRound.params, result.lastRound.params);
  assert.equal(replay.lastRound.input, result.lastRound.input);
  assert.deepEqual(replay.performance.groups.map(g => g.size), [256]);
});

test('真实两解只差尾空格，CPH 全通过，严格模式在首轮 WA', { skip }, async () => {
  const session = new StressSession();
  const changed = { actual: 'r, x = map(int, input().split())\nprint(r+x, "  ")' };
  const ok = await session.start(options(changed, { rounds: 2 }));
  assert.equal(ok.state, 'completed');
  assert.deepEqual([ok.passed, ok.failed, ok.firstFailure], [2, 0, null]);
  const strict = await session.start(options(changed, { mode: 'strict' }));
  assert.equal(strict.firstFailure.verdict, 'WA');
  assert.equal(strict.completed, 1);
});

test('真实编译失败不计轮次，生成器异常、无效输入及超限均不启动两解', { skip }, async () => {
  const session = new StressSession();
  const ce = await session.start(options({ reference: 'print(' }, { stopOnFailure: false }));
  assert.equal(ce.state, 'error');
  assert.equal(ce.completed, 0);
  assert.equal(ce.performance.all.actual.totalMs, null);
  assert.equal(ce.firstFailure.stage, 'compile');
  assert.equal(ce.firstFailure.reference.verdict, 'CE');
  assert.equal(ce.firstFailure.actual.verdict, 'SKIPPED');
  assert.ok(ce.firstFailure.reference.error.length);
  for (const [source, verdict] of [
    ['print("partial")\nraise RuntimeError("fixture")', 'RE'],
    ['print("   ")', 'INVALID_INPUT'],
    ['print("\\x00")', 'INVALID_INPUT'],
    ['import sys\nsys.stdout.buffer.write(bytes([255]))', 'INVALID_INPUT'],
    ['print("1"*2100000)', 'OLE'],
  ]) {
    const { firstFailure: failure, completed } = await session.start(options({ generator: source }));
    assert.equal(completed, 1);
    assert.equal(failure.verdict, verdict);
    assert.equal(failure.stage, 'generator');
    assert.equal(failure.actual.verdict, 'SKIPPED');
    assert.equal(failure.reference.verdict, 'SKIPPED');
    if (verdict === 'RE') {
      assert.equal(failure.input.trim(), 'partial');
      assert.match(failure.generator.stderr, /fixture/);
    }
    if (verdict === 'OLE') assert.equal(failure.generator.truncated, true);
    if (source.includes('bytes([255])')) assert.equal(failure.generator.invalidUtf8Base64, '/w==');
  }
});

test('参考超时与待测崩溃保留各自的输出和错误，不作 WA', { skip }, async () => {
  const session = new StressSession();
  const timeout = await session.start(options({ reference: 'import time\ntime.sleep(10)' }, { timeoutMs: 1000 }));
  assert.equal(timeout.firstFailure.reference.verdict, 'TLE');
  assert.equal(timeout.performance.all.reference.timeouts, 1);
  assert.equal(timeout.performance.all.actual.meanMs, null);
  assert.equal(timeout.firstFailure.actual.verdict, 'OK');
  assert.equal(timeout.firstFailure.stage, 'reference');
  assert.equal(timeout.firstFailure.verdict, 'TLE');
  const crash = await session.start(options({ actual: 'print("before")\nraise RuntimeError("crash")' }));
  assert.equal(crash.firstFailure.verdict, 'RE');
  assert.equal(crash.firstFailure.actual.stdout.trim(), 'before');
  assert.match(crash.firstFailure.actual.stderr, /crash/);
  assert.equal(crash.firstFailure.reference.verdict, 'OK');
  assert.equal(crash.firstFailure.stage, 'actual');
  const invalid = await session.start(options({ reference: 'import sys\nsys.stdout.buffer.write(bytes([255]))' }));
  assert.equal(invalid.firstFailure.stage, 'reference');
  assert.equal(invalid.firstFailure.verdict, 'INVALID_OUTPUT');
  assert.equal(invalid.performance.all.reference.errors, 1);
});

test('等待轮次边界再暂停，重复启动被拒绝，继续或终止均不多跑', { skip }, async () => {
  for (const resume of [true, false]) {
    const session = new StressSession();
    const events = [];
    let paused;
    const waiting = new Promise(resolve => { paused = resolve; });
    const running = session.start({ ...options({}, { rounds: 2 }), onEvent(e) {
      events.push(e.type);
      if (e.type === 'progress' && e.completed === 1) assert.equal(session.pause(), true);
      if (e.type === 'paused' || e.type === 'finish') paused(e);
    } });
    await assert.rejects(session.start(options()), /已有/);
    const event = await waiting;
    assert.equal(event.type, 'paused');
    assert.equal(event.completed, 1);
    await delay(40);
    assert.equal(session.state, 'paused');
    assert.ok(resume ? session.resume() : session.stop());
    const result = await running;
    assert.equal(result.completed, resume ? 2 : 1);
    assert.equal(result.state, resume ? 'completed' : 'cancelled');
    assert.equal(result.performance.all.samples, result.completed);
    assert.ok(result.performance.phases.wait > 0);
    assert.equal(result.firstFailure, null);
    assert.equal(events.at(-1), 'finish');
    assert.equal(session.state, 'idle');
    assert.equal(session.stop(), false);
  }
});

test('运行中切题和停用终止真实生成器，PID、执行目录和新轮均不残留', { skip }, async () => {
  for (const dispose of [false, true]) {
    const marker = path.join(root, 'pid-' + dispose);
    const source = 'import os,time\nwith open(' + JSON.stringify(marker) +
      ', "w") as f: f.write(str(os.getpid()))\ntime.sleep(20)';
    const scope = new TaskScope();
    const session = new StressSession();
    const work = scope.run('stress', () => session.start({
      ...options({ generator: source }, { timeoutMs: 15000 }), signal: taskSignal(),
    }));
    try {
      for (let i = 0; i < 250 && !fs.existsSync(marker); i++) await delay(40);
      const pid = Number(fs.readFileSync(marker, 'utf8'));
      assert.ok(pid > 1);
      if (dispose) await scope.dispose();
      else scope.changeTarget();
      const result = await work;
      assert.deepEqual([result.state, result.completed, result.firstFailure], ['cancelled', 0, null]);
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      assert.deepEqual(fs.readdirSync(workspace), []);
    } finally { await scope.dispose(); }
  }
});

test('高速进度节流，保留完整失败原文，末轮和总预算耗尽仍可区分', async t => {
  const session = new StressSession();
  let limit = Infinity;
  t.mock.method(judge, 'withProgramTask', async (_, use) => use({
    signal: new AbortController().signal, prepare: async () => {},
    async round(callback) {
      if (--limit < 0) throw new judge.ProgramError('task', 'OLE', '整项任务输出超限');
      return callback(async (role, text) => ({
        role, verdict: 'OK', stdout: role === 'generator' ? ' a \r\n\n' : role + text, stderr: '',
      }));
    },
  }));
  const progress = [];
  const opts = options({}, { rounds: 100, stopOnFailure: false });
  const all = await session.start({ ...opts, onEvent(e) { if (e.type === 'progress') progress.push(e.completed); } });
  assert.ok(progress.length < all.total);
  assert.equal(progress.at(-1), 100);
  assert.equal(all.firstFailure.actual.stdout, 'actual a \r\n\n');
  assert.equal(all.firstFailure.reference.stdout, 'reference a \r\n\n');
  limit = 2;
  const partial = await session.start(opts);
  assert.equal(partial.state, 'error');
  assert.equal(partial.terminal.verdict, 'OLE');
  assert.equal(partial.completed, 2);
  assert.equal(partial.firstFailure.params.round, 1);
  assert.equal(partial.firstFailure.verdict, 'WA');
});
