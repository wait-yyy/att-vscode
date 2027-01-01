'use strict';

const { randomUUID } = require('node:crypto');
const judge = require('../core/judge');
const { CandidateError } = require('../core/test-candidates');
const { samePath } = require('../core/library');
const { preparePrograms, checkPrograms } = require('./verification');
const { usableInput, scopeFor } = require('./counterexamples');
const target = require('../infrastructure/debug-target');

const fail = message => { throw new CandidateError(message); };
const startupMs = 30000;
const sessionMs = 10 * 60 * 1000;

// startDebugging 返回 true 并不意味着调试器已附加。只认本次随机标识和会话 ID。
async function attach(debug, config, signal, onEnd) {
  const id = randomUUID();
  const matches = session => session.type === config.type && session.configuration.attCounterexample === id;
  let current, closed, started, resolveStart, resolveCancel, configured;
  const ready = new Promise(resolve => { resolveStart = resolve; });
  const cancelled = new Promise(resolve => { resolveCancel = resolve; });
  const cancel = () => resolveCancel(false);
  // cppdbg 的会话开始通知可能早于 setBreakpoints。等 DAP 确认配置后再恢复主线程。
  // Python 引导程序另外通过 debugpy.wait_for_client 等待配置完成。
  const bound = new Promise(resolve => { configured = resolve; });
  const tracker = config.type === 'cppdbg' && debug.registerDebugAdapterTrackerFactory(config.type, {
    createDebugAdapterTracker(session) {
      if (!matches(session)) return;
      return { onDidSendMessage(message) {
        if (message.type === 'response' && message.command === 'configurationDone') configured(message.success);
      } };
    },
  });
  const stop = async session => {
    let timer;
    try {
      await Promise.race([debug.stopDebugging(session), new Promise(resolve => { timer = setTimeout(resolve, 4000); })]);
    } catch { /* 适配器可能已随进程退出 */ }
    finally { clearTimeout(timer); }
  };
  const start = debug.onDidStartDebugSession(session => {
    if (!matches(session) || current) return;
    current = session;
    if (closed || signal.aborted) void stop(session);
    else resolveStart(true);
  });
  const end = debug.onDidTerminateDebugSession(session => {
    if (current?.id !== session.id) return;
    current = null;
    cancel();
    onEnd();
  });
  const release = () => {
    closed = true;
    if (tracker) tracker.dispose();
    end.dispose();
    signal.removeEventListener('abort', cancel);
    // 启动对话框无法由 API 取消。迟到的会话只能停止自身，子进程已由任务独立回收。
    if (started && !current && signal.aborted) {
      const timer = setTimeout(() => start.dispose(), startupMs);
      timer.unref?.();
      const dispose = () => { clearTimeout(timer); start.dispose(); };
      started.then(dispose, dispose);
    } else start.dispose();
    if (current) return stop(current);
  };
  try {
    signal.throwIfAborted();
    signal.addEventListener('abort', cancel, { once: true });
    started = Promise.resolve(debug.startDebugging(undefined, {
      ...config, name: 'ATT · 反例调试', attCounterexample: id,
    }, { suppressSaveBeforeStart: true }));
    const accepted = await Promise.race([started, cancelled]);
    if (!accepted || !await Promise.race([ready, cancelled])) fail('调试器未能启动或已取消，请检查调试扩展。');
    if (tracker && !await Promise.race([bound, cancelled])) fail('GDB 未能完成断点配置，已停止调试。');
    signal.throwIfAborted();
    return release;
  } catch (error) {
    await release();
    if (error instanceof CandidateError) throw error;
    fail('VS Code 启动调试失败，请检查调试扩展及工具链。');
  }
}

async function launch({ debug, signal, progress, check, run }, cwd, spec, input) {
  const control = new AbortController();
  const abort = () => control.abort(signal.reason);
  const timer = setTimeout(() => control.abort(new CandidateError('等待调试器附加超时，请检查调试扩展。')), startupMs);
  let release, ended, running, result, connecting;
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    progress('正在等待 VS Code 调试器附加…');
    const work = run(spec.command, spec.args, {
      cwd, signal: control.signal, input, timeout: sessionMs, strictOutput: true,
    });
    result = work.then(row => {
      if (row.outputExceeded) fail('调试输出超过限制（每路 2 MiB），已终止。');
      if (row.timeOut) fail('调试超过 10 分钟，已终止。');
      if (!running) fail('待测进程未能进入调试，请检查解释器、调试扩展或 GDB。');
      if (row.code !== 0) fail('待测进程已退出，退出码 ' + row.code + '。');
      return '调试已结束。';
    });
    const connect = async () => {
      const address = await target.endpoint(cwd, control.signal);
      control.signal.throwIfAborted();
      release = await attach(debug, spec.config(address), control.signal, () => {
        ended = true;
        control.abort();
      });
      await check();
      control.signal.throwIfAborted();
      clearTimeout(timer);
      running = true;
      progress('调试中，可在待测源码上设置断点。使用调试工具栏断开或在此终止。');
      await target.resume(cwd);
      return result;
    };
    connecting = connect();
    return await Promise.race([result, connecting]);
  } catch (error) {
    if (ended) return running ? '调试会话已结束。' : '调试器在运行前已断开。';
    throw control.signal.reason instanceof CandidateError ? control.signal.reason : error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    control.abort();
    // 进程提前退出也要等握手和最后一次文件核对收尾，再删除工作目录。
    await Promise.allSettled([result, connecting]);
    await release?.();
  }
}

