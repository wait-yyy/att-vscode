'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { debugRecord, attach } = require('../src/application/counterexample-debug');
const { scopeFor } = require('../src/application/counterexamples');
const { TaskScope, taskSignal } = require('../src/application/tasks');
const judge = require('../src/core/judge');

function adapter() {
  const events = new EventEmitter();
  const on = key => listener => {
    events.on(key, listener);
    return { dispose: () => events.off(key, listener) };
  };
  const debug = {
    events, stopped: [],
    onDidStartDebugSession: on('start'),
    onDidTerminateDebugSession: on('end'),
    startDebugging(_workspace, configuration, options) {
      assert.equal(options.suppressSaveBeforeStart, true);
      this.session = { type: configuration.type, id: 'match', configuration };
      events.emit('start', { ...this.session, id: 'other', configuration: {} });
      events.emit('start', this.session);
      events.emit('end', { id: 'other' });
      return true;
    },
    stopDebugging(session) { this.stopped.push(session.id); },
  };
  return debug;
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-review-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '原 & ($) # 1.py');
  const source = '# AI 草稿\nprint(input())\n';
  fs.writeFileSync(file, source);
  const lib = path.join(root, 'bundled', 'libs', 'debugpy');
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, '__init__.py'), '');
  const version = createHash('sha256').update(source).digest('hex');
  const record = { kind: 'input', input: '一\r\n  $x & | \\ \t\n\n', scope: scopeFor(null, file),
    programs: { actual: { language: 'python', file, version } } };
  const controller = new AbortController();
  const host = {
    debug: adapter(), signal: controller.signal, trusted: () => true, dirty: () => false,
    adapter: id => id === 'ms-python.debugpy' && { extensionPath: root },
    owner: () => null, current: () => file, live: () => true, progress() {},
    readSource: name => fs.promises.readFile(name, 'utf8'),
    review: async actual => { assert.equal(actual.sourceCode, source); return true; },
  };
  return { host, file, source, record, controller };
}

function runner(t, run) {
  return t.mock.method(judge, 'runCommand', async (cmd, args, opts) => {
    assert.match(cmd, /^python3?$/);
    assert.equal(opts.strictOutput, true);
    assert.equal(opts.timeout, 600000);
    assert.ok(!JSON.stringify(args).includes(opts.input));
    fs.writeFileSync(path.join(opts.cwd, 'endpoint'), '1234');
    return run(opts);
  });
}

test('原记录及缩减记录只通过 stdin 送入原文，参数不含输入，保留无尾换行和多尾换行', async t => {
  const { record, host, file, source } = fixture(t);
  let temp;
  runner(t, async ({ input, cwd, signal }) => {
    temp = cwd;
    assert.equal(input, record.input);
    assert.equal(fs.readFileSync(path.join(cwd, 'source'), 'utf8'), source);
    for (let i = 0; i < 200 && !fs.existsSync(path.join(cwd, 'continue')); i++) await delay(5, undefined, { signal });
    assert.ok(fs.existsSync(path.join(cwd, 'continue')));
    return { code: 0 };
  });
  record.generator = { verdict: 'OK', code: 0 };
  for (const kind of ['first', 'shrink']) {
    record.kind = kind;
    if (kind === 'shrink') record.input = '缩减\n1';
    assert.match(await debugRecord(record, host), /结束/);
    assert.equal(fs.existsSync(temp), false);
    assert.equal(fs.readFileSync(file, 'utf8'), source);
    const config = host.debug.session.configuration;
    assert.deepEqual(config.connect, { host: '127.0.0.1', port: 1234 });
    assert.equal(config.request, 'attach');
    assert.ok(!JSON.stringify(config).includes('缩减'));
    assert.deepEqual(host.debug.events.eventNames(), []);
  }
  assert.deepEqual(host.debug.stopped, ['match', 'match']);
});

test('信任、题目和路径、适配器、语言、输入和已保存版本都须通过，拒绝执行过期或缺失的源码', async t => {
  const run = t.mock.method(judge, 'runCommand', () => assert.fail('不应启动进程'));
  for (const [change, message] of [
    [f => { f.host.trusted = () => false; }, /受信任/],
    [f => { f.host.live = () => false; }, /切换/],
    [f => { f.host.current = () => f.file + '.py'; }, /打开/],
    [f => { f.record.scope = 'other'; }, /来源/],
    [f => { f.host.dirty = () => true; }, /未保存/],
    [f => { f.host.adapter = () => undefined; }, /Python Debugger/],
    [f => { f.record.programs.actual.language = 'java'; }, /不符/],
    [f => {
      const file = f.file + '.java';
      Object.assign(f.record.programs.actual, { language: 'java', file });
      f.host.current = () => file;
      f.record.scope = scopeFor(null, file);
    }, /尚不支持/],
    [f => { f.record.input = '\uD800'; }, /完整/],
    [f => { f.record.input = ''; }, /完整/],
    [f => { f.record.input = 'a'.repeat(2097153); }, /完整/],
    [f => { f.record.kind = 'first'; f.record.generator = { verdict: 'OLE' }; }, /完整/],
    [f => { f.host.readSource = () => 'unsaved'; }, /不一致/],
    [f => fs.unlinkSync(f.file), /不存在/],
    [f => fs.writeFileSync(f.file, 'print(2)'), /版本已变化/],
  ]) {
    const f = fixture(t);
    change(f);
    await assert.rejects(debugRecord(f.record, { ...f.host, review: () => assert.fail('应在审阅前拦截') }), message);
  }
  assert.equal(run.mock.callCount(), 0);
});

