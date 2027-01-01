'use strict';

const { taskSignal, withSignal } = require('../infrastructure/operation');

class TaskScope {
  constructor() {
    this.running = new Map();
    this.cleanups = new Set();
    this.timers = new Set();
    this.generation = 0;
    this.closed = false;
  }

  // 允许后台补全绑定题号而不绑定当前编辑器。
  capture(targetBound = true) {
    const generation = this.generation;
    const signal = taskSignal();
    return () => !this.closed && !signal?.aborted && (!targetBound || generation === this.generation);
  }

  // 一个窗口同时只有一轮本地评测。切题只影响展示，编辑原题才作废该轮记账。
  captureTestRun(key) {
    const active = this.capture(false);
    const run = { key };
    this.testRun = run;
    return () => active() && this.testRun === run;
  }

  invalidateTests(key) {
    if (this.testRun?.key === key) this.testRun = undefined;
  }

  changeTarget() {
    this.generation++;
    this.cancel('ai');
    this.cancel('chat');
    this.cancel('diffDebug');
    this.cancel('compile');
    this.cancel('stress');
    this.cancel('stressAi');
    this.cancel('stressAnalysis');
    this.cancel('kouhu');
  }

  cancel(key) {
    this.running.get(key)?.abort();
  }

  /** 同名任务只保留最后一个。提交与本地全测独立完成，进度始终归发起题目。 */
  async run(key, operation) {
    if (this.closed) return;
    key ??= Symbol();
    this.cancel(key);
    const controller = new AbortController();
    this.running.set(key, controller);
    try {
      return await withSignal(controller.signal, operation, this.cleanups);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (this.running.get(key) === controller) this.running.delete(key);
    }
  }

  defer(callback, ms) {
    if (this.closed) return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.closed) callback();
    }, ms);
    this.timers.add(timer);
  }

  dispose() {
    this.closed = true;
    for (const task of this.running.values()) task.abort();
    this.running.clear();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    // 只等进程关闭和目录清理，不阻塞在面板交互、登录或网络返回上。
    return Promise.allSettled(this.cleanups).then(() => undefined);
  }
}

module.exports = { TaskScope, taskSignal };
