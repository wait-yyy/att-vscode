'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

test('自有运行时模块可构建，不存在静态循环依赖，核心与基础服务不反向引用宿主', async () => {
  const root = path.resolve(__dirname, '..');
  const entryPoints = fs.readdirSync(path.join(root, 'src'), { recursive: true })
    .filter(file => file.endsWith('.js')).map(file => path.join('src', file));
  const { metafile } = await esbuild.build({
    absWorkingDir: root, entryPoints, bundle: true, platform: 'node', packages: 'external',
    target: 'node18', format: 'cjs', write: false, metafile: true, outdir: 'dist/check',
  });
  const seen = new Set();
  function visit(file, chain) {
    assert.ok(!chain.includes(file), [...chain, file].join(' → '));
    if (seen.has(file)) return;
    seen.add(file);
    for (const dep of metafile.inputs[file].imports) {
      if (/^src\/(core|platforms|engine|infrastructure)\//.test(file)) {
        assert.notEqual(dep.path, 'vscode', file);
        if (!dep.external) assert.match(dep.path, /^src\/(core|platforms|engine|infrastructure)\//, file);
      }
      if (!dep.external) visit(dep.path, [...chain, file]);
    }
  }
  for (const file of Object.keys(metafile.inputs)) visit(file, []);
  assert.equal(seen.size, entryPoints.length);
});
