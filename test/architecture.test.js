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
      if (file.startsWith('src/application/')) {
        assert.notEqual(dep.path, 'vscode', file);
        if (!dep.external) assert.match(dep.path, /^src\/(application|core|infrastructure)\//, file);
      }
      if (file.startsWith('src/infrastructure/') && !dep.external) {
        assert.match(dep.path, /^src\/infrastructure\//, file);
      }
      if (file.startsWith('src/controllers/') || file === 'src/commands.js' || file === 'src/library-controller.js') {
        assert.doesNotMatch(dep.path, /^(?:(?:node:)?(?:fs|http|https|child_process)\b|src\/(?:context\.js|engine\/|core\/store\.js|infrastructure\/))/, file);
      }
      if (/^src\/(?:tree|panel|tests-view|settings-panel|kouhu-panel|stress-panel)\.js$/.test(file)) {
        assert.doesNotMatch(dep.path, /^(?:node:fs|src\/(?:core\/store|engine\/|infrastructure\/|context\.js))/, file);
      }
      if (!dep.external) visit(dep.path, [...chain, file]);
    }
  }
  // 先从实际激活入口遍历。单独把每个文件当作入口会掩盖未接线的运行时模块。
  visit('src/extension.js', []);
  assert.deepEqual(Object.keys(metafile.inputs).filter(file => !seen.has(file)), [], '存在激活入口无法到达的模块');
  assert.equal(seen.size, entryPoints.length);

  const context = fs.readFileSync(path.join(root, 'src/context.js'), 'utf8');
  for (const [,name] of context.matchAll(/const (\w+) = require\('\.\/controllers\//g)) {
    const calls = [...context.matchAll(new RegExp('\\b' + name + '\\.\\w+\\(([^,;]+)', 'g'))];
    assert.ok(calls.length, name);
    for (const [,args] of calls) assert.ok(args.startsWith('ports.' + name + '(this)'), name + ' ' + args);
  }

  assert.match(context, /new LibraryController\(ports\.library\(this\)\)/);
  assert.doesNotMatch(context, /lifecycle\.\w+\(this\b/);
  // 从纯入口递归检查，防止通过重导出间接加载仓储、宿主或网络。
  const pure = new Set();
  function checkPure(file) {
    if (pure.has(file)) return;
    pure.add(file);
    for (const dep of metafile.inputs[file].imports) {
      if (dep.external) assert.match(dep.path, /^node:path$/, file + ' → ' + dep.path);
      else checkPure(dep.path);
    }
  }
  for (const file of ['problem-list', 'problem-search', 'problem-record', 'problem-origin', 'oj', 'progress', 'companion', 'output-comparison',
    'stress', 'stress-performance', 'test-candidates', 'recommendations']) {
    checkPure('src/core/' + file + '.js');
  }
});
