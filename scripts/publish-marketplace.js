'use strict';

// 发布到 VS Code 官方插件市场（marketplace.visualstudio.com）。
// 用法：先在 Azure DevOps 生成 Marketplace (publish) 权限的 PAT，然后：
//   VSCE_PAT=<PAT> npm run publish:marketplace
// PAT 只通过环境变量传给 vsce，不写入命令行历史、日志或仓库。

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const pat = process.env.VSCE_PAT || '';

if (!pat.trim()) {
  console.error(
    [
      '缺少 VS Code 插件市场发布凭据 VSCE_PAT。',
      '',
      '获取方式：',
      '  1. 打开 https://dev.azure.com/ 登录微软账号（需与 Marketplace Publisher 关联）',
      '  2. 右上角头像 → Personal access tokens → New Token',
      '  3. Scopes 选择 Marketplace → 勾选 publish（Organizations 选 All accessible accounts）',
      '  4. 生成后复制 token，执行：VSCE_PAT=<token> npm run publish:marketplace',
      '',
      '若还没有 Publisher：先到 https://marketplace.visualstudio.com/manage 创建 publisher「' +
        pkg.publisher +
        '」，或执行 npx vsce create-publisher ' +
        pkg.publisher,
    ].join('\n'),
  );
  process.exit(1);
}

const vsix = path.join(root, `${pkg.name}-${pkg.version}.vsix`);
if (!fs.existsSync(vsix)) {
  console.error(`找不到安装包 ${vsix}，请先运行 npm run package`);
  process.exit(1);
}

console.log(`[publish] 发布 ${pkg.publisher}.${pkg.name}@${pkg.version} 到 VS Code 插件市场…`);
const vsce = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'vsce.cmd' : 'vsce');
try {
  const out = execFileSync(vsce, ['publish', '--packagePath', vsix], {
    cwd: root,
    env: { ...process.env, VSCE_PAT: pat },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  console.log(out.trim());
  console.log(`[publish] 完成：https://marketplace.visualstudio.com/items?itemName=${pkg.publisher}.${pkg.name}`);
} catch (error) {
  const detail = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
  console.error('[publish] 发布失败：', detail || error.message);
  // 避免把 PAT 意外回显到输出
  process.exit(1);
}
