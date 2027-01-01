'use strict';

// 环境变量 VSCODE_EXE 指向桌面版可执行文件。可选 CPH_DIR 指向已构建的上游扩展目录。
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { Store, writeJson } = require('../src/core/store');
const { scaffoldWorkdir } = require('../src/core/workspace');

const exe = process.env.VSCODE_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-host-'));
const root = path.join(runDir, 'library');
let ext = process.env.ATT_EXTENSION_PATH || path.join(__dirname, '..');
const logPath = path.join(runDir, 'host.log');
console.log('隔离测试目录', runDir);

// 宿主仍可能以 0 退出，单看标签页和命令是否存在会漏掉页面初始化或题库树错误。
function checkHostLogs(userData, name) {
  const logs = path.join(userData, 'logs');
  const files = fs.existsSync(logs) ? fs.readdirSync(logs, { recursive: true })
    .filter((file) => path.basename(file) === 'exthost.log') : [];
  if (!files.length) throw new Error(`${name} 未找到扩展宿主日志：${logs}`);
  for (const file of files) {
    const fullPath = path.join(logs, file);
    const content = fs.readFileSync(fullPath, 'utf8');
    if (/waityyy\.algorithm-training-tool\b.*webview-missing-csp/i.test(content)) {
      throw new Error(`${name} 检测到 ATT 页面缺少内容安全策略：${fullPath}`);
    }
    if (/No tree item with id ['"][^\r\n'"]*att-(?:group|problem):/i.test(content)) {
      throw new Error(`${name} 检测到 ATT 题库树节点失效：${fullPath}`);
    }
  }
  console.log(`[webview] ${name} · 宿主日志无 ATT 内容安全策略缺失或题库树节点失效`);
}

async function launch(name, attempts, cph = false) {
  const userData = path.join(runDir, 'user-' + name);
  const extensions = path.join(runDir, 'extensions-' + name);
  fs.mkdirSync(extensions, { recursive: true });
  const id = cph ? 2 : 1;
  const args = [
    '--new-window', '--disable-telemetry', '--disable-updates', '--skip-welcome', '--skip-release-notes',
    '--user-data-dir=' + userData, '--extensions-dir=' + extensions,
    '--extensionDevelopmentPath=' + path.resolve(ext), '--extensionTestsPath=' + path.join(__dirname, 'host-suite.js'),
  ];
  if (cph) args.push('--extensionDevelopmentPath=' + path.resolve(process.env.CPH_DIR));
  if (name !== 'empty') {
    const folder = path.join(runDir, name + ' 项目');
    fs.mkdirSync(folder);
    args.push(folder);
  }
  writeJson(path.join(runDir, name + '.json'), { name, id, cph, attempts });
  writeJson(path.join(userData, 'User', 'settings.json'), {
    ...(name === 'second' ? { 'workbench.colorTheme': 'Default High Contrast' } : {}),
    ...(name === 'empty' ? { 'workbench.colorTheme': 'Default Light Modern' } : {}),
    'att.storage.path': root, 'att.companion.enabled': cph, 'att.panel.autoOpen': false,
    'att.companion.autoOpen': false,
    'att.crawl.translate': false, 'cph.general.firstTime': false, 'cph.general.autoShowJudge': false,
    'cph.general.showLiveUserCount': false, 'telemetry.telemetryLevel': 'off', 'workbench.startupEditor': 'none',
  });
  const env = { ...process.env, ATT_TEST_RUN_DIR: runDir, ATT_TEST_CASE: name, ATT_EXTENSION_PATH: path.resolve(ext) };
  delete env.ELECTRON_RUN_AS_NODE;
  await new Promise((resolve, reject) => {
    const child = spawn(exe, args, { env, stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(name + ' 测试超时'));
    }, 90000);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !fs.existsSync(path.join(runDir, name + '.ok'))) reject(new Error(name + ' 测试失败，退出码 ' + code));
      else resolve();
    });
  });
  checkHostLogs(userData, name);
}

async function main() {
  if (process.argv[2] === '--vsix') {
    const { verifyVsix } = require('./vsix');
    const unpacked = path.join(runDir, 'vsix');
    await verifyVsix(process.argv[3], unpacked);
    ext = path.join(unpacked, 'extension');
  }
  console.log('待测扩展目录', path.resolve(ext));
  const store = new Store({ root });
  for (const id of [1, 2]) {
    const { problem } = store.upsertProblem({ id, title: 'Sum', source_url: 'https://codeforces.com/contest/' + id + '/problem/A', tests: [{ input: '', output: '42' }] });
    scaffoldWorkdir(store.workDirFor(problem), problem, { language: 'python', templateText: 'print(42)\n', writeCphCache: false });
  }
  // 同时打开同一份源码，双方都完成评测后才检查共享进度。
  const projects = await Promise.allSettled([launch('first', 2), launch('second', 2)]);
  for (const result of projects) if (result.status === 'rejected') throw result.reason;
  await launch('empty', 3);
  if (process.env.CPH_DIR) await launch('cph', 1, true);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (fs.existsSync(logPath)) console.log(fs.readFileSync(logPath, 'utf8'));
});
