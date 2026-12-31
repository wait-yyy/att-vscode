'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');

// 调用链只携带 AbortSignal，各窗口独立拥有控制器。
const signals = new AsyncLocalStorage();
const taskSignal = () => signals.getStore();
const withSignal = (signal, operation) => signals.run(signal, operation);

module.exports = { taskSignal, withSignal };
