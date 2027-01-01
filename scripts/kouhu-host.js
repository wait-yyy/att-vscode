'use strict';

// 只加载在 scripts/ai-tests-host.js 创建的临时扩展和回环服务。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const wrong = 'a,b=map(int,input().split())\nprint(a+b if a else 0)';
const fixed = 'a,b=map(int,input().split())\nprint(a+b)';

function scaffold(store, scaffoldWorkdir, id) {
  const { problem } = store.upsertProblem({ id, title: 'Sum' + id, description: '读入两个非负整数，输出和。',
    source_url: 'https://example.org/sum/' + id, tests: [{ input: '1 1', output: '2' }] });
  scaffoldWorkdir(store.workDirFor(problem), problem, {
    language: 'python', templateText: '# PRESERVE_' + id, writeCphCache: false,
  });
}

function respond(req, res, n) {
  const check = {
    direction: '求和', logic: '核对操作', proof: '核对等式', cost: '常数空间', boundary: '零边界',
    missingSteps: n === 1 ? ['读入数量'] : [], questions: n <= 2 ? [n === 1 ? '读几个数？' : '零如何处理？'] : [],
    suggestions: ['建议仅供参考'],
  };
  const replies = [check, check, check, { explicitSteps: ['读入并求和'], code: wrong, pendingDecisions: [], omissions: [] },
    { passed: true, violations: [], reviewedOmissions: [] },
    { reference: { language: 'python', code: 'print(sum(map(int,input().split())))' } },
    { generator: { language: 'python', code: 'print(0,8)' } }];
  req.resume();
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(replies[n - 1]) } }] }));
}

function probe(post) {
  window.addEventListener('message', ({ data }) => {
    if (data.type !== 'aiTestStep') return;
    const step = data.step;
    const el = id => document.getElementById('kp-' + id);
    const check = value => { if (!value) throw Error(); };
    const click = id => { check(el(id)?.offsetWidth && !el(id).disabled); el(id).click(); };
    const input = (id, value) => {
      el(id).value = value;
      el(id).dispatchEvent(new Event('input', { bubbles: true }));
    };
    const has = text => document.body.innerText.includes(text);
    try {
      if (step === 'first') {
        input('narration', '求和');
        check(el('generate').disabled);
        click('check');
      } else if (step === 'second' || step === 'third') {
        check(el('generate').disabled && has(step === 'second' ? '读几个数' : '零如何处理'));
        input('decision', step === 'second' ? '读两个数' : '包括零也相加');
        click('check');
      } else if (step === 'generate') {
        check(has('包括零也相加') && has('读两个数') && has('AI 建议'));
        click('generate');
      } else if (step === 'noReference') {
        check(has('AC'));
        el('setup').open = true;
        click('stress');
      } else if (step === 'draft-reference') {
        check(has('请先选择或生成参考解') && has('AC'));
        click(step);
      } else if (step === 'evidence') {
        check(has('WA') && has('0 8') && has('AC') && has('首差') && el('replay')?.offsetWidth);
        check(document.documentElement.scrollWidth <= window.innerWidth + 2);
      } else if (step === 'narrow') {
        check(window.innerWidth <= 480 && document.documentElement.scrollWidth <= window.innerWidth + 2);
        check(el('samples').offsetWidth && el('replay').offsetWidth && has('WA'));
      } else if (step === 'fix') {
        el('setup').open = true;
        check(el('reference')?.value.includes('sum(') && !el('generator'));
        input('code', 'a,b=map(int,input().split())\nprint(a+b)');
        check(!el('dirty').hidden);
        click('save');
      } else if (step === 'reopened') {
        check(has('AC') && has('PASS') && has('此版本已写入') && el('code').value.endsWith('print(a+b)'));
      } else if (step === 'other') {
        check(!el('code') && !document.querySelector('[data-history]') && !el('narration').value);
      } else click(step);
      post({ type: 'aiTestResult', step, ok: true });
    } catch { post({ type: 'aiTestResult', step, ok: false }); }
  });
}

