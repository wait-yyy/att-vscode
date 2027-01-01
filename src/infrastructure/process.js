'use strict';

const { spawn } = require('node:child_process');

// 只取工具链需要的变量。编译器、解释器和用户程序都不继承扩展宿主的完整环境。
function judgeEnvironment(cwd, source = process.env) {
  const env = Object.create(null);
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ']) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  for (const key of ['TEMP', 'TMP', 'TMPDIR']) {
    if (cwd || source[key]) env[key] = cwd || source[key];
  }
  return env;
}

function execute(cmd, args, opts, cappedOutput) {
  const cancellation = opts.signal;
  return new Promise((resolve, reject) => {
    cancellation?.throwIfAborted();
    // detached + 独立进程组：超时时能连同用户代码 fork 的子进程一起清理，避免残留僵尸进程。
    const commandArgs = opts.runner ? [cmd, String(opts.jobMemoryMB || 0), ...args] : args;
    const proc = spawn(opts.runner || cmd, commandArgs, {
      cwd: opts.cwd,
      env: judgeEnvironment(opts.cwd),
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    let stopping = false;
    const cancel = () => {
      if (stopping) return;
      stopping = true;
      killProcessTree(proc);
    };
    cancellation?.addEventListener('abort', cancel, { once: true });
    const stdout = cappedOutput();
    const stderr = cappedOutput();
    let timedOut = false;
    const startTime = Date.now();
    const timer = setTimeout(() => {
      if (!stopping) timedOut = true;
      cancel();
    }, opts.timeout);
    function collect(stream, chunk) {
      if (stopping) return;
      opts.onBytes?.(chunk.length);
      stream.append(chunk);
      if (stream.truncated && (stream === stdout || opts.strictOutput)) cancel();
    }
    proc.stdout.on('data', chunk => collect(stdout, chunk));
    proc.stderr.on('data', chunk => collect(stderr, chunk));
    proc.stdin.on('error', (err) => {
      if (err.code !== 'EPIPE' && err.code !== 'ERR_STREAM_DESTROYED') stderr.append(err.message);
    });
    proc.on('error', (err) => {
      stderr.append(err.code === 'ENOENT' ? `找不到命令 ${cmd}，请检查 PATH，安装工具链后重启 VS Code。` : err.message);
    });
    // 后台子进程可能仍持有管道。不能等 close 才回收进程组。
    if (process.platform !== 'win32') proc.once('exit', () => killProcessTree(proc));
    proc.on('close', (code, signal) => {
      clearTimeout(timer);
      cancellation?.removeEventListener('abort', cancel);
      if (cancellation?.aborted) return reject(cancellation.reason);
      // 命中 ulimit -t 时进程收到 SIGXCPU，对判题而言同样属于超时。
      const cpuExceeded = signal === 'SIGXCPU';
      resolve({
        code: code ?? -1,
        signal,
        retainedBytes: stdout.byteLength + stderr.byteLength,
        stdout: stdout.text(),
        // 保留 stdout 的原始 UTF-8 校验结果。普通判题的 legacy 路径会关闭
        // strictOutput 以保留旧的截断/错误优先级，但不能因此丢失非法字节标记。
        ...(!stdout.truncated && stdout.encodingError()),
        stderr: stderr.text(),
        time: Date.now() - startTime,
        timeOut: timedOut || cpuExceeded,
        truncated: stdout.truncated || stderr.truncated,
        outputExceeded: stdout.truncated || (!!opts.strictOutput && stderr.truncated),
      });
    });
    proc.stdin.end(opts.input);
  });
}

// Windows 启动器退出时内核关闭 Job。POSIX 对独立进程组发信号，包含已退出组长留下的后代。
function killProcessTree(proc) {
  if (!proc.pid) return;
  if (process.platform !== 'win32') {
    try { process.kill(-proc.pid, 'SIGKILL'); return; }
    catch { /* 组长已退出且没有剩余成员，或进程组不可用 */ }
  }
  if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
}

module.exports = { execute, judgeEnvironment };
