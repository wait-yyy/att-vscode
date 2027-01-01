'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const judge = require('../src/core/judge');
const evaluator = require('../src/engine/services/evaluator');
const { TaskScope } = require('../src/application/tasks');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att programs-'));
const workspace = path.join(root, 'tasks');
evaluator.setTmpDirectory(workspace);
test.afterEach(() => assert.deepEqual(fs.readdirSync(workspace), [], '任务返回时已回收目录'));
test.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

const available = (...commands) => commands.every(cmd =>
  spawnSync(cmd, ['--version'], { stdio: 'ignore' }).status === 0) ? false : '缺少工具链 ' + commands.join('/');
const python = process.platform === 'win32' ? 'python' : 'python3';
const trusted = { trusted: true };
const roles = ['actual', 'reference', 'generator'];
const add = '#include <stdio.h>\nint main(void){int n;scanf("%d",&n);printf("%d",n+VALUE);return 0;}';
const program = value => ({
  language: 'c', sourceCode: add, compileOptions: judge.buildCompileOptions('c', { extraArgs: ['-DVALUE=' + value] }),
});

test('未明确受信任和预先取消的任务都不能准备程序', async () => {
  for (const options of [{}, { trusted: false }]) {
    await assert.rejects(judge.withProgramTask(options, assert.fail), /受信任/);
  }
  await assert.rejects(judge.withProgramTask({ ...trusted, signal: AbortSignal.abort() }, assert.fail), { name: 'AbortError' });
});

test('两个窗口同时持有三个同名 C 程序，多轮重复准备仅编译六次', { skip: available('gcc') }, async t => {
  const compile = t.mock.method(evaluator.LANGUAGES.c, 'compile');
  const scopes = [new TaskScope(), new TaskScope()];
  let ready = 0;
  let release;
  const both = new Promise(resolve => { release = resolve; });
  const values = await Promise.all(scopes.map((scope, index) => scope.run('programs', () =>
    judge.withProgramTask(trusted, async task => {
      const offset = 10 * index;
      for (let i = 0; i < 4; i++) {
        for (const [n, role] of roles.entries()) await task.prepare(role, program(offset + n));
        if (i === 0) {
          if (++ready === 2) release();
          await both;
          assert.equal(fs.readdirSync(workspace).length, 2);
        }
        await task.round(async run => {
          const input = await run('generator', i);
          assert.equal(input.stdout, String(i + offset + 2));
          for (const [n, role] of roles.slice(0, 2).entries()) {
            const row = await run(role, input.stdout);
            assert.equal(row.verdict, 'OK');
            assert.equal(row.stdout, String(i + 2 * offset + n + 2));
          }
        });
      }
      return index;
    }))));
  assert.deepEqual(values, [0, 1]);
  assert.equal(compile.mock.callCount(), 6);
  assert.equal(new Set(compile.mock.calls.map(call => call.arguments[0])).size, 6);
});

test('选项按值快照，替换源码、标准和语言只更新本角色，失败后不能运行旧文件',
  { skip: available('gcc', 'g++') }, async t => {
    const c = t.mock.method(evaluator.LANGUAGES.c, 'compile');
    const cpp = t.mock.method(evaluator.LANGUAGES.cpp, 'compile');
    let escaped;
    await judge.withProgramTask(trusted, async task => {
      const spec = program(1);
      const pending = task.prepare('actual', spec);
      spec.compileOptions.extraArgs[0] = '-DVALUE=5';
      await pending;
      const output = () => task.round(async run => (await run('actual', 1)).stdout);
      assert.equal(await output(), '2');
      await task.prepare('actual', spec);
      assert.equal(await output(), '6');
      await task.prepare('actual', { ...spec, compileOptions: { ...spec.compileOptions, cStandard: 'c11' } });
      assert.equal(c.mock.callCount(), 2);
      spec.compileOptions.cStandard = 'c99';
      await task.prepare('actual', spec);
      spec.sourceCode = add.replace('n+VALUE', 'n*VALUE');
      await task.prepare('actual', spec);
      assert.equal(await output(), '5');
      assert.equal(c.mock.callCount(), 4);
      spec.language = 'cpp';
      await task.prepare('actual', spec);
      assert.equal(await output(), '5');
      assert.equal(cpp.mock.callCount(), 1);
      await assert.rejects(task.prepare('actual', { ...spec, sourceCode: 'int main( {' }),
        { name: 'ProgramError', role: 'actual', stage: 'compile', verdict: 'CE' });
      await assert.rejects(output(), /先准备/);
      await task.prepare('actual', spec);
      await task.round(run => { escaped = run; });
      assert.throws(() => escaped('actual', 1), { name: 'AbortError' });
      assert.throws(() => task.prepare('../role', spec), /角色/);
    });
  });

