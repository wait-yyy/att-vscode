'use strict';

const path = require('node:path');
const { readJson, writeJson, withLibraryLock, checkedLibraryPath } = require('./files');
const HISTORY_KEY = 'att.kouhu.history';
const MAX_HISTORY = 20;

class KouhuHistory {
  constructor(root, legacy) {
    this.root = root;
    this.legacy = legacy;
  }

  get historyFile() {
    const root = this.root;
    return checkedLibraryPath(root, path.join(root, 'kouhu-history.json'));
  }

  get history() {
    const file = this.historyFile;
    const saved = readJson(file, undefined);
    if (saved !== undefined) {
      if (!Array.isArray(saved) || saved.some((item) => !item || typeof item !== 'object')) {
        throw new Error('口胡历史格式异常，已保留原文件，请备份后修复 ' + file);
      }
      return saved;
    }
    const previous = this.legacy.get(HISTORY_KEY, []);
    if (!Array.isArray(previous) || !previous.length) return [];
    return withLibraryLock(this.root, () => {
      if (readJson(file, undefined) !== undefined) return this.history;
      const initial = previous.slice(0, MAX_HISTORY);
      writeJson(file, initial);
      return initial;
    });
  }

  async update(change) {
    const list = withLibraryLock(this.root, () => {
      const next = change(this.history).slice(0, MAX_HISTORY);
      writeJson(this.historyFile, next);
      return next;
    });
    await this.legacy.update(HISTORY_KEY, undefined);
    return list;
  }
}

module.exports = { KouhuHistory };
