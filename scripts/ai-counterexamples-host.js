'use strict';

// node scripts/ai-tests-host.js --hunt。只向系统临时副本注入点击与断言。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const chain = process.argv.includes('--chain') || process.env.ATT_AI_HUNT === 'chain';
const actual = chain ? 'n=int(input())\na=list(map(int,input().split()))\nprint(sum(a) if a[0] else 0)' :
  'a,b=map(int,input().split())\nprint(a+b if a else 0)';
const reference = (chain ? 'n=int(input())\n' : '') + 'print(sum(map(int,input().split())))';
const input = chain ? '3\n0 0 8\n' : '0 8\n';

function scaffold(store, scaffoldWorkdir, id) {
  const { problem } = store.upsertProblem({
    id, title: 'Sum' + id, description: chain ? '首行 n，求 n 个非负整数之和，1≤n≤3，元素≤9' : '计算两个非负整数之和',
    source_url: 'https://example.org/sum/' + id, tests: [{ input: chain ? '2\n1 1' : '1 1', output: '2' }],
  });
  scaffoldWorkdir(store.workDirFor(problem), problem, { language: 'python', templateText: actual, writeCphCache: false });
}

const replies = [
  [{ input, output: '8', intent: '首数为零' }, { input: chain ? '2\n2 3' : '2 3', output: '4', intent: '模型错算' },
    { input: '  ', output: '0' }],
  [{ input: chain ? '2\n0 9' : '0 9', output: '9', intent: '另一个零边界' }],
  { summary: '零分支遗漏', facts: ['参考为 8'], hypotheses: [{ reason: '漏加 b', location: '第 2 行' }], verification: ['复测 0 9'] },
];
function respond(req, res, n) {
  req.resume();
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(replies[n - 1]) } }] }));
}

