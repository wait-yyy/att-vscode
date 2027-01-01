'use strict';

// 与 AI 候选联测共用隔离启动器。node scripts/ai-tests-host.js --analysis
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { code, problem, complexity, review } = require('../test/fixtures/code-analysis');

function scaffold(store, scaffoldWorkdir, id) {
  const { problem: saved } = store.upsertProblem({
    ...problem, id, constraints: id === 1 ? problem.constraints : '',
    title: problem.title + id, source_url: 'https://example.org/analysis/' + id,
  });
  scaffoldWorkdir(store.workDirFor(saved), saved, { language: 'cpp', templateText: code, writeCphCache: false });
}

// 仅核对本地合成题目，不输出原始消息或请求头。
function respond(req, res, n, root) {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    const marker = name => fs.writeFileSync(path.join(root, name + n), '');
    let content;
    try {
      const { messages } = JSON.parse(body);
      const system = messages[0].content;
      const user = messages.at(-1).content;
      if (n <= 6) {
        assert.ok(user.includes(problem.constraints) && user.includes('1200 ms') && user.includes('64 MB'));
        assert.ok(user.includes('8 |     for') && user.includes('9 |       for') && user.includes('// draft'));
        assert.ok(!user.includes(root) && !user.includes('example.org'));
        assert.ok(system.includes(n === 1 ? 'timeRisk' : 'severity'));
        if (n >= 3) assert.ok(user.includes('// changed'));
        if (n === 4 || n === 6) {
          marker('pending');
          res.once('close', () => marker('cancelled'));
          return;
        }
        content = n === 3 ? 'invalid-fixture' : JSON.stringify(n === 1 ? complexity : review);
      } else if (n === 7) {
        assert.ok(user.includes('范围与提示：未单列') && !user.includes('// draft'));
        content = JSON.stringify({ ...complexity, assumptions: '范围未知，假设 n 为正整数' });
      } else if (n < 11) {
        assert.ok(system.includes(['提示阶梯', '帮选手找 bug', '高质量题解'][n - 8]));
        content = '已核对旧入口 ' + n;
      } else {
        assert.ok(n === 11 && system.includes('professional translator'));
        content = JSON.stringify({ ...problem, title: '本机翻译结果' });
      }
    } catch {
      marker('failed');
      res.writeHead(500).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
}

function probe(post) {
  window.addEventListener('message', event => {
    if (event.data?.type !== 'aiTestStep') return;
    const { step } = event.data;
    const find = selector => document.querySelector(selector);
    const check = condition => { if (!condition) throw Error(); };
    const click = selector => { check(find(selector)?.offsetWidth); find(selector).click(); };
    try {
      const card = find('.ai-analysis');
      const text = card?.innerText;
      if (step === 'complexity-line') {
        for (const label of ['双重循环', 'O(Σ n²)', 'O(max n)', '超时风险', '超内存风险', '元素和的平方', '第 8 行']) check(text.includes(label));
        click('[data-analysis="locate"]');
      } else if (step === 'review-line') {
        check(text.includes('整数溢出') && text.includes('跨用例残留') && text.includes('每组开始清零'));
        check(text.indexOf('数组越界') < text.indexOf('跨用例残留') && text.includes('50000 × 50000'));
        check(text.includes('无法定位') && card.querySelectorAll('[data-analysis="locate"]').length === 3);
        check(text.includes('<img src=x>') && !card.querySelector('img, a, [data-apply]'));
        click('[data-analysis="locate"][data-index="1"]');
      } else if (step.startsWith('width-')) {
        const panel = find('#tab-ai');
        check(document.body.classList.contains('vscode-' + step.slice(6)));
        for (const width of [260, 320]) {
          panel.style.width = width + 'px';
          check(card.offsetWidth && card.scrollWidth <= card.clientWidth + 1);
          for (const btn of panel.querySelectorAll('[data-analysis], [data-ai="review"], [data-ai="complexity"]')) {
            const rect = btn.getBoundingClientRect();
            check(rect.width && rect.right <= panel.getBoundingClientRect().right + 1);
          }
        }
        panel.style.width = '';
      } else if (step === 'stale') {
        check(text.includes('旧版本') && !find('[data-analysis="locate"]') && text.includes('整数溢出'));
        click('[data-analysis="retry"]');
      } else if (step === 'invalid') {
        check(text.includes('格式') && !text.includes('invalid-fixture'));
        click('[data-analysis="retry"]');
      } else if (step === 'cancel') {
        check(find('.ai-analysis [role="status"]') && find('.ai-analysis .spinner'));
        click('[data-analysis="cancel"]');
      } else if (step === 'retry') {
        check(text.includes('已停止'));
        click('[data-analysis="retry"]');
      } else if (step === 'second') {
        click('[data-tab="ai"]');
        check(!find('.ai-analysis'));
        click('[data-ai="complexity"]');
      } else if (step === 'empty') {
        check(text.includes('源码为空'));
      } else if (step === 'assume') {
        check(text.includes('范围未知，假设 n 为正整数'));
      } else if (step === 'again') click('[data-analysis="retry"]');
      else click('[data-ai="' + step + '"]');
      post({ type: 'aiTestResult', step, ok: true });
    } catch { post({ type: 'aiTestResult', step, ok: false }); }
  });
}

async function run({ ctx, vscode, exec, step, wait, root, log }) {
  const status = name => wait(() => ctx.aiState?.status === name);
  const marker = name => wait(() => fs.existsSync(path.join(root, name)));
  const edit = async (editor, text) => {
    const doc = editor.document;
    const end = doc.lineAt(doc.lineCount - 1).range.end;
    assert.ok(await editor.edit(b => b.replace(new vscode.Range(new vscode.Position(0, 0), end), text)));
  };
  await exec('att.openProblemById', 1);
  const editor = vscode.window.activeTextEditor;
  const disk = ctx.currentTarget.filePath;
  const original = fs.readFileSync(disk, 'utf8');
  await edit(editor, code + '\n// draft');
  await exec('att.ai.complexity');
  await status('done');
  await delay(1500);
  await step('complexity-line');
  await wait(() => editor.selection.start.line === 7 && !editor.selection.isEmpty);
  await step('review');
  await wait(() => ctx.aiState?.status === 'done' && ctx.aiState.action === 'review');
  for (const [theme, kind, css] of [['Default Dark Modern', 2, 'dark'], ['Default Light Modern', 1, 'light'],
    ['Default High Contrast', 3, 'high-contrast']]) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await wait(() => vscode.window.activeColorTheme.kind === kind);
    await delay(400);
    await step('width-' + css);
  }
  await step('review-line');
  await wait(() => editor.selection.start.line === 8 && !editor.selection.isEmpty);
  await edit(editor, code + '\n// draft\n// changed');
  await wait(() => ctx.aiState?.stale);
  await step('stale');
  await status('error');
  await step('invalid');
  await marker('pending4');
  await step('cancel');
  await marker('cancelled4');
  await status('cancelled');
  await step('retry');
  await status('done');
  assert.ok(!ctx.aiState.stale && ctx.aiState.report.items.length === 4);
  assert.ok(fs.readFileSync(disk, 'utf8') === original && editor.document.isDirty);
  const pending = exec('att.ai.review');
  await marker('pending6');
  await exec('att.openProblemById', 2);
  await pending;
  await marker('cancelled6');
  assert.equal(ctx.aiState, null);
  const other = vscode.window.activeTextEditor;
  await edit(other, '');
  await step('second');
  await status('error');
  await step('empty');
  await edit(other, code);
  await step('again');
  await status('done');
  await step('assume');
  for (const action of ['hint', 'debug', 'editorial', 'translate']) {
    await step(action);
    await wait(() => ctx.aiState?.action === action && ctx.aiState.status === 'done');
    assert.ok(ctx.aiState.markdown.includes(action === 'translate' ? '本机翻译结果' : '已核对旧入口'));
  }
  assert.ok(fs.readFileSync(disk, 'utf8') === original);
  log('宿主定位第 8 / 9 行、停止与切题断开连接、源码磁盘不变、旧入口通过');
}

module.exports = { scaffold, respond, probe, run, expectedCalls: 11 };
