'use strict';

// 仅由 scripts/smoke.js 在隔离的 VS Code Extension Host 内运行。
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { createHash } = require('node:crypto');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');

// 测试脚本位于解包目录外。让宿主按受测扩展的路径提供 VS Code API。
const vscode = createRequire(path.join(process.env.ATT_EXTENSION_PATH, 'package.json'))('vscode');

// 独立按 CPH parser.ts 的规则构造样本，不能用待验证的 ATT 路径函数生成预期值。
function cphCachePathFor(file) {
  const hash = createHash('md5').update(file).digest('hex');
  return path.join(path.dirname(file), '.cph', `.${path.basename(file)}_${hash}.prob`);
}

async function checkPanel(command, viewType) {
  await vscode.commands.executeCommand(command);
  // 打开命令先返回，标签页列表稍后才会更新。
  const types = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs)
    .map((tab) => tab.input?.viewType).filter(Boolean);
  for (let attempt = 0; attempt < 50; attempt++) {
    if (types().some((id) => id === viewType || id === 'mainThreadWebview-' + viewType)) return;
    await delay(100);
  }
  assert.fail(`${command} 未打开 ${viewType}，已打开的面板 ${types().join(', ')}`);
}

async function checkCustomReceiver(root) {
  const probe = net.createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  assert.notEqual(port, 27121);
  const cfg = vscode.workspace.getConfiguration('att');
  await cfg.update('companion.port', port, vscode.ConfigurationTarget.Global);
  const endpoint = 'http://127.0.0.1:' + port + '/';
  const packet = { name: '隔离收题', url: 'https://example.org/att-smoke', tests: [{ input: '测试', output: '42' }] };
  // 仅向隔离配置中刚启用的临时端口发送样例，不访问用户的默认接收器或真实 OJ。
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(endpoint, { method: 'POST', body: JSON.stringify(packet), signal: AbortSignal.timeout(2000) });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'OK', title: packet.name, tests: 1, created: true });
      break;
    } catch (error) {
      if (attempt >= 40 || error.cause?.code !== 'ECONNREFUSED') throw error;
      await delay(100);
    }
  }
  const db = JSON.parse(fs.readFileSync(path.join(root, 'problems.json')));
  assert.deepEqual(db.find((p) => p.source_url === packet.url)?.tests, packet.tests);
  await cfg.update('companion.enabled', false, vscode.ConfigurationTarget.Global);
}