function probe(post) {
  window.addEventListener('message', ({ data }) => {
    if (data?.type !== 'aiTestStep') return;
    const { step } = data;
    const find = selector => document.querySelector(selector);
    const check = value => { if (!value) throw Error(); };
    const click = selector => {
      const button = find(selector);
      check(button?.offsetWidth && !button.disabled);
      button.click();
    };
    try {
      if (step === 'hunt') {
        click('[data-tab="ai"]');
        find('#ai-input').value = '零边界错误';
        click('[data-ai="findCounterexamples"]');
      } else if (step === 'generate') {
        check(find('#gen-extra').value === '零边界错误' && find('#gen-code').checked);
        click('[data-generation="generate"]');
      } else if (step === 'verify') {
        check(find('[data-finding="pending"]') && find('.generation-issues').innerText.includes('无效'));
        click('[data-generation="verify"]');
      } else if (step === 'execute') {
        check(/if a(\[0\])? else 0/.test(find('[data-source="0"]').textContent));
        check(find('[data-source="1"]').textContent.includes('sum(map'));
        click('[data-generation="execute"]');
      } else if (step === 'evidence') {
        check(find('[data-finding="wa"]') && find('[data-finding="notReproduced"]'));
        check(find('.output-diff mark')?.textContent.includes('8') && find('.od-sides').innerText.includes('0'));
        click('[data-diff="spaces"]');
        click('[data-diff="layout"]');
        click('[data-diff="next"]');
      } else if (step === 'shrink') {
        check(find('#raw-input').textContent === '3\n0 0 8\n' && find('#history-seed').hidden);
        find('#shrink-settings').open = true;
        for (const [key, value] of Object.entries({ format: 'array', minN: 1, maxN: 3, min: 0, max: 9 })) {
          const el = find('#shrink-' + key);
          el.value = value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        click('#history-shrink');
      } else if (step === 'replay' || step === 'debug') {
        check(find('#raw-input').textContent === '2\n0 1\n' && find('#history-seed').hidden);
        click(step === 'replay' ? '#history-input' : '#history-debug');
      } else if (step === 'original') {
        click('#history-list button:last-child');
      } else if (step === 'history') {
        check(find('#history-diff mark') && find('#raw-input').textContent.endsWith('0 8\n') && find('#history-seed').hidden);
        click('#history-analyze');
      } else if (step === 'append') {
        check(find('#history-analysis-text').innerText.includes('零分支遗漏'));
        click('#history-append');
      } else if (step === 'duplicate') click('#history-append');
      else if (step === 'sidebar') {
        check(find('.tv-answer-source').innerText.includes('已核验') &&
          find('textarea[data-field="input"][data-index="1"]').value.endsWith('0 8\n'));
      } else if (step === 'fromFailure') click('[data-diff="hunt"]');
      else click('[data-generation="' + step + '"]');
      post({ type: 'aiTestResult', step, ok: true });
    } catch { post({ type: 'aiTestResult', step, ok: false }); }
  });
}

async function run({ ctx, vscode, exec, step, wait, root, log }) {
  const status = value => wait(() => ctx.aiState?.status === value);
  const pick = async index => {
    await delay(600);
    for (let i = 0; i < index; i++) await exec('workbench.action.quickOpenSelectNext');
    await exec('workbench.action.acceptSelectedQuickOpenItem');
  };
  await exec('att.openProblemById', 1);
  await exec('att.openPanel');
  await delay(1400);
  const progress = () => fs.readFileSync(ctx.store.progressFile, 'utf8');
  const before = progress();
  const brute = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root, 'project', 'brute.py')));
  await step('hunt');
  await status('configure');
  await step('generate');
  await status('done');
  assert.equal(ctx.aiState.candidates.length, 2);
  await step('verify');
  await status('confirm');
  const index = vscode.workspace.textDocuments.filter(doc => doc.uri.scheme === 'file' &&
    doc.uri.fsPath !== ctx.currentTarget.filePath && doc.uri.fsPath.endsWith('.py')).indexOf(brute);
  assert.ok(index >= 0);
  await pick(index);
  await status('reviewCode');
  await step('execute');
  await status('confirm');
  await pick(2);
  await status('done');
  assert.deepEqual(ctx.aiState.candidates.map(row => row.check.finding), ['wa', 'notReproduced']);
  for (const theme of ['Default Dark Modern', 'Default Light Modern', 'Default High Contrast']) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await delay(500);
    const cursor = ctx.aiState.candidates[0].check.diff.cursor;
    await step('evidence');
    await wait(() => ctx.aiState.candidates[0].check.diff.cursor !== cursor);
    log(theme + ' 高亮与导航通过');
  }
  await step('similar');
  await wait(() => ctx.aiState.status === 'done' && ctx.aiState.candidates.length === 3);
  assert.equal(ctx.aiState.candidates[0].check.finding, 'wa');
  await step('stress');
  await wait(() => vscode.window.activeTextEditor?.document.uri.scheme === 'att-stress');
  const review = vscode.window.activeTextEditor.document.getText().replace(/\r\n/g, '\n');
  assert.ok([actual, reference, input].every(text => review.includes(text)));
  await pick(1);
  await wait(() => ctx.stressPanel.run.phase === 'idle' && ctx.stressPanel.ready);
  assert.equal(ctx.stressPanel.record?.verdict, 'WA');
  const panel = ctx.stressPanel.panel;
  if (chain) await exerciseChain(ctx, vscode, step, log);
  await step('history', panel);
  await wait(() => ctx.stressPanel.analysis?.status === 'done');
  await step('append', panel);
  await pick(1);
  await wait(() => ctx.currentTarget.tests.length === 2);
  await step('duplicate', panel);
  await wait(() => ctx.stressPanel.feedback.includes('重复'));
  await exec('att.tests.open');
  await delay(900);
  await step('sidebar', ctx.testsView.view);
  const saved = JSON.parse(fs.readFileSync(ctx.currentTarget.testsPath, 'utf8')).tests;
  assert.equal(saved.length, 2);
  assert.equal(saved[1].input, input);
  assert.equal(saved[1].verified, true);
  assert.equal(saved[1].output, ctx.stressPanel.record.reference.stdout);
  assert.match(saved[1].output, /^8\r?\n$/);
  assert.equal(saved[1].answerSource, 'reference');
  assert.equal(progress(), before);
  log('同类、对拍、分析、追加与重复保护通过，训练及比赛进度未变化');
  await ctx.runAi('generateTests', { op: 'dismiss', requestId: ctx.aiState.requestId });
  await ctx.runTests({ singleIndex: 1 });
  await delay(500);
  await step('fromFailure', ctx.testsView.view);
  await status('configure');
  assert.equal(ctx.aiState.options.observation.input, input);
  assert.equal(progress(), before);
  log('侧栏单测 WA 发起找反例通过');
}

