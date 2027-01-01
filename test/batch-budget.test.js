'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const evaluator = require('../src/engine/services/evaluator');
const { runTests } = require('../src/core/judge');

const limit = 2 * 1024 * 1024;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-budget-'));
const work = path.join(root, 'eval');
evaluator.setTmpDirectory(work);
test.afterEach(() => assert.deepEqual(fs.readdirSync(work), []));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const program = [
  'import sys,time,os',
  's=sys.stdin.read()',
  'if s=="sleep": time.sleep(5)',
  'elif s=="exit": sys.exit(7)',
  'elif s=="mixed":',
  '    sys.stdout.buffer.write("中😀".encode("utf8")+b"x"*(2097152-7))',
  '    sys.stderr.buffer.write(b"y"*2097151+"😀".encode("utf8"))',
  'elif s.isdecimal(): sys.stdout.buffer.write(b"x"*int(s))',
  'else: sys.stdout.write(s)',
].join('\n');

function batch(api, legacy, inputs, options, code = program, output = '') {
  return legacy
    ? api.handleJudge({ tests: inputs.map(input => ({ input, output })) }, 'python', code, options)
    : api.handleRunBatch('python', code, inputs, options);
}

for (const legacy of [true, false]) {
  const entry = legacy ? 'handleJudge' : 'handleRunBatch';
  test(entry + ' · 真实 Python 九组各 2 MiB，仅保留前八组并明确整组 OLE', { timeout: 30000 }, async () => {
    const seen = [];
    const result = await batch(evaluator, legacy, Array(9).fill(String(limit)), {
      onResult: row => seen.push(row.slotIndex),
    }, program, 'x'.repeat(limit));
    assert.equal(result.stopped, 'OLE');
    assert.deepEqual(seen, [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.equal(result.results.length, 8);
    assert.equal(result.results.reduce((n, r) => n + Buffer.byteLength(r.stdout), 0), 16 * 1024 * 1024);
    for (const [id, row] of result.results.entries()) {
      assert.equal(legacy ? row.id : row.slotIndex, id);
      if (legacy) assert.equal(row.pass, true);
      assert.ok(!row.outputExceeded && !row.truncated);
    }
  });

  test(entry + ' · 混合流按截断前原字节边界计量，恰好 16 MiB 可完成，超一字节停止', { timeout: 30000 }, async () => {
    const full = Array(4).fill('mixed');
    for (const over of [false, true]) {
      const result = await batch(evaluator, legacy, over ? [...full, '1', 'exit'] : full);
      assert.equal(result.results.length, 4);
      assert.equal(result.stopped, over ? 'OLE' : undefined);
      for (const row of result.results) {
        assert.ok(row.truncated && !row.outputExceeded && !row.timeOut);
        assert.equal(row.code, 0);
        assert.equal(Buffer.byteLength(row.stdout), limit);
        assert.ok(row.stdout.startsWith('中😀'));
        assert.ok(row.stderr.startsWith('y'.repeat(limit - 1)));
      }
    }
  });

  test(entry + ' · 取消正在运行的 Python 后回收子进程和任务目录', { timeout: 20000 }, async () => {
    const file = path.join(root, entry + '.pid');
    const code = 'import os,time\nwith open(' + JSON.stringify(file) + ',"w") as f: f.write(str(os.getpid()))\ntime.sleep(12)';
    const controller = new AbortController();
    const op = batch(evaluator, legacy, ['', ''], { signal: controller.signal, timeoutMs: 15000 }, code);
    const stopped = assert.rejects(op, { name: 'AbortError' });
    for (let i = 0; i < 400 && !fs.existsSync(file); i++) await delay(20);
    controller.abort();
    await stopped;
    const pid = Number(fs.readFileSync(file, 'utf8'));
    assert.ok(pid > 0);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  });
}

test('普通全测 · 单例字节边界、超时、输出超限、异常退出和比较失败保持优先级', { timeout: 30000 }, async () => {
  const inputs = [limit - 1, limit, limit + 1, 'exit', 'sleep', 'wrong'];
  const result = await runTests({
    language: 'python', sourceCode: program, timeLimitMs: 1500,
    tests: inputs.map(input => ({ input: String(input), output: 'x'.repeat(Number(input) || 0) })),
  });
  assert.equal(result.verdict, 'OLE');
  assert.equal(result.passed, 2);
  const [below, exact, over, re, tle, wa] = result.cases;
  assert.ok(below.pass && exact.pass && !exact.truncated);
  assert.ok(over.outputExceeded && over.truncated && !over.pass);
  assert.equal(re.exitCode, 7);
  assert.ok(tle.timeOut);
  for (const item of [over, re, tle]) assert.equal(item.comparison, null);
  assert.equal(wa.comparison.equal, false);
});

test('旧入口对空用例沿用同步参数校验', () => {
  assert.equal(evaluator.handleJudge({ tests: [] }, 'python', program).stage, 'judge');
});

test('旧入口严格比较保留原编号、输出和错误字段，编译失败不返回部分结果', async () => {
  const testCase = { input: '42 ', output: '42' };
  const result = await evaluator.handleJudge({ tests: [testCase] }, 'python', program, { comparisonMode: 'strict' });
  const [row] = result.results;
  assert.deepEqual([row.id, row.pass, row.actual, row.expected, row.code], [0, false, '42 ', '42', 0]);
  assert.equal(row.comparison.firstDifference.actual.column, 3);
  for (const key of ['time', 'timeOut', 'signal', 'stderr', 'stdout', 'truncated', 'outputExceeded']) assert.ok(key in row);
  const ce = await batch(evaluator, true, [''], {}, 'def :');
  assert.equal(ce.stage, 'compile');
  assert.equal(ce.compiled, false);
  assert.equal(ce.results, undefined);
});

test('两入口共用 60 秒截止时间，临界用例只获剩余预算，不能把迟到的末例当作 AC', async t => {
  // 仅替换进程边界和时钟，运行真实编译编排、预算循环、结果转换与目录清理。
  let now = 0;
  const budgets = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(require('../src/infrastructure/windows-job'), 'windowsRunner', async () => undefined);
  t.mock.method(require('../src/infrastructure/process'), 'execute', async (_, args, opts) => {
    if (opts.input != null) {
      budgets.push(opts.timeout);
      now += Number(opts.input);
    }
    return { code: 0, stdout: '', stderr: '', timeOut: false, retainedBytes: 0 };
  });
  const id = require.resolve('../src/engine/services/evaluator');
  const saved = require.cache[id];
  delete require.cache[id];
  t.after(() => { require.cache[id] = saved; });
  const api = require(id);
  api.setTmpDirectory(work);
  for (const legacy of [true, false]) {
    for (const elapsed of [99, 100, 101]) {
      budgets.length = 0;
      const inputs = ['15000', '15000', '15000', '14900', String(elapsed)];
      const result = await batch(api, legacy, inputs, { timeoutMs: 15000 });
      assert.deepEqual(budgets, [15000, 15000, 15000, 15000, 100]);
      assert.equal(result.stopped, elapsed >= 100 ? 'TLE' : undefined);
      assert.equal(result.results.length, elapsed >= 100 ? 4 : 5);
    }
  }
});
