'use strict';

// 由 ai-tests-host.js --recommendations 在独立用户目录和临时扩展副本运行。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

function scaffold(store, scaffoldWorkdir, id) {
  const { problem } = store.upsertProblem({
    id, title: '本地图题 ' + id + ' <img src=x>', tags: id === 4 ? ['DP'] : ['图论'],
    difficulty: id === 1 ? 'easy' : 'medium', listKey: 'old', listName: '来源', collections: ['extra'],
    source_url: 'https://fixture.invalid/' + id, tests: [{ input: '1', output: '1' }],
  });
  scaffoldWorkdir(store.workDirFor(problem), problem, { language: 'python', templateText: 'print(1)', writeCphCache: false });
}

function history(store) {
  store.saveLists([{ key: 'old', name: '来源' }, { key: 'extra', name: '收藏' }]);
  for (const verdict of ['WA', 'WA']) store.recordRun({ problemId: 2, verdict, channel: 'local' });
}

function respond(req, res, n, root) {
  req.resume();
  req.on('end', () => {
    if (n === 2) {
      res.once('close', () => fs.writeFileSync(path.join(root, 'aborted'), ''));
      fs.writeFileSync(path.join(root, 'pending'), '');
      return;
    }
    const content = JSON.stringify({ ids: [3, 3, 999, 4, '1', { id: 2, url: 'https://fake.invalid/' }, 2],
      title: '伪造标题', url: 'https://fake.invalid/', description: '伪造内容' });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
}

function probe(post) {
  const find = selector => document.querySelector(selector);
  const check = ok => { if (!ok) throw Error('check'); };
  const until = async fn => {
    for (let i = 0; i < 80; i++) {
      if (fn()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw Error('timeout');
  };
  const note = text => until(() => find('#r-status')?.textContent.includes(text));
  const generate = async ai => {
    await until(() => find('[data-act="recommend"]'));
    find('[data-act="recommend"]').click();
    await until(() => find('#r-tags option') && !find('#r-body').disabled);
    find('#r-topic').value = '图论';
    find('#r-count').value = '5';
    find('#r-difficulty').value = 'medium';
    find('#r-ai').checked = ai;
    find('#r-form button').click();
    await until(() => find('#r-list'));
    const rows = [...document.querySelectorAll('#r-rows button')];
    check(rows.length === 3 && rows.every(b => b.textContent.includes('本地图题 ' + b.dataset.id)));
    check(new Set(rows.map(b => b.dataset.id)).size === 3 && !find('#r-rows img, #r-rows a'));
    const text = find('#r-output').textContent;
    check(text.includes('还差 2 题') && text.includes('WA') && !/999|伪造|fake/.test(text));
    if (ai) check(rows[0].dataset.id === '3' && text.includes('采纳 2 个有效编号'));
  };
  window.addEventListener('message', async ({ data }) => {
    if (data.type !== 'aiTestStep') return;
    const step = data.step;
    let ok = false;
    try {
      if (step === 'ai') await generate(true);
      else if (step.startsWith('width-')) {
        await until(() => document.body.classList.contains('vscode-' + step.slice(6)));
        const main = find('main');
        for (const width of [260, 320]) {
          main.style.width = width + 'px';
          for (const el of [main, find('#recommend'), find('#r-output'), find('#r-rows')]) {
            check(el.scrollWidth <= el.clientWidth + 1);
          }
        }
        main.style.width = '';
      } else if (step === 'pending') {
        find('#r-form button').click();
        await note('请求 AI');
      } else if (step === 'cancel') {
        find('#r-cancel').click();
        await note('已取消');
        check(!find('#r-list'));
      } else if (step.startsWith('open-')) {
        await generate(false);
        find('#r-rows [data-id="' + step.slice(5) + '"]').click();
      } else if (step === 'list') {
        await generate(false);
        find('#r-rows input[value="1"]').click();
        check(find('#r-picked').textContent.includes('已选 2 / 5'));
        find('#r-name').value = '图论周练';
        find('#r-list').click();
        await note('已创建');
        find('#r-list').click();
        await note('同名');
      } else if (step === 'contest') {
        find('#r-minutes').value = '15';
        find('#r-contest').click();
      } else if (step === 'cancelled') await note('已取消选题');
      else if (step === 'live') await until(() => find('#countdown'));
      else if (step === 'existing') {
        await generate(false);
        find('#r-contest').click();
        await note('已有进行中');
      } else throw Error('step');
      ok = true;
    } finally { post('aiTestResult', { step, ok }); }
  });
}

function install(ext) {
  const file = path.join(ext, 'media/training.js');
  const source = fs.readFileSync(file, 'utf8'), ready = "post('ready');";
  assert.ok(source.includes(ready));
  fs.writeFileSync(file, source.replace(ready, '(' + probe.toString() + ')(post);\n  ' + ready));
}

async function run({ ctx, vscode, exec, step, wait, root, log }) {
  const { Store } = require('../src/core/store');
  const read = () => new Store({ root: ctx.store.root });
  const before = read().problems();
  const dirs = before.map(p => ctx.store.findWorkDir(p.id));
  const show = async () => {
    await exec('att.training');
    await wait(() => ctx.training.ready);
    await delay(200);
  };
  await show();
  const check = name => step(name, ctx.training.panel);
  await check('ai');
  for (const [theme, kind, css] of [['Default Dark Modern', 2, 'dark'], ['Default Light Modern', 1, 'light'],
    ['Default High Contrast', 3, 'high-contrast']]) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await wait(() => vscode.window.activeColorTheme.kind === kind);
    await delay(350);
    await check('width-' + css);
  }
  await check('pending');
  await wait(() => fs.existsSync(path.join(root, 'pending')));
  await check('cancel');
  await wait(() => fs.existsSync(path.join(root, 'aborted')));
  for (const id of [3, 2, 1]) {
    await check('open-' + id);
    await wait(() => ctx.currentTarget?.problem?.id === id);
    await show();
  }
  await check('list');
  const fresh = read();
  const list = fresh.findListByName('图论周练');
  assert.ok(list);
  assert.equal(fresh.lists().length, 3);
  assert.deepEqual(fresh.problems(), before.map(p => [2, 3].includes(p.id)
    ? { ...p, collections: [...p.collections, list.key] } : p));
  assert.deepEqual(before.map(p => fresh.findWorkDir(p.id)), dirs);
  await check('contest');
  await delay(600);
  await exec('workbench.action.closeQuickOpen');
  await check('cancelled');
  assert.equal(read().loadProgress().contests.length, 0);
  await check('contest');
  await delay(600);
  await exec('workbench.action.acceptSelectedQuickOpenItem');
  await check('live');
  const [contest] = read().loadProgress().contests;
  assert.equal(contest.deadline - contest.start, 900000);
  assert.deepEqual(contest.problems.map(p => p.id).sort(), [2, 3]);
  assert.equal(contest.name, '图论周练');
  await check('existing');
  assert.equal(read().loadProgress().contests.length, 1);
  log('图论三题逐题打开，额外归属 #2、#3，原分组与路径保留，15 分钟模拟赛回读通过');
}

module.exports = { install, scaffold, history, respond, run, expectedCalls: 2 };