// 只替换隔离副本内对拍控制器的非模态通知。Quick Pick 与真实调试会话照常工作。
function installChain(root, ext) {
  require('./debug-host').copyAdapters(root, true);
  const file = path.join(ext, 'extension.js');
  const original = fs.readFileSync(file, 'utf8');
  const copy = original.replace(/("src\/controllers\/stress\.js"[^]*?\brequire\()"vscode"\)/, '$1"./dialogs")');
  assert.notEqual(copy, original, '缺少对拍控制器');
  fs.writeFileSync(file, copy);
  fs.writeFileSync(path.join(ext, 'dialogs.js'), 'module.exports = require(' + JSON.stringify(__filename) +
    ').dialogs(require("vscode"));');
}

function dialogs(vscode) {
  const window = Object.create(vscode.window);
  Object.defineProperty(window, 'showWarningMessage', { value: async (message, confirm) => {
    if (!confirm || !message.includes('完整审阅')) return;
    const doc = vscode.window.activeTextEditor?.document;
    assert.equal(doc?.uri.scheme, 'att-stress');
    const text = doc.getText().replace(/\r\n/g, '\n');
    assert.ok(text.includes(actual));
    if (!confirm.includes('调试')) assert.ok(text.includes(reference) && message.includes('跳过生成器'));
    return confirm;
  } });
  return { ...vscode, window };
}

async function exerciseChain(ctx, vscode, step, log) {
  const panel = ctx.stressPanel;
  const original = panel.record;
  const until = async (name, ready) => {
    for (let i = 0; i < 450; i++) {
      assert.ok(!panel.run.error, name);
      if (ready()) return;
      await delay(100);
    }
    log('等待超时 ' + name + ' · ' + panel.run.phase);
    assert.fail(name);
  };
  for (const action of ['shrink', 'replay']) {
    const parent = panel.record;
    await step(action, panel.panel);
    await until(action, () => panel.run.phase === 'idle' && panel.record?.parentId === parent.id);
    assert.equal(panel.record.input, '2\n0 1\n');
    assert.equal(panel.record.verdict, 'WA');
    assert.equal(panel.record.inputOrigin, 'ai');
    assert.equal(panel.record.originalId, original.id);
  }
  const source = vscode.Uri.file(ctx.currentTarget.filePath);
  const bp = new vscode.SourceBreakpoint(new vscode.Location(source, new vscode.Position(2, 0)));
  let hit;
  const tracker = vscode.debug.registerDebugAdapterTrackerFactory('debugpy', {
    createDebugAdapterTracker(session) {
      if (!session.configuration.attCounterexample) return;
      return { onDidSendMessage(event) {
        if (event.event === 'stopped' && event.body.reason === 'breakpoint') hit = { session, threadId: event.body.threadId };
      } };
    },
  });
  vscode.debug.addBreakpoints([bp]);
  try {
    await step('debug', panel.panel);
    await until('debugpy', () => hit);
    const { session, threadId } = hit;
    const { stackFrames: [frame] } = await session.customRequest('stackTrace', { threadId });
    assert.equal(frame.line, 3);
    assert.equal(path.relative(frame.source.path, source.fsPath), '');
    const check = await session.customRequest('evaluate', {
      expression: 'n == 2 and a == [0, 1]', frameId: frame.id, context: 'watch',
    });
    assert.equal(check.result, 'True');
    await session.customRequest('continue', { threadId });
    await until('调试收尾', () => panel.run.phase === 'idle');
  } finally {
    tracker.dispose();
    vscode.debug.removeBreakpoints([bp]);
    if (panel.run.phase !== 'idle') await vscode.commands.executeCommand('att.stress.stop');
  }
  panel.reveal();
  await until('打开历史', () => panel.panel.visible);
  await step('original', panel.panel);
  await until('回到原件', () => panel.record?.id === original.id);
  assert.equal(panel.record.input, input);
  log('同一 AI 候选 · 缩减与重放 WA，原文件第 3 行断点核对 n=2、a=[0,1]，原件未变');
}

module.exports = { reference, scaffold, respond, probe, run, installChain, dialogs, expectedCalls: replies.length };
