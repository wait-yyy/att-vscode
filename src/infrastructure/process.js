'use strict';

const { spawn } = require('node:child_process');
const { taskSignal } = require('./operation');

function execute(cmd, args, opts, cappedOutput) {
  const cancellation = opts.signal || taskSignal();
  return new Promise((resolve, reject) => {
    cancellation?.throwIfAborted();
    // detached + 独立进程组：超时时能连同用户代码 fork 的子进程一起清理，避免残留僵尸进程。
    const proc = spawn(cmd, args, {
      cwd: opts.cwd,
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    const cancel = () => killProcessTree(proc);
    cancellation?.addEventListener('abort', cancel, { once: true });
    const stdout = cappedOutput();
    const stderr = cappedOutput();
    let timedOut = false;
    const startTime = Date.now();
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(proc);
    }, opts.timeout);
    proc.stdout.on('data', (chunk) => stdout.append(chunk));
    proc.stderr.on('data', (chunk) => stderr.append(chunk));
    proc.stdin.on('error', (err) => {
      if (err.code !== 'EPIPE' && err.code !== 'ERR_STREAM_DESTROYED') stderr.append(err.message);
    });
    proc.on('error', (err) => {
      stderr.append(err.code === 'ENOENT' ? `找不到命令 ${cmd}，请检查 PATH，安装工具链后重启 VS Code。` : err.message);
    });
    proc.on('close', (code, signal) => {
      clearTimeout(timer);
      cancellation?.removeEventListener('abort', cancel);
      if (cancellation?.aborted) return reject(cancellation.reason);
      // 命中 ulimit -t 时进程收到 SIGXCPU，对判题而言同样属于超时。
      const cpuExceeded = signal === 'SIGXCPU';
      resolve({
        code: code ?? -1,
        signal,
        stdout: stdout.text(),
        stderr: stderr.text(),
        time: Date.now() - startTime,
        timeOut: timedOut || cpuExceeded,
        truncated: stdout.truncated || stderr.truncated,
        outputExceeded: stdout.truncated,
      });
    });
    proc.stdin.end(opts.input);
  });
}

// 结束进程及其整个子进程树：Windows 用 taskkill /T，POSIX 用负 PID 杀进程组。
function killProcessTree(proc) {
  if (!proc.pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {
        proc.kill();
      });
    } else {
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch {
        proc.kill('SIGKILL');
      }
    }
  } catch {
    proc.kill();
  }
}

module.exports = { execute };
