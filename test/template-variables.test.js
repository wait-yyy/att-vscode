'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { renderTemplate } = require('../src/core/template-variables');
const { CodeLibrary } = require('../src/application/code-library');
const { Store } = require('../src/core/store');
const { prepare } = require('../src/application/workdirs');
const { DEFAULT_TEMPLATES } = require('../src/core/workspace');
const settings = {}, warnings = [];
let layout, config;
const load = Module._load;
try {
  Module._load = function (id, ...args) {
    if (id === 'vscode') return {
      workspace: { getConfiguration: () => ({ get: (key, fallback) => settings[key] ?? fallback }) },
      window: { showWarningMessage: msg => warnings.push(msg) },
    };
    return load.call(this, id, ...args);
  };
  layout = require('../src/controllers/layout');
  config = require('../src/config');
} finally { Module._load = load; }

test('变量只由开关启用，换行、注释边界、Unicode、未知变量、多个光标', () => {
  for (const eol of ['\n', '\r\n']) {
    const code = '{{problemId}} {{oj}} {{problemTitle}} {{problemUrl}}' + eol +
      '😀{{cursor}}{{date}} {{time}} {{language}} {{fileName}} {{other}}{{cursor}}';
    assert.equal(renderTemplate({ code }).text, code);
    const result = renderTemplate({ code, variables: true, language: 'cpp' },
      { id: 0, oj: 'OJ', title: '中文\r\n*/$&', source_url: 'URL' }, 'main.cpp', new Date(2026, 0, 2, 3, 4, 5));
    assert.equal(result.text, '0 OJ 中文 * /$& URL' + eol + '😀2026-01-02 03:04:05 cpp main.cpp {{other}}');
    assert.deepEqual(result.cursor, { line: 1, character: 2 });
  }
  assert.equal(renderTemplate({ variables: true, code: '{{problemTitle}}{{eval(1)}}' }).text, '{{eval(1)}}');
});

test('库 > 语言路径 > 通用路径 > 旧内置，重开题目和重置不覆盖源码', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-tpl-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const codes = new CodeLibrary(root, path.resolve(__dirname, '../resources'));
  const store = new Store({ root });
  const [{ problem }] = store.upsertProblems([{ title: '模拟题', source_url: 'https://example.org/1' }]);
  const file = settings['template.cppPath'] = path.join(root, 'custom.cpp');
  const old = settings['template.path'] = path.join(root, 'old.cpp');
  fs.writeFileSync(old, '{{cursor}}');
  const read = () => layout.readTemplateText({ codes }, 'cpp') ?? DEFAULT_TEMPLATES.cpp;
  assert.equal(read(), '{{cursor}}');
  for (const content of ['  ', Buffer.from([0xff, 0xfe]), 'a\0b']) {
    fs.writeFileSync(file, content);
    assert.equal(read(), '{{cursor}}');
  }
  assert.equal(warnings.length, 4);
  fs.writeFileSync(file, '// old');
  assert.equal(read(), '// old');
  const id = codes.save({ name: '新版', language: 'cpp', code: '// {{problemTitle}}\n{{cursor}}', variables: true, kind: 'template' }, '');
  codes.setDefault(id, codes.list().version);
  assert.equal(config.templateInfo(codes)[0].name, '新版');
  const run = () => prepare(store, problem.id, undefined, (_, problem) => {
    const options = { problem, language: 'cpp' };
    options.templateText = layout.readTemplateText({ codes }, 'cpp', options);
    return options;
  });
  const result = run();
  assert.deepEqual(result.cursor, { line: 1, character: 0 });
  assert.equal(fs.readFileSync(result.sourcePath, 'utf8'), '// 模拟题\n');
  fs.writeFileSync(result.sourcePath, '// draft');
  assert.equal(run().createdSource, false);
  assert.equal(codes.get(id).uses, 1);
  codes.reset();
  run();
  assert.equal(fs.readFileSync(result.sourcePath, 'utf8'), '// draft');
  fs.unlinkSync(old);
  fs.unlinkSync(file);
  assert.equal(read(), DEFAULT_TEMPLATES.cpp);
});
