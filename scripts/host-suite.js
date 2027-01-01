'use strict';

// 仅由 scripts/smoke.js 在隔离的 VS Code Extension Host 内运行。
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');

// 测试脚本位于解包目录外。让宿主按受测扩展的路径提供 VS Code API。
const vscode = createRequire(path.join(process.env.ATT_EXTENSION_PATH, 'package.json'))('vscode');

async function checkCphImport(root, external) {
  const doc = await vscode.workspace.openTextDocument(external.source);
  await vscode.window.showTextDocument(doc);
  assert.equal(doc.fileName, external.source, '外部样本应按上游使用的源码路径命名');
  // 入库后命令等待「打开 ATT 题目」通知。仅在隔离窗口关闭通知，保持原文件激活。
  const exec = vscode.commands.executeCommand;
  const imported = exec('att.importCph').then(() => true);
  for (let attempt = 0; ; attempt++) {
    if (await Promise.race([imported, delay(100, false)])) break;
    if (attempt >= 50) assert.fail('等待 CPH 入库命令完成超时');
    await exec('notifications.clearAll');
  }
  const db = JSON.parse(fs.readFileSync(path.join(root, 'problems.json')));
  const matches = db.filter(p => p.source_url === external.url);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].source, 'cph');
  assert.deepEqual(matches[0].tests, [{ input: '10', output: '42' }]);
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

// 双窗口退出后的独占临时库。通过真实 Quick Pick 命令操作，不向 ATT 传入确认参数。
async function checkCalibration(root, log) {
  const exec = vscode.commands.executeCommand;
  const file = path.join(root, 'progress.json');
  const p = JSON.parse(fs.readFileSync(file));
  const [date, day] = Object.entries(p.activity).find(([, value]) => value.runs > value.solved);
  const solved = day.solved;
  day.solved++;
  const original = JSON.stringify(p, null, 2) + '\n';
  fs.writeFileSync(file, original);
  await exec('att.refresh');
  const readDay = async () => (await exec('att.getActivityHeatmap', Number(date.slice(0, 4))))
    .days.find(d => d.date === date).solved;
  assert.equal(await readDay(), solved + 1);
  const interact = async (...steps) => {
    let done = false;
    const command = exec('att.calibrateTraining').then(() => { done = true; });
    for (const index of steps) {
      await delay(450);
      assert.equal(done, false, '选择流程提前结束');
      if (index === 1) await exec('workbench.action.quickOpenSelectNext');
      await exec(index === -1 ? 'workbench.action.closeQuickOpen' : 'workbench.action.acceptSelectedQuickOpenItem');
    }
    for (let i = 0; i < 50 && !done; i++) await delay(100);
    assert.ok(done, '等待校准选择结束超时');
    await command;
  };
  await interact(0, -1);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.ok(!fs.existsSync(path.join(root, 'backups', 'calibration')));
  log('训练统计 · 预览取消未写入');
  await interact(0, 0, 1);
  assert.equal(await readDay(), solved);
  assert.equal(fs.readdirSync(path.join(root, 'backups', 'calibration')).length, 1);
  await interact(0, 0);
  assert.equal(fs.readdirSync(path.join(root, 'backups', 'calibration')).length, 1);
  log('训练统计 · 确认校准、热力图和二次零变化通过');
  await interact(1, 0, 0, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.equal(await readDay(), solved + 1);
  log('训练统计 · 选择备份、预览、确认恢复与原始字节核对通过');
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
    if (cph) {
      await cph.activate();
      assert.ok(cph.isActive);
    }
    if (spec.install) {
      await vscode.commands.executeCommand('att.problems.focus');
      for (let i = 0; i < 50 && !ext.isActive; i++) await delay(100);
      assert.ok(ext.isActive, '安装版未通过视图或启动事件激活');
    } else await ext.activate();
    assert.equal(vscode.workspace.isTrusted, true, '隔离测试工作区未获得信任');
    const commands = await vscode.commands.getCommands(true);
    if (cph) assert.ok(commands.includes('cph.runTestCases'));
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
      const { external, live } = spec.fixtures;
      await checkCphImport(root, external);
      const { source: file, prob } = live;
      assert.equal(path.dirname(prob), path.join(runDir, '.cph'));
      assert.notEqual(prob, external.prob);
      const raw = fs.readFileSync(prob, 'utf8');
      const doc = await vscode.workspace.openTextDocument(file);
      await vscode.window.showTextDocument(doc);
      const commands = await lenses(doc.uri);
      assert.ok(commands.some((item) => item?.command === 'att.runSamples' && item.title.includes('(1)')));
      assert.equal(fs.readFileSync(prob, 'utf8'), raw);
      const changed = JSON.parse(raw);
      changed.tests.push({ input: '11', output: '43', id: 18 });
      fs.writeFileSync(prob, JSON.stringify(changed));
      assert.ok((await lenses(doc.uri)).some(item => item?.command === 'att.runSamples' && item.title.includes('(2)')));
      assert.equal(fs.readFileSync(prob, 'utf8'), JSON.stringify(changed));
      fs.writeFileSync(prob, raw);
      assert.ok((await lenses(doc.uri)).some(item => item?.command === 'att.runSamples' && item.title.includes('(1)')));
      assert.equal(fs.readFileSync(prob, 'utf8'), raw);
      await checkCustomReceiver(root);
      await vscode.workspace.getConfiguration('att').update('editor.codeLens', false, vscode.ConfigurationTarget.Global);
      assert.ok(!(await lenses(doc.uri)).some((item) => item?.command?.startsWith('att.')));
      await vscode.workspace.getConfiguration('att').update('editor.codeLens', true, vscode.ConfigurationTarget.Global);
      await exec('att.openProblemById', spec.id);
      log('CPH 共存 · 样例入库、实时刷新 1 → 2 → 1、提交入口、自定义端口实际收题与 CodeLens 开关通过');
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
    const calendar = await exec('att.getActivityHeatmap');
    assert.ok(calendar.totals.runs >= spec.attempts);
    assert.ok(calendar.days.length >= 365);
    await checkPanel('att.training', 'att.training');
    if (name === 'empty') await checkCalibration(root, log);
    await checkPanel('att.contest', 'att.training');
    await checkPanel('att.welcome', 'att.training');
    await checkPanel('att.openPanel', 'att.panel');
    await checkPanel('att.settings.open', 'att.settings');
    await checkPanel('att.templates.open', 'att.codeLibrary');
    const snippets = path.join(ext.extensionPath, 'resources', 'snippets');
    const catalog = JSON.parse(fs.readFileSync(path.join(snippets, 'catalog.json'), 'utf8'));
    assert.equal(catalog.length, 40);
    for (const item of catalog) assert.ok(fs.statSync(path.join(snippets, item.prefix + (item.language === 'cpp' ? '.cpp' : '.py'))).size > 0);
    await checkPanel('att.kouhu.open', 'att.kouhu');
    await checkPanel('att.stress.open', 'att.stress');
    log(spec.name + ' · 已打开独立对拍面板');
    // TreeView 的刷新是异步批处理，命令没有完成回执。避免在渲染过程中关闭测试窗口。
    await exec('att.problems.focus');
    await delay(1000);
    log(`${spec.name} · 全局路径、真实判题、进度、年度热力图、训练中心及题面、设置、口胡标签页通过`);
    fs.writeFileSync(path.join(runDir, spec.name + '.ok'), 'ok');
  } catch (error) {
    log(String(error.stack || error));
    throw error;
  }
}

module.exports = { run };
