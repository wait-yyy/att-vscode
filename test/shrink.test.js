'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const judge = require('../src/core/judge');
const { stressConfig, roundParameters } = require('../src/core/stress');
const { parseArray, reduceArray, shrinkConfig } = require('../src/core/shrink');
const { shrinkSetup, shrinkFailure } = require('../src/application/shrink');
const examples = require('../src/application/counterexamples');
const { StressSession } = require('../src/application/stress');

const options = { format: 'array', minN: 1, maxN: 8, min: 0, max: 100, attempts: 64, timeMs: 60000 };
const input = '8\r\n4 1 5 6 7 3 2 31 \r\n';
const problem = { id: 12, memory_limit: 512 };
const target = { kind: 'work', key: 'work:12', problem, tests: [] };
const scope = examples.scopeFor(target);
const config = stressConfig({ mode: 'strict', timeoutMs: 4000, rounds: 1 });
const header = 'import sys\nn=int(input())\na=list(map(int,sys.stdin.read().split()))\nassert len(a)==n and 1<=n<=8 and all(0<=x<=100 for x in a)\n';
const sources = {
  actual: header + 'print(sum(a)+int(max(a)>=8))',
  reference: header + 'print(sum(a))',
  generator: 'import sys\nsys.stdout.buffer.write(' + JSON.stringify(input) + '.encode())',
};
const programs = Object.fromEntries(Object.entries(sources).map(([role, sourceCode], i) => [role, {
  name: role + '.py', file: path.resolve(role + '.py'), sourceCode, version: String(i).repeat(64), language: 'python',
}]));
const solutions = { reference: programs.reference, actual: programs.actual };
const ok = stdout => ({ code: 0, verdict: 'OK', stdout });
const crash = { code: 1, verdict: 'RE', stdout: '' };
function original(overrides = {}) {
  return examples.makeRecord(scope, {
    id: randomUUID(), config, problem, params: roundParameters(config, 1), input, timeMs: 10,
    stage: 'compare', verdict: 'WA', generator: ok(input), reference: ok('59'), actual: ok('60'), ...overrides,
  }, programs);
}
const request = extra => ({ trusted: true, options, programs: solutions, parent: original(), problem, ...extra });
function fake(t, respond = () => undefined) {
  const calls = [], prepared = [];
  t.mock.method(judge, 'withProgramTask', async (limits, use) => {
    assert.equal(limits.timeoutMs, config.timeoutMs);
    assert.ok(limits.taskTimeoutMs <= options.timeMs && limits.taskTimeoutMs > 0);
    assert.equal(limits.memoryLimitMB, problem.memory_limit);
    return use({
      signal: limits.signal || new AbortController().signal,
      prepare: role => prepared.push(role),
      round: fn => fn(async (role, text) => {
        calls.push({ role, text });
        const response = respond(role, text, calls.length);
        if (response !== undefined) return response;
        const a = parseArray(text, options);
        assert.ok(a);
        return ok(String(a.reduce((x, y) => x + y, 0) + Number(role === 'actual' && Math.max(...a) >= 8)));
      }),
    });
  });
  return { calls, prepared };
}

test('显式声明、预算、长度与数值边界，无法校验的历史不执行', () => {
  for (const invalid of [undefined, {}, { ...options, format: 'guess' }, ...['minN', 'maxN', 'min', 'max',
    'timeMs', 'attempts'].flatMap(key => [null, '1', NaN, Infinity, 1.5].map(v => ({ ...options, [key]: v }))),
    { ...options, minN: 0 }, { ...options, min: 101 }, { ...options, maxN: 100001 }, { ...options, attempts: 257 },
    { ...options, attempts: 0 }, { ...options, timeMs: 60001 }, { ...options, max: 2147483648 }]) {
    assert.throws(() => shrinkConfig(invalid));
  }
  assert.deepEqual(shrinkConfig({ ...options, trusted: true, file: 'injected' }), options);
  for (const bad of ['1 1', '2\n1', '1\n1 2', '1\n-1', '1\n101', '0\n', '1\n1e1', '1\n1.0', '1\n1\0', '1\n0x1', '1\n1\nx']) {
    assert.equal(parseArray(bad, options), undefined);
    assert.throws(() => shrinkSetup(original({ input: bad }), options), bad.includes('\0') ? /完整/ : /数组/);
  }
  assert.deepEqual(parseArray(' 2\t\r\n+0\n100 ', options), [0, 100]);
  for (const bad of [{ verdict: 'PASS' }, { reference: crash }, { actual: crash }, { actual: ok('59') },
    { generator: { ...ok(input), truncated: true } }, { reference: { ...ok('59'), invalidUtf8Base64: '/w==' } }]) {
    assert.throws(() => shrinkSetup(original(bad), options), /WA/);
  }
});

