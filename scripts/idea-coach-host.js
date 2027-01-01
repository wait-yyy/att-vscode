'use strict';

// node scripts/build.js && node scripts/ai-tests-host.js --coach
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { problem, idea, slow, fast, first, second, third, comparison } = require('../test/fixtures/idea-coach');

function scaffold(store, scaffoldWorkdir, id) {
  const { problem: saved } = store.upsertProblem({
    ...problem, id, title: id === 1 ? problem.title : '另一题', source_url: 'https://example.org/idea/' + id,
  });
  const dir = store.workDirFor(saved);
  scaffoldWorkdir(dir, saved, { language: 'python', templateText: slow, writeCphCache: false });
  fs.writeFileSync(path.join(dir, 'fast.py'), fast);
}

// 仅向临时扩展的 AI 控制器注入选文件和确认应答。
function install(ext) {
  const file = path.join(ext, 'extension.js');
  const bundle = fs.readFileSync(file, 'utf8');
  const copy = bundle.replace(/("src\/controllers\/ai\.js"[^]*?\brequire\()"vscode"\)/, '$1"./coach-dialogs")');
  assert.ok(copy !== bundle, '请先构建');
  fs.writeFileSync(file, copy);
  fs.writeFileSync(path.join(ext, 'coach-dialogs.js'),
    'module.exports = require(' + JSON.stringify(__filename) + ').fixtureApi(require("vscode"));');
}

function fixtureApi(vscode) {
  const root = process.env.ATT_AI_TEST_ROOT;
  let picked = 0;
  return { Uri: vscode.Uri, window: {
    async showOpenDialog(options) {
      const [side, file] = JSON.parse(fs.readFileSync(path.join(root, 'pick-' + ++picked), 'utf8'));
      assert.ok(options.title.includes('解法 ' + side) && !options.canSelectMany);
      return file ? [vscode.Uri.file(file)] : undefined;
    },
    async showWarningMessage(_, options, accept) {
      assert.ok(options.modal && options.detail.includes('A · 所选文件 · main.py') && options.detail.includes('B · 所选文件 · fast.py'));
      fs.appendFileSync(path.join(root, 'confirmed'), '1');
      return accept;
    },
  } };
}

function respond(req, res, n, root) {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    const mark = name => fs.writeFileSync(path.join(root, name + n), '');
    try {
      const { messages } = JSON.parse(body);
      const system = messages[0].content;
      const user = messages.at(-1).content;
      let content;
      if (n === 11) {
        assert.ok(system.includes('提示阶梯'));
        content = '原分级提示';
      } else {
        const input = JSON.parse(user);
        assert.ok(input.statement.includes('非空连续子段') && !user.includes(root) && !user.includes('example.org'));
        if (n <= 4 || n === 12) {
          const level = n === 1 || n === 12 ? 1 : n - 1;
          assert.ok(system.includes('第 ' + level + ' 档') && input.idea === idea && !user.includes('print('));
          content = JSON.stringify([null, { ...first, suggestions: ['隐藏建议'] }, second, third][level]);
        } else {
          assert.ok(system.includes('sameProblem'));
          if (n === 5) assert.ok(input.A.text === '枚举左右端点' && input.B.text === '按右端点递推');
          else {
            assert.ok(input.A.code.length > 28000 && input.A.code.includes('draft'));
            if (n === 6) assert.ok(input.A.kind === 'current' && input.B.text === '按右端点递推');
            else assert.ok(input.A.kind === 'file' && input.B.kind === 'file' && input.B.code.trim() === fast.trim());
          }
          content = n === 8 ? '{' : JSON.stringify({ ...comparison, suggestions: ['<a href="x">核对</a>' + 'x'.repeat(900)] });
        }
      }
      if (n === 9 || n === 12) {
        mark('pending');
        res.once('close', () => mark('closed'));
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    } catch {
      mark('failed');
      res.writeHead(500).end();
    }
  });
}

