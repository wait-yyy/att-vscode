'use strict';

const fs = require('node:fs');
const path = require('node:path');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    const reason = error instanceof SyntaxError ? 'JSON 格式错误' : error.code || '读取失败';
    throw new Error(`无法读取 ${file}，已保留原文件。请先备份并修复：${reason}`);
  }
}

async function readText(file) {
  return fs.promises.readFile(file, 'utf8');
}

async function sourceIdentity(file) {
  const real = await fs.promises.realpath(file);
  const stat = await fs.promises.stat(real, { bigint: true });
  if (!stat.isFile() || stat.size > 2097152n) throw new Error('需要不超过 2 MiB 的普通文件');
  return { real, inode: stat.ino ? String(stat.dev) + '/' + String(stat.ino) : null };
}

async function readImport(file) {
  const text = await readText(file);
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('JSON 格式错误，请检查文件。');
  }
}

function ensureText(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' });
  return file;
}

function createText(file, content) {
  fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' });
}

function writeJson(file, value) {
  replaceFile(file, JSON.stringify(value, null, 2) + '\n');
}

function replaceFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmp, file);
  } catch (error) {
    if (error.code !== 'EEXIST') {
      try { fs.unlinkSync(tmp); } catch { /* 未写入临时文件 */ }
    }
    throw error;
  }
}

// VS Code 的各窗口有独立进程。锁仅覆盖同步的读-改-写，不跨网络、UI 或 await。
const heldLocks = new Set();
function withLibraryLock(root, operation) {
  const file = path.join(path.resolve(root), '.write.lock');
  if (heldLocks.has(file)) return operation();
  fs.mkdirSync(root, { recursive: true });
  let fd;
  const deadline = Date.now() + 400;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  while (fd === undefined) {
    try {
      fd = fs.openSync(file, 'wx');
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error(`题库正在写入，请稍后重试。若所有窗口已关闭仍有残留锁，请检查 ${file}`);
      Atomics.wait(pause, 0, 0, 10);
    }
  }
  heldLocks.add(file);
  try {
    fs.writeFileSync(fd, String(process.pid));
    return operation();
  } finally {
    heldLocks.delete(file);
    fs.closeSync(fd);
    fs.unlinkSync(file);
  }
}

function revision(file) {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
  return stat ? `${stat.ino}:${stat.size}:${stat.mtimeNs}` : '';
}

// 允许用户显式选用链接作为库根，库内部不能通过目录联接把写入重定向到其他位置。
function checkedLibraryPath(root, target) {
  const rel = path.relative(root, target);
  if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) {
    throw new Error(`路径不在题库内：${target}`);
  }
  let current = root;
  for (const segment of rel.split(path.sep)) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink()) throw new Error(`题库路径含符号链接或目录联接，已停止写入：${current}`);
  }
  return target;
}

module.exports = { readText, sourceIdentity, readImport, ensureText, createText, readJson, writeJson, replaceFile, withLibraryLock, revision, checkedLibraryPath };
