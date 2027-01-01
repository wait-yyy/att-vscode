'use strict';

const fs = require('node:fs');
const path = require('node:path');

module.exports = function findCli(exe) {
  const bin = path.dirname(exe);
  // Windows 的新版安装把 resources 放在以提交短码命名的版本目录内。
  const candidates = ['', ...fs.readdirSync(bin).filter(name => /^[0-9a-f]{10}$/i.test(name))]
    .map(name => path.join(bin, name, 'resources', 'app', 'out', 'cli.js')).filter(file => fs.existsSync(file));
  if (candidates.length !== 1) throw new Error('未找到唯一的桌面版 VS Code CLI，请检查 VSCODE_EXE');
  return candidates[0];
};