async function run({ ctx, vscode, exec, step, wait, log }) {
  await exec('att.openProblemById', 1);
  await exec('att.kouhu.open');
  await delay(1300);
  const panel = ctx.kouhuPanel;
  const file = ctx.currentTarget.filePath;
  const tests = ctx.currentTarget.testsPath;
  const read = name => fs.readFileSync(name, 'utf8');
  const before = [file, tests, ctx.store.progressFile].map(read);
  const rows = () => panel.history;
  const original = () => assert.deepEqual([file, tests, ctx.store.progressFile].map(read), before);
  const dom = async name => { await delay(180); await step(name, panel.panel); };
  const done = async count => {
    const finished = () => !panel.busy && rows().length === count;
    try {
      await wait(finished);
    } catch {
      log('等待第 ' + count + ' 条记录，现有 ' + rows().length + ' 条，任务' + (panel.busy ? '进行中' : '已结束'));
      if (!panel.busy) throw Error('记录缺失');
      await wait(finished);
    }
    if (rows()[0]?.kind !== 'write') original();
  };
  let lastPreview;
  const pick = async (title, yes = true) => {
    await wait(() => vscode.window.activeTextEditor?.document.uri.scheme === 'att-kouhu' &&
      vscode.window.activeTextEditor.document.uri.path.includes(title) && vscode.window.activeTextEditor.document !== lastPreview);
    lastPreview = vscode.window.activeTextEditor.document;
    const text = vscode.window.activeTextEditor.document.getText().replace(/\r\n/g, '\n');
    if (title === '待测解' || title === '写入候选') assert.ok([fixed, wrong].includes(text));
    if (title === '参考解') assert.ok(text.includes('sum('));
    if (title === '生成器') assert.ok(text.includes('0,8'));
    await delay(520);
    if (yes) await exec('workbench.action.quickOpenSelectNext');
    await exec('workbench.action.acceptSelectedQuickOpenItem');
    log((yes ? '确认 ' : '拒绝 ') + title);
  };
  const diff = async (name, before) => {
    await dom(name);
    await wait(() => vscode.window.tabGroups.all.some(group => group.tabs.some(tab =>
      tab.input instanceof vscode.TabInputTextDiff && tab.label.includes(before))));
    await wait(() => !panel.busy);
    original();
  };
  for (const [i, name] of ['first','second','third','generate'].entries()) {
    await dom(name);
    await done(i + 1);
    assert.equal(rows()[0].ready, i === 2);
  }
  assert.equal(rows()[0].code, wrong);
  await diff('source', '当前源码');
  for (const yes of [false, true]) {
    await dom('samples');
    await pick('待测解', yes);
    await done(yes ? 5 : 4);
  }
  assert.equal(rows()[0].samples.verdict, 'AC');
  for (const name of ['noReference','draft-reference','draft-generator']) {
    await dom(name);
    await done(5);
  }
  await dom('stress');
  for (const role of ['待测解','参考解','生成器']) await pick(role);
  await done(6);
  assert.equal(rows()[0].stress.verdict, 'WA');
  assert.equal(rows()[0].replay.input.trim(), '0 8');
  for (const theme of ['Default Dark Modern', 'Default Light Modern', 'Default High Contrast']) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await delay(480);
    await dom('evidence');
    log(theme + ' 反例与首差通过');
  }
  await exec('workbench.action.minimizeOtherEditors');
  await delay(650);
  await dom('narrow');
  await exec('workbench.action.evenEditorWidths');
  panel.dispose();
  await exec('att.kouhu.open');
  await delay(1100);
  await dom('fix');
  await done(7);
  assert.equal(rows()[0].previousCode, wrong);
  assert.ok(!rows()[0].samples && !rows()[0].stress);
  await diff('previous','前一版');
  await dom('samples');
  await pick('待测解');
  await done(8);
  await dom('replay');
  await pick('待测解');
  await pick('参考解');
  await done(9);
  assert.equal(rows()[0].stress.verdict, 'PASS');
  assert.equal(rows()[0].samples.verdict, 'AC');
  await vscode.workspace.getConfiguration('att').update('tests.autoRunOnSave', true, vscode.ConfigurationTarget.Global);
  await delay(300);
  for (const yes of [false, true]) {
    await dom('write');
    await pick('写入候选', yes);
    await done(yes ? 10 : 9);
  }
  await delay(500);
  assert.equal(read(file).replace(/\r\n/g, '\n'), fixed);
  assert.deepEqual([tests, ctx.store.progressFile].map(read), before.slice(1));
  assert.ok(!ctx.lastResult && !ctx._runBusy && !ctx.buildState().chat.turns.length);
  panel.dispose();
  await exec('att.kouhu.open');
  await delay(1100);
  await dom('reopened');
  await exec('att.openProblemById', 2);
  await delay(550);
  await dom('other');
  assert.equal(rows().length, 10);
  log('原稿、10 条历史、写入与执行隔离、重开及切题通过');
}

module.exports = { scaffold, respond, probe, run, expectedCalls: 7 };
