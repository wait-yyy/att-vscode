'use strict';

const { randomUUID } = require('node:crypto');
const { CodeStorage } = require('../infrastructure/storage/code-library');
const { categories, check, entry, label, labels, source, stats, summary, validate, emptyLibrary, languages } = require('../core/code-library');
const { search } = require('../core/snippet-search');
const { templates } = require('../core/builtin-templates');

class CodeLibrary {
  constructor(root, resources, active = () => true) {
    this.storage = new CodeStorage(root, resources);
    this.active = active;
    this.cache = new Map();
  }

  dispose() {
    this.closed = true;
    this.view = null;
    this.cache.clear();
  }

  guard() {
    check(!this.closed && this.active(), '存储目录已变更或窗口已关闭，请重载窗口。');
  }

  version() {
    this.guard();
    return this.storage.version();
  }

  snapshot() {
    this.guard();
    if (this.view && this.storage.version() === this.view.version) return this.view;
    this.builtins ??= [...templates(), ...this.storage.catalog()].map(row => entry(row, row.id, true));
    const { data, version } = this.storage.read(emptyLibrary());
    return this.view = this.prepare(data, version);
  }

  prepare(data, version) {
    const { items, invalid } = validate(data, this.builtins);
    const rows = [];
    for (const item of items.values()) {
      try { rows.push(summary(item, data)); }
      catch { rows.push(summary(item, { ...data, stats: {} })); }
    }
    const tags = [...new Set(rows.flatMap(row => row.tags))];
    return { data, version, items, rows, invalid, tags };
  }

  list(filters = {}) {
    const { version, rows, invalid, data, tags } = this.snapshot();
    return { version, invalid, categories: [...categories, ...data.categories], custom: data.categories,
      tags, rows: search(rows, filters) };
  }

  get(id) {
    return this.readItem(this.snapshot(), id);
  }

  readItem({ items, data }, id) {
    const item = items.get(id);
    check(item, '条目已移除，请刷新');
    if (!item.code && !this.cache.has(id)) this.cache.set(id, source(this.storage.code(item)));
    return { ...item, code: item.code ?? this.cache.get(id), isDefault: data.defaults[item.language] === id,
      ...this.safeStats(id) };
  }

  safeStats(id) {
    try { return stats(this.view.data.stats[id]); } catch { return stats(); }
  }

  // 写入版本来自表单打开/确认之前。只有仓储提交成功，才替换内存快照。
  change(version, operation) {
    const before = this.snapshot();
    check(before.version === version, '代码库已更新，请刷新并核对修改。');
    check(!before.invalid, '存在损坏条目，已进入只读模式。请备份并修复 code-library/index.json。');
    const data = structuredClone(before.data);
    const result = operation(data, before.items);
    const next = this.prepare(data);
    check(!next.invalid, '分类、默认模板或条目不一致，未保存。');
    next.version = this.storage.write(data);
    this.view = next;
    return result;
  }

  save(input, version, id) {
    return this.change(version, (data, items) => {
      const previous = items.get(id);
      if (id !== undefined) check(previous && !previous.builtin, '内置条目只读或条目已移除');
      const stamp = new Date().toISOString();
      const item = entry({ ...previous, ...input, created: previous?.created || stamp, updated: stamp }, id ?? randomUUID());
      if (previous) {
        if (previous.language !== item.language || previous.kind !== item.kind) this.clearDefault(data, previous);
        data.items[data.items.findIndex(row => row.id === id)] = item;
      } else data.items.push(item);
      return item.id;
    });
  }

  copy(id, version) {
    const item = this.get(id);
    return this.save({ ...item, name: item.name.slice(0, 95) + ' 副本' }, version);
  }

  clearDefault(data, item) {
    if (data.defaults[item.language] === item.id) delete data.defaults[item.language];
  }

  remove(ids, version) {
    this.change(version, (data, items) => {
      for (const id of ids) {
        const item = items.get(id);
        check(item && !item.builtin, '不能删除内置条目');
        this.clearDefault(data, item);
        delete data.stats[id];
      }
      data.items = data.items.filter(row => !ids.includes(row.id));
    });
  }

  setDefault(id, version) {
    this.change(version, (data, items) => {
      const item = items.get(id);
      check(item?.kind === 'template', '请选择完整模板');
      data.defaults[item.language] = id;
    });
  }

  reset(language, version = this.snapshot().version) {
    const { data, version: current } = this.snapshot();
    check(current === version, '代码库已更新，请重试');
    if (language ? !data.defaults[language] : !Object.keys(data.defaults).length) return;
    this.change(version, data => {
      if (language) {
        check(languages.includes(language));
        delete data.defaults[language];
      } else data.defaults = {};
    });
  }

  selected(language) {
    const id = this.snapshot().data.defaults[language];
    if (!id) return null;
    const item = this.get(id);
    check(item.kind === 'template' && item.language === language, '默认模板已损坏');
    return item;
  }

  favorite(id, version) {
    this.change(version, (data, items) => {
      check(items.has(id));
      const value = stats(data.stats[id]);
      data.stats[id] = { ...value, favorite: !value.favorite };
    });
  }

  used(id, limit = 50) {
    this.change(this.snapshot().version, (data, items) => {
      check(items.has(id));
      const value = stats(data.stats[id]);
      data.stats[id] = { ...value, uses: value.uses + 1, lastUsed: new Date().toISOString() };
      const recent = Object.values(data.stats).filter(v => v.lastUsed).sort((a, b) => b.lastUsed.localeCompare(a.lastUsed));
      for (const row of recent.slice(limit)) row.lastUsed = '';
    });
  }

  clearRecent(version) {
    this.change(version, data => {
      for (const state of Object.values(data.stats)) state.lastUsed = '';
    });
  }

  category(from, to, version) {
    this.change(version, data => {
      if (from) check(data.categories.includes(from), '只能修改个人分类');
      if (to) {
        to = label(to);
        check(![...categories, ...data.categories].includes(to), '分类已存在');
        data.categories.push(to);
      }
      if (!from) return;
      data.categories = data.categories.filter(name => name !== from);
      for (const row of data.items) {
        if (row.category === from) {
          row.category = to || '其他';
          row.updated = new Date().toISOString();
        }
      }
    });
  }

  batch(ids, patch, version) {
    this.change(version, data => {
      const rows = data.items.filter(row => ids.includes(row.id));
      check(rows.length && rows.length === ids.length, '批量修改仅支持个人条目');
      for (const row of rows) {
        if (patch.tags) row.tags = labels(patch.tags);
        if (patch.category) row.category = label(patch.category);
        row.updated = new Date().toISOString();
      }
    });
  }
}

module.exports = { CodeLibrary };
