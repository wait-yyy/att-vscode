'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { checkedLibraryPath } = require('./files');

const namePattern = /^\d{13}-[a-f0-9-]{36}\.json$/;
const digest = text => createHash('sha256').update(text).digest('hex');

// 将备份绑定到实际目录。同一路径被另一份库替换、根联接改向时同样失效。
function libraryId(root) {
  const stat = fs.statSync(root, { bigint: true, throwIfNoEntry: false });
  if (!stat) return null;
  return digest(JSON.stringify([fs.realpathSync.native(root), String(stat.dev), String(stat.ino)]));
}

function location(root, name = '') {
  if (name && !namePattern.test(name)) throw new Error('备份文件名无效。');
  return checkedLibraryPath(root, path.join(root, 'backups', 'calibration', name));
}

function listBackups(root) {
  try {
    return fs.readdirSync(location(root), { withFileTypes: true })
      .filter(file => file.isFile() && namePattern.test(file.name))
      .map(file => file.name).sort().reverse();
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function readBackup(root, name) {
  const { data, checksum } = JSON.parse(fs.readFileSync(location(root, name), 'utf8'));
  if (data?.schema !== 1 || data.name !== name || digest(JSON.stringify(data)) !== checksum) {
    throw new Error('备份校验失败。');
  }
  if (data.library !== libraryId(root)) throw new Error('备份不属于当前题库。');
  return { data, checksum };
}

function createBackup(root, library, before, after, changes) {
  const name = `${Date.now()}-${randomUUID()}.json`;
  const data = { schema: 1, name, library, before, afterHash: digest(after), changes };
  const checksum = digest(JSON.stringify(data));
  fs.mkdirSync(location(root), { recursive: true });
  const file = location(root, name);
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify({ data, checksum }));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (readBackup(root, name).checksum !== checksum) throw new Error('备份回读不一致。');
  return name;
}

module.exports = { digest, libraryId, listBackups, createBackup, readBackup };