test('多轮按次区分 RE、TLE、stdout 和 stderr 洪泛，超限后仍可运行下一轮',
  { skip: available(python) }, async () => {
    await judge.withProgramTask({ ...trusted, timeoutMs: 1200 }, async task => {
      await task.prepare('actual', { language: 'python', sourceCode: [
        'import sys', 'mode=input()', 'if mode=="exit": sys.exit(7)', 'if mode=="loop":',
        '    while True: pass', 'if mode in ("stdout","stderr"):',
        '    while True: getattr(sys, mode).write("x"*65536)', 'print(mode)',
      ].join('\n') });
      const runOnce = input => task.round(run => run('actual', input));
      for (const [input, verdict] of [['exit', 'RE'], ['loop', 'TLE'], ['stdout', 'OLE'], ['stderr', 'OLE'], ['done', 'OK']]) {
        const row = await runOnce(input);
        assert.equal(row.verdict, verdict);
        if (verdict === 'OLE') assert.equal(row[input].length, evaluator.MAX_OUTPUT_BYTES);
        if (verdict === 'RE') assert.equal(row.code, 7);
        if (verdict === 'OK') assert.equal(row.stdout.trim(), input);
      }
      await assert.rejects(runOnce('x'.repeat(evaluator.MAX_OUTPUT_BYTES + 1)), { stage: 'run', verdict: 'OLE' });
    });
  });

test('同一程序在 64 MiB 下拒绝 96 MiB 分配，在 256 MiB 下可分配', {
  skip: available(python) || (process.platform !== 'win32' && !evaluator.supportsMemoryUlimit() && '系统不支持内存限制'),
}, async () => {
  // bytearray 实际写入分配的内存，避免 C 优化器消去没有使用的 malloc/free。
  const sourceCode = 'try:\n    data=bytearray(96*1024*1024)\n    print("yes")\nexcept MemoryError:\n    print("no")';
  for (const [memoryLimitMB, expected] of [[64, 'no'], [256, 'yes']]) {
    const output = await judge.withProgramTask({ ...trusted, memoryLimitMB }, async task => {
      await task.prepare('actual', { language: 'python', sourceCode });
      return task.round(run => run('actual', ''));
    });
    assert.equal(output.stdout.trim(), expected);
  }
});

test('按 UTF-8 原始字节累计两路输出，轮内和跨轮预算可恰好用完', { skip: available(python) }, async () => {
  const spec = { language: 'python', sourceCode: 'import sys\nsys.stdout.buffer.write("汉".encode())\nsys.stderr.write("!")' };
  const options = { ...trusted, roundOutputBytes: 8, taskOutputBytes: 20 };
  let completed = 0;
  await assert.rejects(judge.withProgramTask(options, async task => {
    await task.prepare('actual', spec);
    await assert.rejects(task.round(async run => {
      for (let i = 0; i < 3; i++) await run('actual', '');
    }), { stage: 'round', verdict: 'OLE' });
    for (;;) {
      const row = await task.round(run => run('actual', ''));
      assert.equal(row.stdout, '汉');
      completed++;
    }
  }), { stage: 'task', verdict: 'OLE' });
  assert.equal(completed, 2);
});

test('等待输入也计时，拒绝重入，消费者抛错或提前退出均释放任务', async () => {
  const stalled = () => new Promise(() => {});
  await assert.rejects(judge.withProgramTask({ ...trusted, taskTimeoutMs: 100 }, stalled),
    { stage: 'task', verdict: 'TLE' });
  await assert.rejects(judge.withProgramTask({ ...trusted, roundTimeoutMs: 40 }, async task => {
    const round = task.round(stalled);
    assert.throws(() => task.round(stalled), /上一个评测/);
    await assert.rejects(round, { stage: 'round', verdict: 'TLE' });
    throw new Error('consumer failed');
  }), /consumer failed/);
});

// 本地替身只创建自己的进程树。文件在两个 PID 都存在后写入，避免用固定延时猜测启动时刻。
function processTree(marker, action) {
  return [process.execPath, ['-e', [
    'const child = require("node:child_process").spawn(process.execPath, ["-e","setTimeout(()=>{},30000)"], {stdio:"ignore",windowsHide:true});',
    'child.unref();',
    'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', JSON.stringify([process.pid,child.pid]));',
    action,
  ].join('\n')]];
}

async function waitForFile(file) {
  for (let i = 0; i < 500; i++) {
    if (fs.existsSync(file) && fs.statSync(file).size) return;
    await delay(20);
  }
  assert.fail('本地进程没有按时启动');
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    // Linux 中等待 init 回收的孤儿僵尸已退出，不再持有目录、内存和管道。
    return process.platform !== 'linux' || !/^State:\s+Z/m.test(fs.readFileSync('/proc/' + pid + '/status', 'utf8'));
  } catch (error) {
    if (error.code === 'ESRCH' || error.code === 'ENOENT') return false;
    throw error;
  }
}

