'use strict';

const { taskSignal } = require('../operation');

// 重定向链只占一个名额，排队时间计入超时。
const MAX_ACTIVE = 8;
const queue = [];
let active = 0;

function acquire(signal) {
  return new Promise((resolve, reject) => {
    const enter = () => {
      signal.removeEventListener('abort', cancel);
      active++;
      resolve();
    };
    const cancel = () => {
      const index = queue.indexOf(enter);
      if (index >= 0) queue.splice(index, 1);
      reject(signal.reason);
    };
    if (active < MAX_ACTIVE) enter();
    else {
      queue.push(enter);
      signal.addEventListener('abort', cancel, { once: true });
    }
  });
}

function classify(error) {
  if (error.name === 'AbortError') return 'cancelled';
  if (error.code === 'REQUEST_TOO_LARGE') return 'limit';
  if (error.code === 'ETIMEDOUT') return 'timeout';
  if (/^E(CONN|AI_|NOTFOUND|PIPE|HOST|NET)/.test(error.code)) return 'transport';
  return 'protocol';
}

async function limited(options, operation) {
  const controller = new AbortController();
  const signal = controller.signal;
  const parents = new Set([options.signal, taskSignal()].filter(Boolean));
  const abort = () => controller.abort();
  const timeout = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 20000;
  const timer = setTimeout(() => controller.abort(Object.assign(new Error('请求超时'), { code: 'ETIMEDOUT' })), timeout);
  for (const parent of parents) {
    if (parent.aborted) abort();
    else parent.addEventListener('abort', abort, { once: true });
  }
  let acquired = false;
  try {
    signal.throwIfAborted();
    await acquire(signal);
    acquired = true;
    signal.throwIfAborted();
    const result = await operation(signal);
    signal.throwIfAborted();
    return result;
  } catch (cause) {
    const error = signal.aborted ? signal.reason : cause;
    error.kind = classify(error);
    // 不记录请求体、URL 查询、响应内容或身份头。
    options.log?.('HTTP ' + (options.method || 'GET') + ' ' + error.kind);
    throw error;
  } finally {
    clearTimeout(timer);
    for (const parent of parents) parent.removeEventListener('abort', abort);
    if (acquired) {
      active--;
      queue.shift()?.();
    }
  }
}

module.exports = { limited, MAX_ACTIVE };
