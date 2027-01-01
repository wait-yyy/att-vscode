'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { templates } = require('../src/core/builtin-templates');
const { SOURCE_FILE_BY_LANGUAGE } = require('../src/core/workspace');
const { CodeStorage } = require('../src/infrastructure/storage/code-library');

const assets = new CodeStorage('', path.resolve(__dirname, '../resources'));
function sandbox(t, tool) {
  if (spawnSync(tool, ['--version'], { windowsHide: true }).status !== 0) {
    t.skip(tool + ' 不可用');
    return;
  }
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'att-builtin-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  return (lang, code, input = '') => {
    const file = SOURCE_FILE_BY_LANGUAGE[lang];
    fs.writeFileSync(path.join(cwd, file), code);
    function run(command, args) {
      const p = spawnSync(command, args, { cwd, windowsHide: true, input, timeout: 45000, encoding: 'utf8' });
      assert.equal(p.status, 0, command + ' ' + (p.error?.message || p.stderr.slice(0, 1300)));
    }
    if (lang === 'python') return run(tool, ['-I', file]);
    if (lang === 'java') {
      run('javac', ['-encoding', 'UTF-8', file]);
      return run('java', ['-cp', '.', 'Main']);
    }
    run(tool, [lang === 'cpp' ? '-std=c++17' : '-std=c11', file, '-o', 'test.exe']);
    run(path.join(cwd, 'test.exe'), []);
  };
}

for (const [lang, tool, count] of [['cpp','g++',5], ['c','gcc',2], ['python','python',3], ['java','javac',2]]) {
  test('内置模板编译执行 ' + lang, t => {
    const run = sandbox(t, tool);
    if (!run) return;
    const rows = templates().filter(row => row.language === lang);
    assert.equal(rows.length, count);
    for (const row of rows) run(lang, row.code, '1\n3\n1 2 3\n');
  });
}

test('30 个 C++17 片段、调用示例与固定种子对照', t => {
  const run = sandbox(t, 'g++');
  if (!run) return;
  const rows = assets.catalog().filter(x => x.language === 'cpp');
  assert.equal(rows.length, 30);
  const header = '#include <bits/stdc++.h>\n#include <cassert>\nusing namespace std;\n';
  const examples = rows.map(row => '{\n' + row.example + '\n}').join('\n');
  run('cpp', header + rows.map(row => assets.code(row)).join('\n') + '\nint main() {\n' + examples + '\n' +
    fs.readFileSync(path.join(__dirname, 'fixtures/builtin-check.cpp'), 'utf8') + '\n}\n');
});

test('10 个 Python 片段、调用示例与固定种子对照', t => {
  const run = sandbox(t, 'python');
  if (!run) return;
  const rows = assets.catalog().filter(x => x.language === 'python');
  assert.equal(rows.length, 10);
  run('python', rows.map(row => assets.code(row) + '\n' + row.example).join('\n') + '\n' +
    fs.readFileSync(path.join(__dirname, 'fixtures/builtin-check.py'), 'utf8'));
});