function probe(post) {
  window.addEventListener('message', event => {
    if (event.data?.type !== 'aiTestStep') return;
    const { step } = event.data;
    const find = selector => document.querySelector(selector);
    const check = condition => { if (!condition) throw Error(); };
    const click = selector => { check(find(selector)?.offsetWidth && !find(selector).disabled); find(selector).click(); };
    const set = (selector, value) => {
      const input = find('.idea-coach ' + selector);
      check(input.offsetWidth);
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const run = () => click('[data-coach="run"]');
    const fill = () => set('[data-side="A"] textarea', '遍历每个位置，累加和为负就清零，答案初始为零。');
    const result = find('.coach-output');
    const text = result?.innerText || '';
    try {
      if (step === 'empty-window') {
        click('[data-ai="evaluateIdea"]');
        check(!find('.idea-coach option[value="current"]'));
        set('[data-statement]', '求非空连续子段和的最大值');
        fill();
        run();
      } else if (step === 'missing-limits') {
        check(text.includes('限制不足') && text.includes('数据范围、时限、内存'));
      } else if (step === 'first') {
        click('[data-tab="ai"]');
        click('[data-ai="evaluateIdea"]');
        check(!find('[data-side="A"] textarea').value);
        fill();
        run();
      } else if (step === 'second') {
        check(text.includes('所有元素都为负') && text.includes('关键待确认问题') && !text.includes('隐藏建议') && !text.includes('AI 建议'));
        set('[data-level]', '2');
        run();
      } else if (step === 'third') {
        check(text.includes('AI 建议') && text.includes('候选反例 · 未经运行验证') && !text.includes('max('));
        set('[data-level]', '3');
        run();
      } else if (step === 'missing-B') {
        check(text.includes('归纳成立') && text.includes('max('));
        click('[data-ai="compareSolutions"]');
        set('[data-side="A"] textarea', '枚举左右端点');
        run();
      } else if (step === 'texts') {
        check(text.includes('B 的思路'));
        set('[data-side="B"] textarea', '按右端点递推');
        run();
      } else if (step === 'current') {
        check(result.querySelectorAll('.coach-pair')[0].innerText.match(/文字思路/g).length === 2);
        set('[data-side="A"] select', 'current');
        check(!find('[data-side="A"] textarea').offsetWidth);
        run();
      } else if (step === 'files') {
        check(text.includes('当前代码 · main.py') && text.includes('文字思路'));
        for (const side of ['A', 'B']) set('[data-side="' + side + '"] select', 'file');
        run();
      } else if (step.startsWith('width-')) {
        const panel = find('#tab-ai');
        const card = find('.idea-coach');
        check(document.body.classList.contains('vscode-' + step.slice(6)));
        check(text.includes('所选文件 · main.py') && text.includes('所选文件 · fast.py'));
        check(text.includes('取舍与更优解') && text.includes('<a href=') && !result.querySelector('a'));
        const pairs = result.querySelectorAll('.coach-pair');
        check(pairs.length === 10 && pairs[2].children[0].innerText.includes('O(n²)') && pairs[2].children[1].innerText.includes('O(n)'));
        for (const width of [260, 320, 640]) {
          panel.style.width = width + 'px';
          check(card.offsetWidth && card.scrollWidth <= card.clientWidth + 1);
          const [a, b] = pairs[2].children;
          check(width === 640 ? a.offsetTop === b.offsetTop : a.offsetTop < b.offsetTop);
          for (const btn of card.querySelectorAll('button,select')) {
            if (btn.offsetWidth) check(btn.getBoundingClientRect().right <= card.getBoundingClientRect().right + 1);
          }
        }
        panel.style.width = '';
      } else if (step === 'cancel-B') run();
      else if (step === 'other-problem') {
        check(text.includes('已取消') && !text.includes('fast.py'));
        run();
      } else if (step === 'damaged') {
        check(text.includes('不同题目'));
        run();
      } else if (step === 'start') {
        check(text.includes('格式') && find('[data-coach="run"]').innerText === '重试');
        run();
      } else if (step === 'stop') {
        check(result.querySelector('.spinner'));
        click('[data-coach="cancel"]');
      } else if (step === 'retry') {
        check(text.includes('已取消'));
        run();
      } else if (step === 'hint') {
        check(text.includes('所选文件 · fast.py'));
        click('[data-ai="hint"][data-level="1"]');
      } else if (step === 'kouhu') {
        check(find('#ai-output').innerText.includes('原分级提示'));
        click('#tab-ai [data-cmd="att.kouhu.open"]');
      } else if (step === 'switch') {
        click('[data-ai="evaluateIdea"]');
        set('[data-level]', '1');
        fill();
        run();
      } else if (step === 'clean') {
        click('[data-tab="ai"]');
        check(!find('.coach-output').textContent && !find('[data-side="A"] textarea').value);
      } else throw Error();
      post({ type: 'aiTestResult', step, ok: true });
    } catch { post({ type: 'aiTestResult', step, ok: false }); }
  });
}

async function run({ ctx, vscode, exec, step, wait, root, log }) {
  let count = 0;
  function select(a, b) {
    for (const item of [['A', a], ['B', b]]) fs.writeFileSync(path.join(root, 'pick-' + ++count), JSON.stringify(item));
  }
  async function action(name, status = 'done') {
    const old = ctx.aiState;
    await step(name);
    try { await wait(() => ctx.aiState !== old && ctx.aiState?.status === status); }
    catch (error) {
      log(name + ' · ' + ctx.aiState?.status);
      if (ctx.aiState?.status === 'error') log(ctx.aiState.error);
      throw error;
    }
  }
  const marker = name => wait(() => fs.existsSync(path.join(root, name)));
  const progress = () => fs.readFileSync(ctx.store.progressFile, 'utf8');
  await exec('att.openPanel');
  await delay(1400);
  assert.ok(!ctx.currentTarget);
  await action('empty-window');
  await step('missing-limits');
  await exec('att.openProblemById', 1);
  const before = progress();
  const editor = vscode.window.activeTextEditor;
  const main = ctx.currentTarget.filePath;
  const disk = fs.readFileSync(main, 'utf8');
  const fastFile = path.join(path.dirname(main), 'fast.py');
  const other = path.join(ctx.store.findWorkDir(2), 'main.py');
  const selectBoth = () => select(main, fastFile);
  assert.ok(await editor.edit(b => b.insert(new vscode.Position(0, 0), '# draft' + 'x'.repeat(28000) + '\n')));
  await exec('att.openPanel');
  await delay(500);
  for (const name of ['first', 'second', 'third']) await action(name);
  await action('missing-B', 'error');
  await action('texts');
  await action('current');
  selectBoth();
  await action('files');
  for (const [theme, kind, css] of [['Default Dark Modern', 2, 'dark'], ['Default Light Modern', 1, 'light'],
    ['Default High Contrast', 3, 'high-contrast'], ['Default High Contrast Light', 4, 'high-contrast-light']]) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await wait(() => vscode.window.activeColorTheme.kind === kind);
    await delay(400);
    await step('width-' + css);
  }
  select(main, null);
  select(main, other);
  await action('cancel-B', 'cancelled');
  await action('other-problem', 'error');
  selectBoth();
  await action('damaged', 'error');
  selectBoth();
  await action('start', 'start');
  await marker('pending9');
  await action('stop', 'cancelled');
  await marker('closed9');
  selectBoth();
  await action('retry');
  assert.equal(fs.readFileSync(path.join(root, 'confirmed'), 'utf8'), '1111');
  await action('hint');
  await step('kouhu');
  await wait(() => ctx.kouhuPanel.exists);
  assert.notEqual(ctx.kouhuPanel.panel, ctx.panel.panel);
  ctx.kouhuPanel.panel.dispose();
  await exec('att.openPanel');
  await delay(500);
  await action('switch', 'start');
  await marker('pending12');
  assert.ok(progress() === before && fs.readFileSync(main, 'utf8') === disk && editor.document.isDirty);
  await exec('att.openProblemById', 2);
  await marker('closed12');
  assert.equal(ctx.aiState, null);
  await exec('att.openPanel');
  await wait(() => ctx.panel.panel?.visible && ctx.currentTarget?.problem.id === 2);
  await delay(500);
  await step('clean');
  log('三档、输入来源、四主题、取消重试、切题断连、原提示与独立口胡入口通过，成绩和磁盘源码未变');
}

module.exports = { scaffold, install, fixtureApi, respond, probe, run, expectedCalls: 12 };
