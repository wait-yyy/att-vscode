'use strict';

// 用 esbuild 把 src/extension.js 及其依赖（含迁入的 engine CJS 模块）打包成 dist/extension.js。
// 用法：node scripts/build.js [--watch]

const path = require('node:path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: [path.join(root, 'src', 'extension.js')],
  outfile: path.join(root, 'dist', 'extension.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  external: ['vscode'],
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  logLevel: 'info',
};

async function main() {
  if (watch) {
    const context = await esbuild.context(options);
    await context.watch();
    console.log('[build] watching…');
    return;
  }
  await esbuild.build(options);
  console.log('[build] dist/extension.js 已生成');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
