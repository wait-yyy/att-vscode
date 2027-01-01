'use strict';

// node scripts/stress-host.js --shrink。只在隔离副本内创建测试程序并操作真实 Webview。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const input = '8\n4 1 5 6 7 3 2 31\n';
const best = '1\n8\n';
function setup(project, file) {
  const header = 'n=int(input())\na=list(map(int,input().split()))\nassert n==len(a) and 1<=n<=8 and all(0<=x<=100 for x in a)\n';
  fs.writeFileSync(file, header + 'print(sum(a)+int(max(a)>=8))\n');
  fs.writeFileSync(path.join(project, 'reference.py'), header + 'print(sum(a))\n');
  fs.writeFileSync(path.join(project, 'generator.py'),
    'import sys\nsys.stdout.buffer.write(' + JSON.stringify(input) + '.encode())\n');
  fs.writeFileSync(path.join(project, 'invalid.py'), 'raise SystemExit(1)\n');
}

async function exercise({ ctx, ui, vscode, log, panel, dom, run, choose, wait, project, idle }) {
  const target = ctx.currentTarget;
  const tests = () => JSON.parse(fs.readFileSync(target.testsPath, 'utf8')).tests;
  const before = tests();
  ui.sources = { actual: target.filePath, reference: path.join(project, 'reference.py'), generator: path.join(project, 'generator.py') };
  await choose('actual-current');
  for (const role of ['reference', 'generator']) {
    ui.pick = role + '.py';
    await choose(role + '-pick');
  }
  await run('start', { values: { seed: 7, rounds: 1, timeoutMs: 3000, mode: 'strict' } });
  const parent = panel.record;
  assert.equal(parent.input, input);
  assert.equal(parent.verdict, 'WA');
  const first = await dom(null, { expandShrink: true });
  assert.ok(!first.enabled.includes('history-shrink'));
  const values = { 'shrink-format': 'array', 'shrink-minN': 1, 'shrink-maxN': 8,
    'shrink-min': 0, 'shrink-max': 100, 'shrink-timeMs': 60000, 'shrink-attempts': 64 };
  for (const [theme, name] of [['Default Light Modern', 'vscode-light'], ['Default High Contrast', 'vscode-high-contrast'],
    ['Default Dark Modern', 'vscode-dark']]) {
    await vscode.workspace.getConfiguration('workbench').update('colorTheme', theme, vscode.ConfigurationTarget.Global);
    await delay(550);
    const view = await dom(null, { values, narrow: true });
    assert.ok(view.enabled.includes('history-shrink') && view.theme.includes(name) && view.fits, theme);
  }
  log('三主题展开约束框，260px 无横向溢出，未声明格式禁止缩减');
  const shrink = async fields => {
    const epoch = panel.epoch;
    await dom('history-shrink', { values: fields });
    await wait(() => panel.epoch > epoch && idle(), '缩减结束');
    const view = await dom();
    assert.ok(!view.text.diagnostic, view.text.diagnostic);
    return view;
  };
  const invalid = await shrink({ 'shrink-max': 10 });
  assert.match(invalid.text['history-feedback'], /数组/);
  ui.reject = true;
  await shrink(values);
  ui.reject = false;
  assert.equal(panel.history.records.length, 1);
  ui.pick = 'invalid.py';
  const failed = await shrink({ 'shrink-format': 'custom' });
  assert.match(failed.text['shrink-status'], /自定义缩减器执行失败/);
  assert.equal(panel.record.id, parent.id);
  await dom('history-shrink', { values });
  await wait(() => panel.run.phase === 'shrinking' && panel.run.reduction.attempts >= 1, '验证原件');
  await dom('shrink-stop');
  await wait(idle, '取消缩减');
  assert.match((await dom()).text['shrink-status'], /取消/);
  assert.equal(panel.history.records.length, 1);
  const limited = await shrink({ 'shrink-attempts': 1 });
  assert.match(limited.text['shrink-status'], /用完尝试次数/);
  assert.equal(panel.record.id, parent.id);
  log('非法范围、拒绝审阅、手选自定义程序失败、运行中取消、单次预算均未写入');
  const result = await shrink(values);
  assert.ok(result.fits);
  assert.equal(result.text['shrink-original'], input);
  assert.equal(result.text['shrink-best'], best);
  assert.equal(result.text['raw-input'], best);
  assert.equal(panel.record.kind, 'shrink');
  assert.equal(panel.record.parentId, parent.id);
  assert.match(result.text.summary, /两次稳定 WA/);
  assert.equal(panel.history.records.length, 2);
  assert.deepEqual(tests(), before);
  log('8 个整数缩至单个 8，' + result.text['shrink-status']);
  await choose('copy-input');
  assert.equal(ui.clip, best);
  ui.accept = false;
  await choose('history-append');
  assert.deepEqual(tests(), before);
  ui.accept = true;
  await choose('history-append');
  const after = tests();
  assert.deepEqual(after.slice(0, -1), before);
  assert.equal(after.at(-1).input, best);
  assert.equal(after.at(-1).output.trim(), '8');
  await run('history-input');
  assert.equal(panel.record.input, best);
  assert.equal(panel.record.verdict, 'WA');
  await choose('original');
  assert.equal(panel.record.id, parent.id);
  await run('history-input');
  assert.equal(panel.record.input, input);
  assert.equal(panel.record.verdict, 'WA');
  assert.deepEqual(tests(), after);
  log('缩减结果复制原文一致，拒绝后不追加，确认后仅增加 1 条，原件和缩减结果分别重跑仍 WA');
  await choose('original');
  const count = panel.history.records.length;
  await dom('history-shrink', { expandShrink: true, values });
  await wait(() => panel.run.phase === 'shrinking' && panel.run.reduction.accepted > 0, '等待出现更小的候选');
  panel.panel.dispose();
  await wait(() => !ctx.tasks.running.has('stress') && !panel.panel, '关闭后终止在途任务');
  assert.equal(fs.readdirSync(path.join(ctx.storageRoot, 'counterexamples')).filter(f => f.endsWith('.json')).length, count);
  assert.deepEqual(tests(), after);
  log('已找到改进时关闭面板，未追加历史或测试');
}

module.exports = { setup, exercise };
