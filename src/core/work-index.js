'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { checkedLibraryPath } = require('../infrastructure/storage/files');
const { isPositiveId } = require('./problem-record');

// 批量迁移时一次广度优先索引，避免每道缺失工作目录的题都重复遍历整库。
function indexWorkDirs(root, workRoot, stopAt) {
  const result = new Map();
  if (!fs.existsSync(checkedLibraryPath(root, workRoot))) return result;
  const queue = [workRoot];
  for (let i = 0; i < queue.length; i++) {
    for (const entry of fs.readdirSync(queue[i], { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const dir = path.join(queue[i], entry.name);
      const id = Number(/^(\d+)_/.exec(entry.name)?.[1]);
      // 名为“1_专项”的普通分类不能被当作 #1 的代码目录。
      if (isPositiveId(id) && ['problem.json', 'tests.json', 'main.cpp', 'main.c', 'main.py', 'Main.java']
        .some((file) => fs.existsSync(path.join(dir, file)))) {
        if (!result.has(id)) result.set(id, dir);
        if (id === stopAt) return result;
      } else {
        queue.push(dir);
      }
    }
  }
  return result;
}

module.exports = { indexWorkDirs };
