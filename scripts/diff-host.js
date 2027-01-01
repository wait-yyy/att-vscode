'use strict';

// node scripts/diff-host.js。测试驱动、页面探针、替身和合成题仅在临时开发扩展中使用。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

// 在真实 Webview 内使用生产按钮、输入框和消息通道，不通过测试命令直接改变页面状态。
function probe(api) {
  const find = selector => document.querySelector(selector);
  const card = index => find('#od-' + index);
  const button = (index, action) => card(index).querySelector('[data-diff="' + action + '"]');
  const marks = index => [...card(index).querySelectorAll('mark')].map(el => el.textContent).join('/');
  const check = (ok, name) => { if (!ok) throw Error(name); };
  const wait = async (ready, name) => {
    for (let i = 0; i < 100; i++) {
      if (ready()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw Error(name);
  };
  window.addEventListener('message', async ({ data }) => {
    if (data.type !== 'probe') return;
    try {
      if (data.step === 'keyboard') {
        const input = find('textarea[data-field="input"]');
        input.focus();
        const key = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true });
        check(!input.dispatchEvent(key), 'Ctrl+Enter 未接管');
      } else if (data.step === 'cards') {
        await wait(() => card(0), 'WA 卡片');
        const app = find('#app');
        app.style.maxWidth = '228px';
        check(card(0).textContent.includes('第 1 行第 5 列') && marks(0) === '3/8', '首差');
        const style = getComputedStyle(card(0).querySelector('mark'));
        check(style.color !== style.backgroundColor && style.outlineStyle !== 'none', '主题高亮');
        check(card(0).querySelector('.od-token').textContent === '103', '所属数字');
        check(card(1).textContent.includes('实际缺少') && marks(1).includes('缺口'), '缺行');
        button(2, 'spaces').click();
        check(marks(2) === '⇥/·', '制表符');
        check(!card(3) && !card(4), 'AC 或 RE');
        check(card(5).textContent.includes('<script>x</script>') && !app.querySelector('img, script'), 'HTML 转义');
        check(card(6).textContent.includes('空输出'), '空输出');
        check(marks(7).includes('行尾'), '行尾');
        button(0, 'layout').click();
        check(card(0).querySelector('.od-columns') && card(0).scrollWidth <= card(0).clientWidth + 1, '窄栏并排');
        button(0, 'layout').click();
        const next = button(0, 'next');
        next.focus();
        next.click();
        await wait(() => marks(0) === '5/6', '下一处');
        check(document.activeElement === button(0, 'next'), '焦点恢复');
        check(card(0).textContent.includes('第 2 行第 50001 列'), '长行位置');
        button(0, 'expand').click();
        button(0, 'more').click();
        const pre = card(0).querySelector('pre');
        const box = pre.getBoundingClientRect();
        const mark = pre.querySelector('mark').getBoundingClientRect();
        check(pre.textContent.length > 4000 && mark.top >= box.top && mark.bottom <= box.bottom, '展开定位');
        button(0, 'expand').click();
        check(marks(0) === '5/6' && card(0).querySelector('pre').textContent.length < 200, '折叠定位');
        button(0, 'copy').click();
        button(0, 'debug').click();
      } else if (data.step === 'pairNext' || data.step === 'pairWrap') {
        const first = data.step === 'pairNext';
        if (first) {
          check(marks(8) === '3/8' && card(8).textContent.includes('第 1 行第 5 列'), '第九例首差');
          button(6, 'next').click();
          await wait(() => card(6).textContent.includes('仅此一处'), '单处循环');
        }
        const next = button(8, 'next');
        next.focus();
        next.click();
        if (first) next.click(); // 同一游标的第二条请求必须失效。
        await wait(() => marks(8) === (first ? '5/6' : '3/8'), '第九例导航');
        check(card(8).textContent.includes(first ? '第 1 行第 9 列' : '已回到首处'), '位置或回绕');
        check(marks(0) === '5/6' && document.activeElement === button(8, 'next'), '独立卡片和焦点');
        for (const b of card(8).querySelectorAll('button')) {
          const box = b.getBoundingClientRect(), parent = card(8).getBoundingClientRect();
          check(!b.disabled && b.tabIndex >= 0 && box.width > 0 && box.height > 0 &&
            box.left >= parent.left - 1 && box.right <= parent.right + 1, '窄栏按钮可达性');
        }
        button(8, 'copy').click();
        button(8, 'debug').click();
      } else if (data.step === 'draft') {
        const input = find('textarea[data-field="input"]');
        input.value = 'draft-04';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        check(!card(0) && input === find('textarea[data-field="input"]'), '编辑清除旧结果');
      } else if (data.step === 'editRunning') {
        const field = find('textarea[data-field="output"]');
        check(field.value === 'other', '初始期望');
        field.value = 'changed';
        field.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (data.step === 'discarded' || data.step === 'rerun') {
        await wait(() => !find('#tv-busy') && (data.step !== 'rerun' || card(0)), '等待界面刷新');
        check(find('textarea[data-field="output"]').value === 'changed', '过期结果覆盖草稿');
        check(!find('.tv-card.pass'), '过期 AC');
        if (data.step === 'discarded') check(!find('[data-run-result]') && !card(0), '残留旧成绩');
        else check(find('.tv-card.fail') && card(0), '新用例 WA');
      } else if (data.step === 'switched') {
        await wait(() => find('.tv-title')?.textContent.includes('Other'), '切题');
        check(!card(0) && find('textarea').value === 'other', '旧题串卡');
      }
      api.postMessage({ type: 'probeDone', step: data.step, viewport: [innerWidth, innerHeight] });
    } catch (error) {
      api.postMessage({ type: 'probeDone', step: data.step, error: error.message.slice(0, 90) });
    }
  });
}

async function run() {
  const dir = process.env.ATT_DIFF_RUN;
  assert.ok(path.basename(dir).startsWith('att-diff-'));
  const vscode = createRequire(path.join(dir, 'package.json'))('vscode');
  const root = path.join(dir, 'library');
  const log = text => fs.appendFileSync(path.join(dir, 'result.txt'), text + '\n');
  async function wait(predicate, name) {
    for (let i = 0; i < 200; i++) {
      if (predicate()) return;
      await delay(50);
    }
    throw Error('等待超时 ' + name);
  }
  try {
    assert.equal(vscode.workspace.getConfiguration('att').get('storage.path'), root);
    assert.ok(vscode.workspace.isTrusted);
    const ext = vscode.extensions.getExtension('waityyy.algorithm-training-tool');
    assert.equal(ext.extensionPath, dir);
    const session = await ext.activate();
    const exec = vscode.commands.executeCommand;
    await exec('att.openProblemById', 1);
    const source = vscode.window.activeTextEditor.document;
    assert.equal(path.relative(root, source.fileName), path.join('work', '1_difference', 'main.py'));
    await exec('att.tests.open');
    await wait(() => session.ctx, '侧栏 ready');
    const ctx = session.ctx;
    const step = async name => {
      ctx.testsView.post({ type: 'probe', step: name });
      await wait(() => session.reply?.step === name, name);
      if (session.reply.error) throw Error(session.reply.error);
    };
    await exec('att.runSamples', source.uri);
    assert.equal(ctx.lastResult?.cases.length, 9);
    assert.equal(ctx.lastResult.cases[3].pass, true);
    assert.equal(ctx.lastResult.cases[4].exitCode, 1);
    assert.equal(session.calls, 0);
    await step('cards');
    const viewport = session.reply.viewport;
    assert.ok(viewport.every(value => value > 0));
    log('测试侧栏实际视口 ' + viewport.join(' × '));
    await wait(() => ctx.aiState?.status === 'done', 'AI 响应');
    assert.equal(session.calls, 1);
    assert.ok(session.clipboard.includes('第 2 行第 50001 列 "5"'));
    assert.ok(session.clipboard.includes('第 2 行第 50001 列 "6"'));
    assert.ok(session.matched);
    assert.equal(ctx.aiState.markdown, 'local-debug');
    const original = source.getText();
    for (const [name, calls, col, a, b] of [['pairNext', 2, 9, '5', '6'], ['pairWrap', 3, 5, '3', '8']]) {
      await step(name);
      await wait(() => session.calls === calls && ctx.aiState?.status === 'done', '指定差异响应');
      assert.ok(session.matched && session.isolated);
      for (const ch of [a, b]) assert.ok(session.clipboard.includes('第 1 行第 ' + col + ' 列 "' + ch + '"'));
    }
    assert.equal(source.getText(), original);
    assert.equal(ctx.store.loadProgress().runs.length, 1);
    await step('draft');
    await exec('att.openProblemById', 2);
    await step('switched');
    const file = path.join(path.dirname(source.fileName), 'tests.json');
    await wait(() => fs.readFileSync(file, 'utf8').includes('draft-04'), '原题草稿保存');
    const other = vscode.window.activeTextEditor.document;
    const testsFile = path.join(path.dirname(other.fileName), 'tests.json');
    const expected = () => JSON.parse(fs.readFileSync(testsFile, 'utf8')).tests[0].output;
    const progress = () => JSON.parse(fs.readFileSync(path.join(root, 'progress.json'), 'utf8'));
    const attempts = () => progress().problems[2]?.attempts ?? 0;
    assert.equal(expected(), 'other');
    assert.equal(attempts(), 0);
    const started = Date.now();
    const run = exec('att.runSamples', other.uri);
    // Windows 启动器准备时间不属于 Python 回显窗口。等程序实际启动再编辑。
    await wait(() => ctx._runBusy && fs.existsSync(path.join(dir, 'echo-started')), '回显程序启动');
    await step('editRunning');
    assert.ok(ctx._runBusy && ctx._failedTestSaves.has(ctx.currentTarget.key));
    assert.equal(attempts(), 0);
    const edited = Date.now() - started;
    await run;
    log('运行中编辑 ' + edited + 'ms，返回 ' + (Date.now() - started) + 'ms，磁盘期望 ' + expected() + '，尝试 ' + attempts());
    assert.equal(expected(), 'other');
    assert.equal(attempts(), 0);
    assert.ok(!ctx.lastResult && !ctx.store.isSolved(2));
    await wait(() => expected() === 'changed' && !ctx._failedTestSaves.has(ctx.currentTarget.key), '新期望保存');
    await step('discarded');
    await step('keyboard');
    await wait(() => attempts() === 1 && ctx.lastResult?.verdict === 'WA', '键盘重跑 WA');
    await step('rerun');
    assert.equal(attempts(), 1);
    assert.equal(progress().problems[2].lastVerdict, 'WA');
    assert.ok(!ctx.store.isSolved(2) && !progress().problems[2].solved);
    assert.equal(progress().runs.filter(r => r.problemId === '2' && r.verdict === 'AC').length, 0);
    await exec('att.compile', other.uri);
    assert.equal(attempts(), 1);
    await exec('att.openProblemById', 1);
    const count = () => progress().runs.length;
    const previous = count();
    await ctx.handleTestsViewMessage({ type: 'runIndex', key: ctx.currentTarget.key, index: 8 });
    assert.equal(ctx.lastResult.cases[0].index, 8);
    assert.equal(ctx.lastResult.cases[0].comparison.nextDifference().expected.column, 9);
    assert.equal(count(), previous);
    const plain = path.join(root, 'plain.py');
    fs.writeFileSync(plain, 'print(42)\n');
    const doc = await vscode.workspace.openTextDocument(plain);
    await vscode.window.showTextDocument(doc);
    ctx.ensureTargetFor(doc.uri);
    assert.equal(ctx.currentTarget.filePath, doc.fileName);
    ctx.saveTargetTests([{ input: '', output: '42' }]);
    await exec('att.runSamples', doc.uri);
    assert.equal(ctx.lastResult.verdict, 'AC');
    assert.equal(count(), previous);
    assert.equal(session.calls, 3);
    log('VS Code ' + vscode.version + ' · 主题 ' + vscode.window.activeColorTheme.kind +
      ' · 9 例、228px、导航、复制与 AI 替身、运行中编辑、Ctrl+Enter 重跑 WA 和免记账通过');
    fs.writeFileSync(path.join(dir, 'passed'), 'ok');
  } catch (error) {
    log('失败 · ' + (error.code === 'ERR_ASSERTION' ? '断言' : error.message.slice(0, 100)) +
      ' · ' + error.stack?.match(/diff-host\.js:\d+/)?.[0]);
    throw error;
  }
}

async function main() {
  const root = path.join(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-diff-'));
  const library = path.join(dir, 'library');
  const { Store, writeJson } = require('../src/core/store');
  const { scaffoldWorkdir } = require('../src/core/workspace');
  const store = new Store({ root: library });
  const html = '<img src=x onerror=alert(1)></textarea><script>x</script>';
  const prefix = '1 103\n' + 'a'.repeat(50000);
  const pairs = [
    [prefix + '5', prefix.replace('103', '108') + '6'], ['a\nb\nc', 'a\nc'], ['a\tb', 'a b'],
    ['42', '\n42  \t\n'], ['42', 'exit'], [html + 'x', html + 'y'], ['x', ''], ['a\nb', 'a'], ['1 2 3 4 5', '1 2 8 4 6'],
  ];
  for (const id of [1, 2]) {
    const tests = id === 1 ? pairs.map(([output, input]) => ({ input, output })) : [{ input: 'other', output: 'other' }];
    const { problem } = store.upsertProblem({ id, title: id === 1 ? 'Difference' : 'Other', tests });
    scaffoldWorkdir(store.workDirFor(problem), problem, {
      language: 'python', writeCphCache: false,
      templateText: id === 2 ? `import time, sys\nopen(${JSON.stringify(path.join(dir, 'echo-started'))}, 'w').close()\ntime.sleep(.17)\nsys.stdout.write(sys.stdin.read())\n` :
        'import sys\ns = sys.stdin.read()\nif s == "exit": sys.exit(1)\nsys.stdout.write(s)\n',
    });
  }
  fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
  fs.cpSync(path.join(root, 'media'), path.join(dir, 'media'), { recursive: true });
  const view = path.join(dir, 'media', 'tests-view.js');
  fs.writeFileSync(view, fs.readFileSync(view, 'utf8').replace('const vscode = acquireVsCodeApi();',
    'const vscode = acquireVsCodeApi();\n(' + probe.toString() + ')(vscode);'));
  // 仅临时构建替换剪贴板与模型。插件、开发者配置和系统剪贴板均不写入。
  const stub = path.join(dir, 'host-api.js');
  fs.writeFileSync(stub, [
    "const api = require('node:module').createRequire(__filename)('vscode');",
    "const session = exports.session = { calls: 0 };",
    "const env = Object.create(api.env, { clipboard: { value: { async writeText(s) { session.clipboard = s; } } } });",
    "module.exports = Object.create(api, { session: { value: session }, env: { value: env } });",
  ].join('\n'));
  await require('esbuild').build({
    stdin: { resolveDir: root, contents: [
      "const { session } = require('vscode');",
      "require('./src/config').getLLMConfig = async () => ({ provider: 'custom' });",
      "require('./src/engine').llm.llmChat = async (_, messages) => { session.calls++; session.isolated = !messages[1].content.includes('<script>x</script>'); session.matched = messages[1].content.includes(session.clipboard); return { text: 'local-debug' }; };",
      "const { Context } = require('./src/context');",
      "const handle = Context.prototype.handleTestsViewMessage;",
      "Context.prototype.handleTestsViewMessage = function (m) { if (m.type === 'probeDone') { session.reply = m; return; } if (m.type === 'ready') session.ctx = this; return handle.call(this, m); };",
      "const ext = require('./src/extension');",
      "exports.activate = context => { ext.activate(context); return session; }; exports.deactivate = ext.deactivate;",
    ].join('\n') },
    alias: { vscode: stub }, platform: 'node', bundle: true, target: 'node18', outfile: path.join(dir, 'dist/extension.js'),
  });
  const profile = path.join(dir, 'profile');
  writeJson(path.join(profile, 'User/settings.json'), {
    'att.storage.path': library, 'att.companion.enabled': false, 'att.panel.autoOpen': false,
    'workbench.startupEditor': 'none', 'telemetry.telemetryLevel': 'off',
    'workbench.colorTheme': process.argv[2] || 'Default Dark Modern',
    'window.newWindowDimensions': process.argv[2]?.includes('Light') ? 'maximized' : 'default',
  });
  const exe = process.env.VSCODE_EXE || path.join(process.env.LOCALAPPDATA, 'Programs/Microsoft VS Code/Code.exe');
  const args = ['--new-window', '--disable-telemetry', '--disable-updates', '--skip-welcome', '--skip-release-notes',
    '--disable-workspace-trust', '--user-data-dir=' + profile, '--extensions-dir=' + path.join(dir, 'extensions'),
    '--extensionDevelopmentPath=' + dir, '--extensionTestsPath=' + __filename];
  const env = { ATT_DIFF_RUN: dir };
  for (const key of ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP',
    'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'HOME', 'LANG', 'DISPLAY', 'XDG_RUNTIME_DIR']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = spawn(exe, args, { env, stdio: 'ignore', windowsHide: true });
  const timer = setTimeout(() => child.kill(), 60000);
  try {
    const [code] = await require('node:events').once(child, 'exit');
    const result = path.join(dir, 'result.txt');
    if (fs.existsSync(result)) console.log(fs.readFileSync(result, 'utf8').trim());
    if (code !== 0 || !fs.existsSync(path.join(dir, 'passed'))) throw Error('隔离宿主失败，退出码 ' + code);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { run };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
