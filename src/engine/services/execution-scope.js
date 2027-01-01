'use strict';

// 编译失败和预算耗尽带上发生位置。外部取消保留原始 AbortSignal.reason。
class ProgramError extends Error {
  constructor(stage, verdict, message, role) {
    super(message);
    this.name = 'ProgramError';
    this.stage = stage;
    this.verdict = verdict;
    this.role = role;
  }
}

// 一个任务只同时进行一次准备或一轮执行，一轮内也只允许一个活动进程。
// 回调可能在等待下一份输入，取消和截止时间不能依赖回调主动返回。
async function withLimits({ stage, signals, timeoutMs, outputBytes }, use) {
  const controller = new AbortController();
  const { signal } = controller;
  const parents = new Set(signals.filter(Boolean));
  const abort = event => controller.abort(event.target.reason);
  for (const parent of parents) parent.throwIfAborted();
  for (const parent of parents) parent.addEventListener('abort', abort, { once: true });
  const label = stage === 'task' ? '整项任务' : '单轮';
  const timer = setTimeout(() => controller.abort(new ProgramError(stage, 'TLE', label + '超时')), timeoutMs);
  const stopped = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  let active;
  const scope = {
    signal,
    count(bytes) {
      outputBytes -= bytes;
      if (outputBytes < 0) controller.abort(new ProgramError(stage, 'OLE', label + '输出超限'));
    },
    exclusive(operation) {
      signal.throwIfAborted();
      if (active) throw new Error('请先等待上一个评测操作结束。');
      active = Promise.resolve().then(() => {
        signal.throwIfAborted();
        return operation();
      }).finally(() => { active = null; });
      return active;
    },
  };
  try {
    return await Promise.race([stopped, Promise.resolve().then(() => use(scope))]);
  } finally {
    clearTimeout(timer);
    for (const parent of parents) parent.removeEventListener('abort', abort);
    controller.abort();
    // 回调抛错、提前返回或根本没有 await 时也先收回当前子进程。
    if (active) await active.catch(() => {});
  }
}

module.exports = { withLimits, ProgramError };
