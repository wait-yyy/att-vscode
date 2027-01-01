'use strict';

// 构建 dist/extension.js 并用 @vscode/vsce 打成 .vsix（不联网、不发布）。
// 用法：node scripts/package.js [--out <file.vsix>] [--pre-release]
// 产物默认在项目根目录：algorithm-training-tool-<version>.vsix

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { verifyVsix, verifyPackageList, defaultVsix } = require('./vsix');

const root = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);

function argValue(flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

function runBuild() {
  const res = spawnSync(process.execPath, [path.join(__dirname, 'build.js')], {
    cwd: root,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error('构建失败，已中止打包');
  }
}

async function main() {
  const out = argValue('--out') || defaultVsix;
  const packagePath = path.resolve(root, out);

  // vsce 需要可加载的本地依赖；未安装时给出明确提示
  let vsce;
  try {
    vsce = require('@vscode/vsce');
  } catch (_) {
    throw new Error('未找到 @vscode/vsce，请先在项目根目录执行 npm install');
  }

  runBuild();

  const files = await vsce.listFiles({ cwd: root, packageManager: vsce.PackageManager.None });
  verifyPackageList(files);
  console.log('[package] 打包前已核对 ' + files.length + ' 个文件');
  const started = Date.now();
  await vsce.createVSIX({
    cwd: root,
    packagePath,
    dependencies: false, // 运行时已把依赖打进 dist/extension.js
    preRelease: argv.includes('--pre-release'),
    allowMissingRepository: false,
    allowStarActivation: false,
    skipLicense: false,
  });

  await verifyVsix(packagePath);
  const size = fs.statSync(packagePath).size;
  console.log(
    `[package] ${path.basename(packagePath)} · ${(size / 1024 / 1024).toFixed(2)} MB · ${((Date.now() - started) / 1000).toFixed(1)}s`
  );
}

main().catch((error) => {
  console.error(`[package] ${error && error.message ? error.message : error}`);
  process.exit(1);
});