test('AI 版本每次完整审阅，取消、确认期间替换文件或更换题目均不启动', async t => {
  const { record, file, host, source } = fixture(t);
  const run = t.mock.method(judge, 'runCommand', () => assert.fail());
  host.review = t.mock.fn(actual => { assert.equal(actual.sourceCode, source); return false; });
  for (let i = 0; i < 2; i++) assert.match(await debugRecord(record, host), /取消/);
  assert.equal(host.review.mock.callCount(), 2);
  host.review = () => { fs.renameSync(file, file + '.old'); fs.writeFileSync(file, source); return true; };
  await assert.rejects(debugRecord(record, host), /文件已变化/);
  host.review = () => { host.live = () => false; return true; };
  await assert.rejects(debugRecord(record, host), /切换/);
  assert.equal(run.mock.callCount(), 0);
});

test('附加被拒、抛错、输出超限、进程超时或过早退出，回收任务和监听器', async t => {
  let result, temp, signal;
  runner(t, opts => {
    ({ cwd: temp, signal } = opts);
    return result || delay(5000, undefined, { signal });
  });
  for (const [row, message] of [[null, /启动/], [false, /启动/], [{ code: 1 }, /进程/],
    [{ timeOut: true }, /10 分钟/], [{ outputExceeded: true }, /输出/]]) {
    const { record, host } = fixture(t);
    result = row;
    host.debug.startDebugging = () => { if (row === false) throw Error('fixture'); return false; };
    await assert.rejects(debugRecord(record, host), message);
    assert.ok(signal.aborted && !fs.existsSync(temp));
    assert.deepEqual(host.debug.events.eventNames(), []);
  }
});

test('C/C++ 附加收到会话事件后仍等待对应适配器配置断点完成', async () => {
  const debug = adapter();
  let factory, released, ready;
  debug.registerDebugAdapterTrackerFactory = (_, value) => {
    factory = value;
    return { dispose: () => { released = true; } };
  };
  const pending = attach(debug, { type: 'cppdbg' }, new AbortController().signal, () => {}).then(cleanup => {
    ready = true;
    return cleanup;
  });
  assert.equal(factory.createDebugAdapterTracker({ type: 'cppdbg', configuration: {} }), undefined);
  const tracker = factory.createDebugAdapterTracker(debug.session);
  tracker.onDidSendMessage({ type: 'response', command: 'setBreakpoints', success: true });
  await delay(0);
  assert.ok(!ready);
  tracker.onDidSendMessage({ type: 'response', command: 'configurationDone', success: true });
  const cleanup = await pending;
  await cleanup();
  assert.ok(ready && released);
  assert.deepEqual(debug.stopped, ['match']);
});

test('启动取消后只停止迟到的本会话，其他调试器同名会话不受影响', async () => {
  const debug = adapter();
  const controller = new AbortController();
  const { promise, resolve } = Promise.withResolvers();
  let config;
  debug.startDebugging = (_, value) => { config = value; return promise; };
  const pending = attach(debug, { type: 'debugpy' }, controller.signal, () => assert.fail());
  controller.abort();
  await assert.rejects(pending, /取消/);
  debug.events.emit('start', { id: 'other', type: 'debugpy', configuration: { name: config.name } });
  debug.events.emit('start', { id: 'late', type: 'debugpy', configuration: config });
  resolve(true);
  await promise;
  assert.deepEqual(debug.stopped, ['late']);
  assert.deepEqual(debug.events.eventNames(), []);
});

test('会话退出、切题、切库和停用在断点中收回进程与临时目录', async t => {
  let temp, running;
  runner(t, ({ cwd, signal }) => {
    temp = cwd;
    running = signal;
    return delay(5000, undefined, { signal });
  });
  for (const action of ['退出', '切题', '切库', '停用']) {
    const { host, record } = fixture(t);
    const tasks = new TaskScope();
    const started = Promise.withResolvers();
    host.progress = msg => { if (msg.startsWith('调试中')) started.resolve(); };
    const task = tasks.run('stress', () => debugRecord(record, { ...host, signal: taskSignal() }));
    await started.promise;
    assert.ok(fs.existsSync(temp));
    if (action === '退出') host.debug.events.emit('end', host.debug.session);
    if (action === '切题') tasks.changeTarget();
    if (action === '切库') tasks.cancel('stress');
    if (action === '停用') {
      await tasks.dispose();
      assert.ok(!fs.existsSync(temp));
    }
    await task;
    assert.ok(running.aborted && !fs.existsSync(temp));
    assert.deepEqual(host.debug.events.eventNames(), []);
    assert.deepEqual(host.debug.stopped, action === '退出' ? [] : ['match']);
  }
});
