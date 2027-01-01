'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { checkedLibraryPath, replaceFile, withLibraryLock } = require('./files');

// 每个任务只占一个不可覆盖的条目。文件名只含题目摘要、时间和任务 UUID。
const pattern = /^([a-f0-9]{64})-(\d{13})-([a-f0-9-]{36})\.json$/;
const digest = text => createHash('sha256').update(text).digest('hex');
const MiB = 1024 * 1024;
const maxRecord = 40 * MiB; // 三份 2 MiB 文本经 JSON 控制字符转义的最坏情况。
const perTarget = 20;

function directory(root) {
  return checkedLibraryPath(root, path.join(root, 'counterexamples'));
}

function entries(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap(name => {
    const match = pattern.exec(name);
    if (!match) return [];
    const [, key, time, id] = match;
    return [{ file: path.join(dir, name), key, time: Number(time), id }];
  }).sort((a, b) => b.time - a.time);
}

function readEntry(entry) {
  const stat = fs.lstatSync(entry.file);
  if (!stat.isFile() || stat.size > maxRecord) throw new Error('记录文件异常');
  const { checksum, record } = JSON.parse(fs.readFileSync(entry.file, 'utf8'));
  if (record?.schema !== 1 || record.scope !== entry.key || record.id !== entry.id ||
      record.savedAt !== entry.time || digest(JSON.stringify(record)) !== checksum) {
    throw new Error('记录校验失败');
  }
  return record;
}

function loadHistory(root, key, validate) {
  const records = [];
  let damaged = 0;
  let bytes = 0;
  for (const entry of entries(directory(root))) {
    if (entry.key !== key) continue;
    try {
      if (records.length >= perTarget || bytes >= 64 * MiB) break;
      const record = readEntry(entry);
      validate(record);
      records.push(record);
      bytes += fs.lstatSync(entry.file).size;
    } catch { damaged++; }
  }
  return { records, damaged };
}

function saveRecord(root, record) {
  const name = record.scope + '-' + record.savedAt + '-' + record.id + '.json';
  if (!pattern.test(name)) throw new Error('反例标识异常');
  const content = JSON.stringify({ checksum: digest(JSON.stringify(record)), record });
  if (Buffer.byteLength(content) > maxRecord) throw new Error('记录超限');
  return withLibraryLock(root, () => {
    const dir = directory(root);
    const file = checkedLibraryPath(root, path.join(dir, name));
    const previous = entries(dir);
    if (previous.some(row => row.id === record.id)) throw new Error('重复的任务标识');
    // 缩减及其复现不能在滚动回收时挤掉原件或刚选中的来源。容量不足时保留磁盘原件。
    if (record.originalId) {
      const keep = row => row.key === record.scope && [record.originalId, record.parentId].includes(row.id);
      previous.sort((a, b) => Number(keep(b)) - Number(keep(a)));
      const bytes = previous.filter(keep).reduce((sum, row) => sum + fs.lstatSync(row.file).size, 0);
      if (bytes + Buffer.byteLength(content) > 64 * MiB) throw new Error('反例与原件合计超限');
    }
    replaceFile(file, content);
    // 先持久化再回收。仅删除自身写出的有效记录，损坏文件留给用户恢复。
    let count = 1, local = 1, total = Buffer.byteLength(content), size = total;
    let cleanupFailed = false;
    for (const entry of previous) {
      try {
        const stat = fs.lstatSync(entry.file);
        if (!stat.isFile()) continue;
        const same = entry.key === record.scope;
        if (count >= 200 || total + stat.size > 128 * MiB ||
            (same && (local >= perTarget || size + stat.size > 64 * MiB))) {
          readEntry(entry);
          fs.unlinkSync(entry.file);
          continue;
        }
        count++;
        total += stat.size;
        if (same) { local++; size += stat.size; }
      } catch { cleanupFailed = true; }
    }
    return { cleanupFailed };
  });
}

module.exports = { saveRecord, loadHistory };
