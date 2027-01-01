'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { checkedLibraryPath } = require('./files');

// 同时检查 work 本身和下级目录，根目录允许用户显式指定为链接。
function workTree(root) {
  const work = path.resolve(root, 'work');
  function checked(file) {
    checkedLibraryPath(root, work);
    return checkedLibraryPath(work, file);
  }
  const exists = file => fs.existsSync(checked(file));
  const create = dir => fs.mkdirSync(checked(dir), { recursive: true });
  const occupied = dir => exists(dir) && fs.readdirSync(dir).length > 0;

  function createEmpty(dir) {
    fs.mkdirSync(path.dirname(checked(dir)), { recursive: true });
    fs.mkdirSync(checked(dir));
  }

  function removeEmpty(dir) {
    fs.rmdirSync(checked(dir));
  }

  function prune(dir) {
    if (!exists(dir)) return;
    for (const item of fs.readdirSync(checked(dir), { withFileTypes: true })) {
      if (item.isDirectory() && !item.isSymbolicLink()) prune(path.join(dir, item.name));
    }
    if (!occupied(dir)) fs.rmdirSync(checked(dir));
  }

  function cleanup(oldPath, newPath) {
    if (!oldPath || !newPath) return;
    const parent = path.resolve(path.dirname(newPath));
    let dir = path.resolve(path.dirname(oldPath));
    while (dir !== work && dir !== parent && dir.startsWith(work + path.sep)) {
      if (!exists(dir) || occupied(dir)) break;
      fs.rmdirSync(checked(dir));
      dir = path.dirname(dir);
    }
  }

  async function move(from, to, edit) {
    if (!from || !to || path.resolve(from) === path.resolve(to)) return;
    checked(from);
    if (exists(to)) throw new Error('目标路径已存在：' + to);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try {
      if (!await edit(from, to)) throw new Error('编辑器未移动目录');
    } catch (error) {
      // 等待宿主后重新检查路径，不能覆盖另一窗口刚建立的目录。
      if (!exists(from) || exists(to)) throw error;
      fs.renameSync(from, to);
    }
  }

  return { exists, create, createEmpty, removeEmpty, occupied, prune, cleanup, move };
}

module.exports = { workTree };
