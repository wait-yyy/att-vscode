'use strict';

// 环境变量 VSCODE_EXE 指向桌面版可执行文件。可选 CPH_DIR 指向已构建的上游扩展目录。
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { Store, writeJson } = require('../src/core/store');
const { migrateLibrary } = require('../src/core/library');
const { scaffoldWorkdir } = require('../src/core/workspace');

const exe = process.env.VSCODE_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-host-'));
const root = path.join(runDir, 'library');
let ext = process.env.ATT_EXTENSION_PATH || path.join(__dirname, '..');
const logPath = path.join(runDir, 'host.log');
const install = process.argv[2] === '--install-vsix';
const installedDir = path.join(runDir, 'installed');
const driver = path.join(runDir, 'driver');
console.log('隔离测试目录', runDir);

// ATT 从 CLI 安装目录加载。只有空测试驱动使用开发路径，避免解包测试掩盖安装问题。
function installVsix(file) {
  const bin = path.dirname(exe);
  // Windows 的新版安装把 resources 放在以提交短码命名的版本目录内。
  const candidates = ['', ...fs.readdirSync(bin).filter(name => /^[0-9a-f]{10}$/i.test(name))]
    .map(name => path.join(bin, name, 'resources', 'app', 'out', 'cli.js')).filter(file => fs.existsSync(file));
  if (candidates.length !== 1) throw new Error('未找到唯一的桌面版 VS Code CLI，请检查 VSCODE_EXE');
  const [cli] = candidates;
  const profile = path.join(runDir, 'installer');
  execFileSync(exe, [cli, '--user-data-dir', profile, '--extensions-dir', installedDir,
    '--disable-telemetry', '--install-extension', path.resolve(file)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, timeout: 90000, stdio: 'ignore',
  });
  const manifest = require('../package.json');
  const id = manifest.publisher + '.' + manifest.name;
  const matches = fs.readdirSync(installedDir).filter(name => name.startsWith(id + '-'));
  if (matches.length !== 1) throw new Error('未找到唯一的隔离安装目录');
  ext = path.join(installedDir, matches[0]);
  if (!fs.readFileSync(path.join(ext, manifest.main)).equals(fs.readFileSync(path.join(__dirname, '..', manifest.main)))) {
    throw new Error('隔离安装入口与已核对的 VSIX 不符');
  }
  writeJson(path.join(driver, 'package.json'), {
    name: 'att-test-driver', publisher: 'local', version: '0.0.1', engines: { vscode: '*' },
  });
}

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

// 按上游 parser.ts 生成独立样本。Windows 下 VS Code 的 fsPath 使用小写盘符。
function createCphFixture(filename, url) {
  const source = path.join(runDir, filename).replace(/^[A-Z]:/, drive => drive.toLowerCase());
  const hash = createHash('md5').update(source).digest('hex');
  const prob = path.join(runDir, '.cph', `.${filename}_${hash}.prob`);
  const data = { name: 'CPH 测试', srcPath: source, url, tests: [{ input: '10', output: '42', id: 17 }] };
  fs.mkdirSync(path.dirname(prob), { recursive: true });
  fs.writeFileSync(source, 'int main(){}', { flag: 'wx' });
  fs.writeFileSync(prob, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  return { source, prob, url };
}

function fileSnapshot(file) {
  const { ino, mtimeNs } = fs.statSync(file, { bigint: true });
  return { ino, mtimeNs, bytes: fs.readFileSync(file) };
}

async function launch(name, attempts, fixtures) {
  const cph = !!fixtures;
  const userData = path.join(runDir, 'user-' + name);
  const extensions = install ? installedDir : path.join(runDir, 'extensions-' + name);
  fs.mkdirSync(extensions, { recursive: true });
  const id = cph ? 2 : 1;
  const args = [
    '--new-window', '--disable-telemetry', '--disable-updates', '--skip-welcome', '--skip-release-notes',
    '--user-data-dir=' + userData, '--extensions-dir=' + extensions,
    '--extensionDevelopmentPath=' + (install ? driver : path.resolve(ext)), '--extensionTestsPath=' + path.join(__dirname, 'host-suite.js'),
  ];
  // 仅在使用临时配置和合成项目的隔离测试进程中运行可信样例。开发版也会检查工作区信任。
  args.push('--disable-workspace-trust');
  if (cph) args.push('--extensionDevelopmentPath=' + path.resolve(process.env.CPH_DIR));
  if (name !== 'empty') {
    const folder = path.join(runDir, name + ' 项目');
    fs.mkdirSync(folder);
    args.push(folder);
  }
  writeJson(path.join(runDir, name + '.json'), { name, id, cph, fixtures, attempts, install });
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

// 只在两个项目窗口退出后迁移。后续空窗口在这份合并结果上操作校准与恢复。
function checkMigration() {
  const old = new Store({ root: path.join(runDir, 'legacy') });
  old.upsertProblem({ id: 42, title: 'Old sum', source_url: 'https://codeforces.com/contest/1/problem/A' });
  old.recordRun({ problemId: 42, verdict: 'AC', channel: 'local' });
  const report = migrateLibrary(root, old.root);
  assert.deepEqual(report.ids, { 42: 1 });
  const current = new Store({ root });
  const p = current.loadProgress();
  assert.equal(p.problems[1].attempts, 3);
  assert.equal(p.runs.length, 3);
  assert.equal(Object.values(p.activity).reduce((n, day) => n + day.solved, 0), 1);
  const original = fs.readFileSync(current.progressFile);
  assert.equal(migrateLibrary(root, old.root).repeated, true);
  assert.deepEqual(fs.readFileSync(current.progressFile), original);
  fs.appendFileSync(logPath, '迁移 · 同源 #42 合并至 #1，3 次 AC 只计 1 次首过，重复迁移进度字节未变\n');
}

async function main() {
  if (install || process.argv[2] === '--vsix') {
    const { verifyVsix, defaultVsix } = require('./vsix');
    const unpacked = path.join(runDir, 'vsix');
    const file = process.argv[3] || defaultVsix;
    await verifyVsix(file, install ? undefined : unpacked);
    if (install) installVsix(file);
    else ext = path.join(unpacked, 'extension');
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
  checkMigration();
  await launch('empty', 4);
  if (process.env.CPH_DIR) {
    // 刷新测试只改动第二份样本。第一份从启动前到宿主退出都不得回写，即使内容相同。
    const external = createCphFixture('external.cpp', 'https://example.org/att-external');
    const live = createCphFixture('refresh.cpp', 'https://codeforces.com/contest/1/problem/A');
    const original = fileSnapshot(external.prob);
    const originalSource = fileSnapshot(external.source);
    const initialLive = fs.readFileSync(live.prob);
    await launch('cph', 1, { external, live });
    assert.deepEqual(fileSnapshot(external.prob), original, '外部 .prob 内容、文件标识或修改时间变化');
    assert.deepEqual(fileSnapshot(external.source), originalSource, '外部源码被改写');
    assert.deepEqual(fs.readFileSync(live.prob), initialLive, '刷新样本退出后与原始内容不一致');
    fs.appendFileSync(logPath, 'CPH 共存 · 宿主退出后外部 .prob 和源码字节、文件标识和修改时间均未变化，刷新样本已还原\n');
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (fs.existsSync(logPath)) console.log(fs.readFileSync(logPath, 'utf8'));
});
