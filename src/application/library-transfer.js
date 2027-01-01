'use strict';

const { randomUUID } = require('node:crypto');
const { readUtf8, replaceFile } = require('../infrastructure/storage/code-library');
const { check } = require('../core/code-library');
const { parseFiles, planImport, serialize } = require('../core/snippet-import');

function preview(lib, paths, options) {
  check(paths.length <= 200, '一次至多选择 200 个文件');
  const { data, version } = lib.snapshot();
  let remaining = 32 * 1024 * 1024;
  const files = paths.map(name => {
    const text = readUtf8(name, remaining);
    remaining -= Buffer.byteLength(text);
    return { name, text };
  });
  const parsed = parseFiles(files, options);
  return policy => {
    const { draft, counts } = planImport(data, parsed, policy, randomUUID);
    return { counts, commit() {
      lib.change(version, current => Object.assign(current, draft));
    } };
  };
}

function exportLibrary(lib, file, ids, raw, version) {
  const snap = lib.snapshot();
  check(snap.version === version, '代码库已更新，请重新选择');
  const all = !ids;
  const rows = (ids || snap.data.items.map(row => row.id)).map(id => lib.readItem(snap, id));
  check(rows.length || all, '没有可导出的内容');
  check(!raw || rows.length === 1, '源码导出仅支持单条');
  const text = raw ? rows[0].code : serialize(rows, all ? snap.data.categories : []);
  check(!lib.storage.isIndex(file), '不能覆盖代码库索引');
  replaceFile(file, text);
}

module.exports = { preview, exportLibrary };