async function run() {
  const runDir = process.env.ATT_TEST_RUN_DIR;
  assert.ok(runDir && path.basename(runDir).startsWith('att-host-'), '必须使用专用临时目录');
  const name = process.env.ATT_TEST_CASE;
  assert.ok(['first', 'second', 'empty', 'cph'].includes(name));
  const spec = JSON.parse(fs.readFileSync(path.join(runDir, name + '.json')));
  assert.equal(spec.name, name);
  const root = path.join(runDir, 'library');
  const log = (line) => fs.appendFileSync(path.join(runDir, 'host.log'), line + '\n');
  try {
    assert.equal(vscode.workspace.getConfiguration('att').get('storage.path'), root);
    const ext = vscode.extensions.getExtension('waityyy.algorithm-training-tool');
    assert.ok(ext);
    assert.equal(path.relative(process.env.ATT_EXTENSION_PATH, ext.extensionPath), '', '实际加载的扩展目录与指定目录不一致');
    const cph = vscode.extensions.getExtension('DivyanshuAgrawal.competitive-programming-helper');
    assert.equal(!!cph, spec.cph);
    if (cph) await cph.activate();
    await ext.activate();
    const commands = await vscode.commands.getCommands(true);
    for (const { command } of ext.packageJSON.contributes.commands) assert.ok(commands.includes(command), command);
    log(`${spec.name} · VS Code ${vscode.version} ATT ${ext.packageJSON.version} CPH ${cph?.packageJSON.version || 'off'} · 命令可用`);
    const exec = vscode.commands.executeCommand;
    const lenses = async (uri) => (await exec('vscode.executeCodeLensProvider', uri, 20)).map((lens) => lens.command);
    await exec('att.openProblemById', spec.id);
    const source = vscode.window.activeTextEditor?.document;
    assert.ok(source, '应打开全局题库中的源码');
    assert.equal(path.relative(root, source.fileName), path.join('work', `${spec.id}_sum`, 'main.py'));
    assert.equal(source.getText().trim(), 'print(42)');
    const codes = await lenses(source.uri);
    assert.ok(codes.some((item) => item?.command === 'att.runSamples' && item.title.includes('(1)')));
    if (spec.cph) {
      assert.ok(!codes.some((item) => item?.command === 'att.cphSubmit'));
      assert.equal(fs.existsSync(path.join(path.dirname(source.fileName), '.cph')), false, 'CPH 下 ATT 不生成缓存目录');
      const f = path.join(runDir, 'external.cpp');
      fs.writeFileSync(f, 'int main(){}');
      const prob = cphCachePathFor(vscode.Uri.file(f).fsPath);
      const raw = JSON.stringify({ name: 'CPH 测试', srcPath: f, url: 'https://codeforces.com/contest/1/problem/A', tests: [{ input: '10', output: '42', id: 17 }] });
      fs.mkdirSync(path.dirname(prob), { recursive: true });
      fs.writeFileSync(prob, raw);
      const doc = await vscode.workspace.openTextDocument(f);
      await vscode.window.showTextDocument(doc);
      const commands = await lenses(doc.uri);
      assert.ok(commands.some((item) => item?.command === 'att.runSamples' && item.title.includes('(1)')));
      assert.equal(fs.readFileSync(prob, 'utf8'), raw);
      await checkCustomReceiver(root);
      await vscode.workspace.getConfiguration('att').update('editor.codeLens', false, vscode.ConfigurationTarget.Global);
      assert.ok(!(await lenses(doc.uri)).some((item) => item?.command?.startsWith('att.')));
      await vscode.workspace.getConfiguration('att').update('editor.codeLens', true, vscode.ConfigurationTarget.Global);
      await exec('att.openProblemById', spec.id);
      log('CPH 共存 · 只读样例、提交入口、自定义端口实际收题与 CodeLens 开关通过');
    }
    await exec('att.tests.open');
    if (name === 'second') assert.equal(vscode.window.activeColorTheme.kind, vscode.ColorThemeKind.HighContrast);
    if (name === 'empty') assert.equal(vscode.window.activeColorTheme.kind, vscode.ColorThemeKind.Light);
    const waitForPeer = async stage => {
      const peer = name === 'first' ? 'second' : name === 'second' ? 'first' : '';
      if (!peer) return;
      fs.writeFileSync(path.join(runDir, name + '.' + stage), 'ok');
      for (let i = 0; i < 450; i++) {
        if (fs.existsSync(path.join(runDir, peer + '.' + stage))) return;
        await delay(100);
      }
      assert.fail('等待另一窗口超时 ' + stage);
    };
    await waitForPeer('opened');
    await exec('att.runSamples', source.uri);
    await waitForPeer('judged');
    const progress = JSON.parse(fs.readFileSync(path.join(root, 'progress.json')));
    assert.equal(progress.problems[spec.id].lastVerdict, 'AC');
    assert.equal(progress.problems[spec.id].attempts, spec.attempts);
    if (name === 'second') log('双窗口共享源码 · 高对比度主题、两次真实判题与进度合并通过');
    for (const dir of vscode.workspace.workspaceFolders || []) {
      assert.ok(!fs.existsSync(path.join(dir.uri.fsPath, '.att')), '新工作区不应出现 .att');
    }
    await exec('att.refresh');
    await checkPanel('att.openPanel', 'att.panel');
    await checkPanel('att.settings.open', 'att.settings');
    await checkPanel('att.kouhu.open', 'att.kouhu');
    // TreeView 的刷新是异步批处理，命令没有完成回执。避免在渲染过程中关闭测试窗口。
    await exec('att.problems.focus');
    await delay(1000);
    log(`${spec.name} · 全局路径、真实判题、进度及题面、设置、口胡标签页通过`);
    fs.writeFileSync(path.join(runDir, spec.name + '.ok'), 'ok');
  } catch (error) {
    log(String(error.stack || error));
    throw error;
  }
}

module.exports = { run };
