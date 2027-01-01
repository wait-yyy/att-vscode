'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

// 各窗口独立拥有控制器和本地资源的回收等待队列。
const signals = new AsyncLocalStorage();
const taskSignal = () => signals.getStore()?.signal;
const withSignal = (signal, operation, cleanups) => signals.run({ signal, cleanups }, operation);

function trackCleanup(promise) {
  const cleanups = signals.getStore()?.cleanups;
  if (cleanups) {
    cleanups.add(promise);
    const release = () => cleanups.delete(promise);
    promise.then(release, release);
  }
  return promise;
}

// 登录和浏览器检查共用截止时间。迟到的拒绝仍会被观察，但不能再次调用兜底函数。
function withTimeout(promise, ms, fallback) {
  const limit = Number(ms) > 0 ? Number(ms) : 1000;
  return new Promise((resolve, reject) => {
    let settled = false;
    function finish(value, failed = false) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (!failed) resolve(value);
        else resolve(typeof fallback === 'function' ? fallback() : fallback);
      } catch (error) {
        reject(error);
      }
    }
    const fail = () => finish(undefined, true);
    const timer = setTimeout(fail, limit);
    Promise.resolve(promise).then(finish, fail);
  });
}

module.exports = { taskSignal, withSignal, trackCleanup, withTimeout };
