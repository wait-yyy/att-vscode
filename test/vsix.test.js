'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vsce = require('@vscode/vsce');
const manifest = require('../package.json');
const { packageSources, verifyPackageList, verifyIdentity } = require('../scripts/vsix');

test('VSIX 清单包含面板、图标、字体和许可证，拒绝缺失、重复或夹带本地文件', () => {
  const approved = [...packageSources()];
  verifyPackageList(approved);
  for (const name of ['media/code-library.css', 'media/code-library.js', 'resources/snippets/catalog.json',
    'resources/snippets/dsu.cpp', 'resources/snippets/dsu.py', 'media/stress.js', 'media/training.js', 'media/tests-view.js', 'resources/kouhu/SKILL.md',
    'resources/icons/sites/atcoder.png', 'media/vendor/katex/fonts/KaTeX_Main-Regular.woff2', 'docs/LICENSE-att-web.txt']) {
    assert.ok(approved.includes(name), name);
    assert.throws(() => verifyPackageList(approved.filter(f => f !== name)), /缺少/);
  }
  for (const name of ['package.json', 'docs/notes.md', 'media/trace.har', 'resources/local.json', 'ref/25.md']) {
    assert.throws(() => verifyPackageList([...approved, name]), /未批准或重复/);
  }
});

test('真实 vsce 按仓库忽略规则过滤临时目录里的合成敏感文件及本地交接材料', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'att-vsix-list-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['package.json', '.vscodeignore']) fs.copyFileSync(path.join(__dirname, '..', file), path.join(cwd, file));
  for (const name of ['README.md', 'media/stress.js', 'docs/VERIFICATION.md', 'HANDOFF.md', 'AGENTS.md',
    'code-library/index.json', 'docs/HANDOFF.md', 'docs/LOCAL-ACCEPTANCE.md', 'ref/ATT-任务提示词/25.md', '.temp/pkg.vsix',
    '.att/progress.json', 'media/.cph/example.prob', '.env', 'resources/.env.local', 'docs/credentials.json',
    'media/cookies.txt', 'resources/private.pem', 'capture.har.gz', 'docs/test.pcapng', 'docs/history.log.2']) {
    const file = path.join(cwd, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'fixture');
  }
  const files = await vsce.listFiles({ cwd, packageManager: vsce.PackageManager.None });
  assert.deepEqual(files.sort(), ['README.md', 'docs/VERIFICATION.md', 'media/stress.js', 'package.json']);
});

test('VSIX 只接受唯一且与本地清单一致的扩展标识、发布者和版本', () => {
  const identity = '<Identity Id="' + manifest.name + '" Publisher="' + manifest.publisher + '" Version="' + manifest.version + '"/>';
  verifyIdentity(identity);
  for (const xml of ['', identity + identity, ...[manifest.name, manifest.publisher, manifest.version].map(field =>
    identity.replace(field, 'different'))]) assert.throws(() => verifyIdentity(xml), /不一致/);
});
