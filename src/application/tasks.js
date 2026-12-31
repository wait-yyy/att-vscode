'use strict';

const { taskSignal, withSignal } = require('../infrastructure/operation');

class TaskScope {
  constructor() {
    this.running = new Map();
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

  changeTarget() {
    this.generation++;
    this.cancel('ai');
    this.cancel('compile');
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
      return await withSignal(controller.signal, operation);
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
  }
}

module.exports = { TaskScope, taskSignal };
