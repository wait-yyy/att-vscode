'use strict';

// node scripts/build.js && node scripts/stress-host.js --history
// 两次启动使用独立临时配置，仅共享本次合成的题库和程序。
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const input = '  1  \r\n\r\n\tend \t\n\n';
const reference = 'aa 1 bb 2 \r\n' + input;
const actual = 'aa 4 bb 8 \r\n' + input;

function setup(project, file) {
  fs.writeFileSync(file, "import sys\nsys.stdout.buffer.write(b'aa 4 bb 8 \\r\\n' + sys.stdin.buffer.read())\n");
  fs.writeFileSync(path.join(project, 'reference.py'),
    "import sys\nsys.stdout.buffer.write(b'aa 1 bb 2 \\r\\n' + sys.stdin.buffer.read())\n");
  fs.writeFileSync(path.join(project, 'generator.py'),
    "import sys\nr=input().split()[1]\nsys.stdout.buffer.write(b'  '+r.encode()+b'  \\r\\n\\r\\n\\tend \\t\\n\\n')\n");
}

async function exercise({ root, ctx, ui, vscode, log, phase, panel, dom, run, choose, wait, project, exec }) {
  const target = ctx.currentTarget;
  const tests = () => JSON.parse(fs.readFileSync(target.testsPath, 'utf8')).tests;
  const original = tests();
  const dir = path.join(root, 'library', 'counterexamples');
  ui.sources = { actual: target.filePath, reference: path.join(project, 'reference.py'), generator: path.join(project, 'generator.py') };
  if (phase === 'capture') {
    await choose('actual-current');
    for (const role of ['reference', 'generator']) {
      ui.pick = role + '.py';
      await choose(role + '-pick');
    }
    fs.writeFileSync(dir, 'fixture', { flag: 'wx' });
    const view = await run('start', { values: { seed: 7, rounds: 2, timeoutMs: 3000, mode: 'strict', stopOnFailure: false } });
    assert.equal(view.text.failed, '2');
    assert.equal(ctx.stressResult.result.lastRound.params.round, 2);
    assert.equal(panel.history.records.length, 1);
    assert.equal(panel.record.params.round, 1);
    assert.equal(panel.record.input, input);
    assert.equal(panel.record.reference.stdout, reference);
    assert.equal(panel.record.actual.stdout, actual);
    assert.match(ui.warning, /写入失败/);
    assert.equal(fs.readFileSync(dir, 'utf8'), 'fixture');
    fs.unlinkSync(dir);
    await choose('history-retry');
    assert.match((await dom()).text['history-feedback'], /已保存/);
    log('模拟目录不可写，首错原文仍可用，移除本次临时障碍后点击重试成功');
    assert.equal(fs.readdirSync(dir).length, 1);
    assert.equal(view.marks, 2);
    fs.writeFileSync(ui.sources.generator, 'print("changed")\n');
    log('第一次启动 · 继续运行 2 次 WA，仅保存第 1 轮，双端输出、空行、混合换行及尾空白一致');
    return;
  }
  assert.equal(ctx.stressResult, null);
  const parent = panel.record;
  assert.equal(parent.input, input);
  assert.equal(parent.params.seed, 7);
  for (const [theme, name] of [['Default Light Modern', 'vscode-light'], ['Default High Contrast', 'vscode-high-contrast'],
    ['Default Dark Modern', 'vscode-dark']]) {
    await vscode.workspace.getConfiguration('workbench').update('colorTheme', theme, vscode.ConfigurationTarget.Global);
    await delay(550);
    const view = await dom(null, { narrow: true });
    assert.ok(view.theme.includes(name) && view.fits, name);
    assert.equal(view.marks, 2);
    assert.equal(view.text['raw-input'], input);
    assert.equal(view.text['raw-reference'], reference);
    assert.equal(view.text['raw-actual'], actual);
  }
  for (const [field, text] of Object.entries({ input, reference, actual })) {
    await choose('copy-' + field);
    assert.equal(ui.clip, text);
  }
  await choose('next');
  assert.match((await dom()).text['history-diff'], /第 2 处/);
  log('第二次启动 · 真实历史详情、三主题 260px、三份复制内容与下一处高亮通过');
  const direct = await run('history-input');
  assert.match(direct.text.summary, /跳过生成器.*输入一致/);
  assert.equal(panel.record.parentId, parent.id);
  assert.equal(panel.record.actual.stdout, actual);
  assert.equal(panel.record.reference.stdout, reference);
  assert.equal(panel.record.generator.verdict, 'SKIPPED');
  await choose('original');
  const replay = await run('history-seed');
  assert.match(ui.review, /生成器版本已变化/);
  assert.match(replay.text.summary, /输入与首次失败不同/);
  assert.equal(panel.record.inputMatch, false);
  assert.equal(panel.record.parentId, parent.id);
  assert.equal(panel.history.records.length, 3);
  await choose('original');
  assert.equal(panel.record.id, parent.id);
  assert.equal(panel.record.input, input);
  log('改生成器后原文重跑两解精确回显，种子重放提示版本及输入不同，原件与两条关联结果共存');
  await choose('history-append');
  assert.equal(ui.confirmations, 1);
  assert.deepEqual(tests(), original);
  ui.accept = true;
  await choose('history-append');
  assert.match((await dom()).text['history-feedback'], /已加入/);
  await choose('history-append');
  assert.match((await dom()).text['history-feedback'], /重复/);
  assert.equal(ui.confirmations, 2);
  const rows = tests();
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.slice(0, 1), original);
  assert.equal(rows[1].input, input);
  assert.equal(rows[1].output, reference);
  assert.equal(rows[1].reference.version, parent.programs.reference.version);
  assert.equal(rows[1].verified, true);
  // 在侧栏获取焦点之前，依次激活两道题的编辑器，核对实际活动文档和扩展目标。
  async function switchTo(id, file) {
    const uri = vscode.Uri.file(file);
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preview: false, preserveFocus: false });
    // 先在第一组打开目标，再聚焦该组，避免之前的 Webview 延迟获得焦点。
    await exec('workbench.action.focusFirstEditorGroup');
    await wait(() => vscode.window.activeTextEditor?.document === doc, '激活编辑器 ' + id);
    await wait(() => ctx.currentTarget?.problem.id === id, '切换第 ' + id + ' 题');
  }
  await switchTo(2, path.join(ctx.store.findWorkDir(2), 'main.py'));
  assert.equal(panel.history.records.length, 0);
  await switchTo(1, target.filePath);
  assert.equal(panel.history.records.length, 3);
  log('切题历史隔离，切回原题恢复 3 条记录');
  await exec('att.tests.open');
  await wait(() => ctx.testsView.view?.visible, '测试侧栏');
  const sidebar = ctx.testsView.view.webview;
  let label;
  const listener = sidebar.onDidReceiveMessage(m => { if (m.type === 'answerLabel') label = m.label; });
  for (let attempt = 0; attempt < 40 && !label; attempt++) {
    await sidebar.postMessage({ type: 'checkSource' });
    await delay(100);
  }
  listener.dispose();
  assert.match(label || '', /参考解.*已核验.*reference\.py/);
  log('取消零写入，确认后再次点击判重，原例保留，仅新增 1 例，侧栏标明参考解与版本');
  await exec('att.stress.open');
  await choose('original');
  fs.writeFileSync(ui.sources.reference, 'print("partial")\nraise SystemExit(1)\n');
  const failed = await run('history-input');
  assert.equal(panel.record.reference.verdict, 'RE');
  assert.ok(!failed.enabled.includes('history-append'));
  assert.deepEqual(tests(), rows);
  const broken = path.join(dir, fs.readdirSync(dir).find(file => file.endsWith(panel.record.id + '.json')));
  fs.writeFileSync(broken, '{');
  await choose('history-refresh');
  assert.match((await dom()).text['history-warning'], /1 条损坏/);
  assert.equal(fs.readFileSync(broken, 'utf8'), '{');
  assert.equal(panel.history.records.length, 3);
  log('参考解部分输出后 RE 不可加入测试，损坏记录跳过且保留，其他三条仍可读');
}

module.exports = { setup, exercise };
