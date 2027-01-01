'use strict';

// 由 node scripts/ai-tests-host.js --contest-review 在一次性扩展副本中执行。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

function scaffold(store, scaffoldWorkdir, id) {
  const { problem } = store.upsertProblem({
    id, title: '隔离题目 ' + id + ' <img src=x> [跳转](command:fixture)',
    source_url: 'https://example.org/review/' + id, tests: [{ input: '1', output: '2' }],
  });
  scaffoldWorkdir(store.workDirFor(problem), problem, { language: 'python', templateText: 'print(2)', writeCphCache: false });
}

function history(store) {
  const { startContest } = require('../src/core/contest');
  const { recordRun } = require('../src/core/progress');
  const start = Date.parse('2025-12-31T23:50:00Z');
  const create = (list, name, when) => startContest(list, { name, minutes: 30, ids: [1, 2] }, id => store.getProblem(id), when);
  let progress = { ...store.loadProgress(), contests: create([], '跨年历史', start) };
  for (const [problemId, verdict, channel, ms] of [[1, 'AC', 'local', -5], [1, 'WA', 'local', 20],
    [1, 'TLE', 'oj', 300], [1, 'AC', 'local', 900000], [2, 'WA', 'oj', 950000],
    [2, 'AC', 'oj', 1800000], [2, 'AC', 'local', 1810000]]) {
    const input = { problemId, verdict, channel, startedAt: start + ms - 1 };
    progress = recordRun(progress, input, new Date(start + ms)).progress;
  }
  progress.contests = create(progress.contests, '零通过', start + 3600000);
  progress.contests = create(progress.contests, '进行中', Date.now());
  store.saveProgress(progress);
}

function respond(req, res, n, root) {
  req.resume();
  req.on('end', () => {
    const mark = label => fs.writeFileSync(path.join(root, label + n), '');
    if (n >= 3) {
      res.once('close', () => mark('cancelled'));
      mark('pending');
      return;
    }
    const content = JSON.stringify({
      items: [{ problem: 'B', choice: n === 1 ? 'memory' : 'boundary', attempts: 999, reason: '断定不会图论' },
        { problem: 'A', choice: 'complexity' }], plan: 'pairs',
    });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
}

function probe(post) {
  const find = selector => document.querySelector(selector);
  const check = value => { if (!value) throw Error('check'); };
  const click = act => find('[data-act="' + act + '"]').click();
  const select = id => {
    const el = find('#review');
    el.value = id;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const until = async fn => {
    for (let i = 0; i < 70; i++) {
      if (fn()) return;
      await new Promise(r => setTimeout(r, 50));
    }
    throw Error('timeout');
  };
  window.addEventListener('message', async ({ data }) => {
    if (data.type !== 'aiTestStep') return;
    const step = data.step;
    const article = () => find('.review-panel article');
    const note = text => until(() => find('.review-note')?.textContent.includes(text));
    let ok = false;
    try {
      if (step === 'history') {
        await until(() => find('#review'));
        check(find('#countdown') && find('#review').options.length === 2);
        click('previewReview');
        await until(() => article()?.textContent.includes('通过 0 / 2 题'));
        select('1');
        check(!article());
      } else if (step === 'facts') {
        click('previewReview');
        await until(() => article()?.textContent.includes('跨年历史'));
        const text = article().textContent;
        check(text.includes('通过 1 / 2 题') && text.includes('总尝试 4 次') && text.includes('00:15:00'));
        check(text.includes('截止后返回') && text.includes('赛后补练') && !article().querySelector('img, a'));
      } else if (step === 'unsupported') {
        click('analyzeReview');
        await note('未采用');
        check(article().textContent.includes('未生成'));
      } else if (step === 'advice') {
        click('analyzeReview');
        await note('已附上');
        const text = article().textContent;
        check(text.includes('建议补题顺序') && text.includes('边界条件') && !/图论|999 次/.test(text));
      } else if (step.startsWith('save-')) {
        click('saveReview');
        await note(step.slice(5));
      } else if (step.startsWith('width-')) {
        check(document.body.classList.contains('vscode-' + step.slice(6)));
        const main = find('main');
        for (const width of [260, 320]) {
          main.style.width = width + 'px';
          for (const el of [main, find('.review-panel'), article()]) check(el.scrollWidth <= el.clientWidth + 1);
          for (const b of find('.review-panel').querySelectorAll('button')) {
            check(b.offsetWidth && b.getBoundingClientRect().right <= main.getBoundingClientRect().right + 1);
          }
        }
        main.style.width = '';
      } else if (step === 'pending') {
        click('analyzeReview');
        await note('正在生成');
        check(find('[data-act="saveReview"]').disabled);
      } else if (step === 'stop') {
        click('cancelReview');
        await note('已取消 AI');
      } else if (step === 'switch') {
        select('2');
        check(!article());
        select('1');
      } else throw Error('step');
      ok = true;
    } finally { post('aiTestResult', { step, ok }); }
  });
}

function install(ext) {
  const file = path.join(ext, 'media/training.js');
  const source = fs.readFileSync(file, 'utf8');
  const ready = "post('ready');";
  assert.ok(source.includes(ready));
  fs.writeFileSync(file, source.replace(ready, '(' + probe.toString() + ')(post);\n  ' + ready));
}

async function run({ ctx, vscode, exec, step, wait, root, log }) {
  const original = fs.readFileSync(ctx.store.progressFile);
  const marker = name => wait(() => fs.existsSync(path.join(root, name)));
  const pathFor = name => path.join(root, 'project', name);
  await exec('att.contest');
  await wait(() => ctx.training.ready);
  const panel = ctx.training.panel;
  const check = name => step(name, panel);
  let pick;
  ctx.training.review.dialogs = {
    async showSaveDialog(options) {
      assert.deepEqual(options.filters.Markdown, ['md']);
      return pick ? vscode.Uri.file(pathFor(pick)) : undefined;
    },
  };
  await check('history');
  await check('facts');
  await check('unsupported');
  await check('save-已取消保存');
  pick = '事实.md';
  await check('save-已保存');
  const facts = fs.readFileSync(pathFor(pick), 'utf8');
  assert.ok(facts.includes('未生成') && facts.includes('总尝试 4 次'));
  await check('advice');
  await check('save-未覆盖');
  assert.equal(fs.readFileSync(pathFor(pick), 'utf8'), facts);
  pick = 'missing/复盘.md';
  await check('save-写入失败');
  pick = '复盘.md';
  await check('save-已保存');
  const saved = fs.readFileSync(pathFor(pick), 'utf8');
  assert.equal(saved, ctx.training.review.preview.markdown);
  assert.equal(saved.split('## AI')[0], facts.split('## AI')[0]);
  assert.ok(saved.includes('## AI 推测') && !/999 次|图论/.test(saved));
  for (const [theme, kind, css] of [['Default Dark Modern', 2, 'dark'], ['Default Light Modern', 1, 'light'],
    ['Default High Contrast', 3, 'high-contrast']]) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await wait(() => vscode.window.activeColorTheme.kind === kind);
    await delay(400);
    await check('width-' + css);
  }
  for (const [n, action] of [[3, 'stop'], [4, 'switch'], [5, 'close']]) {
    if (n === 5) await check('facts');
    await check('pending');
    await marker('pending' + n);
    if (action === 'close') panel.dispose();
    else await check(action);
    await marker('cancelled' + n);
  }
  assert.deepEqual(fs.readFileSync(ctx.store.progressFile), original);
  log('两份 Markdown 回读一致，取消、切场、关闭均断连，进度文件未变');
}

module.exports = { install, scaffold, history, respond, run, expectedCalls: 5 };