test('负区间、固定长度和极值不越界，目标不可行时向边界逼近', async () => {
  const spec = shrinkConfig({ ...options, minN: 2, maxN: 2, min: -2147483648, max: -3 });
  let best;
  await reduceArray([-2147483648, -4], spec, async text => {
    const values = parseArray(text, spec);
    assert.equal(values.length, 2);
    if (values[0] > -12) return false;
    best = values;
    return true;
  });
  assert.deepEqual(best, [-12, -3]);
  await reduceArray([-3, -3], spec, assert.fail);
});

test('双跑稳定 WA、原始轮次与配置不变，关联记录可重开、复制和确认加入，满额保留最早原件', async t => {
  const { prepared, calls } = fake(t);
  const parent = original();
  const before = structuredClone(parent);
  const events = [];
  const { record, progress } = await shrinkFailure(request({ parent, onProgress: e => events.push(e) }));
  assert.equal(record?.input, '1\n8\n', progress.summary);
  assert.deepEqual(parent, before);
  assert.deepEqual(prepared, ['reference', 'actual']);
  assert.equal(record.parentId, parent.id);
  assert.deepEqual(record.config, parent.config);
  assert.deepEqual(record.params, parent.params);
  assert.equal(record.verdict, 'WA');
  assert.equal(record.reference.stdout, '8');
  assert.equal(record.actual.stdout, '9');
  assert.ok(events.some(e => e.best === record.input && e.attempts > 1));
  assert.match(progress.summary, /不保证全局最小/);
  for (let i = 0; i < calls.length; i += 2) {
    assert.equal(calls[i].role, 'reference');
    assert.deepEqual(calls[i + 1], { role: 'actual', text: calls[i].text });
    assert.ok(parseArray(calls[i].text, options));
  }
  assert.equal(calls.filter(c => c.text === input).length, 4);
  assert.equal(calls.filter(c => c.text === record.input).length, 4);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-shrink-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  parent.savedAt -= 100000;
  examples.saveRecord(root, parent);
  for (let i = 0; i < 19; i++) examples.saveRecord(root, original());
  examples.saveRecord(root, record);
  const { records } = examples.history(root, scope);
  assert.equal(records.length, 20);
  assert.equal(records.find(r => r.id === parent.id).input, input);
  const saved = records.find(r => r.id === record.id);
  assert.equal(examples.detailFor(saved).texts.input, record.input);
  assert.equal(examples.replaySetup(saved, true).parent.input, record.input);
  const state = examples.reviewTest(saved, target, new Map());
  assert.equal(examples.selectedTests(target, state)[0].output, '8');
});

test('信任、版本和取消在执行前拦截，次数预算包含基线且不接纳未完成的重复运行', async t => {
  const { calls } = fake(t);
  await assert.rejects(shrinkFailure(request({ trusted: false })), /信任/);
  await assert.rejects(shrinkFailure(request({ programs: { ...solutions, actual: { ...solutions.actual, version: 'f'.repeat(64) } } })), /版本/);
  const cancelled = await shrinkFailure(request({ signal: AbortSignal.abort() }));
  assert.equal(cancelled.progress.stopped, '已取消');
  assert.equal(calls.length, 0);
  for (const attempts of [1, 2]) {
    const result = await shrinkFailure(request({ options: { ...options, attempts } }));
    assert.equal(result.progress.attempts, attempts);
    assert.match(result.progress.stopped, /次数/);
    assert.equal(result.record?.input, attempts === 1 ? undefined : '4\n7 3 2 31\n');
  }
});