async function checkGone(marker) {
  const pids = JSON.parse(fs.readFileSync(marker, 'utf8'));
  for (let i = 0; i < 50 && pids.some(alive); i++) await delay(20);
  assert.deepEqual(pids.map(alive), [false, false]);
}

for (const [mode, action, verdict] of [
  ['正常返回', 'process.exit(0)', 'OK'],
  ['运行失败', 'process.exit(7)', 'RE'],
  ['超时', 'setTimeout(()=>{},30000)', 'TLE'],
  ['输出洪泛', 'setInterval(()=>process.stdout.write("x".repeat(65536)),1)', 'OLE'],
]) {
  test(mode + '回收持有独立管道的后台子进程', async () => {
    const marker = path.join(root, verdict);
    const row = await evaluator.runCommand(...processTree(marker, action), { timeout: 2000 });
    assert.equal(row.timeOut ? 'TLE' : row.outputExceeded ? 'OLE' : row.code ? 'RE' : 'OK', verdict);
    await checkGone(marker);
  });
}

test('单轮的总时限可先于单次时限终止正在运行的进程树', async t => {
  const marker = path.join(root, 'round-timeout');
  t.mock.method(evaluator.LANGUAGES.python, 'compile', () => [process.execPath, ['-e', '']]);
  t.mock.method(evaluator.LANGUAGES.python, 'run', () => processTree(marker, 'setTimeout(()=>{},30000)'));
  await judge.withProgramTask({ ...trusted, roundTimeoutMs: 1500, timeoutMs: 15000, memoryLimitMB: 2048 }, async task => {
    await task.prepare('reference', { language: 'python', sourceCode: 'pass' });
    await assert.rejects(task.round(run => run('reference', '')), { stage: 'round', verdict: 'TLE' });
    await checkGone(marker);
  });
});

test('编译过程也计入任务输出，不能继续使用超限的产物', async t => {
  t.mock.method(evaluator.LANGUAGES.c, 'compile', () => [process.execPath, ['-e', 'process.stderr.write("12345")']]);
  await assert.rejects(judge.withProgramTask({ ...trusted, taskOutputBytes: 4 }, async task => {
    await task.prepare('actual', program(3));
    assert.fail('不应返回编译产物');
  }), { stage: 'task', verdict: 'OLE' });
});

for (const mode of ['compile', 'run', 'dispose']) {
  test(mode + ' 过程中取消同时等待进程树和目录，外部 signal 不能屏蔽窗口停用', async t => {
    const marker = path.join(root, mode);
    const scope = new TaskScope();
    const controller = new AbortController();
    const lang = evaluator.LANGUAGES.python;
    const slow = () => processTree(marker, 'setTimeout(()=>{},30000)');
    t.mock.method(lang, 'compile', mode === 'compile' ? slow : () => [process.execPath, ['-e', '']]);
    t.mock.method(lang, 'run', slow);
    const task = scope.run('programs', () => judge.withProgramTask({
      ...trusted, signal: controller.signal, memoryLimitMB: 2048, timeoutMs: 15000,
    }, async task => {
      await task.prepare('actual', { language: 'python', sourceCode: 'pass' });
      await task.round(run => run('actual', ''));
      assert.fail('取消后不应继续');
    }));
    await waitForFile(marker);
    if (mode === 'dispose') {
      await scope.dispose();
      assert.deepEqual(fs.readdirSync(workspace), []);
      assert.equal(controller.signal.aborted, false);
      await task;
    } else {
      controller.abort();
      await assert.rejects(task, { name: 'AbortError' });
    }
    await checkGone(marker);
  });
}

test('普通批次和仅编译沿用旧结果，取消进度回调后不再启动下一条', { skip: available('gcc') }, async t => {
  const compile = t.mock.method(evaluator.LANGUAGES.c, 'compile');
  const spec = program(2);
  const run = options => evaluator.handleRunBatch('c', spec.sourceCode, [1, 2, 3], { ...spec.compileOptions, ...options });
  const batch = await run();
  assert.deepEqual(batch.results.map(row => [row.slotIndex, row.stdout]), [[0, '3'], [1, '4'], [2, '5']]);
  assert.equal(compile.mock.callCount(), 1);
  assert.equal((await judge.compileOnly(spec)).compiled, true);
  const controller = new AbortController();
  const received = [];
  await assert.rejects(run({ signal: controller.signal, onResult(row) {
    received.push(row.slotIndex);
    controller.abort();
  } }), { name: 'AbortError' });
  assert.deepEqual(received, [0]);
  assert.equal(compile.mock.callCount(), 3);
});
