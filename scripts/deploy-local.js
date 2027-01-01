'use strict';

// 仅更新本机桌面版 ATT。构建和白名单核验交给现有打包脚本，避免覆盖正式附件。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { execFileSync } = require('node:child_process');
const { packageSources } = require('./vsix');
const manifest = require('../package.json');
const root = path.resolve(__dirname, '..');
const id = manifest.publisher + '.' + manifest.name;

function desktopCli() {
  if (process.platform !== 'win32') {
    return args => execFileSync('code', args, { encoding: 'utf8', timeout: 120000 });
  }
  // 与隔离宿主共用 CLI 定位规则，参数直接传给可执行文件。
  const exe = process.env.VSCODE_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
  const cli = require('./vscode-cli')(exe);
  return args => execFileSync(exe, [cli, ...args], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true,
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000,
  });
}

function verifyInstalled(dir, expected = root) {
  const actual = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  for (const key of ['publisher','name','version','main','activationEvents','contributes']) {
    if (!isDeepStrictEqual(actual[key], manifest[key])) throw new Error('安装清单不一致 ' + key);
  }
  let count = 0;
  for (const name of packageSources()) {
    if (!/^(dist|media|resources)\//.test(name)) continue;
    const installed = fs.readFileSync(path.join(dir, name));
    if (!installed.equals(fs.readFileSync(path.join(expected, name)))) throw new Error('本机运行文件不一致 ' + name);
    count++;
  }
  return count;
}

function deploy() {
  const cli = desktopCli();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'att-local-'));
  const file = path.join(tmp, manifest.name + '-' + manifest.version + '.vsix');
  execFileSync(process.execPath, [path.join(__dirname, 'package.js'), '--out', file],
    { cwd: root, stdio: 'inherit', windowsHide: true });
  const locate = () => cli(['--locate-extension', id]).trim();
  let current;
  try { current = locate(); } catch { /* 尚未安装 */ }
  if (current && path.isAbsolute(current)) {
    const previous = JSON.parse(fs.readFileSync(path.join(current, 'package.json'), 'utf8'));
    if (previous.version.localeCompare(manifest.version, 'en', { numeric: true }) > 0) {
      throw new Error('本机已有更新版本，已停止降级');
    }
    try {
      const count = verifyInstalled(current);
      console.log('[local] 本机运行文件已一致，跳过重复安装，已核对 ' + count + ' 个文件');
      return;
    } catch { /* 同版本也可能有新的本地构建 */ }
  }
  cli(['--install-extension', file, '--force']);
  const installed = locate();
  if (!path.isAbsolute(installed)) throw new Error('未定位到安装后的 ATT');
  const count = verifyInstalled(installed);
  console.log('[local] ' + id + '@' + manifest.version + ' 安装完成，已核对清单与 ' + count + ' 个运行文件。请重载窗口。');
}

if (require.main === module) {
  try { deploy(); }
  catch (error) {
    console.error('[local] ' + (error.status != null || error.code ? '构建、安装或核验失败，请检查 VS Code CLI 与安装权限' : error.message));
    process.exitCode = 1;
  }
}

module.exports = { verifyInstalled };