for (const [name, respond] of [
  ['原件偶发通过', (_, __, n) => n === 4 ? ok('59') : undefined],
  ['原件仍 WA 但输出漂移', (_, __, n) => n === 2 ? ok('61') : undefined],
  ['候选二次漂移', (_, __, n) => n === 8 ? ok('99') : undefined],
  ['候选参考崩溃', (_, __, n) => n === 5 ? crash : undefined],
  ['候选 WA 变崩溃', (role, text) => role === 'actual' && text !== input ? crash : undefined],
  ['候选参考非法编码', (_, __, n) => n === 5 ? { ...ok(''), invalidUtf8Base64: '/w==' } : undefined],
  ['候选实际输出超限', (role, text) => role === 'actual' && text !== input ? { ...ok(''), truncated: true } : undefined],
]) {
  test(name + '不产生缩减记录', async t => {
    fake(t, respond);
    const result = await shrinkFailure(request());
    assert.equal(result.record, null);
    assert.equal(result.progress.best, input);
    assert.doesNotMatch(result.progress.summary, /执行环境/);
  });
}

test('取消发生在候选第二次运行中，不接受在途结果', async t => {
  const controller = new AbortController();
  const { calls } = fake(t, (_, __, n) => { if (n === 7) controller.abort(); });
  const result = await shrinkFailure(request({ signal: controller.signal }));
  assert.equal(result.record, null);
  assert.equal(result.progress.stopped, '已取消');
  assert.ok(calls.length <= 8);
});

const custom = { ...options, format: 'custom' };
for (const mode of ['校验拒绝', '异常退出', '不缩短', '空白', '接受后失败', '成功']) {
  test('自定义缩减器 · ' + mode, async t => {
    const { calls } = fake(t, (role, text) => {
      if (role !== 'generator') return;
      if (text.startsWith('check\n')) return ok(text === 'check\n1\n8\n' && mode === '校验拒绝' ? 'INVALID' : 'VALID\n');
      if (text.endsWith('1\n8\n')) return mode === '接受后失败' ? crash : ok('');
      if (mode === '异常退出') return crash;
      if (mode === '不缩短') return ok(input);
      if (mode === '空白') return ok(' \n');
      return ok('1\n8\n');
    });
    const result = await shrinkFailure(request({ options: custom, programs }));
    assert.equal(result.record?.input, mode === '成功' ? '1\n8\n' : undefined, result.progress.summary);
    if (mode === '成功') {
      assert.equal(calls.filter(c => c.text === 'check\n1\n8\n').length, 2);
      assert.equal(calls.filter(c => c.text === '1\n8\n').length, 4);
    } else if (mode !== '接受后失败') {
      assert.equal(calls.filter(c => c.role !== 'generator' && c.text !== input).length, 0);
    }
  });
}

const python = process.platform === 'win32' ? 'python' : 'python3';
const skip = spawnSync(python, ['--version'], { stdio: 'ignore' }).status === 0 ? false : '缺少 Python';
test('真实 Python 越界条件从 8 个数缩至单个 8，反复重跑原件和结果仍 WA，整项限时中止准备', { skip }, async () => {
  const session = new StressSession();
  const base = { trusted: true, programs, problem, config };
  const first = await session.start(base);
  assert.equal(first.firstFailure?.verdict, 'WA', first.terminal?.verdict);
  const parent = examples.makeRecord(scope, first, programs);
  const result = await shrinkFailure(request({ parent }));
  assert.equal(result.record?.input, '1\n8\n', result.progress.summary);
  for (const item of [result.record, parent]) {
    const replay = await session.reproduce(base, 1, item.input);
    assert.equal(replay.firstFailure?.verdict, 'WA');
    assert.equal(replay.firstFailure.actual.stdout, item.actual.stdout);
    assert.equal(replay.firstFailure.reference.stdout, item.reference.stdout);
  }
  const limit = await shrinkFailure(request({ parent, options: { ...options, timeMs: 10 } }));
  assert.equal(limit.record, null);
  assert.match(limit.progress.stopped, /总时间/);
});
