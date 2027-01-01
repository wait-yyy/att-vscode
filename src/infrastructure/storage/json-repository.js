'use strict';

const fs = require('node:fs');
const { checkedLibraryPath, readJson, writeJson, replaceFile, withLibraryLock, revision } = require('./files');

// 每个 Store 独立记录已读版本。写锁只覆盖同步回调，不在等待 UI 或网络时占用。
class JsonRepository {
  constructor(root, onReadError) {
    this.root = root;
    this.onReadError = onReadError;
    this.versions = new Map();
    this.errors = new Map();
    this.pending = null;
  }

  invalidate(file) {
    for (const map of [this.versions, this.errors]) {
      if (file) map.delete(file);
      else map.clear();
    }
  }

  changed() {
    const files = [];
    for (const [file, previous] of this.versions) {
      if (revision(file) !== previous) files.push(file);
    }
    return files;
  }

  read(file, fallback, validate) {
    if (this.pending?.has(file)) return this.pending.get(file);
    const stamp = revision(file);
    this.versions.set(file, stamp);
    try {
      const value = readJson(checkedLibraryPath(this.root, file), fallback);
      const valid = Array.isArray(fallback) ? Array.isArray(value) :
        value !== null && typeof value === 'object' && !Array.isArray(value);
      if (stamp && (!valid || (validate && !validate(value)))) {
        throw new Error('题库格式错误：' + file + '，请备份后修复，原文件已保留。');
      }
      this.errors.delete(file);
      return value;
    } catch (error) {
      this.errors.set(file, error);
      if (!this.onReadError) throw error;
      this.onReadError(error);
      return fallback;
    }
  }

  write(file, value) {
    if (this.pending) this.pending.set(file, value);
    else this.transaction(() => this.pending.set(file, value));
  }

  transaction(operation) {
    if (this.pending) return operation();
    return withLibraryLock(this.root, () => {
      this.pending = new Map();
      try {
        const result = operation();
        if (result?.then) throw new Error('题库事务不能包含异步操作');
        this.commit();
        return result;
      } finally {
        this.pending = null;
      }
    });
  }

  commit() {
    // 先检查全部版本。多文件操作才为已替换的文件保留原字节，供同步失败时恢复。
    for (const file of this.pending.keys()) {
      checkedLibraryPath(this.root, file);
      if (this.errors.has(file)) throw this.errors.get(file);
      if ((this.versions.get(file) ?? '') !== revision(file)) {
        throw new Error('题库已在另一个窗口更新。请刷新后重试，未覆盖其他窗口的数据。');
      }
    }
    const undo = [];
    try {
      for (const [file, value] of this.pending) {
        const original = this.pending.size > 1 && this.versions.get(file) ? fs.readFileSync(file) : null;
        writeJson(file, value);
        if (this.pending.size > 1) undo.push({ file, original });
        this.versions.set(file, revision(file));
      }
    } catch (error) {
      const failures = [];
      const unrestored = [];
      for (const { file, original } of undo.reverse()) {
        try {
          if (revision(file) !== this.versions.get(file)) throw new Error('恢复前文件已有新版本');
          if (original) replaceFile(file, original);
          else fs.unlinkSync(file);
        } catch (restore) {
          failures.push(restore);
          unrestored.push(file);
        }
      }
      this.invalidate();
      if (failures.length) {
        throw new AggregateError([error, ...failures], '索引恢复失败，请保留备份并检查 ' + unrestored.join('、'));
      }
      throw error;
    }
  }
}

module.exports = { JsonRepository };
