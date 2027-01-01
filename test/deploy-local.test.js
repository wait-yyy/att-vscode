'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { verifyInstalled } = require('../scripts/deploy-local');
const { packageSources } = require('../scripts/vsix');
const manifest = require('../package.json');

test('本地部署逐个核对相同版本的命令、入口和内置资源', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-install-check-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const dirs = ['expected','installed'].map(name => path.join(root,name));
  const runtime = [...packageSources()].filter(name => /^(dist|media|resources)\//.test(name));
  for (const dir of dirs) {
    for (const name of runtime) {
      const target = path.join(dir,name);
      fs.mkdirSync(path.dirname(target), { recursive:true });
      fs.writeFileSync(target,name);
    }
    fs.writeFileSync(path.join(dir,'package.json'), JSON.stringify({ ...manifest, __metadata: {} }));
  }
  const [expected, installed] = dirs;
  assert.equal(verifyInstalled(installed,expected),runtime.length);
  for (const name of ['dist/extension.js','media/code-library.js','resources/snippets/dsu.cpp']) {
    fs.writeFileSync(path.join(installed,name), 'obsolete');
    assert.throws(() => verifyInstalled(installed,expected), /运行文件不一致/);
    fs.writeFileSync(path.join(installed,name), name);
  }
  fs.writeFileSync(path.join(installed,'package.json'), JSON.stringify({ ...manifest, contributes: {} }));
  assert.throws(() => verifyInstalled(installed,expected), /清单不一致/);
});
