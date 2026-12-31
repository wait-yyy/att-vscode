'use strict';

// 枚举仓库自己的测试，避免漏掉新增用例或运行 .temp 下第三方项目的测试。
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const tests = fs.readdirSync(path.join(root, 'test')).filter((file) => file.endsWith('.test.js')).sort();
if (!tests.length) throw new Error('没有找到 test/*.test.js');
const child = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...tests.map((file) => path.join('test', file))], {
  cwd: root,
  stdio: 'inherit',
});
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