async function debugRecord(record, host) {
  const { file, language, version } = record.programs.actual;
  const { signal, review, readSource, adapter, progress } = host;
  const validate = () => {
    signal.throwIfAborted();
    if (!host.trusted()) fail('仅可在受信任的工作区调试。');
    if (!host.live()) fail('题目或题库已切换，请重新选择反例。');
    if (!host.current() || !samePath(file, host.current())) fail('请先打开记录中的待测源码，再从反例历史启动调试。');
    if (scopeFor(host.owner(file), file) !== record.scope) fail('题目来源已变化，请刷新反例历史。');
    if (host.dirty(file)) fail('待测源码有未保存的改动，请保存后重新审阅。');
  };
  validate();
  if (!usableInput(record) || Buffer.from(record.input).toString() !== record.input) fail('记录没有完整有效的 UTF-8 输入。');
  if (judge.detectLanguage(file) !== language) fail('待测源码语言与记录不符。');
  const python = language === 'python';
  if (!python && !['cpp', 'c'].includes(language)) fail('尚不支持该语言的反例调试。');
  if (!python && process.platform !== 'win32') fail('C/C++ 反例调试目前仅支持 Windows 上的 MinGW GDB。');
  const extension = adapter(python ? 'ms-python.debugpy' : 'ms-vscode.cpptools');
  if (!extension) fail(python ? '未找到 Python Debugger，请安装或启用 Microsoft 的 Python 和 Python Debugger 扩展。' :
    '请安装或启用 Microsoft C/C++ 调试扩展。');

  const read = async path => {
    try {
      const source = await readSource(path);
      if (source.replace(/^\uFEFF/, '') !== await target.readDisk(path)) fail('编辑器与磁盘源码不一致，请保存或重新打开。');
      return source;
    } catch (error) {
      if (error instanceof CandidateError) throw error;
      fail('待测源码不可读，请检查文件和 UTF-8 编码。');
    }
  };
  let programs;
  try { programs = await preparePrograms(read, file); }
  catch (error) {
    if (error instanceof CandidateError) throw error;
    fail('待测源码不存在、不可读或超过 2 MiB。');
  }
  const { actual } = programs;
  validate();
  if (actual.version !== version) fail('待测源码版本已变化，请先用原始输入重跑，选择新记录再调试。');
  if (!await review(actual)) return '已取消调试，可复制输入或原始输入重跑。';
  const check = async () => {
    validate();
    try { await checkPrograms(read, file, programs); }
    catch { fail('源码版本或文件已变化，请重新核对。'); }
    validate();
  };
  await check();
  return target.withDebugDirectory(async cwd => {
    let spec;
    if (python) {
      try { spec = await target.preparePython(cwd, actual, extension.extensionPath); }
      catch { fail('无法准备调试，请检查 Python Debugger 安装和临时目录权限。'); }
    } else {
      progress('正在编译带调试符号的待测程序…');
      const { cppStandard, cStandard, stackSizeMb } = host.settings();
      const options = judge.buildCompileOptions(language, { cppStandard, cStandard, stackSizeMb });
      spec = await target.prepareNative(cwd, actual, options, async (cmd, args) => {
        await check();
        const row = await judge.runCommand(cmd, args, { cwd, signal, timeout: 30000, strictOutput: true });
        if (row.timeOut) fail('调试编译超过 30 秒。');
        if (row.outputExceeded) fail('调试编译输出超过 2 MiB。');
        if (row.code !== 0) fail('调试编译失败，请检查源码、语言标准及 MinGW 工具链。');
      });
      if (!spec) fail('未找到 GCC 或 GDB，请检查 PATH 中的 MinGW 工具链。');
    }
    await check();
    return launch({ debug: host.debug, signal, progress, check, run: judge.runCommand }, cwd, spec, record.input);
  });
}

module.exports = { debugRecord, attach };
