'use strict';

// VS Code 边界替身。真实宿主启动、命令与 CodeLens 另见 npm run test:host。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { Store, readJson, writeJson } = require('../src/core/store');
const workspace = require('../src/core/workspace');
const { CompanionServer } = require('../src/companion-server');
const { companionToProblem } = require('../src/core/companion');
const engine = require('../src/engine');

const messages = [];
const notify = async (text) => { messages.push(text); };
const settings = new Map();
const vscode = {
  window: {
    createWebviewPanel: fakePanel,
    showWarningMessage: notify, showErrorMessage: notify, showInformationMessage: notify,
    withProgress: async (_, cb) => cb({ report() {} }),
    showOpenDialog: async () => [], showQuickPick: async () => undefined, showInputBox: async () => undefined,
    setStatusBarMessage() {},
  },
  workspace: { isTrusted: true, getConfiguration: () => ({ get: (name, fallback) => settings.get(name) ?? fallback }), textDocuments: [] },
  extensions: { getExtension: () => undefined },
  Uri: { file: (fsPath) => ({ scheme: 'file', fsPath }), joinPath: path.join },
  commands: { executeCommand() {} },
  ProgressLocation: { Notification: 1 },
  TreeItemCollapsibleState: { None: 0 },
  TreeItem: class { constructor(label) { this.label = label; } },
  ThemeIcon: class { constructor(id) { this.id = id; } },
  QuickPickItemKind: { Separator: -1 },
  EventEmitter: class { dispose() {} },
};
const original = Module._load;
let Context, ProblemTreeProvider, KouhuPanel, registerCommands;
try {
  Module._load = function (id, ...args) {
    if (id === 'vscode') return vscode;
    return original.call(this, id, ...args);
  };
  ({ Context } = require('../src/context'));
  ({ registerCommands } = require('../src/commands'));
  ({ ProblemTreeProvider } = require('../src/tree'));
  ({ KouhuPanel } = require('../src/kouhu-panel'));
} finally {
  Module._load = original;
}

function fakeKouhuPanel(ctx) {
  const { KouhuHistory } = require('../src/infrastructure/storage/kouhu-history');
  const { viewPorts } = require('../src/application/view-ports');
  return new KouhuPanel(viewPorts(ctx, new KouhuHistory(ctx.storageRoot, ctx.ext?.globalState)).kouhu);
}

function makeContext(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-ctx-'));
  const ctx = Object.assign(Object.create(Context.prototype), {
    store: new Store({ root }), storageRoot: root, _recentTargets: new Map(), _failedTestSaves: new Map(), _cphInstalled: false,
    settingsPanel: { exists: false }, panel: { post() {}, ensure() {} }, testsView: { post() {}, update() {}, reveal() {} }, lensesChanged: { fire() {} },
    stressPanel: { reset() {}, dispose() {} },
    refreshTree() {}, updateStatusBar() {}, pushState() {}, log() {},
    companion: new CompanionServer({ getPort: () => 0 }),
  });
  t.after(() => {
    ctx.companion.stop();
    fs.rmSync(root, { recursive: true, force: true });
    settings.clear();
    messages.length = 0;
  });
  for (const id of [1, 2]) {
    const { problem } = ctx.store.upsertProblem({
      id, title: 'A' + id, source_url: 'https://codeforces.com/problemset/problem/' + id + '/A', tests: [{ input: '' + id, output: '42' }],
    });
    workspace.scaffoldWorkdir(ctx.store.workDirFor(problem), problem, { language: 'python', templateText: 'print(42)' });
  }
  ctx.target = (id) => ctx.resolveTarget(vscode.Uri.file(path.join(ctx.store.findWorkDir(id), 'main.py')));
  ctx.currentTarget = ctx.target(1);
  return ctx;
}

function chatFixture(t) {
  const ctx = makeContext(t);
  ctx.testsView.refreshTheme = ctx.panel.refreshTheme = () => {};
  ctx.kouhuPanel = { refreshTheme() {} };
  const config = t.mock.method(require('../src/config'), 'getLLMConfig', async () => ({ provider: 'custom' }));
  const view = () => ctx.buildState().chat;
  const act = (op, payload) => ctx.handleWebviewMessage({ key: ctx.currentTarget?.key, type: 'ai', action: 'ask',
    payload: { op, revision: view()?.revision, ...payload } });
  const ask = (question, refs = []) => act('send', { question, refs });
  const close = () => require('../src/application/view-ports').viewPorts(ctx).statement.close();
  return { ctx, config, view, act, ask, close };
}

test('追问 · 延迟请求跨题、同号跨库和重建视图，旧源码只按选择发送，历史不串到单次工具', async t => {
  const { ctx, view, act, ask, close } = chatFixture(t);
  let code = 'OLD_A', release, started;
  const sent = new Promise(resolve => { started = resolve; });
  ctx.readSource = async () => code;
  const requests = [];
  t.mock.method(engine.llm, 'llmChat', async (_, messages) => {
    requests.push(messages.map(m => m.content).join('\n'));
    if (requests.length === 2) {
      started(require('../src/application/tasks').taskSignal());
      await new Promise(resolve => { release = resolve; });
      return { text: 'LATE_A' };
    }
    return { text: '答复' + requests.length };
  });
  await ctx.runAi('ask', { question: 'ONLY_A' });
  assert.equal(view().turns[0].answer, '答复1');
  const old = view().choices[0];
  assert.match(old.label, /main.py · [a-f0-9]{10}/);
  code = 'NEW_A';
  const stale = view().revision;
  const delayed = ask('对比旧代码', [old.id]);
  const signal = await sent;
  assert.match(requests[1], /ONLY_A[\s\S]*答复1[\s\S]*NEW_A[\s\S]*OLD_A/);
  await act('send', { question: '重复', refs: [], revision: stale });
  ctx.currentTarget = ctx.target(2);
  assert.ok(signal.aborted);
  code = 'SOURCE_B';
  await ask('ONLY_B');
  assert.doesNotMatch(requests[2], /ONLY_A|OLD_A|NEW_A|答复1|对比旧代码/);
  const a = ctx.target(1);
  const library = ctx.storageRoot;
  ctx.storageRoot = path.join(library, 'second');
  ctx.currentTarget = a;
  code = 'SECOND';
  await ask('另一库');
  assert.doesNotMatch(requests[3], /ONLY_A|ONLY_B|OLD_A|NEW_A|答复/);
  ctx.storageRoot = library;
  ctx.currentTarget = a;
  close();
  await act('clear', { revision: stale });
  code = 'CURRENT_A';
  await ask('再问');
  assert.match(requests[4], /ONLY_A[\s\S]*答复1/);
  assert.doesNotMatch(requests[4], /OLD_A|NEW_A|ONLY_B|另一库|对比旧代码/);
  release();
  await delayed;
  assert.deepEqual(view().turns.map(turn => turn.status), ['done', 'stopped', 'done']);
  assert.doesNotMatch(JSON.stringify(view()), /LATE_A|SECOND|CURRENT_A/);
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  await ctx.runAi('hint', { level: 1 });
  assert.doesNotMatch(requests[5], /ONLY_A|答复1/);
  assert.equal(view().turns.length, 3);
  ctx.currentTarget = null;
  await ctx.runAi('ask', { question: '无题' });
  assert.equal(view(), undefined);
  assert.equal(requests.length, 6);
});

test('追问 · 停止、清空、新建、关闭面板、切库均撤销真实信号，晚到和旧按钮无效', async t => {
  const { ctx, view, act, ask, close } = chatFixture(t);
  let start, release;
  t.mock.method(engine.llm, 'llmChat', async () => {
    start(require('../src/application/tasks').taskSignal());
    await new Promise(resolve => { release = resolve; });
    return { text: '过期答复' };
  });
  for (const op of ['stop', 'clear', 'new', 'close', 'library']) {
    const started = new Promise(resolve => { start = resolve; });
    const delayed = ask(op);
    const signal = await started;
    const revision = view().revision;
    await act('stop', { revision: revision - 1 });
    await act('clear', { unknown: 1 });
    assert.ok(view().busy && !signal.aborted);
    if (op === 'close') close();
    else if (op === 'library') await ctx.handleConfigurationChanged({ affectsConfiguration: k => k === 'att.storage.path' });
    else await act(op);
    assert.ok(signal.aborted);
    const before = view();
    assert.equal(before.busy, false);
    if (['clear', 'new'].includes(op)) assert.equal(before.turns.length, 0);
    else assert.equal(before.turns.at(-1).status, 'stopped');
    release();
    await delayed;
    await act('regenerate', { revision, turnId: 1 });
    assert.deepEqual(view(), before);
  }
});

test('追问 · 停在读取设置期间不会发送，停止重生成保留旧回答且晚到不能覆盖同轮新结果', async t => {
  const { ctx, view, act, ask, config } = chatFixture(t);
  let resume, entered, release;
  const waiting = new Promise(resolve => { entered = resolve; });
  config.mock.mockImplementationOnce(() => new Promise(resolve => { resume = resolve; }));
  const chat = t.mock.method(engine.llm, 'llmChat', async () => ({ text: '旧回答' }));
  const before = ask('设置尚未完成');
  await act('stop');
  resume({ provider: 'custom' });
  await before;
  assert.equal(chat.mock.callCount(), 0);
  await act('regenerate', { turnId: 1 });
  chat.mock.mockImplementationOnce(() => new Promise(resolve => { release = resolve; entered(); }));
  const delayed = act('regenerate', { turnId: 1 });
  await waiting;
  await act('stop');
  assert.equal(view().turns[0].answer, '旧回答');
  chat.mock.mockImplementationOnce(async () => ({ text: '新回答' }));
  await act('regenerate', { turnId: 1 });
  release({ text: '迟到' });
  await delayed;
  assert.equal(view().turns[0].answer, '新回答');
  assert.equal(view().turns.length, 1);
});

test('追问 · 未配置、重试、指定早期回答重生成、原快照、异常脱敏与多对话选择', async t => {
  const { ctx, view, act, ask, config } = chatFixture(t);
  const requests = [];
  const retry = () => act('regenerate', { turnId: 1 });
  let code = 'ORIGINAL';
  ctx.readSource = async () => code;
  t.mock.method(engine.llm, 'llmChat', async (_, messages) => {
    requests.push(messages);
    if (requests.length === 4) throw new Error('HTTP 429 · PRIVATE_BODY');
    return { text: 'reply' + requests.length };
  });
  config.mock.mockImplementationOnce(async () => ({ provider: 'openai' }));
  await ask('第一轮');
  assert.match(view().turns[0].error, /配置/);
  assert.equal(requests.length, 0);
  await retry();
  code = 'MODIFIED';
  await ask('第二轮');
  await retry();
  assert.deepEqual(requests[0], requests[2]);
  assert.match(requests[2].at(-1).content, /ORIGINAL/);
  assert.deepEqual(view().turns.map(turn => turn.answer), ['reply3', 'reply2']);
  await retry();
  assert.match(view().turns[0].error, /HTTP 429/);
  assert.equal(view().turns[0].answer, 'reply3');
  assert.doesNotMatch(JSON.stringify(view()), /PRIVATE_BODY/);
  const threadId = view().threadId;
  await act('new');
  await ask('不同话题');
  assert.equal(requests[4].length, 2);
  await act('select', { threadId });
  assert.equal(view().turns.length, 2);
  await act('regenerate', { turnId: 100 });
  await ask('伪造', ['bogus']);
  await ctx.handleWebviewMessage({ type: 'ai', action: 'ask', key: ctx.currentTarget.key, payload: { question: '旧页面' } });
  assert.equal(requests.length, 5);
});

test('验收 · 同一文件更换 CPH 来源后两题的已保存副本互不覆盖', t => {
  const ctx = makeContext(t);
  const file = path.join(ctx.storageRoot, 'single.py');
  fs.writeFileSync(file, 'print(42)');
  const cache = workspace.cphCachePathFor(file);
  const open = id => {
    const packet = { name: '题目', url: 'https://example.org/' + id, tests: [{ input: id, id: 7 }] };
    writeJson(cache, packet);
    ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(file));
    return packet;
  };
  open('A');
  ctx.saveTargetTests([{ input: '手写 A' }]);
  const packet = open('B');
  assert.equal(ctx.currentTarget.tests[0].input, 'B');
  ctx.saveTargetTests([{ input: '手写 B' }]);
  assert.deepEqual(readJson(cache), packet);
  open('A');
  assert.equal(ctx.currentTarget.tests[0].input, '手写 A');
  open('B');
  assert.equal(ctx.currentTarget.tests[0].input, '手写 B');
  fs.unlinkSync(cache);
  ctx.refreshActiveFile();
  assert.equal(ctx.currentTarget.kind, 'plain');
  assert.equal(ctx.currentTarget.tests.length, 0);
  ctx.saveTargetTests([{ input: '独立' }]);
  open('A');
  assert.equal(ctx.currentTarget.tests[0].input, '手写 A');
});

test('验收 · 无链接的 CPH 文件换题也拒绝旧页面的保存', t => {
  const ctx = makeContext(t);
  const file = path.join(ctx.storageRoot, 'single.py');
  fs.writeFileSync(file, 'print(42)');
  const cache = workspace.cphCachePathFor(file);
  writeJson(cache, { name: 'A', tests: [] });
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(file));
  writeJson(cache, { name: 'B', tests: [] });
  assert.throws(() => ctx.saveTargetTests([{ input: 'A' }]), /来源/);
});

test('验收 · 运行前同路径已换题，全测不能静默改跑新题', async t => {
  const ctx = makeContext(t);
  const file = path.join(ctx.currentTarget.workDir, 'problem.json');
  writeJson(file, { ...readJson(file), source_url: 'https://example.org/B' });
  const run = t.mock.method(require('../src/core/judge'), 'runTests', async () => ({ cases: [] }));
  await ctx.runTests();
  assert.equal(run.mock.callCount(), 0);
  assert.equal(ctx.currentTarget.problem.source_url, 'https://example.org/B');
});

test('验收 · 独立文件全测期间 CPH 刷新，不得显示旧的通过结果', async t => {
  const ctx = makeContext(t);
  const file = path.join(ctx.storageRoot, 'single.py');
  fs.writeFileSync(file, 'print(42)');
  const cache = workspace.cphCachePathFor(file);
  writeJson(cache, { name: 'A', tests: [{ output: '42' }] });
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(file));
  ctx.applyDiagnostics = async () => {};
  t.mock.method(require('../src/core/judge'), 'runTests', async () => {
    writeJson(cache, { name: 'A', tests: [{ output: '0' }] });
    return { verdict: 'AC', cases: [] };
  });
  await ctx.runTests();
  assert.equal(ctx.currentTarget.tests[0].output, '0');
  assert.ok(!ctx.lastResult);
});

test('验收 · 工作目录样例被移走时，按此刻的题目快照判断冲突', t => {
  const ctx = makeContext(t);
  const { testsPath, workDir } = ctx.currentTarget;
  fs.unlinkSync(testsPath);
  const file = path.join(workDir, 'problem.json');
  writeJson(file, { ...readJson(file), tests: [{ input: '另一窗口' }] });
  assert.throws(() => ctx.saveTargetTests([{ input: '草稿' }]), /核对后合并/);
  assert.equal(fs.existsSync(testsPath), false);
  const dir = path.join(ctx.storageRoot, 'conflicts');
  assert.equal(readJson(path.join(dir, fs.readdirSync(dir)[0])).tests[0].input, '草稿');
});

test('验收 · 口胡确认时检查文档版本和磁盘上的题目身份，未改变时仍可写回', async t => {
  const ctx = makeContext(t);
  const file = path.join(ctx.currentTarget.workDir, 'problem.json');
  const doc = { version: 1, uri: vscode.Uri.file(ctx.currentTarget.filePath), getText: () => 'old',
    positionAt: n => n, save: async () => true };
  let edits = 0;
  const overrides = [
    [vscode, 'WorkspaceEdit', class { replace() {} }], [vscode, 'Range', class {}], [vscode, 'ViewColumn', { One: 1 }],
    [vscode.workspace, 'openTextDocument', async () => doc], [vscode.window, 'showTextDocument', async () => {}],
    [vscode.workspace, 'applyEdit', async () => { edits++; return true; }],
  ];
  for (const [object, key, value] of overrides) {
    const previous = Object.getOwnPropertyDescriptor(object, key);
    object[key] = value;
    t.after(() => { if (previous) Object.defineProperty(object, key, previous); else delete object[key]; });
  }
  const confirm = t.mock.method(vscode.window, 'showWarningMessage', async () => '覆盖');
  assert.equal(await ctx.overwriteCurrentSource('ok', 'python'), true);
  confirm.mock.mockImplementation(async () => { doc.version++; return '覆盖'; });
  assert.equal(await ctx.overwriteCurrentSource('outdated', 'python'), false);
  confirm.mock.mockImplementation(async () => {
    writeJson(file, { ...readJson(file), id: 888 });
    return '覆盖';
  });
  assert.equal(await ctx.overwriteCurrentSource('other', 'python'), false);
  assert.equal(edits, 1);
});

test('题面、设置、训练中心、口胡和测试侧栏的 HTML 含内容安全策略，脚本标记与本地资源一致', () => {
  const { AttPanel } = require('../src/panel');
  const { SettingsPanel } = require('../src/settings-panel');
  const { TestsSidebarProvider } = require('../src/tests-view');
  const webview = { cspSource: 'https://webview.example.org', asWebviewUri: (uri) => uri };
  const media = path.resolve(__dirname, '../media');
  const { TrainingPanel } = require('../src/training-panel');
  for (const Panel of [AttPanel, SettingsPanel, KouhuPanel, TestsSidebarProvider, TrainingPanel]) {
    const html = new Panel({}).buildHtml(webview, media);
    if (Panel !== TrainingPanel) {
      for (const site of require('../src/platforms/catalog').sites) {
        const file = path.resolve(media, '../resources/icons/sites', site.icon || site.id + '.png');
        const css = `[data-oj="${site.meta.label}"]::before{content:"";background-image:url(${JSON.stringify(file)})}`;
        assert.ok(html.includes(css), Panel.name + ' · ' + site.id);
      }
    }
    const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1] || '';
    const policy = head.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || '';
    assert.match(policy, /default-src 'none'/, Panel.name);
    const nonce = policy.match(/script-src 'nonce-([^']+)'/)?.[1];
    assert.ok(nonce, Panel.name);
    const scripts = [...html.matchAll(/<script\b([^>]*)>/g)];
    assert.ok(scripts.length > 0);
    for (const [, attrs] of scripts) assert.equal(attrs.match(/nonce="([^"]+)"/)?.[1], nonce, Panel.name);
    for (const [, file] of html.matchAll(/<(?:link|script)\b[^>]*(?:src|href)="([^"]+)"/g)) {
      assert.ok(fs.statSync(file).isFile(), file);
    }
  }
});

test('测试侧栏启用脚本时的过渡页也有安全策略，正式页面可以立即发送 ready', async () => {
  const { TestsSidebarProvider } = require('../src/tests-view');
  const messages = [];
  const extensionUri = path.resolve(__dirname, '..');
  const provider = new TestsSidebarProvider({
    extensionUri,
    async handleTestsViewMessage(message) { messages.push(message.type); },
  });
  let html = '';
  let enabled = false;
  let receive;
  const webview = {
    cspSource: 'https://webview.example.org',
    asWebviewUri: (uri) => uri,
    onDidReceiveMessage(listener) { receive = listener; },
    set options(value) {
      // VS Code 设置选项时会重新加载当前内容，首次设置也不能把空白页交给它。
      assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'">/);
      assert.doesNotMatch(html, /<script\b/);
      assert.deepEqual(value.localResourceRoots, [
        path.join(extensionUri, 'media'), path.join(extensionUri, 'resources', 'icons', 'sites'),
      ]);
      enabled = value.enableScripts;
    },
    set html(value) {
      html = value;
      if (enabled && html.includes('tests-view.js')) receive({ type: 'ready' });
    },
  };
  await provider.resolveWebviewView({ webview, visible: true, onDidChangeVisibility() {}, onDidDispose() {} });
  assert.deepEqual(messages, ['ready']);
  assert.match(html, /script-src 'nonce-/);
});

test('CPH 可用时默认端口让出，明确指定端口可共存，停用保持到手动启用', async (t) => {
  const ctx = makeContext(t);
  ctx._cphInstalled = true;
  ctx.configureCompanion();
  assert.equal(ctx.companion.running, false);
  assert.match(ctx.companionStatusText(), /让出 27121/);
  await ctx.cphSubmit();
  assert.equal(ctx.companion.pendingSubmit, null);
  settings.set('companion.port', 27122);
  ctx.configureCompanion();
  await ctx.companion.start();
  assert.ok(ctx.companion.running);
  assert.equal(ctx.canCphSubmit(), false);
  await ctx.toggleCompanion(false);
  ctx.configureCompanion();
  assert.equal(ctx.companion.starting, false);
  await ctx.toggleCompanion(true);
  assert.ok(ctx.companion.running);
});

test('CPH 提交按 problemset 链接生成一次性标准载荷', async (t) => {
  const ctx = makeContext(t);
  await ctx.companion.start();
  ctx.canCphSubmit = () => true;
  await ctx.cphSubmit();
  assert.equal(ctx.companion.pendingSubmit, null);
  t.after(() => { vscode.window.showWarningMessage = notify; });
  vscode.window.showWarningMessage = async () => '交给 cph-submit';
  await ctx.cphSubmit();
  assert.deepEqual(ctx.companion.pendingSubmit, {
    empty: false, sourceCode: 'print(42)', url: 'https://codeforces.com/problemset/problem/1/A', problemName: '1A', languageId: 70,
  });
});

test('侧栏延迟保存写回原题，旧的运行、提交消息不操作新题', async (t) => {
  const ctx = makeContext(t);
  const original = ctx.currentTarget;
  const revision = ctx.buildTestsViewState().revision;
  ctx.currentTarget = ctx.target(2);
  await ctx.handleTestsViewMessage({ type: 'save', key: original.key, tests: [{ input: '已编辑' }], revision, seq: 1 });
  await ctx.handleTestsViewMessage({ type: 'save', key: original.key, tests: [{ input: '最后编辑' }], revision, previous: 1, seq: 2 });
  assert.equal(ctx.target(1).tests[0].input, '最后编辑');
  assert.equal(ctx.target(2).tests[0].input, '2');
  ctx.runTests = ctx.submitAuto = () => assert.fail('不能触发其他题的操作');
  await ctx.handleTestsViewMessage({ type: 'run', key: original.key });
  await ctx.handleWebviewMessage({ type: 'submit', key: original.key, method: 'auto' });
});

test('并发修改测试产生冲突副本，旧用例不被覆盖，停止本次运行', async (t) => {
  const ctx = makeContext(t);
  const old = ctx.currentTarget;
  writeJson(old.testsPath, { tests: [{ input: '外部编辑' }] });
  await ctx.handleTestsViewMessage({ type: 'save', key: old.key, seq: 1, tests: [{ input: '本地编辑' }] });
  assert.equal(readJson(old.testsPath).tests[0].input, '外部编辑');
  const conflicts = path.join(ctx.storageRoot, 'conflicts');
  assert.equal(readJson(path.join(conflicts, fs.readdirSync(conflicts)[0])).tests[0].input, '本地编辑');
  ctx.runTests = () => assert.fail('不应运行旧数据');
  await ctx.handleTestsViewMessage({ type: 'run', key: old.key });
  assert.ok(messages.some((text) => text.includes('另一个窗口')));
  t.mock.method(vscode.window, 'showWarningMessage', async () => '读取磁盘版本');
  await ctx.handleTestsViewMessage({ type: 'reloadTests', key: old.key, seq: 1 });
  assert.equal(ctx.currentTarget.tests[0].input, '外部编辑');
  await ctx.handleTestsViewMessage({ type: 'reloadApplied', key: old.key, seq: 1 });
  let ran = false;
  ctx.runTests = () => { ran = true; };
  await ctx.handleTestsViewMessage({ type: 'run', key: old.key });
  assert.ok(ran);
  assert.equal(fs.readdirSync(conflicts).length, 1);
});

test('切题和刷新不会解除失败草稿的运行保护，重试也不能覆盖另一窗口的修改', async (t) => {
  const ctx = makeContext(t);
  const { key, revision } = ctx.buildTestsViewState();
  const disk = ctx.currentTarget.testsPath;
  const replies = [];
  ctx.testsView.post = (message) => { if (message.type === 'saved') replies.push(message); };
  const save = { type: 'save', key, revision, tests: [{ input: '未保存' }], seq: 1 };
  writeJson(disk, { tests: [{ input: '外部版本' }] });
  ctx.refreshActiveFile();
  await ctx.handleTestsViewMessage(save);
  assert.equal(replies[0].ok, false);
  assert.equal(replies[0].revision, revision, '不能把未确认的外部版本当作重试的起点');
  ctx.currentTarget = ctx.target(2);
  ctx.currentTarget = ctx.target(1);
  const read = t.mock.method(ctx, 'readSource', async () => { throw new Error('没有保存成功时不能启动评测'); });
  await ctx.runTests();
  assert.equal(read.mock.callCount(), 0);
  await ctx.handleTestsViewMessage({ ...save, revision: replies[0].revision, seq: 2 });
  assert.equal(replies[1].ok, false);
  assert.equal(readJson(disk).tests[0].input, '外部版本');
  t.mock.method(vscode.window, 'showWarningMessage', async () => '读取磁盘版本');
  await ctx.handleTestsViewMessage({ type: 'reloadTests', key, seq: 2 });
  await ctx.handleTestsViewMessage({ type: 'reloadApplied', key, seq: 1 });
  await ctx.runTests();
  assert.equal(read.mock.callCount(), 0);
  await ctx.handleTestsViewMessage({ type: 'reloadApplied', key, seq: 2 });
  await ctx.runTests();
  assert.equal(read.mock.callCount(), 1);
});

function diffFixture(t) {
  const ctx = makeContext(t);
  const { judgeOutput } = require('../src/core/output-comparison');
  const key = ctx.currentTarget.key;
  const row = {
    index: 1, input: '本例' + 'a'.repeat(6000) + '不可外发', exitCode: 0,
    ...judgeOutput('1 2 3\n45\n' + 'x'.repeat(7000), { code: 0, stdout: '1 2 8\n46\n' + 'x'.repeat(7000) }),
  };
  ctx.currentTarget.problem.tests = [{ input: '别的用例', output: '私有样例' }];
  ctx.lastResult = { key, singleIndex: 1, ts: 20, cases: [row] };
  const diff = ctx.buildTestsViewState().result.cases[0].diff;
  const replies = [];
  ctx.testsView.post = message => replies.push(message);
  const act = (action, other = {}) => ctx.handleTestsViewMessage({
    key, type: 'difference', index: 1, cursor: diff.cursor, action, ...other,
  });
  return { ctx, act, replies, row };
}

test('差异消息只认当前单测游标，复制和 AI 只使用宿主对应片段', async t => {
  const { ctx, act, replies } = diffFixture(t);
  const clipboard = [];
  vscode.env = { clipboard: { writeText: async text => clipboard.push(text) } };
  t.after(() => { delete vscode.env; });
  const prompts = [];
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  t.mock.method(engine.llm, 'llmChat', async (_, chat) => { prompts.push(chat[1].content); return { text: '本地诊断' }; });
  for (const invalid of [{ key: 'B' }, { index: 0 }, { index: '1' }, { cursor: null }, { cursor: -1 }]) {
    await act('copy', invalid);
    await act('debug', invalid);
    await act('next', invalid);
  }
  assert.deepEqual([replies.length, clipboard.length, prompts.length], [0, 0, 0]);
  await act('copy');
  assert.match(clipboard[0], /第 1 行第 5 列 "3"[\s\S]*第 1 行第 5 列 "8"/);
  await act('next');
  const { cursor, number } = replies.find(message => message.type === 'difference').diff;
  assert.equal(number, 2);
  assert.equal(ctx.buildTestsViewState().result.cases[0].diff.cursor, cursor);
  await act('copy');
  await act('debug');
  await act('copy', { cursor, text: '伪造' });
  assert.equal(clipboard.length, 2);
  assert.match(clipboard[1], /第 2 行第 2 列 "5"[\s\S]*第 2 行第 2 列 "6"/);
  await act('debug', { cursor, symptom: '伪造' });
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes(clipboard[1]));
  assert.ok(prompts[0].includes('A1'));
  assert.ok(prompts[0].includes('print(42)'));
  assert.ok(prompts[0].includes('本例'));
  assert.doesNotMatch(prompts[0], /别的用例|私有样例|不可外发|伪造|x{200}/);
  assert.equal(ctx.aiState.markdown, '本地诊断');
  assert.equal(ctx.target(1).tests.length, 1);
  vscode.env.clipboard.writeText = async () => { throw Error('内部细节'); };
  await act('copy', { cursor });
  assert.match(replies.at(-1).message, /复制差异失败/);
  assert.doesNotMatch(replies.at(-1).message, /内部细节/);
  await act('next', { cursor });
  assert.equal(replies.at(-1).diff.number, 1);
});

test('侧栏找错未配置、取消、过期、关闭和切题返回均不写回，失败消息无原始输出', async t => {
  const { ctx, act, replies } = diffFixture(t);
  const { viewPorts } = require('../src/application/view-ports');
  const { taskSignal } = require('../src/application/tasks');
  const views = viewPorts(ctx);
  let cancel;
  t.mock.method(vscode.window, 'withProgress', async (options, run) => {
    assert.equal(options.cancellable, true);
    return run({}, { onCancellationRequested(fn) { cancel = fn; return { dispose() {} }; } });
  });
  const sends = [];
  let interrupt;
  t.mock.method(engine.llm, 'llmChat', async () => {
    sends.push(taskSignal());
    await interrupt();
    return { text: '旧结果' };
  });
  t.mock.method(require('../src/config'), 'getLLMConfig', async () => ({ provider: 'openai' }));
  await act('debug');
  assert.equal(sends.length, 0);
  assert.match(messages.at(-1), /尚未配置/);
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  ctx._failedTestSaves.set(ctx.currentTarget.key, 1);
  await act('debug');
  assert.equal(sends.length, 0);
  ctx._failedTestSaves.clear();
  for (const stop of [() => cancel(), views.tests.close, views.statement.close, () => act('edit'),
    () => ctx.handleConfigurationChanged({ affectsConfiguration: setting => setting === 'att.storage.path' })]) {
    interrupt = stop;
    await act('debug');
    assert.equal(sends.at(-1).aborted, true);
    assert.equal(ctx.aiState, null);
  }
  interrupt = () => { throw Error('不应展示原始内容'); };
  await act('debug');
  assert.equal(ctx.aiState.status, 'error');
  assert.doesNotMatch(ctx.aiState.error + messages.at(-1), /不应展示原始内容/);
  const original = ctx.readSource;
  interrupt = () => { ctx.readSource = async () => 'changed'; };
  await act('debug');
  assert.equal(ctx.aiState, null);
  assert.match(replies.at(-1).message, /源码已变化/);
  ctx.readSource = original;
  interrupt = () => act('next');
  await act('debug');
  assert.equal(ctx.aiState, null);
  const { cursor } = replies.find(message => message.type === 'difference').diff;
  interrupt = () => {
    ctx.currentTarget = ctx.target(2);
    ctx.currentTarget = ctx.target(1);
  };
  await act('debug', { cursor });
  assert.equal(sends.at(-1).aborted, true);
  assert.equal(ctx.aiState, null);
  const count = sends.length;
  await act('debug', { cursor });
  assert.equal(sends.length, count);
});

test('思路训练 · 空窗口手写题意、服务失败和重试，不读源码、不写成绩或转发内部错误', async t => {
  const ctx = makeContext(t);
  const { first, idea } = require('./fixtures/idea-coach');
  ctx.currentTarget = null;
  const posts = [];
  ctx.panel.post = msg => posts.push(msg);
  const read = t.mock.method(ctx, 'readSource', async () => 'unused');
  const chat = t.mock.method(engine.llm, 'llmChat', async () => { throw Error('HTTP 503 mock-internal'); });
  const send = payload => ctx.handleWebviewMessage({ type: 'ai', action: 'evaluateIdea', payload });
  const payload = { idea, level: 1, statement: '求非空子段和最大值' };
  const before = ctx.store.loadProgress();
  ctx.ensureAiReady = async () => null;
  await send(payload);
  assert.match(ctx.aiState.error, /配置/);
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  await send(payload);
  assert.match(ctx.aiState.error, /HTTP 503/);
  chat.mock.mockImplementation(async () => ({ text: JSON.stringify(first) }));
  await send(payload);
  assert.equal(ctx.aiState.status, 'done');
  assert.match(ctx.aiState.warning, /限制不足/);
  assert.equal(ctx.buildState().ai, ctx.aiState);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(chat.mock.callCount(), 2);
  assert.doesNotMatch(JSON.stringify(posts), /mock-internal|遍历每个位置/);
  assert.deepEqual(ctx.store.loadProgress(), before);
});

test('思路训练 · 校验来源和目标键，取消 B 或选到不同题后不回退到曾经选过的文件', async t => {
  const ctx = makeContext(t);
  const { comparison, slow, fast } = require('./fixtures/idea-coach');
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  const { key, filePath, workDir } = ctx.currentTarget;
  const file = path.join(workDir, 'fast.py');
  fs.writeFileSync(file, fast);
  const queue = [filePath, file, filePath, null, filePath, ctx.target(2).filePath];
  const pick = t.mock.method(vscode.window, 'showOpenDialog', async () => {
    const item = queue.shift();
    return item && [vscode.Uri.file(item)];
  });
  const confirm = t.mock.method(vscode.window, 'showWarningMessage', async (_, options, yes) => options.modal && yes);
  const read = t.mock.method(ctx, 'readSource', async name => name === file ? fast : slow);
  const chat = t.mock.method(engine.llm, 'llmChat', async () => ({ text: JSON.stringify(comparison) }));
  const send = (payload, k = key) => ctx.handleWebviewMessage({ type: 'ai', action: 'compareSolutions', payload, key: k });
  const pair = { statement: '最大子段和', A: { kind: 'file' }, B: { kind: 'file' } };
  await send(pair, 'other');
  await send({ ...pair, B: { kind: 'file', path: file } });
  await send({ ...pair, B: undefined });
  await send({ ...pair, B: { kind: 'text', text: ' ' } });
  assert.equal(pick.mock.callCount(), 0);
  assert.match(ctx.aiState.error, /B 的思路/);
  await send(pair);
  assert.equal(ctx.aiState.labels.B, '所选文件 · fast.py');
  assert.doesNotMatch(JSON.stringify(ctx.aiState), /print\(|att-ctx-/);
  await send(pair);
  assert.equal(ctx.aiState.status, 'cancelled');
  assert.ok(!ctx.aiState.report && !ctx.aiState.labels);
  await send(pair);
  assert.match(ctx.aiState.error, /不同题目/);
  assert.equal(queue.length, 0);
  assert.equal(read.mock.callCount(), 4);
  assert.equal(chat.mock.callCount(), 1);
  assert.equal(confirm.mock.callCount(), 1);
});

test('思路训练 · 请求号隔离，停止、切题再返回、切库、关闭后丢弃迟到报告和文件选择', async t => {
  const ctx = makeContext(t);
  const { taskSignal } = require('../src/application/tasks');
  const { viewPorts } = require('../src/application/view-ports');
  const { first, second, idea } = require('./fixtures/idea-coach');
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  ctx.testsView.refreshTheme = ctx.panel.refreshTheme = () => {};
  ctx.kouhuPanel = { refreshTheme() {} };
  let start, finish;
  const chat = t.mock.method(engine.llm, 'llmChat', async () => {
    if (ctx.aiState.level === 2) return { text: JSON.stringify(second) };
    start(taskSignal());
    await new Promise(resolve => { finish = resolve; });
    return { text: JSON.stringify(first) };
  });
  const submit = level => ctx.runAi('evaluateIdea', { level, idea, statement: '最大子段和' });
  const stop = () => ctx.runAi('evaluateIdea', { op: 'cancel', requestId: ctx.aiState.requestId });
  const library = () => ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
  const change = () => { ctx.currentTarget = ctx.target(2); ctx.currentTarget = ctx.target(1); };
  const close = viewPorts(ctx).statement.close;
  for (const interrupt of [stop, change, library, close]) {
    const started = new Promise(resolve => { start = resolve; });
    const old = submit(1);
    const signal = await started;
    const requestId = ctx.aiState.requestId;
    await ctx.runAi('compareSolutions', { op: 'cancel', requestId });
    await ctx.runAi('evaluateIdea', { op: 'cancel', requestId: requestId - 1 });
    assert.equal(signal.aborted, false);
    await interrupt();
    assert.ok(signal.aborted);
    if (interrupt === stop) assert.equal(ctx.aiState.status, 'cancelled');
    else assert.equal(ctx.aiState, null);
    await submit(2);
    const latest = ctx.aiState;
    finish();
    await old;
    assert.equal(ctx.aiState, latest);
    assert.equal(latest.report.checks.proof, second.proof);
  }
  const count = chat.mock.callCount();
  const pick = t.mock.method(vscode.window, 'showOpenDialog', async () => {
    await library();
    return [vscode.Uri.file(ctx.currentTarget.filePath)];
  });
  await ctx.runAi('compareSolutions', { statement: '最大子段和', A: { kind: 'file' }, B: { kind: 'file' } });
  assert.equal(pick.mock.callCount(), 1);
  assert.equal(chat.mock.callCount(), count);
  assert.equal(ctx.aiState, null);
});

test('代码分析 · 未配置、空代码、超时与重试，忽略伪造消息，旧版本不得跳转', async t => {
  const ctx = makeContext(t);
  const { review } = require('./fixtures/code-analysis');
  const key = ctx.currentTarget.key;
  const posts = [];
  ctx.panel.post = message => posts.push(message);
  let code = '';
  ctx.readSource = async () => code;
  t.mock.method(require('../src/config'), 'getLLMConfig', async () => ({ provider: 'openai' }));
  const fake = 'fake-service-detail';
  const chat = t.mock.method(engine.llm, 'llmChat', async () => {
    throw Object.assign(new Error(fake), { code: 'ETIMEDOUT' });
  });
  const send = (payload, targetKey = key) => ctx.handleWebviewMessage({ type: 'ai', key: targetKey, action: 'review', payload });
  const act = (op, extra) => send({ op, requestId: ctx.aiState.requestId, ...extra });
  await send({});
  assert.match(ctx.aiState.error, /配置/);
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  await act('retry');
  assert.match(ctx.aiState.error, /源码为空/);
  assert.equal(chat.mock.callCount(), 0);
  code = 'print(42) # draft';
  await act('retry');
  assert.match(ctx.aiState.error, /超时/);
  const oldId = ctx.aiState.requestId;
  await send({}, 'not-current');
  await send({ filePath: 'other.py' });
  await send({ op: 'retry', requestId: -1 });
  await send([]);
  assert.equal(chat.mock.callCount(), 1);
  chat.mock.mockImplementation(async () => ({ text: JSON.stringify({ ...review,
    items: [{ ...review.items[1], file: 'main.py', line: 1, quote: 'print' }, review.items[3]] }) }));
  await act('retry');
  assert.equal(ctx.aiState.status, 'done');
  assert.equal(ctx.aiState.report.items[0].line, 1);
  assert.ok(!JSON.stringify([posts, messages]).includes(fake));
  assert.ok(!JSON.stringify(posts).includes('# draft'));
  const opened = [];
  vscode.workspace.openTextDocument = async uri => {
    opened.push(uri.fsPath);
    return { uri, lineCount: 1, getText: () => code };
  };
  t.after(() => { delete vscode.workspace.openTextDocument; });
  for (const extra of [{ index: 0, line: 1 }, { index: 0, requestId: oldId }, { index: '0' },
    { index: -1 }, { index: 1 }, { index: 2 }]) await act('locate', extra);
  ctx.markAnalysisStale({ uri: vscode.Uri.file(ctx.target(2).filePath) });
  assert.equal(ctx.aiState.stale, false);
  assert.deepEqual(opened, []);
  code = 'print(43)';
  await act('locate', { index: 0 });
  assert.equal(ctx.aiState.stale, true);
  await act('locate', { index: 0 });
  assert.deepEqual(opened, [ctx.currentTarget.filePath]);
  await act('retry');
  ctx.markAnalysisStale({ uri: vscode.Uri.file(ctx.currentTarget.filePath) });
  assert.equal(ctx.aiState.stale, true);
});

test('代码分析 · 停止、切题再返回、切库和关闭中止在途请求，晚到的结果不会覆盖重试', async t => {
  const ctx = makeContext(t);
  const { taskSignal } = require('../src/application/tasks');
  const { viewPorts } = require('../src/application/view-ports');
  const { complexity, review } = require('./fixtures/code-analysis');
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  let start, finish;
  t.mock.method(engine.llm, 'llmChat', async () => {
    if (ctx.aiState.action === 'review') return { text: JSON.stringify(review) };
    start(taskSignal());
    await new Promise(resolve => { finish = resolve; });
    return { text: JSON.stringify(complexity) };
  });
  const stop = () => ctx.runAi('complexity', { op: 'cancel', requestId: ctx.aiState.requestId });
  const change = () => { ctx.currentTarget = ctx.target(2); ctx.currentTarget = ctx.target(1); };
  const library = () => ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
  ctx.testsView.refreshTheme = ctx.panel.refreshTheme = () => {};
  ctx.kouhuPanel = { refreshTheme() {} };
  for (const interrupt of [stop, change, library, viewPorts(ctx).statement.close]) {
    const started = new Promise(resolve => { start = resolve; });
    const first = ctx.runAi('complexity');
    const signal = await started;
    const requestId = ctx.aiState.requestId;
    await ctx.runAi('review', { op: 'cancel', requestId });
    await ctx.runAi('complexity', { op: 'cancel', requestId: requestId - 1 });
    assert.equal(signal.aborted, false);
    await interrupt();
    assert.ok(signal.aborted);
    if (interrupt === stop) assert.equal(ctx.aiState.status, 'cancelled');
    else assert.equal(ctx.aiState, null);
    await ctx.runAi('review');
    const second = ctx.aiState;
    finish();
    await first;
    assert.equal(ctx.aiState, second);
    assert.equal(second.status, 'done');
  }
  viewPorts(ctx).statement.close();
  assert.equal(ctx.aiState, null);
});

test('代码分析 · 等待配置时切库或在定位途中关闭面板均不得继续', async t => {
  const ctx = makeContext(t);
  const { viewPorts } = require('../src/application/view-ports');
  const { review } = require('./fixtures/code-analysis');
  const chat = t.mock.method(engine.llm, 'llmChat', async () => ({ text: JSON.stringify({ ...review,
    items: [{ ...review.items[1], file: 'main.py', line: 1, quote: 'print' }] }) }));
  ctx.ensureAiReady = async () => {
    await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
    return { provider: 'custom' };
  };
  await ctx.runAi('review');
  assert.equal(chat.mock.callCount(), 0);
  assert.equal(ctx.aiState, null);
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  await ctx.runAi('review');
  assert.equal(ctx.aiState.report.items[0].line, 1);
  let opened = false;
  vscode.workspace.openTextDocument = async uri => {
    opened = true;
    viewPorts(ctx).statement.close();
    return { uri, getText: () => 'print(42)', lineCount: 1 };
  };
  t.after(() => { delete vscode.workspace.openTextDocument; });
  await ctx.runAi('review', { op: 'locate', requestId: ctx.aiState.requestId, index: 0 });
  assert.ok(opened);
  assert.equal(ctx.aiState, null);
});

function generationSession(t, ctx = makeContext(t)) {
  ctx.currentTarget.problem.description = '计算整数和';
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  const key = ctx.currentTarget.key;
  const options = { kind: 'random', count: 2, scale: 8, requirements: '固定长度', includeCode: false };
  const response = { text: JSON.stringify([{ input: ' 1\n', output: '', intent: '空输出' }, { input: '无答案' }]) };
  const chat = t.mock.method(engine.llm, 'llmChat', async () => response);
  const send = (op, extra = {}) => ctx.handleWebviewMessage({
    type: 'ai', action: 'generateTests', key,
    payload: op ? { op, requestId: ctx.aiState?.requestId, options, ...extra } : {},
  });
  return { ctx, send, options, chat, response };
}

test('找反例 · 消息入口只收症状，拒绝过期下标和参数，取消或切题后同类请求不能覆盖原题', async t => {
  const { ctx, send, chat, response } = generationSession(t);
  const key = ctx.currentTarget.key;
  const find = payload => ctx.handleWebviewMessage({ type: 'ai', action: 'findCounterexamples', key, payload });
  const old = ctx.aiState;
  await find({ symptom: 'zero', input: '禁止回填' });
  assert.equal(ctx.aiState, old);
  ctx.lastResult = { key, cases: [{ index: 0, input: 'zero', pass: false, expected: '9', actual: '8', exitCode: 0 }] };
  await find({ symptom: '零边界' });
  assert.equal(ctx.aiState.options.observation.input, 'zero');
  assert.equal(ctx.aiState.options.requirements, '零边界');
  await send('generate');
  assert.equal(ctx.aiState.status, 'error');
  assert.equal(chat.mock.callCount(), 0);
  response.text = '[{"input":"zero","output":"9","intent":"零边界"}]';
  await send('generate', { options: ctx.aiState.options });
  assert.equal(ctx.aiState.status, 'done');
  const original = ctx.aiState;
  await send('similar', { requestId: original.requestId - 1, index: 0 });
  await send('stress', { index: '0', reference: 'unsafe.py' });
  assert.equal(ctx.aiState, original);
  assert.equal(chat.mock.callCount(), 1);
  chat.mock.mockImplementation(async () => {
    await send('cancel');
    return { text: '[{"input":"late","output":"0"}]' };
  });
  await send('similar', { index: 0 });
  assert.equal(ctx.aiState.candidates, original.candidates);
  chat.mock.mockImplementation(async () => {
    ctx.currentTarget = ctx.target(2);
    ctx.currentTarget = ctx.target(1);
    return { text: '[{"input":"late","output":"0"}]' };
  });
  await send('similar', { index: 0 });
  assert.equal(ctx.aiState, null);
  assert.equal(ctx.store.loadProgress().runs.length, 0);
});

async function candidateSession(t, rows) {
  const session = generationSession(t);
  session.response.text = JSON.stringify(rows);
  await session.send();
  await session.send('generate', { options: { ...session.options, count: rows.length } });
  assert.equal(session.ctx.aiState.status, 'done');
  return session;
}

test('候选核验 · 信任、版本与选择由宿主校验，拒绝伪造认可、参考值和来源', async t => {
  const { ctx, send } = await candidateSession(t, [{ input: 'B', output: 'bad' }, { input: 'C' }]);
  const file = path.join(ctx.storageRoot, 'ref.py');
  fs.writeFileSync(file, 'print(7)');
  const open = t.mock.method(vscode.window, 'showOpenDialog', async () => [vscode.Uri.file(file)]);
  const pick = t.mock.method(vscode.window, 'showQuickPick', async items => items[1]);
  const run = t.mock.method(require('../src/core/judge'), 'runProgram', async (program, inputs) => ({
    results: inputs.map((_, slotIndex) => ({ code: 0, stdout: program.file === file ? '7' : '42', slotIndex })),
  }));
  await send('execute', { trustedReference: true });
  for (const extra of [1, [99], [0], [1, 1], ['1']]) await send('verify', { extra });
  vscode.workspace.isTrusted = false;
  try {
    await send('verify');
    assert.match(ctx.aiState.error, /受信任/);
    await send('trial');
    assert.match(ctx.aiState.error, /受信任/);
    assert.equal(run.mock.callCount(), 0);
  } finally { vscode.workspace.isTrusted = true; }
  assert.equal(open.mock.callCount(), 0);
  await send('verify', { file: 'forged.py' });
  assert.deepEqual(ctx.aiState.sources.map(item => item.sourceCode.trim()), ['print(42)', 'print(7)']);
  const stale = ctx.aiState.requestId;
  fs.writeFileSync(file, 'print(8)');
  await send('execute');
  assert.match(ctx.aiState.error, /版本/);
  assert.equal(run.mock.callCount(), 0);
  fs.writeFileSync(file, 'print(7)');
  await send('verify');
  await send('execute', { requestId: stale });
  assert.equal(run.mock.callCount(), 0);
  await send('execute', { trustedReference: true });
  assert.equal(ctx.aiState.candidates[0].check.status, 'unverified');
  await send('accept', { index: 0 });
  assert.match(ctx.aiState.error, /可靠/);
  await send('verify', { extra: [1] });
  pick.mock.mockImplementationOnce(async items => items[2]);
  await send('execute');
  assert.equal(ctx.aiState.candidates[0].check.status, 'conflict');
  assert.equal(ctx.aiState.candidates[1].output, null);
  assert.deepEqual(ctx.aiState.selected, []);
  pick.mock.mockImplementationOnce(async () => undefined);
  await send('accept', { index: 0 });
  assert.equal(ctx.aiState.candidates[0].output, 'bad');
  await send('accept', { index: 0, output: 'forged' });
  assert.equal(ctx.aiState.candidates[0].output, '7');
  assert.equal(ctx.target(1).tests.length, 1);
  await send('import', { selected: [0] });
  const after = ctx.target(1).tests;
  assert.equal(after[1].verified, true);
  assert.equal(after[1].reference.name, 'ref.py');
  assert.equal(workspace.cphPayloadFor(ctx.currentTarget.problem, ctx.currentTarget.filePath).tests[1].reference, undefined);
  const { verifiedTest } = require('../src/core/problem-record');
  const fake = verifiedTest({ input: 'fake', output: '7', answerSource: 'reference' }, after[1].reference);
  ctx.saveTargetTests([...after, fake]);
  assert.deepEqual(ctx.target(1).tests.map(item => item.verified), [undefined, true, false]);
  ctx.saveTargetTests([after[0], { ...after[1], input: 'changed' }]);
  assert.equal(ctx.target(1).tests[1].verified, false);
  assert.equal(ctx.store.loadProgress().runs.length, 0);
});

test('核验后再生成和重生成不会把已采用的本地参考输出当作题面样例发送', async t => {
  const { ctx, send, chat } = await candidateSession(t, [{ input: 'B', output: 'wrong' }]);
  const file = path.join(ctx.storageRoot, 'brute.py');
  fs.writeFileSync(file, 'print("fixture-local-only")');
  const pick = t.mock.method(vscode.window, 'showQuickPick', async items => items[1]);
  t.mock.method(vscode.window, 'showOpenDialog', async () => [vscode.Uri.file(file)]);
  t.mock.method(require('../src/core/judge'), 'runProgram', async program => ({
    results: [{ slotIndex: 0, code: 0, stdout: program.file === file ? 'fixture-local-only' : 'actual-only' }],
  }));
  await send('verify');
  pick.mock.mockImplementationOnce(async items => items[2]);
  await send('execute');
  await send('accept', { index: 0 });
  await send('import', { selected: [0] });
  ctx.currentTarget = ctx.target(1);
  assert.equal(ctx.currentTarget.tests[1].output, 'fixture-local-only');
  ctx.currentTarget.problem.description = '计算整数和';
  const statement = require('../src/core/ai').statementForPrompt(ctx.currentTarget.problem);
  assert.ok(!statement.includes('fixture-local-only'), '共用题面也不能带入本地参考值');
  await send();
  await send('generate');
  await send('regenerate', { index: 0 });
  assert.equal(chat.mock.callCount(), 3);
  for (const { arguments: [, messages] } of chat.mock.calls.slice(1)) {
    const prompt = JSON.stringify(messages);
    assert.ok(!/fixture-local-only|actual-only|brute\.py/.test(prompt), '本地核验内容不应进入模型请求');
  }
});

test('侧栏保存不能凭空把手写输出标成参考解或把 AI 标成参考解', async t => {
  const { ctx, send } = await candidateSession(t, [{ input: 'B', output: '42' }]);
  t.mock.method(vscode.window, 'showQuickPick', async items => items[1]);
  await send('import');
  const [old, ai] = ctx.currentTarget.tests;
  const forged = { answerSource: 'reference', verified: true, reference: { name: 'fake.py' } };
  ctx.saveTargetTests([old, { ...ai, ...forged }, { input: 'C', output: '43', ...forged }]);
  const saved = ctx.target(1).tests;
  assert.equal(saved[1].answerSource, 'ai');
  assert.equal(saved[2].answerSource, 'manual');
  assert.ok(saved.slice(1).every(item => item.verified === false && !item.reference));
});

test('候选核验 · 主动取消保留部分结果；切题返回、切库、关闭拒绝迟到回调', async t => {
  const { ctx, send } = await candidateSession(t, [{ input: 'B', output: '42' }, { input: 'C', output: '' }]);
  t.mock.method(vscode.window, 'showQuickPick', async items => items[1]);
  let stop;
  t.mock.method(require('../src/core/judge'), 'runProgram', async (_, inputs, { signal, onResult }) => {
    onResult({ slotIndex: 0, code: 0, stdout: '42' });
    await stop();
    onResult({ slotIndex: 1, code: 0, stdout: '' });
    assert.ok(signal.aborted);
    throw signal.reason;
  });
  const original = ctx.aiState;
  const close = () => require('../src/application/view-ports').viewPorts(ctx).statement.close();
  const change = () => { ctx.currentTarget = ctx.target(2); ctx.currentTarget = ctx.target(1); };
  const library = () => {
    ctx.testsView.refreshTheme = ctx.panel.refreshTheme = () => {};
    ctx.kouhuPanel = { refreshTheme() {} };
    return ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
  };
  const cancel = () => send('cancel');
  for (stop of [cancel, close, change, library]) {
    ctx.aiState = original;
    await send('trial');
    await send('execute');
    if (stop === cancel) {
      assert.match(ctx.aiState.notice, /已取消.*1\/2/);
      assert.deepEqual(ctx.aiState.candidates.map(item => item.check.status), ['unverified', 'cancelled']);
    } else assert.equal(ctx.aiState, null);
    assert.equal(ctx.target(1).tests.length, 1);
    assert.equal(ctx.store.loadProgress().runs.length, 0);
  }
});

for (const action of ['取消', '切题返回', '关闭题面', '切换题库']) {
  test('候选真实批跑 · ' + action + '回收 Python 父子进程与本次目录，拒绝迟到写回', async t => {
    const { ctx, send } = await candidateSession(t, [
      { input: 'ok', output: '42' }, { input: 'slow', output: '' }, { input: 'never', output: '' },
    ]);
    const { testsPath, filePath } = ctx.currentTarget;
    const original = fs.readFileSync(testsPath);
    const store = ctx.store;
    const marker = path.join(ctx.storageRoot, 'ai-started.json');
    fs.writeFileSync(filePath, [
      'import os, json, pathlib, subprocess, sys, time',
      'if input()=="slow":',
      '    proc=subprocess.Popen([sys.executable,"-c","import time;time.sleep(15)"],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)',
      '    marker=pathlib.Path(' + JSON.stringify(marker) + ')',
      '    temp=marker.with_suffix(".tmp")',
      '    temp.write_text(json.dumps([os.getpid(),proc.pid,os.getcwd()]), encoding="utf8")',
      '    temp.replace(marker)',
      '    time.sleep(15)',
      'print(42)',
    ].join('\n'));
    ctx.currentTarget.problem.time_limit = 8000;
    t.mock.method(vscode.window, 'showQuickPick', async items => items[1]);
    await send('trial');
    const running = send('execute');
    for (let n = 0; n < 500 && !fs.existsSync(marker); n++) await require('node:timers/promises').setTimeout(20);
    assert.ok(fs.existsSync(marker), '等待真实批跑的第二项启动');
    const [pid, child, directory] = readJson(marker);
    assert.equal(ctx.aiState.progress.completed, 1);
    if (action === '取消') await send('cancel');
    if (action === '关闭题面') require('../src/application/view-ports').viewPorts(ctx).statement.close();
    if (action === '切题返回') {
      ctx.currentTarget = ctx.target(2);
      ctx.currentTarget = ctx.target(1);
    }
    if (action === '切换题库') {
      ctx.testsView.refreshTheme = ctx.panel.refreshTheme = () => {};
      ctx.kouhuPanel = { refreshTheme() {} };
      settings.set('storage.path', path.join(ctx.storageRoot, 'other-library'));
      await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
    }
    await running;
    if (action === '取消') {
      assert.match(ctx.aiState.notice, /已取消.*1\/3/);
      assert.deepEqual(ctx.aiState.candidates.map(item => item.check.status), ['unverified', 'cancelled', 'cancelled']);
      assert.equal(ctx.aiState.candidates[2].check.actual.output, undefined);
    } else assert.equal(ctx.aiState, null);
    assert.equal(fs.existsSync(path.dirname(directory)), false);
    for (const id of [pid, child]) assert.throws(() => process.kill(id, 0), { code: 'ESRCH' });
    assert.deepEqual(fs.readFileSync(testsPath), original);
    assert.equal(store.loadProgress().runs.length, 0);
  });
}

test('AI 导入 · 已有 A 和 A B B C，只追加 B C，双击只确认一次，重开仍有来源', async t => {
  const { ctx, send } = await candidateSession(t, ['1\r\n', 'B', 'B\n', ' C ', 'D'].map(input => ({ input, output: '42' })));
  const original = ctx.target(1).tests;
  const { requestId, review } = ctx.aiState;
  assert.deepEqual(review.map(row => row.status), ['duplicate', 'new', 'duplicate', 'new', 'new']);
  let finish;
  const confirm = t.mock.method(vscode.window, 'showQuickPick', () => new Promise(resolve => { finish = resolve; }));
  for (const selected of [[0], [2], [1, 1], [5], ['3'], false]) await send('import', { selected });
  assert.equal(confirm.mock.callCount(), 0);
  await send('select', { selected: [3, 1] });
  const first = send('import');
  assert.equal(ctx.aiState.status, 'confirm');
  await send('import', { requestId });
  await send('import');
  assert.equal(confirm.mock.callCount(), 1);
  finish('确认追加');
  await first;
  assert.deepEqual(ctx.aiState.imported, [2, 4]);
  assert.equal(ctx.aiState.skipped, 3);
  const expected = [...original, ...['B', ' C '].map(input => ({ input, output: '42', answerSource: 'ai', verified: false }))];
  ctx.currentTarget = ctx.target(2);
  ctx.currentTarget = ctx.target(1);
  assert.deepEqual(ctx.buildTestsViewState().tests, expected);
  assert.deepEqual(readJson(ctx.currentTarget.testsPath).tests, expected);
  assert.deepEqual(workspace.cphPayloadFor(ctx.currentTarget.problem, ctx.currentTarget.filePath).tests[1],
    { input: 'B', output: '42', id: 2 });
});

test('AI 导入 · 追加保留旧 ATT 原始记录和扩展字段，无法识别的原项阻止写入', async t => {
  const { ctx, send } = await candidateSession(t, [{ input: 'B', output: '' }]);
  const { testsPath } = ctx.currentTarget;
  const old = { input: 1, output: 42, id: 35, note: 'legacy' };
  const invalid = { tests: [old, null] };
  t.mock.method(vscode.window, 'showQuickPick', async () => '确认追加');
  writeJson(testsPath, invalid);
  await send('import');
  assert.match(ctx.aiState.error, /无法识别/);
  assert.deepEqual(readJson(testsPath), invalid);
  writeJson(testsPath, { title: 'old', tests: [old] });
  await send('import');
  assert.deepEqual(readJson(testsPath), { title: 'old', tests: [old, { input: 'B', output: '', answerSource: 'ai', verified: false }] });
});

test('AI 单条重生成 · 非法下标、缺失答案和网络失败不改变选择，只替换目标并重新判重', async t => {
  const { ctx, send, chat } = await candidateSession(t, ['B', 'C', 'D'].map(input => ({ input, output: '42', intent: '意图' + input })));
  const original = ctx.aiState.candidates;
  await send('select', { selected: [0, 2] });
  for (const index of [-1, '1', 3, 1.5, undefined]) await send('regenerate', { index });
  assert.equal(chat.mock.callCount(), 1);
  for (const response of [null, 'invalid', '[{"input":"missing"}]']) {
    chat.mock.mockImplementationOnce(async () => {
      if (response === null) throw Error('fixture-private');
      return { text: response };
    });
    await send('regenerate', { index: 1 });
    assert.match(ctx.aiState.error, /#2 重生成失败/);
    assert.doesNotMatch(ctx.aiState.error, /fixture-private/);
    assert.equal(ctx.aiState.candidates, original);
    assert.deepEqual(ctx.aiState.selected, [0, 2]);
  }
  let prompt;
  chat.mock.mockImplementationOnce(async (_, messages) => {
    prompt = messages[0].content;
    return { text: '[{"input":"B","output":"42"},{"input":"extra","output":"x"}]' };
  });
  await send('regenerate', { index: 1, options: { includeCode: true } });
  assert.match(prompt, /生成 1 组/);
  assert.match(prompt, /意图C/);
  assert.doesNotMatch(prompt, /意图B|意图D|当前源码：/);
  assert.equal(ctx.aiState.candidates[0], original[0]);
  assert.equal(ctx.aiState.candidates[2], original[2]);
  assert.equal(ctx.aiState.candidates[1].input, 'B');
  assert.equal(ctx.aiState.review[1].status, 'duplicate');
  assert.deepEqual(ctx.aiState.selected, [0, 2]);
  assert.equal(ctx.target(1).tests.length, 1);
});

test('重生成只清除目标的核验依据，保留其他项的勾选、仅运行和可靠来源', async t => {
  const { ctx, send, response } = await candidateSession(t, [
    { input: 'A', output: '42' }, { input: 'B', output: '42' }, { input: 'C' },
  ]);
  const file = path.join(ctx.storageRoot, 'brute.py');
  fs.writeFileSync(file, 'print(40 + 2)');
  t.mock.method(vscode.window, 'showOpenDialog', async () => [vscode.Uri.file(file)]);
  t.mock.method(vscode.window, 'showQuickPick', async items => items[2]);
  t.mock.method(require('../src/core/judge'), 'runProgram', async () => ({
    results: [0, 1].map(slotIndex => ({ slotIndex, code: 0, stdout: '42' })),
  }));
  await send('verify');
  await send('execute');
  const before = ctx.aiState.candidates;
  assert.ok(before[0].verified && before[1].verified);
  await send('select', { selected: [1], extra: [2] });
  response.text = '[{"input":"D","output":"42","verified":true}]';
  await send('regenerate', { index: 0 });
  assert.equal(ctx.aiState.candidates[1], before[1]);
  assert.equal(ctx.aiState.candidates[2], before[2]);
  assert.equal(ctx.aiState.candidates[0].verified, false);
  assert.equal(ctx.aiState.candidates[0].evidence, undefined);
  assert.deepEqual(ctx.aiState.selected, [1]);
  assert.deepEqual(ctx.aiState.extra, [2]);
});

test('AI 单条重生成 · 取消和切题返回丢弃迟到结果', async t => {
  const { ctx, send, chat } = await candidateSession(t, [{ input: 'B', output: '2' }]);
  const original = ctx.aiState.candidates;
  for (const op of ['cancel', 'switch']) {
    let finish;
    chat.mock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = send('regenerate', { index: 0 });
    await new Promise(resolve => setImmediate(resolve));
    if (op === 'cancel') await send(op);
    else {
      ctx.currentTarget = ctx.target(2);
      ctx.currentTarget = ctx.target(1);
    }
    finish({ text: '[{"input":"late","output":"x"}]' });
    await pending;
    if (op === 'cancel') assert.equal(ctx.aiState.candidates, original);
    else assert.equal(ctx.aiState, null);
    assert.equal(ctx.target(1).tests.length, 1);
  }
});

test('AI 导入 · 确认中开始编辑、同窗口保存及锁内磁盘变化均须重新核对', async t => {
  const { ctx, send } = await candidateSession(t, [{ input: 'B', output: '2' }, { input: 'C', output: '3' }]);
  const { key, testsPath } = ctx.currentTarget;
  const original = ctx.target(1).tests;
  const confirm = t.mock.method(vscode.window, 'showQuickPick', async () => '确认追加');
  confirm.mock.mockImplementationOnce(async () => {
    await ctx.handleTestsViewMessage({ type: 'editing', key });
    return '确认追加';
  });
  await send('import');
  assert.match(ctx.aiState.error, /未保存/);
  assert.deepEqual(ctx.target(1).tests, original);
  await ctx.handleTestsViewMessage({ type: 'save', key, tests: original, seq: 1, revision: ctx.aiState.revision });
  confirm.mock.mockImplementationOnce(async () => {
    ctx.saveTargetTests([{ input: 'local', output: 'L' }]);
    return '确认追加';
  });
  await send('import');
  assert.match(ctx.aiState.error, /已变化/);
  assert.deepEqual(ctx.target(1).tests, [{ input: 'local', output: 'L' }]);
  await send('refresh');
  const external = [{ input: 'B', output: 'different' }];
  confirm.mock.mockImplementationOnce(async () => {
    writeJson(testsPath, { tests: external });
    return '确认追加';
  });
  await send('import');
  assert.match(ctx.aiState.error, /已变化/);
  assert.deepEqual(ctx.target(1).tests, external);
  assert.ok(!fs.existsSync(path.join(ctx.storageRoot, 'conflicts')));
  await send('refresh');
  assert.deepEqual(ctx.aiState.selected, [1]);
  assert.match(ctx.aiState.review[0].reason, /答案冲突/);
  await send('import');
  assert.deepEqual(ctx.target(1).tests.map(item => item.input), ['B', 'C']);
});

test('AI 导入 · 磁盘损坏修复后可重试，写入后回执失败也不二次追加', async t => {
  const { ctx, send } = await candidateSession(t, [{ input: 'B', output: '2' }, { input: 'C', output: '3' }]);
  const { testsPath } = ctx.currentTarget;
  const original = fs.readFileSync(testsPath, 'utf8');
  t.mock.method(vscode.window, 'showQuickPick', async () => '确认追加');
  fs.writeFileSync(testsPath, '{');
  await send('import', { selected: [1] });
  assert.match(ctx.aiState.error, /追加失败/);
  assert.equal(fs.readFileSync(testsPath, 'utf8'), '{');
  assert.deepEqual(ctx.aiState.selected, [1]);
  fs.writeFileSync(testsPath, original);
  const push = t.mock.method(ctx, 'pushState', () => { throw Error('fixture'); });
  await send('import');
  assert.match(ctx.aiState.error, /追加失败/);
  assert.deepEqual(ctx.target(1).tests.map(item => item.input), ['1', 'C']);
  push.mock.restore();
  await send('import');
  assert.match(ctx.aiState.error, /已变化/);
  await send('refresh');
  assert.deepEqual(ctx.aiState.selected, []);
  await send('import', { selected: [0] });
  assert.equal(ctx.aiState.added, 1);
  assert.deepEqual(ctx.target(1).tests.map(item => item.input), ['1', 'C', 'B']);
});

test('AI 造测试 · 原命令和题目页均先配置，确认仅追加宿主预览中有输出的候选', async t => {
  const { registered, ctx } = registeredWindow(t);
  const { problem } = ctx.store.upsertProblem({ title: 'sum', description: '计算整数和', tests: [{ input: 'old', output: '42' }] });
  const dir = ctx.store.workDirFor(problem);
  workspace.scaffoldWorkdir(dir, problem, { language: 'python', templateText: 'print(42)' });
  const resolve = () => ctx.resolveTarget(vscode.Uri.file(path.join(dir, 'main.py')));
  ctx.currentTarget = resolve();
  t.mock.method(ctx.panel, 'ensure', () => {});
  const { send, chat } = generationSession(t, ctx);
  await registered.get('att.ai.generateTests')();
  assert.equal(ctx.aiState.status, 'configure');
  assert.equal(ctx.aiState.kinds.length, 8);
  await send('dismiss');
  await send();
  assert.equal(chat.mock.callCount(), 0);
  const read = t.mock.method(ctx, 'readSource', async () => 'unused');
  await send('generate');
  assert.equal(read.mock.callCount(), 0);
  assert.equal(ctx.aiState.status, 'done');
  assert.equal(ctx.aiState.candidates[0].intent, '空输出');
  assert.equal(ctx.aiState.candidates[0].verified, false);
  assert.equal(resolve().tests.length, 1);
  const first = ctx.aiState.requestId;
  await send('import');
  assert.equal(resolve().tests.length, 1);
  const confirm = t.mock.method(vscode.window, 'showQuickPick', async (items, options) => {
    assert.match(items[0], /取消/);
    assert.match(options.placeHolder, /未经验证/);
    return items[1];
  });
  await send('import', { requestId: first });
  assert.equal(confirm.mock.callCount(), 0);
  await send('import', { candidates: [{ input: '伪造', output: '1' }] });
  assert.equal(ctx.aiState.status, 'imported');
  await send('import');
  assert.equal(confirm.mock.callCount(), 1);
  assert.deepEqual(resolve().tests, [{ input: 'old', output: '42' }, { input: ' 1\n', output: '', answerSource: 'ai', verified: false }]);
});

test('AI 造测试 · 网络与解析失败不暴露正文，保留设置可重试；缺少题面、源码与非法参数不请求', async t => {
  const { ctx, send, options, chat } = generationSession(t);
  await send();
  await send('generate', { options: { ...options, count: -1 } });
  assert.match(ctx.aiState.error, /数量/);
  ctx.currentTarget.problem.description = ' ';
  await send('generate');
  assert.match(ctx.aiState.error, /题面/);
  ctx.currentTarget.problem.description = '计算整数和';
  t.mock.method(ctx, 'readSource', async () => '  ');
  await send('generate', { options: { ...options, includeCode: true } });
  assert.match(ctx.aiState.error, /源码/);
  assert.equal(chat.mock.callCount(), 0);
  chat.mock.mockImplementationOnce(async () => { throw new Error('network mock-private-text'); });
  chat.mock.mockImplementationOnce(async () => { throw Object.assign(Error('mock-private-text'), { code: 'ETIMEDOUT' }); }, 1);
  chat.mock.mockImplementationOnce(async () => ({ text: 'mock-private-text' }), 2);
  for (let i = 0; i < 3; i++) {
    await send('generate');
    assert.equal(ctx.aiState.status, 'error');
    assert.deepEqual(ctx.aiState.options, options);
    assert.doesNotMatch(JSON.stringify([messages, ctx.aiState]), /mock-private-text/);
  }
  await send('generate');
  assert.equal(ctx.aiState.status, 'done');
  await send('dismiss');
  assert.equal(ctx.aiState, null);
  assert.equal(ctx.target(1).tests.length, 1);
});

test('AI 造测试 · CPH 同名题面可选未保存源码，确认后只改 ATT 副本', async t => {
  const ctx = makeContext(t);
  const file = path.join(ctx.storageRoot, 'fixture.py');
  fs.writeFileSync(file, 'disk_source()');
  fs.writeFileSync(path.join(ctx.storageRoot, 'fixture.md'), '同名题面求和');
  const external = workspace.cphCachePathFor(file);
  writeJson(external, { name: '求和', url: 'https://example.org/add', tests: [{ input: 'old', output: '2' }] });
  const before = fs.readFileSync(external, 'utf8');
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(file));
  const { send, chat, options, response } = generationSession(t, ctx);
  ctx.currentTarget.problem.description = '';
  const open = { uri: vscode.Uri.file(file), getText: () => 'editor_source()' };
  vscode.workspace.textDocuments.push(open);
  t.after(() => vscode.workspace.textDocuments.splice(vscode.workspace.textDocuments.indexOf(open), 1));
  let prompt;
  chat.mock.mockImplementationOnce(async (_, messages) => { prompt = messages[0].content; return response; });
  await send();
  await send('generate', { options: { ...options, kind: 'weakness', includeCode: true } });
  assert.match(prompt, /同名题面求和/);
  assert.match(prompt, /editor_source/);
  assert.doesNotMatch(prompt, /disk_source/);
  t.mock.method(vscode.window, 'showQuickPick', async () => '确认追加');
  await send('import');
  assert.equal(ctx.aiState.status, 'imported');
  assert.equal(ctx.resolveTarget(open.uri).tests.length, 2);
  assert.equal(fs.readFileSync(external, 'utf8'), before);
  assert.equal(fs.readFileSync(file, 'utf8'), 'disk_source()');
});

test('AI 造测试 · 拒绝错题消息、失败草稿和保存异常，保留原预览供重试', async t => {
  const { ctx, send } = generationSession(t);
  await ctx.handleWebviewMessage({ type: 'ai', action: 'generateTests', key: 'wrong' });
  assert.ok(!ctx.aiState);
  await send();
  await send('generate');
  const items = ctx.aiState.candidates;
  t.mock.method(vscode.window, 'showQuickPick', async () => '确认追加');
  ctx._failedTestSaves.set(ctx.currentTarget.key, 1);
  await send('import');
  assert.match(ctx.aiState.error, /未保存/);
  ctx._failedTestSaves.clear();
  const append = t.mock.method(ctx, 'appendTests', () => { throw Error('private-test-path'); });
  await send('import');
  assert.equal(append.mock.callCount(), 1);
  assert.equal(ctx.aiState.candidates, items);
  assert.match(ctx.aiState.error, /追加失败/);
  assert.doesNotMatch(ctx.aiState.error, /private-test-path/);
  assert.equal(ctx.target(1).tests.length, 1);
});

test('AI 造测试 · 取消中断当前请求，旧响应不能覆盖新预览', async t => {
  const { ctx, send, options, chat } = generationSession(t);
  const { taskSignal } = require('../src/application/tasks');
  let finish, signal;
  chat.mock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; signal = taskSignal(); }));
  await send();
  const pending = send('generate');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.aiState.status, 'start');
  await send('cancel');
  assert.ok(signal.aborted);
  assert.deepEqual(ctx.aiState.options, options);
  await send('generate');
  const latest = ctx.aiState;
  finish({ text: '[]' });
  await pending;
  assert.equal(ctx.aiState, latest);
  assert.equal(latest.status, 'done');
  assert.equal(ctx.target(1).tests.length, 1);
});

for (const phase of ['请求', '预览', '确认']) {
  test('AI 造测试 · ' + phase + '期间切题再返回、关闭或切库阻止旧操作', async t => {
    for (const reason of ['切题', '关闭', '切库']) {
      const { ctx, send, chat, response } = generationSession(t);
      const invalidate = async () => {
        if (reason === '切题') {
          ctx.currentTarget = ctx.target(2);
          ctx.currentTarget = ctx.target(1);
        } else if (reason === '关闭') require('../src/application/view-ports').viewPorts(ctx).statement.close();
        else {
          ctx.testsView.refreshTheme = ctx.panel.refreshTheme = () => {};
          ctx.kouhuPanel = { refreshTheme() {} };
          await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
        }
      };
      if (phase === '请求') chat.mock.mockImplementationOnce(async () => { await invalidate(); return response; });
      await send();
      await send('generate');
      if (phase !== '请求') assert.equal(ctx.aiState.status, 'done');
      const requestId = ctx.aiState?.requestId;
      if (phase === '预览') await invalidate();
      if (phase === '确认') t.mock.method(vscode.window, 'showQuickPick', async () => {
        await invalidate();
        return '确认追加';
      });
      await send('import', { requestId });
      assert.equal(ctx.aiState, null);
      assert.equal(ctx.target(1).tests.length, 1);
      assert.equal(ctx.target(2).tests.length, 1);
    }
  });
}

test('OJ 登录失效与普通错误能分别恢复，提交忙状态归零', async (t) => {
  const ctx = makeContext(t);
  ctx.cookieForOj = async () => 'fixture';
  const send = engine.ojSubmit.submitAndPoll;
  t.after(() => { engine.ojSubmit.submitAndPoll = send; });
  for (const message of ['登录已失效', '维护中']) {
    engine.ojSubmit.submitAndPoll = async () => { throw new Error(message); };
    await ctx.submitAuto();
    assert.equal(ctx.lastSubmit.error, message);
    assert.equal(ctx._submitBusy, false);
    assert.match(messages.at(-1), message === '维护中' ? /提交到 Codeforces 失败/ : /登录已失效/);
  }
});

test('牛客重新抓取及 Companion 补全共用校验，失败保留已有题面，成功保留用户代码和归属', async t => {
  const ctx = makeContext(t);
  const url = 'https://ac.nowcoder.com/acm/contest/123/B';
  const { problem: old } = ctx.store.upsertProblem({
    id: 3, source: 'companion', source_url: url, customTitle: true, title: '自定题名',
    tests: [{ input: '42', output: '24' }],
    description: '已有完整题面', listKey: 'my-list', category: '复习',
  });
  const workDir = ctx.store.workDirFor(old);
  const { sourcePath: code } = workspace.scaffoldWorkdir(workDir, old, { language: 'python', templateText: 'print("my solution")' });
  const statement = path.join(workDir, 'statement.md');
  ctx.currentTarget = ctx.target(old.id);
  const before = fs.readFileSync(statement, 'utf8');
  ctx.cookieForOj = async () => '';
  ctx.crawlTranslateOptions = async () => null;
  settings.set('companion.autoOpen', false);
  settings.set('crawl.openAfterCrawl', false);
  const { crawler } = require('../src/platforms').getPlatform('nowcoder');
  let data = '<title>B_牛客网</title><div class="subject-question">报名后才能查看题目</div>';
  const requestImpl = async () => ({ status: 200, data });
  t.mock.method(engine.ojCrawlers, 'crawlNowcoderSingle', address => crawler.crawlNowcoderSingle(address, { requestImpl }));
  await ctx.crawl(url);
  await ctx.refetchStatement();
  assert.match(messages.at(-1), /重新抓取题面失败.*报名/);
  const enrich = t.mock.method(ctx, 'enrichProblem');
  await ctx.afterCompanion(old);
  await assert.rejects(enrich.mock.calls[0].result, /报名/);
  assert.deepEqual(ctx.store.getProblem(old.id), old);
  assert.equal(fs.readFileSync(statement, 'utf8'), before);

  data = '<title>源站名</title><div class="subject-question">补全 $a<b$ 中间 $b>c$</div>';
  await ctx.afterCompanion(old);
  assert.equal(await enrich.mock.calls[1].result, true);
  assert.match(fs.readFileSync(statement, 'utf8'), /补全 \$a<b\$ 中间 \$b>c\$/);
  data = '<title>源站名</title><div class="subject-question">再次抓取<img src="/pic.png"></div>';
  await ctx.refetchStatement();
  const saved = ctx.store.findBySourceUrl(url);
  assert.equal(saved.description, '再次抓取![](https://ac.nowcoder.com/pic.png)');
  assert.ok(ctx.buildState().statementMarkdown.includes(saved.description));
  for (const key of ['id', 'title', 'customTitle', 'source', 'listKey', 'category', 'tests']) {
    assert.deepEqual(saved[key], old[key]);
  }
  assert.equal(fs.readFileSync(code, 'utf8'), 'print("my solution")');
});

test('后台题面补全不能覆盖改名、移动或恢复已移除题目', async (t) => {
  const ctx = makeContext(t);
  ctx.cookieForOj = async () => '';
  ctx.crawlTranslateOptions = async () => null;
  const fetch = engine.codeforces.crawlCodeforcesSingle;
  t.after(() => { engine.codeforces.crawlCodeforcesSingle = fetch; });
  engine.codeforces.crawlCodeforcesSingle = async () => {
    ctx.store.upsertProblem({ id: 1, title: '自定义名', category: '复习' });
    return { title: '站点标题', description: '已补全' };
  };
  await ctx.enrichProblem(1, { notify: false });
  assert.equal(ctx.store.getProblem(1).title, '自定义名');
  assert.equal(ctx.store.getProblem(1).category, '复习');
  engine.codeforces.crawlCodeforcesSingle = async () => {
    ctx.store.removeProblem(1);
    return { title: '已删除' };
  };
  assert.equal(await ctx.enrichProblem(1, { notify: false }), false);
  assert.equal(ctx.store.getProblem(1), null);
});

test('题库首次读根前无需刷新，两次读根之间只失效一次，重读包含所有更新', (t) => {
  const ctx = makeContext(t);
  ctx.problemViewConfig = () => ({ groupBy: 'none', sortBy: 'id' });
  let changes = 0;
  const tree = Object.assign(Object.create(ProblemTreeProvider.prototype), {
    ctx, _emitter: { fire() { changes++; } },
  });
  tree.refresh();
  assert.equal(changes, 0);
  assert.equal(tree.getChildren().length, 2);
  ctx.store.updateProblem(1, { title: '第一题' });
  tree.refresh();
  ctx.store.updateProblem(2, { title: '第二题' });
  tree.refresh();
  assert.equal(changes, 1);
  assert.deepEqual(tree.getChildren().map(n => n.problem.title), ['第一题', '第二题']);
  tree.refresh();
  assert.equal(changes, 2);
});

test('验收 · 展开分组期间合并根刷新，释放后不再发事件', async t => {
  const ctx = makeContext(t);
  ctx.problemViewConfig = () => ({ groupBy: 'origin', sortBy: 'id' });
  let changes = 0;
  const tree = Object.assign(Object.create(ProblemTreeProvider.prototype), {
    ctx, _emitter: { fire() { changes++; }, dispose() {} },
  });
  const [parent] = tree.getChildren();
  tree.refresh();
  const [contest] = tree.getChildren(parent);
  tree.refresh();
  assert.equal(changes, 0);
  assert.equal(tree.getChildren(contest).length, 1);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(changes, 1);
  tree.getChildren();
  tree.refresh();
  tree.dispose();
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(changes, 1);
});

test('网址分类、来源平台和题单按注册站点显示图标，子节点与同名自定义题单保留类型', t => {
  const ctx = makeContext(t);
  const { sites } = require('../src/platforms/catalog');
  ctx.resourceRoot = path.resolve(__dirname, '../resources');
  const tree = new ProblemTreeProvider(require('../src/application/view-ports').viewPorts(ctx).tree);
  t.after(() => tree.dispose());
  const urls = {
    luogu: 'https://www.luogu.com.cn/problem/P1001',
    nowcoder: 'https://ac.nowcoder.com/acm/contest/100/A',
  };
  for (const [i, site] of sites.entries()) {
    const key = 'list-' + site.id;
    ctx.store.ensureList({ key, name: '题单 ' + i, site: site.id });
    ctx.store.upsertProblem({
      id: 10 + i, title: 'P' + i, source: urls[site.id] ? 'import' : site.id,
      source_url: urls[site.id] || '', listKey: key, tests: [],
    });
  }
  ctx.store.ensureList({ key: 'custom', name: '牛客', kind: 'custom' });
  ctx.store.upsertProblem({ id: 30, title: '手工题', source: 'import', collections: ['custom'], tests: [] });
  for (const groupBy of ['origin', 'source', 'list']) {
    settings.set('problems.groupBy', groupBy);
    const roots = tree.getChildren();
    for (const site of sites) {
      const root = roots.find(n => groupBy === 'source' ? n.group === site.meta.label : n.site === site.id);
      assert.ok(root, groupBy + ' · ' + site.id);
      const icon = tree.getTreeItem(root).iconPath;
      assert.equal(icon.fsPath, path.join(ctx.resourceRoot, 'icons', 'sites', site.icon || site.id + '.png'));
      assert.ok(fs.statSync(icon.fsPath).isFile());
      if (groupBy === 'origin') {
        for (const child of tree.getChildren(root)) assert.ok(tree.getTreeItem(child).iconPath instanceof vscode.ThemeIcon);
      }
    }
    const other = roots.find(n => groupBy === 'list' ? n.listKey === 'custom' : n.group === '导入');
    assert.equal(tree.getTreeItem(other).iconPath.id, groupBy === 'list' ? 'library' : 'json');
  }
});

test('平台选择、选题及题单选择使用同一套图标，分类与排序保留当前项标记', async t => {
  const ctx = makeContext(t);
  ctx.resourceRoot = path.resolve(__dirname, '../resources');
  ctx.ext = { secrets: { get: async () => undefined } };
  const pick = t.mock.method(vscode.window, 'showQuickPick', async () => undefined);
  const items = () => pick.mock.calls.at(-1).arguments[0];
  for (const command of ['accountsInteractive', 'loginInteractive', 'browserLoginCommand']) {
    await ctx[command]();
    for (const site of require('../src/platforms/catalog').sites) {
      const entry = items().find(item => item.oj === site.id);
      assert.equal(path.basename(entry.iconPath.fsPath), site.icon || site.id + '.png');
    }
  }
  t.mock.method(ctx.store, 'isSolved', id => id === 1);
  await ctx.openProblemQuickPick();
  const solved = items().find(item => item.id === 1);
  assert.equal(path.basename(solved.iconPath.fsPath), 'codeforces.png');
  assert.match(solved.description, /已通过/);
  ctx.store.ensureList({ key: 'lg', site: 'luogu', name: '训练' });
  for (const command of ['saveProblemToList', 'openListFolder']) {
    await ctx[command](command === 'saveProblemToList' ? 1 : undefined);
    assert.equal(path.basename(items().find(item => item.label === '训练').iconPath.fsPath), 'luogu.png');
  }
  await ctx.problemViewOptions();
  for (const group of ['groupBy', 'sortBy']) {
    const options = items().filter(row => row.group === group);
    assert.equal(options.filter(row => row.description.includes('$(check)')).length, 1);
    const names = options.map(row => row.label.match(/^\$\(([a-z-]+)\)/)?.[1]);
    assert.ok(names.every(Boolean) && !names.includes('undefined'));
    assert.equal(new Set(names).size, options.length);
  }
});

test('同题出现于不同题单，树节点 ID 唯一', (t) => {
  const ctx = makeContext(t);
  ctx.problemViewConfig = () => ({ groupBy: 'list' });
  const tree = Object.assign(Object.create(ProblemTreeProvider.prototype), { ctx, tooltipFor: () => '' });
  const nodes = ['list1', 'list2'].map((id) => tree.getChildren({ kind: 'group', mode: 'list', id, problems: [ctx.store.getProblem(1)] })[0]);
  const items = nodes.map((n) => tree.getTreeItem(n));
  assert.notEqual(items[0].id, items[1].id);
  assert.deepEqual(items[0].command.arguments, items[1].command.arguments);
});

test('实际导入入口只按 URL 合并，同号手动题另存，保留原题与进度', async (t) => {
  const ctx = makeContext(t);
  ctx.store.recordRun({ problemId: 1, verdict: 'AC' });
  const filename = path.join(ctx.storageRoot, 'import.json');
  writeJson(filename, [{ id: 1, title: '同号新题' }, { id: 2, title: '同地址更新', url: ctx.store.getProblem(2).source_url }]);
  t.mock.method(vscode.window, 'showOpenDialog', async () => [vscode.Uri.file(filename)]);
  await ctx.importProblems();
  assert.deepEqual(ctx.store.problems().map((p) => p.title), ['A1', '同地址更新', '同号新题']);
  assert.equal(ctx.store.isSolved(3), false);
  assert.equal(ctx.store.isSolved(1), true);
});

test('接收 Companion 与另一个窗口编辑题库交错时保留新字段，无链接编号冲突不串题', (t) => {
  const ctx = makeContext(t);
  ctx._disposed = true;
  const other = new Store({ root: ctx.storageRoot });
  const url = ctx.store.getProblem(1).source_url;
  other.updateProblem(1, { title: '自定义名', category: '复习' });
  ctx.receiveCompanion({ name: '站点名', url, tests: [{ input: '新样例' }] });
  assert.equal(ctx.store.getProblem(1).title, '自定义名');
  assert.equal(ctx.store.getProblem(1).category, '复习');
  const packet = { name: '无链接', group: '练习' };
  const { id } = companionToProblem(packet);
  ctx.store.upsertProblem({ id, title: '手动题' });
  assert.equal(ctx.receiveCompanion(packet).created, true);
  assert.equal(ctx.receiveCompanion(packet).created, false);
  assert.equal(ctx.store.getProblem(id).title, '手动题');
  assert.equal(ctx.store.problems().length, 4);
});

test('分类和重命名弹窗期间的跨窗口变更保留，已移除的题不会复活', async (t) => {
  const ctx = makeContext(t);
  const other = new Store({ root: ctx.storageRoot });
  t.mock.method(vscode.window, 'showQuickPick', async () => {
    other.updateProblem(1, { title: '另一个窗口改名' });
    return { action: 'set', value: '分类' };
  });
  await ctx.setProblemCategory(1);
  assert.equal(ctx.store.getProblem(1).title, '另一个窗口改名');
  assert.equal(ctx.store.getProblem(1).category, '分类');
  t.mock.method(vscode.window, 'showInputBox', async () => {
    other.removeProblem(1);
    return '新名字';
  });
  await ctx.renameProblem(1);
  assert.equal(ctx.store.getProblem(1), null);
});

test('口胡历史迁入全局库，多窗口追加、删除和损坏保护', async (t) => {
  const ctx = makeContext(t);
  ctx.ext = { globalState: { get: () => [{ id: 'old' }], update: async () => {} } };
  const a = fakeKouhuPanel(ctx);
  const b = fakeKouhuPanel(ctx);
  assert.deepEqual(a.history, [{ id: 'old' }]);
  assert.deepEqual(readJson(a.historyFile), a.history);
  await Promise.all([a.addHistory({ id: 'a' }), b.addHistory({ id: 'b' })]);
  await a.handleMessage({ type: 'historyDelete', id: 'a' });
  assert.deepEqual(b.history.map((item) => item.id), ['b', 'old']);
  writeJson(a.historyFile, { broken: true });
  await assert.rejects(b.addHistory({ id: 'c' }), /历史格式异常/);
  assert.deepEqual(readJson(a.historyFile), { broken: true });
});

test('CPH 外部文件可编辑为 ATT 副本、备份后恢复跟随，运行使用刚更新的样例', async (t) => {
  const ctx = makeContext(t);
  const source = path.join(ctx.storageRoot, 'external.py');
  fs.writeFileSync(source, 'print(42)');
  const cache = workspace.cphCachePathFor(source);
  const original = { name: 'CPH', tests: [{ input: '1', output: '2', id: 90 }], customCheckerPath: 'external' };
  writeJson(cache, original);
  writeJson(path.join(ctx.storageRoot, 'external.json'), { title: '别的配置文件' });
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(source));
  assert.equal(ctx.buildTestsViewState().cphSource, 'linked');
  ctx.saveTargetTests([{ input: 'ATT', output: '7' }]);
  assert.equal(ctx.buildTestsViewState().cphSource, 'override');
  assert.deepEqual(readJson(cache), original);
  await ctx.followCphTests();
  assert.equal(ctx.currentTarget.tests[0].input, 'ATT');
  t.mock.method(vscode.window, 'showWarningMessage', async () => '备份并跟随');
  await ctx.handleTestsViewMessage({ type: 'followCph', key: ctx.currentTarget.key });
  const backups = path.join(ctx.storageRoot, 'standalone', 'backups');
  assert.equal(readJson(path.join(backups, fs.readdirSync(backups)[0])).tests[0].input, 'ATT');
  assert.equal(ctx.buildTestsViewState().cphSource, 'linked');
  assert.equal(ctx.currentTarget.tests[0].input, '1');
  const updated = { ...original, tests: [{ input: '3', output: '42', id: 91 }] };
  writeJson(cache, updated);
  const judge = require('../src/core/judge');
  const run = t.mock.method(judge, 'runTests', async () => ({ verdict: 'AC', cases: [] }));
  await ctx.runTests();
  assert.deepEqual(run.mock.calls[0].arguments[0].tests, [{ input: '3', output: '42' }]);
  ctx.saveTargetTests([]);
  assert.deepEqual(readJson(cache), updated);
  assert.equal(ctx.resolveTarget(vscode.Uri.file(source)).tests.length, 0);
});

test('CPH 样例经侧栏全测与单测、真实 Python 和旧判题入口得到一致差异', async t => {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  if (require('node:child_process').spawnSync(python, ['--version'], { stdio: 'ignore' }).status !== 0) {
    return t.skip('未安装 Python');
  }
  const ctx = makeContext(t);
  ctx.diagnostics = { clear() {} };
  const source = path.join(ctx.storageRoot, 'compare.py');
  const code = 'import sys\nsys.stdout.buffer.write(sys.stdin.buffer.read())\n';
  fs.writeFileSync(source, code);
  const cache = workspace.cphCachePathFor(source);
  const tests = [
    { input: '\r\n 1\t\r\n2  \n', output: ' 1\n2' },
    { input: '1 2 8 4 5\r\n7\n', output: '1 2 3 4 5\n6' },
    { input: '\r\nx\n', output: '\n\n x' },
  ];
  writeJson(cache, { name: 'CPH', tests });
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(source));
  const key = ctx.currentTarget.key;
  await ctx.handleTestsViewMessage({ type: 'run', key });
  const state = ctx.buildTestsViewState();
  assert.equal(state.cphSource, 'linked');
  const result = structuredClone(state.result);
  assert.equal(result.verdict, 'WA');
  assert.equal(result.passed, 1);
  const [ok, wrong, leading] = result.cases;
  assert.equal(ok.pass, true);
  assert.equal(ok.actual, ' 1\n2');
  assert.equal(ok.comparison.firstDifference, null);
  assert.equal(wrong.expected, '1 2 3 4 5\n6');
  assert.equal(wrong.actual, '1 2 8 4 5\n7');
  const { expected, actual } = wrong.comparison.firstDifference;
  assert.deepEqual([expected.line, expected.column, expected.fragment], [1, 5, '3']);
  assert.deepEqual([actual.line, actual.column, actual.fragment], [1, 5, '8']);
  assert.equal(leading.comparison.firstDifference.expected.line, 3);
  assert.equal(leading.comparison.firstDifference.actual.line, 2);
  await ctx.handleTestsViewMessage({ type: 'runIndex', key, index: 1 });
  assert.equal(ctx.lastResult.cases.length, 1);
  assert.equal(ctx.lastResult.cases[0].index, 1);
  assert.equal(ctx.lastResult.cases[0].comparison.nextDifference().actual.fragment, '7');
  const evaluator = require('../src/engine/services/evaluator');
  const legacy = await evaluator.handleJudge({ tests }, 'python', code);
  for (const [index, item] of legacy.results.entries()) {
    assert.equal(item.pass, result.cases[index].pass);
    assert.deepEqual(structuredClone(item.comparison), result.cases[index].comparison);
  }
  assert.deepEqual(readJson(cache), { name: 'CPH', tests });
});

test('CPH 在侧栏编辑期间更改样例，旧编辑留副本，单测不能跑错序号', async (t) => {
  const ctx = makeContext(t);
  const file = path.join(ctx.storageRoot, 'external.cpp');
  const cache = workspace.cphCachePathFor(file);
  writeJson(cache, { tests: [{ input: '1' }] });
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(file));
  writeJson(cache, { tests: [{ input: '2' }] });
  assert.throws(() => ctx.saveTargetTests([{ input: '3' }]), /另一个窗口/);
  assert.equal(fs.existsSync(ctx.currentTarget.testsPath), false);
  await ctx.runTests({ singleIndex: 0 });
  assert.equal(ctx.lastResult, null);
  assert.equal(ctx.currentTarget.tests[0].input, '2');
  assert.match(messages.at(-1), /重新选择/);
});

test('比赛入口保留 Gym、团队赛与平台参数，归档沿用改名后的题单，关自动打开不弹选择框', async (t) => {
  const ctx = makeContext(t);
  settings.set('crawl.openAfterCrawl', false);
  settings.set('crawl.createListFolder', false);
  ctx.cookieForOj = async (id) => id + '-fixture';
  ctx.crawlTranslateOptions = async () => null;
  const picker = t.mock.method(vscode.window, 'showQuickPick');
  const list = { problems: [{ title: 'B', source_url: 'https://codeforces.com/gym/123/problem/B' }], total: 2 };
  const cf = t.mock.method(engine.codeforces, 'crawlCodeforcesContest', async () => list);
  ctx.store.ensureList({ key: 'cf:gym:123', name: '自己改过的名称', folder: 'MyContest' });
  await ctx.crawl('https://codeforces.com/gym/123');
  assert.match(messages.at(-1), /部分题面未能获取/);
  assert.equal(ctx.store.findBySourceUrl(list.problems[0].source_url).listFolder, 'MyContest');
  assert.equal(ctx.store.getList('cf:gym:123').name, '自己改过的名称');
  assert.equal(cf.mock.calls[0].arguments[1].gym, true);
  await ctx.crawl('https://codeforces.com/group/aB9/contest/456');
  assert.equal(cf.mock.calls[1].arguments[1].groupId, 'aB9');
  assert.equal(cf.mock.calls[1].arguments[1].cookie, 'codeforces-fixture');
  assert.equal(ctx.store.getList('cf:group:aB9:456').url, 'https://codeforces.com/group/aB9/contest/456');
  const at = t.mock.method(engine.ojCrawlers, 'crawlAtCoderContest', async () => list);
  const qoj = t.mock.method(engine.ojCrawlers, 'crawlQojContest', async () => list);
  await ctx.crawl('at:abc402');
  await ctx.crawl('qojc:456');
  assert.deepEqual(at.mock.calls[0].arguments, ['abc402', { cookie: 'atcoder-fixture' }]);
  assert.deepEqual(qoj.mock.calls[0].arguments, ['456', { cookie: 'qoj-fixture' }]);
  assert.equal(picker.mock.callCount(), 0);
  const shared = ctx.store.findBySourceUrl(list.problems[0].source_url);
  assert.equal(shared.listKey, 'cf:gym:123');
  assert.ok(shared.collections.includes('cf:group:aB9:456'));
  assert.equal(shared.collections.length, 3);
});

test('Context 原型能在无构造函数、局部替身环境中调用，访问器和枚举行为兼容', async (t) => {
  for (const name of require('./compatibility.json').context) {
    const desc = Object.getOwnPropertyDescriptor(Context.prototype, name);
    assert.ok(desc, name);
    assert.equal(desc.enumerable, false, name);
    if (name === 'currentTarget') {
      assert.equal(typeof desc.get, 'function');
      assert.equal(typeof desc.set, 'function');
    } else assert.equal(typeof desc.value, 'function', name);
  }
  const ctx = makeContext(t);
  const run = t.mock.method(ctx, 'runTests', async () => {});
  await ctx.handleTestsViewMessage({ type: 'runIndex', key: ctx.currentTarget.key, index: 0 });
  assert.deepEqual(run.mock.calls[0].arguments, [{ singleIndex: 0 }]);
});

test('评测完成前切题，不给新题标诊断或显示旧成绩，进度属于原题', async (t) => {
  const ctx = makeContext(t);
  ctx.applyDiagnostics = () => assert.fail('错误目标');
  t.mock.method(require('../src/core/judge'), 'runTests', async () => {
    ctx.currentTarget = ctx.target(2);
    return { verdict: 'AC', total: 1, passed: 1, cases: [] };
  });
  await ctx.runTests();
  assert.equal(ctx.store.isSolved(1), true);
  assert.equal(ctx.store.isSolved(2), false);
  assert.equal(ctx.lastResult, undefined);
  assert.equal(ctx._runBusy, false);
});

test('A→B→A 后旧编译不能覆盖新会话', async (t) => {
  const ctx = makeContext(t);
  ctx.applyDiagnostics = async () => {};
  t.mock.method(require('../src/core/judge'), 'compileOnly', async () => {
    ctx.currentTarget = ctx.target(2);
    ctx.currentTarget = ctx.target(1);
    return { compiled: false, error: 'old' };
  });
  await ctx.compileCheck();
  assert.ok(!ctx.lastResult);
});

test('后发编译先完成，旧诊断不得回写', async (t) => {
  const ctx = makeContext(t);
  ctx.applyDiagnostics = async () => {};
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  let count = 0;
  t.mock.method(require('../src/core/judge'), 'compileOnly', async () => {
    if (++count === 1) { entered(); return pending; }
    return { compiled: false, error: 'new' };
  });
  const first = ctx.compileCheck();
  await ready;
  await ctx.compileCheck();
  release({ compiled: false, error: 'old' });
  await first;
  assert.equal(ctx.lastResult.compileError, 'new');
});

test('切回同一路径后旧翻译不写入题库', async (t) => {
  const ctx = makeContext(t);
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  const original = engine.translator;
  t.after(() => { engine.translator = original; });
  engine.translator = { async translateProblemWithLLM() {
    ctx.currentTarget = ctx.target(2);
    ctx.currentTarget = ctx.target(1);
    return { translation: { title: 'old' } };
  } };
  await ctx.runAi('translate');
  assert.equal(ctx.store.getProblem(1).title, 'A1');
});

test('等待账号时离开再切回同一路径，不能继续发起自动提交', async (t) => {
  const ctx = makeContext(t);
  ctx.cookieForOj = async () => {
    ctx.currentTarget = ctx.target(2);
    ctx.currentTarget = ctx.target(1);
    return 'fixture';
  };
  const send = t.mock.method(engine.ojSubmit, 'submitAndPoll', async () => null);
  await ctx.submitAuto();
  assert.equal(send.mock.callCount(), 0);
});

test('移动工作目录后索引保存失败，回迁目录并保留源码与自测', async (t) => {
  const ctx = makeContext(t);
  const folder = ctx.store.createFolder('分类');
  const original = ctx.target(1);
  const bytes = fs.readFileSync(original.filePath);
  ctx.syncActive = () => {};
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === ctx.store.userFile) throw new Error('fixture');
    return rename(from, to);
  });
  await ctx.moveProblemsToFolder([1], folder.id);
  assert.equal(ctx.store.findWorkDir(1), original.workDir);
  assert.deepEqual(ctx.target(1).tests, original.tests);
  assert.deepEqual(fs.readFileSync(original.filePath), bytes);
  assert.equal(ctx.store.getProblem(1).folderId, undefined);
});

function fakePanel() {
  const posted = [];
  const events = new Map();
  const listen = name => fn => {
    events.set(name, fn);
    return { dispose() { events.delete(name); } };
  };
  return {
    posted, events, onDidDispose: listen('close'), onDidChangeVisibility: listen('visible'),
    dispose() { events.get('close')?.(); },
    webview: {
      cspSource: 'https://example.org', asWebviewUri: uri => uri, onDidReceiveMessage: listen('message'),
      async postMessage(data) { posted.push(data); },
    },
  };
}

test('设置读取乱序与关闭重开时，只刷新同一面板最后发起的请求', async t => {
  const { SettingsPanel } = require('../src/settings-panel');
  const ctx = makeContext(t);
  ctx.extensionUri = __dirname;
  const pending = [];
  ctx.buildSettingsState = () => new Promise(resolve => pending.push(resolve));
  const settings = new SettingsPanel(ctx);
  settings.ensure(false, 1);
  const old = settings.panel;
  const a = settings.sendState();
  const b = settings.sendState();
  pending[1]('new');
  await b;
  pending[0]('old');
  await a;
  assert.deepEqual(old.posted.map(x => x.state), ['new']);
  const last = settings.sendState();
  old.dispose();
  assert.equal(old.events.size, 0);
  settings.ensure(false, 1);
  pending[2]('late');
  await last;
  assert.equal(settings.panel.posted.length, 0);
  settings.dispose();
  assert.equal(settings.exists, false);
});

function kouhuFixture(t) {
  const ctx = makeContext(t);
  ctx.resourceRoot = path.resolve(__dirname, '../resources');
  ctx.extensionUri = __dirname;
  const previous = [{ id: 'legacy', language: 'python', narration: '旧口述', code: 'print(1)' }];
  ctx.ext = { globalState: { get: () => previous, update: async () => {} } };
  const panel = ctx.kouhuPanel = fakeKouhuPanel(ctx);
  panel.ensure(false, 1);
  t.after(() => panel.dispose());
  panel.sendInit();
  const message = (type, extra) => {
    const { key, generation, revision } = panel.context();
    return panel.handleMessage({ key, generation, revision, type, language: 'auto', ...extra });
  };
  const first = () => panel.records()[0];
  return { ctx, panel, first, message };
}

test('口胡 · 旧版单列只读，按题清空、删除、重开，最近 20 条和跨题同名保护', async t => {
  const { ctx, panel, first, message } = kouhuFixture(t);
  const opening = panel.panel.posted[0].state;
  assert.ok(!opening.entry && !opening.history.length);
  assert.doesNotMatch(JSON.stringify(opening), /旧口述/);
  await message('historyOpen', { id: 'legacy', legacy: true });
  assert.ok(panel.panel.posted.at(-1).entry.legacy);
  await message('write', { id: 'legacy', code: 'print(2)' });
  assert.equal(panel.panel.posted.at(-1).type, 'error');
  const a = panel.ctx.scope;
  const stale = panel.context();
  await panel.addHistory({ id: 'A', scope: a, code: 'onlyA', replay: { input: 'hidden-input' } });
  assert.doesNotMatch(JSON.stringify(panel.buildState()), /hidden-input|旧口述/);
  ctx.currentTarget = ctx.target(2);
  panel.syncContext();
  assert.equal(first(), undefined);
  await panel.addHistory({ id: 'B', scope: panel.ctx.scope, code: 'onlyB' });
  await message('historyDelete', { id: 'A' });
  await message('historyClear');
  assert.equal(panel.records().length, 0);
  ctx.currentTarget = ctx.target(1);
  panel.syncContext();
  await panel.handleMessage({ ...stale, type: 'historyClear' });
  assert.equal(first().id, 'A');
  panel.dispose();
  panel.ensure(false, 1);
  assert.equal(panel.buildState().entry.code, 'onlyA');
  await message('historyClear', { legacy: true });
  assert.deepEqual(panel.history.map(row => row.id), ['A']);
  await message('historyDelete', { id: 'A' });
  assert.deepEqual(panel.history, []);
  for (let i = 0; i < 21; i++) await panel.addHistory({ scope: a, id: String(i) });
  assert.equal(panel.history.length, 20);
  assert.equal(panel.history.at(-1).id, '1');
});

test('口胡 · 控制器完整检查、生成与审查不读取普通追问，对话也不读取口胡，伪造放行无效', async t => {
  const { ctx, panel, first, message } = kouhuFixture(t);
  const seen = [];
  t.mock.method(require('../src/config'), 'getLLMConfig', async () => ({ provider: 'custom' }));
  const report = { questions: ['要几个数？'], missingSteps: [], suggestions: ['建议'], direction: '方向', logic: '逻辑',
    proof: '证明', cost: '复杂度', boundary: '边界' };
  const replies = ['CHAT_ONLY', report, { ...report, questions: [] },
    { explicitSteps: ['读入数字'], code: 'print(42)', pendingDecisions: [], omissions: [] },
    { passed: true, violations: [], reviewedOmissions: [] }, 'CHAT_NEXT'];
  t.mock.method(engine.llm, 'llmChat', async (_, messages) => {
    seen.push(messages.map(row => row.content).join('\n'));
    const reply = replies.shift();
    return { text: typeof reply === 'string' ? reply : JSON.stringify(reply) };
  });
  const ask = question => ctx.handleWebviewMessage({ key: ctx.currentTarget.key, type: 'ai', action: 'ask',
    payload: { op: 'send', revision: ctx.buildState().chat.revision, question, refs: [] } });
  await ask('CHAT_QUESTION');
  const narration = 'KOUHU_ONLY';
  await message('check', { narration });
  assert.equal(first().ready, false);
  await message('generate', { narration, id: first().id, ready: true, report: { questions: [] } });
  assert.equal(seen.length, 2);
  assert.equal(panel.panel.posted.at(-1).type, 'error');
  await message('check', { narration, id: first().id, decision: '一个数' });
  assert.equal(first().ready, true);
  await message('generate', { narration, id: first().id });
  assert.ok(first().auditPassed && first().baseline);
  assert.ok(first().markdown.includes('读入数字'));
  await ask('CHAT_AGAIN');
  assert.equal(replies.length, 0);
  assert.doesNotMatch(seen.slice(1,-1).join(''), /CHAT_ONLY|CHAT_QUESTION/);
  assert.doesNotMatch(seen.at(-1), /KOUHU_ONLY/);
  assert.equal(panel.records().length, 3);
});

test('口胡 · 取消、切库、切题再返回或关闭，迟到的确认不能运行，旧消息不能复用', async t => {
  const { ctx, panel, message } = kouhuFixture(t);
  const record = { id: 'candidate', scope: panel.ctx.scope, language: 'python', code: 'print(1)' };
  await panel.addHistory(record);
  panel.preview = async () => ({ isClosed: false });
  const run = t.mock.method(require('../src/core/judge'), 'runTests', () => assert.fail('过期授权'));
  const pick = t.mock.method(vscode.window, 'showQuickPick');
  for (const mode of ['cancel','library','target','close']) {
    const started = Promise.withResolvers();
    const choice = Promise.withResolvers();
    pick.mock.mockImplementation(async items => { started.resolve(); await choice.promise; return items[1]; });
    const old = { ...panel.context(), type: 'samples', language: 'python', code: record.code, id: record.id };
    const work = panel.handleMessage(old);
    await started.promise;
    if (mode === 'cancel') await message('cancel');
    if (mode === 'library') { ctx.stressLibraryChanged = true; panel.syncContext(); }
    if (mode === 'target') { ctx.currentTarget = ctx.target(2); ctx.currentTarget = ctx.target(1); panel.syncContext(); }
    if (mode === 'close') { panel.dispose(); panel.ensure(false, 1); }
    choice.resolve();
    await work;
    ctx.stressLibraryChanged = false;
    panel.syncContext();
    const count = pick.mock.callCount();
    await panel.handleMessage({ ...old, code: 'print(2)' });
    assert.equal(pick.mock.callCount(), count);
    assert.equal(panel.history.length, 2);
  }
  assert.equal(run.mock.callCount(), 0);
});

test('口胡 · 写入拒绝未保存文档、候选语言不符、生成后或确认中原稿变化、取消和旧授权', async t => {
  const { ctx, panel, message } = kouhuFixture(t);
  const file = ctx.currentTarget.filePath;
  const text = () => fs.readFileSync(file, 'utf8');
  const before = text();
  const record = { id: 'c', scope: panel.ctx.scope, language: 'python', code: 'print(1)',
    baseline: require('../src/application/kouhu').sourceVersion(ctx.currentTarget, before) };
  await panel.addHistory(record);
  await panel.addHistory({ ...record, id: 'j', language: 'java' });
  const doc = { isDirty: true, version: 1, uri: vscode.Uri.file(file), getText: text };
  panel.preview = async () => ({ isClosed: false });
  const write = (id = 'c') => message('write', { id, code: 'print(2)' });
  const previous = vscode.workspace.openTextDocument;
  vscode.workspace.openTextDocument = async () => doc;
  t.after(() => { vscode.workspace.openTextDocument = previous; });
  const pick = t.mock.method(vscode.window, 'showQuickPick', async () => '取消');
  await write();
  doc.isDirty = false;
  await write('j');
  fs.writeFileSync(file, '# outside');
  await write();
  assert.equal(pick.mock.callCount(), 0);
  assert.equal(text(), '# outside');
  fs.writeFileSync(file, before);
  await write();
  pick.mock.mockImplementation(async () => { await message('cancel'); return '覆盖'; });
  await write();
  pick.mock.mockImplementation(async () => { doc.isDirty = true; return '覆盖'; });
  await write();
  doc.isDirty = false;
  pick.mock.mockImplementation(async () => { fs.writeFileSync(file, '# concurrent'); return '覆盖'; });
  await write();
  assert.equal(pick.mock.callCount(), 4);
  assert.equal(text(), '# concurrent');
  assert.equal(panel.history.length, 3);
});

test('口胡切题或关闭后返回的生成结果不会进入历史或新面板', async t => {
  const ctx = makeContext(t);
  ctx.extensionUri = __dirname;
  let resolve;
  ctx.generateKouhu = () => new Promise(done => { resolve = done; });
  const panel = fakeKouhuPanel(ctx);
  panel.addHistory = () => assert.fail('过期结果写入历史');
  for (const close of [false, true]) {
    panel.ensure(false, 1);
    const work = panel.generate('示例', 'auto');
    if (close) {
      panel.dispose();
      panel.ensure(false, 1);
    } else {
      ctx.currentTarget = ctx.target(2);
      ctx.currentTarget = ctx.target(1);
    }
    resolve({ result: { code: 'example' } });
    await work;
    assert.deepEqual(panel.panel.posted.map(m => m.type), close ? [] : ['progress', 'cancelled']);
    assert.equal(panel.busy, false);
    panel.dispose();
  }
});

test('重复解析侧栏释放旧的消息、可见性和关闭监听，恢复草稿继续阻止旧测试运行', async t => {
  const ctx = makeContext(t);
  ctx.extensionUri = __dirname;
  const { TestsSidebarProvider } = require('../src/tests-view');
  const view = ctx.testsView = new TestsSidebarProvider(ctx);
  const old = fakePanel(), current = fakePanel();
  view.resolveWebviewView(old);
  const late = old.events.get('message');
  view.resolveWebviewView(current);
  assert.equal(old.events.size, 0);
  ctx.runTests = () => assert.fail('不可运行磁盘旧版本');
  const key = ctx.currentTarget.key;
  await late({ type: 'run', key });
  await current.events.get('message')({ type: 'ready', drafts: [{ key, seq: 88 }] });
  assert.equal(ctx._failedTestSaves.get(key), 88);
  await current.events.get('message')({ type: 'run', key });
  view.dispose();
  assert.equal(current.events.size, 0);
});

test('提交失败后的选择框停留期间 A→B→A，旧重试不能再次交题', async t => {
  const ctx = makeContext(t);
  ctx.cookieForOj = async () => 'fixture';
  const send = t.mock.method(engine.ojSubmit, 'submitAndPoll', async () => { throw new Error('维护中'); });
  const dialog = t.mock.method(vscode.window, 'showErrorMessage', async () => {
    if (send.mock.callCount() !== 1) return;
    ctx.currentTarget = ctx.target(2);
    ctx.currentTarget = ctx.target(1);
    return '重试';
  });
  await ctx.submitAuto();
  assert.equal(send.mock.callCount(), 1);
  assert.equal(dialog.mock.callCount(), 1);
});

test('释放时已发起的 AI 状态读取完成后不会刷新已销毁的状态栏', async t => {
  const ctx = makeContext(t);
  const config = require('../src/config');
  t.mock.method(config, 'getLLMConfig', async () => ({ provider: 'custom' }));
  ctx.aiStatusBar = { show: () => assert.fail('已释放'), hide: () => assert.fail('已释放') };
  const work = ctx.refreshAiStatus();
  ctx._disposed = true;
  await work;
});

test('抓取题单的第二个索引写入失败时不留空题单，不建目录也不打开题目', async (t) => {
  const ctx = makeContext(t);
  ctx.cookieForOj = async () => '';
  ctx.crawlTranslateOptions = async () => null;
  const open = t.mock.method(ctx, 'openProblem', async () => {});
  const prepare = t.mock.method(ctx, 'prepareProblem', () => true);
  const url = 'https://qoj.ac/problem/19';
  t.mock.method(engine.ojCrawlers, 'crawlQojContest', async () => ({ problems: [{ title: 'Fixture', source_url: url }] }));
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (tmp, file) => {
    if (file === ctx.store.userFile) throw new Error('fixture write failure');
    return rename(tmp, file);
  });
  await ctx.crawl('qojc:321');
  assert.match(messages.at(-1), /fixture write failure/);
  const other = new Store({ root: ctx.storageRoot });
  assert.equal(other.getList('qoj:321'), null);
  assert.equal(ctx.store.getList('qoj:321'), null);
  assert.equal(other.findBySourceUrl(url), null);
  assert.equal(open.mock.callCount() + prepare.mock.callCount(), 0);
});

test('CPH 备用浏览器提交在确认期间切题再切回也不会继续', async (t) => {
  const ctx = makeContext(t);
  ctx.canCphSubmit = () => false;
  const fallback = t.mock.method(ctx, 'submitBrowser', async () => {});
  t.mock.method(vscode.window, 'showWarningMessage', async () => {
    ctx.currentTarget = ctx.target(2);
    ctx.currentTarget = ctx.target(1);
    return '浏览器提交';
  });
  await ctx.cphSubmit();
  assert.equal(fallback.mock.callCount(), 0);
});

test('原路径的题目快照被另一窗口替换时，旧侧栏不能把用例写到新题', (t) => {
  const ctx = makeContext(t);
  const target = ctx.currentTarget;
  const snapshot = path.join(target.workDir, 'problem.json');
  writeJson(snapshot, { ...readJson(snapshot), id: 88, source_url: 'https://qoj.ac/problem/88' });
  const before = fs.readFileSync(target.testsPath);
  assert.throws(() => ctx.saveTargetTests([{ input: 'edit', output: 'x' }], target), /题目|工作目录/);
  assert.deepEqual(fs.readFileSync(target.testsPath), before);
});

test('翻译等待期间原题的链接已被其他窗口替换，旧译文不写入新记录和快照', async (t) => {
  const ctx = makeContext(t);
  const original = engine.translator;
  const snapshot = path.join(ctx.currentTarget.workDir, 'problem.json');
  const before = fs.readFileSync(snapshot);
  t.after(() => { engine.translator = original; });
  const other = new Store({ root: ctx.storageRoot });
  engine.translator = { async translateProblemWithLLM() {
    other.updateProblem(1, { source_url: 'https://qoj.ac/problem/88' });
    return { translation: { description: '过期译文' } };
  } };
  ctx.buildState = () => ({});
  await ctx.translateCurrent({ provider: 'custom' });
  other.invalidate();
  assert.notEqual(other.getProblem(1).description, '过期译文');
  assert.deepEqual(fs.readFileSync(snapshot), before);
});

test('同路径同网址替换题号时原任务失效，测试变更也不会沿用旧成绩', t => {
  const ctx = makeContext(t);
  const active = ctx.tasks.capture();
  const target = ctx.currentTarget;
  ctx.lastResult = { key: target.key };
  ctx.lastSubmit = { key: target.key };
  ctx.currentTarget = { ...target, problem: { ...target.problem, id: 43 } };
  assert.equal(active(), false);
  assert.equal(ctx.lastResult, null);
  assert.equal(ctx.lastSubmit, null);
});

function registeredWindow(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-chain-'));
  const registered = new Map();
  const disposable = () => ({ show() {}, hide() {}, clear() {}, appendLine() {}, dispose() {} });
  const override = (obj, key, value) => {
    const old = obj[key];
    obj[key] = value;
    t.after(() => { if (old === undefined) delete obj[key]; else obj[key] = old; });
  };
  override(vscode, 'EventEmitter', class { fire() {} dispose() {} });
  override(vscode, 'StatusBarAlignment', { Left: 1 });
  override(vscode, 'languages', { createDiagnosticCollection: disposable });
  override(vscode.window, 'createOutputChannel', disposable);
  override(vscode.window, 'createStatusBarItem', disposable);
  override(vscode.Uri, 'joinPath', (uri, ...parts) => path.join(uri.fsPath || uri, ...parts));
  override(vscode.commands, 'registerCommand', (id, run) => {
    assert.ok(!registered.has(id));
    registered.set(id, run);
    return disposable();
  });
  t.mock.method(require('../src/config'), 'storageRoot', () => root);
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    settings.clear();
    messages.length = 0;
  });
  const ctx = new Context({
    subscriptions: [], extensionUri: vscode.Uri.file(path.join(__dirname, '..')),
    globalState: { get: () => undefined, update: async () => {} },
  });
  t.after(() => ctx.dispose());
  registerCommands(ctx);
  assert.deepEqual([...registered.keys()].sort(), require('../package.json').contributes.commands.map(c => c.command).sort());
  return { ctx, registered };
}

test('未信任工作区禁止手动运行、编译和保存后自动判题', async t => {
  const ctx = makeContext(t);
  const read = t.mock.method(ctx, 'readSource', async () => 'print(42)');
  settings.set('tests.autoRunOnSave', true);
  vscode.workspace.isTrusted = false;
  t.after(() => { vscode.workspace.isTrusted = true; });
  await ctx.compileCheck();
  await ctx.runTests();
  await ctx.handleDocumentSaved({ uri: vscode.Uri.file(ctx.currentTarget.filePath) });
  assert.equal(read.mock.callCount(), 0);
  assert.equal(messages.filter(m => m.includes('已阻止')).length, 3);
  assert.equal(ctx.store.loadProgress().runs.length, 0);
});

function stressWindow(t) {
  const { ctx, registered } = registeredWindow(t);
  vscode.ViewColumn = { Active: 1, Beside: 2 };
  t.after(() => { delete vscode.ViewColumn; vscode.workspace.isTrusted = true; });
  function open() {
    registered.get('att.stress.open')();
    const panel = ctx.stressPanel.panel;
    const receive = panel.events.get('message');
    const send = (type, fields = {}) => receive({ type, epoch: ctx.stressPanel.epoch, ...fields });
    return { panel, send };
  }
  return { ctx, registered, open };
}

test('自动对拍只接受受信任的显式动作，忽略页面提供的路径、命令、过期代次与非法角色', async t => {
  const { ctx, registered, open } = stressWindow(t);
  const choose = t.mock.method(vscode.window, 'showOpenDialog', async () => []);
  const read = t.mock.method(ctx, 'readSource', async () => 'print(1)');
  vscode.workspace.isTrusted = false;
  const { panel, send } = open();
  await send('ready');
  assert.equal(panel.posted.at(-1).trusted, false);
  assert.match(panel.webview.html, /script-src 'nonce-/);
  const fields = { method: 'pick', role: 'actual', trusted: true, file: 'fake.py' };
  await send('select', fields);
  await send('start', fields);
  await registered.get('att.stress.start')();
  assert.ok(messages.some(message => message.includes('受信任')));
  vscode.workspace.isTrusted = true;
  await send('select', { ...fields, epoch: -1 });
  await send('select', { ...fields, role: 'constructor' });
  await send('select', { ...fields, method: 'open' });
  await send('executeCommand', { name: 'att.stress.start' });
  await send('start', { ...fields, files: { actual: 'fake.py', generator: 'g.py', reference: 'r.py' } });
  assert.match(panel.posted.at(-1).error, /三个角色/);
  assert.equal(choose.mock.callCount(), 0);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(ctx.tasks.running.has('stress'), false);
});

test('关闭独立文件模式后仍可取当前源，三种角色可逐个切换，审阅不改变绑定', async t => {
  const { ctx, open } = stressWindow(t);
  settings.set('standalone.enabled', false);
  t.after(() => { delete vscode.window.activeTextEditor; });
  const { panel, send } = open();
  await send('ready');
  for (const role of ['reference', 'actual', 'generator']) {
    const source = path.join(ctx.storageRoot, role + '.py');
    fs.writeFileSync(source, 'print("' + role + '")');
    vscode.window.activeTextEditor = { document: { uri: vscode.Uri.file(source) } };
    ctx.syncActive();
    assert.equal(ctx.currentTarget, null);
    assert.equal(panel.posted.at(-1).current, source);
    await send('select', { role, method: 'current' });
    assert.equal(ctx.stressPanel.files[role], source);
  }
  const last = panel.posted.at(-1);
  vscode.window.activeTextEditor = { document: { uri: { scheme: 'att-stress' } } };
  ctx.syncActive();
  assert.equal(last, panel.posted.at(-1));
  assert.equal(Object.keys(ctx.stressPanel.files).length, 3);
});

test('打开文件对话框后切题、切库或关闭重开，迟到的选择和旧消息均不能回写', async t => {
  const { ctx, open } = stressWindow(t);
  const source = path.join(ctx.storageRoot, 'selected.py');
  fs.writeFileSync(source, 'print(1)');
  let resolve;
  const choose = t.mock.method(vscode.window, 'showOpenDialog', () => new Promise(done => { resolve = done; }));
  for (const reason of ['题目', '题库', '关闭']) {
    const { panel, send } = open();
    panel.reveal = () => {};
    await send('ready');
    const fields = { role: 'reference', method: 'pick', epoch: ctx.stressPanel.epoch };
    const selection = send('select', fields);
    await send('select', fields);
    if (reason === '题目') ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(source));
    if (reason === '题库') await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
    if (reason === '关闭') {
      panel.dispose();
      assert.equal(panel.events.size, 0);
      await open().send('ready');
    }
    resolve([vscode.Uri.file(source)]);
    await selection;
    await send('select', fields);
    assert.deepEqual(ctx.stressPanel.files, {});
    assert.equal(ctx.stressPanel.picking, false);
  }
  assert.equal(choose.mock.callCount(), 3);
  ctx.dispose();
  assert.equal(ctx.stressPanel.panel, null);
});

function counterexampleWindow(t) {
  const { ctx, open } = stressWindow(t);
  const { scopeFor, saveRecord, makeRecord } = require('../src/application/counterexamples');
  const { roundParameters, stressConfig } = require('../src/core/stress');
  const file = path.join(ctx.storageRoot, 'actual.py');
  fs.writeFileSync(file, 'print(3)');
  const cache = workspace.cphCachePathFor(file);
  writeJson(cache, { name: '用例', url: 'https://example.org/example', tests: [{ input: '1', output: '1' }] });
  const target = ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(file));
  const programs = Object.fromEntries(['actual', 'reference', 'generator'].map((role, i) => [role, {
    name: role + '.py', file: path.join(ctx.storageRoot, role + '.py'), version: String(i).repeat(64), language: 'python',
  }]));
  const config = stressConfig();
  const ok = stdout => ({ verdict: 'OK', code: 0, stdout });
  const input = '42  \r\n\n';
  const record = makeRecord(scopeFor(target), {
    id: require('node:crypto').randomUUID(), config, problem: target.problem, params: roundParameters(config, 3),
    verdict: 'WA', stage: 'compare', input, generator: ok(input), reference: ok('42\n'), actual: ok('3\n'),
  }, programs);
  saveRecord(ctx.storageRoot, record);
  const { send, panel } = open();
  return { ctx, target, cache, record, send, panel, append: fields => send('history', { op: 'append', id: record.id, ...fields }) };
}

function stressAiWindow(t) {
  const fixture = counterexampleWindow(t);
  const { ctx, target, panel, send } = fixture;
  target.problem.description = '输入一个整数，输出本身。';
  ctx.ensureAiReady = async () => ({ provider: 'custom', model: 'fixture' });
  const programs = { reference: { language: 'python', code: 'print(int(input()))' },
    generator: { language: 'python', code: 'print(42)' } };
  const response = { text: JSON.stringify(programs) };
  const chat = t.mock.method(engine.llm, 'llmChat', async () => response);
  const execute = t.mock.method(require('../src/core/judge'), 'withProgramTask', async () => {});
  const ai = () => panel.posted.at(-1)?.ai;
  const config = { rounds: 4, size: 11, seed: 0, stopOnFailure: true, mode: 'strict', timeoutMs: 2000 };
  const ask = (op, fields = {}) => send('ai', { op, revision: ai()?.revision, config, language: 'python',
    role: 'both', requirements: '包含负数', ...fields });
  const start = fields => send('start', { config, revision: ai()?.revision, ...fields });
  return { ...fixture, ai, response, ask, start, execute, chat };
}

test('对拍 AI 缺配置、重生成失败和非法改稿保留原件，定向造例只打开 05 配置', async t => {
  const { ctx, ask, ai, chat, execute, send, target, panel } = stressAiWindow(t);
  const before = fs.readFileSync(target.filePath);
  await send('ready');
  ctx.ensureAiReady = async () => null;
  await ask('generate');
  assert.match(ai().error, /尚未配置/);
  assert.equal(chat.mock.callCount(), 0);
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  await ask('generate', { role: 'actual' });
  await ask('generate', { language: 'unknown' });
  assert.equal(chat.mock.callCount(), 0);
  await ask('generate');
  assert.match(chat.mock.calls[0].arguments[1][0].content, /总轮数 4，主种子 0，目标规模 11/);
  assert.equal(ai().status, 'review');
  const original = ai();
  await ask('edit', { role: 'generator', code: '\0' });
  assert.match(panel.posted.at(-1).error, /非法/);
  chat.mock.mockImplementation(async () => { throw Error('fixture-private-detail'); });
  await ask('regenerate', { role: 'reference' });
  assert.match(ai().error, /失败/);
  assert.doesNotMatch(ai().error, /fixture-private-detail/);
  for (const text of ['~~~python', ' '.repeat(262145) + '{}']) {
    chat.mock.mockImplementation(async () => ({ text }));
    await ask('regenerate', { role: 'generator' });
    assert.match(ai().error, /未采纳/);
    assert.deepEqual(ai().programs, original.programs);
    assert.equal(ai().revision, original.revision);
  }
  ctx.panel.ensure = () => {};
  ctx.panel.post = () => {};
  ctx.pushAi = state => { ctx.aiState = state; };
  await ask('tests');
  assert.equal(ctx.aiState.action, 'generateTests');
  assert.equal(ctx.aiState.status, 'configure');
  assert.equal(ctx.aiState.options.scale, 11);
  assert.equal(ctx.aiState.options.kind, 'boundary');
  assert.equal(ctx.aiState.options.requirements, '包含负数');
  assert.equal(chat.mock.callCount(), 4);
  assert.equal(execute.mock.callCount(), 0);
  assert.deepEqual(fs.readFileSync(target.filePath), before);
});

test('AI 仅用一个角色时检查配套文件版本和当前题源，过期确认与恢复均不进入编译', async t => {
  const { ctx, ask, ai, execute, send, start, target } = stressAiWindow(t);
  const file = path.join(ctx.storageRoot, 'generator.py');
  fs.writeFileSync(file, 'print(88)');
  t.mock.method(vscode.window, 'showOpenDialog', async () => [vscode.Uri.file(file)]);
  let provider;
  const add = (obj, key, fn) => {
    assert.equal(obj[key], undefined);
    obj[key] = fn;
    t.after(() => { delete obj[key]; });
  };
  add(vscode.Uri, 'from', value => value);
  add(vscode.workspace, 'registerTextDocumentContentProvider', (_, impl) => {
    provider = impl;
    return { dispose() {} };
  });
  add(vscode.workspace, 'openTextDocument', async uri => ({ uri, text: provider.provideTextDocumentContent(uri) }));
  add(vscode.window, 'tabGroups', { onDidChangeTabs: () => ({ dispose() {} }) });
  let preview;
  add(vscode.window, 'showTextDocument', async doc => { preview = doc.text; });
  const confirm = t.mock.method(vscode.window, 'showWarningMessage', async () => undefined);
  await send('ready');
  await send('select', { role: 'actual', method: 'current' });
  await send('select', { role: 'generator', method: 'pick' });
  await ask('generate');
  const revision = ai().revision;
  const epoch = ctx.stressPanel.epoch;
  await ask('use', { role: 'generator', enabled: false });
  await start({ revision });
  await start({ epoch });
  await send('ready');
  assert.equal(confirm.mock.callCount(), 0);
  await start({ confirmed: true });
  assert.ok(preview?.includes('print(88)') && preview.includes('print(int(input()))'));
  assert.equal(confirm.mock.callCount(), 1);
  confirm.mock.mockImplementation(async (_, yes) => { fs.writeFileSync(file, 'print(89)'); return yes; });
  await start();
  assert.match(ctx.stressPanel.run.error, /版本/);
  confirm.mock.mockImplementation(async (_, yes) => {
    ctx.currentTarget = null;
    ctx.currentTarget = target;
    return yes;
  });
  await start();
  assert.equal(confirm.mock.callCount(), 3);
  assert.equal(ai(), null);
  assert.equal(execute.mock.callCount(), 0);
});

for (const change of ['取消', '切题再返回', '切库', '关闭']) {
  test('AI 生成期间' + change + '拒绝迟到响应及旧版本消息', async t => {
    const { ctx, ask, ai, response, chat, execute, send, start, target, panel } = stressAiWindow(t);
    await send('ready');
    await ask('generate');
    const revision = ai().revision;
    await ask('edit', { role: 'reference', code: 'print(4)' });
    await ask('edit', { revision, role: 'reference', code: 'print(5)' });
    assert.equal(ai().programs.reference.code, 'print(4)');
    const pending = Promise.withResolvers();
    const started = Promise.withResolvers();
    chat.mock.mockImplementation(() => { started.resolve(); return pending.promise; });
    const request = ask('generate');
    await started.promise;
    await start();
    assert.equal(ai().status, 'generating');
    if (change === '取消') await ask('cancel');
    else if (change === '切题再返回') {
      ctx.currentTarget = null;
      ctx.currentTarget = target;
    } else if (change === '切库') {
      await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
    } else panel.dispose();
    const posts = panel.posted.length;
    pending.resolve(response);
    await request;
    assert.equal(panel.posted.length, posts);
    if (change === '取消') assert.equal(ai().programs.reference.code, 'print(4)');
    else if (change !== '关闭') assert.equal(ai(), null);
    assert.equal(execute.mock.callCount(), 0);
  });
}

test('AI 反例分析仅处理所选记录，超时、非法响应、取消和切题均保留原记录', async t => {
  const { ctx, send, record, chat, execute } = stressAiWindow(t);
  const panel = ctx.stressPanel;
  const history = () => require('../src/application/counterexamples').history(ctx.storageRoot, record.scope).records;
  const before = history();
  let cancel;
  t.mock.method(vscode.window, 'withProgress', (_, run) => {
    const token = { onCancellationRequested(fn) {
      cancel = () => { token.isCancellationRequested = true; fn(); };
      return { dispose() {} };
    } };
    return run({}, token);
  });
  const analyze = (id = record.id) => send('history', { op: 'analyze', id, input: 'forged' });
  await send('ready');
  await analyze('old');
  assert.equal(chat.mock.callCount(), 0);
  chat.mock.mockImplementation(async () => { throw new Error('timeout private-fixture'); });
  await analyze();
  assert.match(panel.analysis.error, /失败/);
  assert.doesNotMatch(panel.analysis.error, /private-fixture/);
  chat.mock.mockImplementation(async () => ({ text: '{}' }));
  await analyze();
  assert.match(panel.analysis.error, /缺失|缺少/);
  chat.mock.mockImplementation(async () => { cancel(); return { text: '{}' }; });
  await analyze();
  assert.match(panel.analysis.error, /取消/);
  chat.mock.mockImplementation(async () => { ctx.currentTarget = null; return { text: '{}' }; });
  await analyze();
  assert.equal(panel.analysis, null);
  assert.equal(panel.picking, false);
  assert.equal(chat.mock.callCount(), 4);
  assert.equal(execute.mock.callCount(), 0);
  assert.deepEqual(history(), before);
});

for (const change of ['切题再返回', '切库', '关闭']) {
  test('缩减器选择期间' + change + '使迟到的文件失效，伪造声明不能执行程序', async t => {
    const { ctx, target, record, send, panel } = counterexampleWindow(t);
    const { promise, resolve } = Promise.withResolvers();
    const pick = t.mock.method(vscode.window, 'showOpenDialog', () => promise);
    const read = t.mock.method(ctx, 'readSource', async () => 'print(0)');
    await send('ready');
    const options = { format: 'custom', attempts: 4, timeMs: 5000, file: 'forged.py' };
    const shrink = fields => send('history', { op: 'shrink', id: record.id, options, ...fields });
    await shrink({ epoch: -1 });
    await shrink({ id: 'other' });
    await shrink({ options: {} });
    assert.match(panel.posted.at(-1).history.feedback, /声明/);
    await shrink({ options: { ...options, format: 'array', minN: 1, maxN: 2, min: 0, max: 10 }, input: '1\n8' });
    assert.match(panel.posted.at(-1).history.feedback, /数组/);
    assert.equal(pick.mock.callCount(), 0);
    const pending = shrink();
    assert.equal(pick.mock.callCount(), 1);
    assert.equal(ctx.stressPanel.run.phase, 'review');
    if (change === '切题再返回') {
      ctx.currentTarget = null;
      ctx.currentTarget = target;
    } else if (change === '切库') {
      await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
    } else panel.dispose();
    resolve([vscode.Uri.file(target.filePath)]);
    await pending;
    assert.equal(read.mock.callCount(), 0);
    assert.equal(ctx.tasks.running.has('stress'), false);
    assert.equal(require('../src/application/counterexamples').history(ctx.storageRoot, record.scope).records.length, 1);
  });
}

test('反例调试只转交可信面板本代选中的已保存记录，拒绝过期编号和页面载荷', async t => {
  const { ctx, record, send } = counterexampleWindow(t);
  await send('ready');
  const panel = ctx.stressPanel;
  const debug = t.mock.method(panel.actions, 'debug', async () => {});
  const select = fields => send('history', { op: 'debug', id: record.id, ...fields });
  await select({ id: 'not-selected' });
  await select({ epoch: -1 });
  vscode.workspace.isTrusted = false;
  await select({ trusted: true });
  vscode.workspace.isTrusted = true;
  panel.history.unsaved = record.id;
  await select();
  assert.equal(debug.mock.callCount(), 0);
  panel.history.unsaved = undefined;
  await select({ file: 'fake.py', input: 'forged', program: 'bad', config: { type: 'other' } });
  assert.equal(debug.mock.callCount(), 1);
  assert.deepEqual(debug.mock.calls[0].arguments, [panel.record]);
  assert.equal(panel.record.input, record.input);
  assert.equal(panel.record.programs.actual.file, record.programs.actual.file);
});

test('历史只接受当前记录和宿主原文，确认期间双击只追加一条 ATT 副本，CPH 不变', async t => {
  const { ctx, cache, record, send, panel, append } = counterexampleWindow(t);
  const original = fs.readFileSync(cache);
  const { promise, resolve } = Promise.withResolvers();
  const pick = t.mock.method(vscode.window, 'showQuickPick', () => promise);
  await send('ready');
  await append({ epoch: -1 });
  await append({ id: 'other' });
  await send('history', { op: 'next', id: record.id, cursor: -1 });
  assert.equal(pick.mock.callCount(), 0);
  const pending = append({ input: 'forged', output: 'forged' });
  await append();
  assert.equal(pick.mock.callCount(), 1);
  assert.deepEqual(fs.readFileSync(cache), original);
  assert.equal(ctx.currentTarget.tests.length, 1);
  resolve('确认追加');
  await pending;
  assert.match(panel.posted.at(-1).history.feedback, /已加入/);
  await append();
  assert.match(panel.posted.at(-1).history.feedback, /重复/);
  assert.equal(pick.mock.callCount(), 1);
  assert.equal(ctx.currentTarget.tests.length, 2);
  assert.equal(ctx.currentTarget.tests[1].input, record.input);
  assert.equal(ctx.currentTarget.tests[1].output, record.reference.stdout);
  assert.equal(ctx.currentTarget.cphSource, 'override');
  assert.deepEqual(fs.readFileSync(cache), original);
});

for (const change of ['切题再返回', '切库', '关闭', '草稿', '磁盘版本']) {
  test('确认反例期间' + change + '不向测试写回', async t => {
    const { ctx, cache, target, send, panel, append } = counterexampleWindow(t);
    const { promise, resolve } = Promise.withResolvers();
    const pick = t.mock.method(vscode.window, 'showQuickPick', () => promise);
    await send('ready');
    const pending = append();
    assert.equal(pick.mock.callCount(), 1);
    if (change === '切题再返回') {
      ctx.currentTarget = null;
      ctx.currentTarget = target;
    }
    if (change === '切库') {
      await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
      assert.equal(panel.posted.at(-1).history.list.length, 0);
    }
    if (change === '关闭') panel.dispose();
    if (change === '草稿') ctx._failedTestSaves.set(target.key, {});
    if (change === '磁盘版本') writeJson(cache, { ...readJson(cache), tests: [{ input: 'new', output: 'new' }] });
    const before = fs.readFileSync(cache);
    resolve('确认追加');
    await pending;
    assert.deepEqual(fs.readFileSync(cache), before);
    assert.equal(fs.existsSync(target.testsPath), false);
    assert.equal(target.tests.length, 1);
  });
}

test('题库检索 · 注册命令、树和比赛候选共享结果，旧快速打开和实际用例增删仍可用', async t => {
  const { ctx, registered } = registeredWindow(t);
  ctx.store.ensureList({ key: 'winter', name: '寒假题单' });
  const url = 'https://codeforces.com/contest/42/problem/A';
  const records = ctx.store.upsertProblems([
    { id: 7, title: '改过的标题', source_url: url, tags: ['DP'], collections: ['winter'] },
    { id: 7, title: '第二道', tags: ['DP'], collections: ['winter'] },
    { id: 9, title: '不在结果中' },
  ], { matchById: false });
  const [first, second] = records.map(r => r.problem.id);
  ctx.store.recordRun({ problemId: second, verdict: 'AC' });
  ctx.workdirOptions = () => ({ writeCphCache: false });
  ctx.readTemplateText = () => '';
  ctx.syncActive = () => {};
  ctx.refreshTree = () => {};
  const opened = [];
  ctx.showSourceAndPanel = async source => {
    const target = ctx.resolveTarget(vscode.Uri.file(source));
    opened.push(target.problem.id);
    ctx.currentTarget = target;
  };
  const pick = t.mock.method(vscode.window, 'showQuickPick', async items => items.find(item => item.id === first));
  await registered.get('att.openProblem')();
  const [items, options] = pick.mock.calls[0].arguments;
  assert.equal(items.length, 3);
  assert.ok(options.matchOnDescription && options.matchOnDetail);
  const entry = items.find(item => item.id === first);
  for (const word of ['#7', '42A', '寒假题单', 'DP', url]) assert.ok(entry.detail.includes(word));
  assert.deepEqual(opened, [first]);
  const query = { lists: ['winter', 'cf:contest:42'], tags: ['dp'] };
  ctx.problemViewConfig = () => ({ groupBy: 'none', sortBy: 'id', query });
  assert.deepEqual(ctx.treeProvider.getChildren().map(node => node.problem.id), [first, second]);
  assert.deepEqual(ctx.training.ctx.choices(query).map(row => row.id), [first, second]);
  await registered.get('att.randomProblem')({ query });
  assert.deepEqual(opened, [first, first]);
  await registered.get('att.randomProblem')({ query: { ...query, solved: true } });
  assert.deepEqual(opened, [first, first, second]);
  const workQuery = { ...query, hasTests: true };
  assert.deepEqual(ctx.searchProblems(workQuery).ids, []);
  ctx.saveTargetTests([{ input: 'example' }]);
  assert.deepEqual(ctx.searchProblems(workQuery).ids, [second]);
  await registered.get('att.openProblem')({ query: workQuery });
  assert.deepEqual(pick.mock.calls.at(-1).arguments[0].map(row => row.id), [second]);
  assert.match(pick.mock.calls.at(-1).arguments[1].title, /1 题/);
  ctx.saveTargetTests([]);
  await registered.get('att.randomProblem')({ query: workQuery });
  await registered.get('att.openProblem')({ query: workQuery });
  assert.deepEqual(opened, [first, first, second]);
  assert.equal(pick.mock.callCount(), 2);
  assert.match(messages.at(-1), /没有符合/);
  await registered.get('att.randomProblem')({ query: { attempts: { min: -1 } } });
  assert.match(messages.at(-1), /检索条件无效/);
  assert.equal(opened.length, 3);
  pick.mock.mockImplementation(async rows => {
    ctx.store.updateProblem(first, { tags: [] });
    return rows.find(row => row.id === first);
  });
  await registered.get('att.openProblem')({ query });
  assert.match(messages.at(-1), /检索结果已变化/);
  assert.equal(opened.length, 3);
});

async function filteredWindow(t) {
  const { ctx, registered } = registeredWindow(t);
  vscode.ViewColumn = { Active: 1 };
  t.after(() => { delete vscode.ViewColumn; });
  ctx.store.saveProblems(Array.from({ length: 30 }, (_, i) => ({
    id: i + 1, title: '题目 ' + i, tags: [i ? 'dp' : '数学'], collections: ['a', 'b'],
  })));
  const opened = [];
  ctx.openProblem = id => opened.push(id);
  await registered.get('att.problems.filter')();
  const panel = ctx.training.panel;
  const receive = panel.events.get('message');
  await receive({ type: 'ready' });
  assert.equal(panel.posted.at(-1).tab, 'filter');
  let request = 0, revision;
  const send = async (action, payload) => {
    const n = ++request;
    await receive({ type: 'filter', request: n, revision, action, ...payload });
    const reply = panel.posted.findLast(m => m.type === 'filter' && m.request === n);
    if (reply?.revision) revision = reply.revision;
    return reply;
  };
  assert.equal((await send('init')).result.count, 30);
  return { ctx, send, panel, opened };
}

test('高级筛选 · 同名、确认更新删除、空集、伪造编号、随机抽题与旧修订', async t => {
  const { ctx, send, opened, panel } = await filteredWindow(t);
  const one = await send('apply', { query: { tags: ['数学'] } });
  assert.equal(one.result.count, 1);
  await panel.events.get('message')({ type: 'open', id: 2 });
  await panel.events.get('message')({ type: 'start', minutes: 5 });
  assert.deepEqual(opened, []);
  assert.equal(ctx.store.loadProgress().contests.length, 0);
  assert.deepEqual((await send('save', { name: '练习' })).plans, ['练习']);
  assert.match((await send('save', { name: '练习' })).error, /同名/);
  await send('random', { id: 3 });
  assert.deepEqual(opened, [1]);
  assert.match((await send('open', { id: 2 })).error, /不再匹配/);
  assert.match((await send('apply', { query: { hasTests: 'false' } })).error, /hasTests/);
  await send('apply', { query: { text: '#998' } });
  assert.match((await send('random', { revision: one.revision })).error, /过期/);
  assert.match((await send('random')).error, /没有匹配/);
  assert.match((await send('contest', { minutes: 5 })).error, /没有匹配/);
  const confirm = t.mock.method(vscode.window, 'showWarningMessage', async () => undefined);
  assert.match((await send('update', { name: '练习' })).message, /取消/);
  assert.equal(ctx.training.filter.service.load('练习').tags[0], '数学');
  confirm.mock.mockImplementation(async (text, opts, yes) => yes);
  await send('update', { name: '练习' });
  assert.equal((await send('load', { name: '练习' })).result.count, 0);
  assert.deepEqual((await send('delete', { name: '练习' })).plans, []);
  assert.deepEqual(opened, [1]);
});

test('高级筛选 · 新查询、主动取消、切题返回、切库与关闭拒绝迟到写回', async t => {
  const { ctx, send, panel } = await filteredWindow(t);
  const service = ctx.training.filter.service;
  const search = service.search;
  let release;
  service.search = async (...args) => {
    if (args[0].text === '#1') await new Promise(resolve => { release = resolve; });
    return search(...args);
  };
  const slow = () => send('apply', { query: { text: '#1' } });
  const first = slow();
  await send('apply', { query: { text: '#2' } });
  release();
  assert.equal(await first, undefined);
  const second = slow();
  await send('cancel');
  release();
  assert.equal(await second, undefined);
  const third = slow();
  ctx.tasks.changeTarget();
  release();
  assert.match((await third).error, /切换/);
  const fourth = slow();
  panel.dispose();
  release();
  assert.equal(await fourth, undefined);
  assert.deepEqual(service.load(), { text: '#2' });
  assert.equal(ctx.training.filter, null);
});

test('高级筛选 · 29 道候选子集、超量、取消、删除、已有比赛与切库', async t => {
  const { ctx, send } = await filteredWindow(t);
  const query = { tags: ['dp'] };
  assert.equal((await send('apply', { query })).result.count, 29);
  const pick = t.mock.method(vscode.window, 'showQuickPick', async () => undefined);
  const contest = minutes => send('contest', { name: '子集', minutes });
  assert.match((await contest(601)).error, /600/);
  assert.match((await contest(5)).message, /取消/);
  const [options, settings] = pick.mock.calls[0].arguments;
  assert.ok(settings.canPickMany);
  assert.deepEqual(options.map(o => o.id), Array.from({ length: 29 }, (_, i) => i + 2));
  for (const [ids, error] of [[[], /26/], [options.slice(0, 27), /26/], [[{ id: 1 }], /不再匹配/]]) {
    pick.mock.mockImplementation(async () => ids);
    assert.match((await contest(5)).error, error);
  }
  pick.mock.mockImplementation(async items => {
    ctx.store.saveProblems(ctx.store.problems().filter(p => p.id !== 2));
    return [items[0]];
  });
  assert.match((await contest(5)).error, /删除/);
  assert.equal(ctx.store.loadProgress().contests.length, 0);
  await send('apply', { query });
  pick.mock.mockImplementation(async items => items.slice(-2));
  await contest(5);
  const [started] = ctx.store.loadProgress().contests;
  assert.deepEqual(started.problems.map(p => p.id), [29, 30]);
  await send('init');
  assert.match((await contest(5)).error, /已有/);
  ctx.training.ctx.finish(started.id);
  pick.mock.mockImplementation(async items => {
    await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
    return items.slice(-1);
  });
  assert.match((await contest(5)).error, /切换/);
  assert.equal(ctx.store.loadProgress().contests.length, 1);
});

async function recommendationWindow(t) {
  const { ctx, registered } = registeredWindow(t);
  vscode.ViewColumn = { Active: 1 };
  t.after(() => { delete vscode.ViewColumn; });
  ctx.store.saveProblems([1, 2, 3, 4].map(id => ({ id, title: '练习 ' + id, tags: [id === 4 ? 'DP' : '图论'] })));
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  await registered.get('att.training')();
  const panel = ctx.training.panel;
  const receive = panel.events.get('message');
  await receive({ type: 'ready' });
  let sequence = 0, revision;
  async function send(action, options = {}) {
    const request = ++sequence;
    await receive({ type: 'recommend', action, request, revision, ...options });
    const result = panel.posted.findLast(m => m.type === 'recommend' && m.request === request);
    if (result?.revision) revision = result.revision;
    return result;
  }
  const generate = (ai = false) => send('generate', { topic: '图论', difficulty: 'any', count: 5, ai });
  assert.deepEqual((await send('init')).topics.sort(), ['dp', '图论']);
  return { ctx, panel, send, generate };
}

test('专项训练 · 仅接受当前预览，按勾选建单并通过现有选题框确认开赛', async t => {
  const { ctx, panel, send, generate } = await recommendationWindow(t);
  const opened = [];
  ctx.openProblem = id => opened.push(id);
  const first = await generate();
  assert.deepEqual(first.preview.rows.map(r => r.id), [1, 2, 3]);
  await generate();
  assert.match((await send('open', { id: 1, revision: first.revision })).error, /过期/);
  assert.match((await send('open', { id: 4 })).error, /预览/);
  for (const row of first.preview.rows) await send('open', { id: row.id });
  assert.deepEqual(opened, [1, 2, 3]);
  const options = { ids: [1, 3], name: '周练', minutes: 15 };
  assert.match((await send('list', options)).message, /已创建/);
  assert.match((await send('list', options)).error, /同名/);
  assert.deepEqual(ctx.store.problems().filter(p => p.collections).map(p => p.id), [1, 3]);
  const pick = t.mock.method(vscode.window, 'showQuickPick', async () => undefined);
  assert.match((await send('contest', options)).message, /取消/);
  assert.deepEqual(pick.mock.calls[0].arguments[0].map(p => [p.id, p.picked]), [[1, true], [3, true]]);
  assert.equal(ctx.store.loadProgress().contests.length, 0);
  pick.mock.mockImplementation(async () => [{ id: 2 }]);
  assert.match((await send('contest', options)).error, /超出/);
  pick.mock.mockImplementation(async items => items.slice(-1));
  await send('contest', options);
  assert.equal(panel.posted.at(-1).tab, 'contest');
  const [started] = ctx.store.loadProgress().contests;
  assert.deepEqual(started.problems.map(p => p.id), [3]);
  assert.equal(started.deadline - started.start, 900000);
  assert.ok(ctx.training.timer);
  await generate();
  assert.match((await send('contest', options)).error, /已有/);
});

for (const stop of ['取消', '切题再切回', '切库', '关闭', '离开', '重新推荐']) {
  test('专项训练 · ' + stop + '终止 AI 请求并拒绝迟到的预览', async t => {
    const { ctx, panel, send, generate } = await recommendationWindow(t);
    const entered = gate(), release = gate();
    let signal;
    t.mock.method(engine.llm, 'llmChat', async () => {
      signal = require('../src/application/tasks').taskSignal();
      entered.open();
      await release.wait;
      return { text: '{"ids":[3,1,2]}' };
    });
    const pending = generate(true);
    await entered.wait;
    assert.match(panel.posted.at(-1).progress, /AI/);
    if (stop === '切题再切回') {
      ctx.currentTarget = { key: 'changed', problem: ctx.store.getProblem(1) };
      ctx.currentTarget = null;
    } else if (stop === '切库') await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
    else if (stop === '关闭') panel.dispose();
    else if (stop === '离开') await send('leave');
    else if (stop === '重新推荐') await generate();
    else assert.match((await send('cancel')).message, /已取消/);
    const before = panel.posted.length;
    release.open();
    await pending;
    assert.equal(signal.aborted, true);
    assert.equal(panel.posted.length, before);
    assert.equal(ctx.training.recommender?.plan?.preview.rows[0].id, stop === '重新推荐' ? 1 : undefined);
    assert.equal(ctx.store.lists().length, 0);
  });
}

for (const action of ['切库', '删除题目', '另开比赛']) {
  test('专项训练 · 原生选题期间' + action + '阻止过期写入', async t => {
    const { ctx, send, generate } = await recommendationWindow(t);
    await generate();
    t.mock.method(vscode.window, 'showQuickPick', async items => {
      if (action === '删除题目') ctx.store.saveProblems(ctx.store.problems().filter(p => p.id !== 1));
      if (action === '另开比赛') ctx.training.ctx.begin({ minutes: 1, ids: [4] });
      if (action === '切库') await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
      return items;
    });
    const reply = await send('contest', { ids: [1], minutes: 1 });
    assert.match(reply.error || reply.message, /变化|已有|切换/);
    assert.deepEqual(ctx.store.loadProgress().contests.map(c => c.problems[0].id), action === '另开比赛' ? [4] : []);
  });
}

async function contestReportWindow(t) {
  const { ctx, registered } = registeredWindow(t);
  vscode.ViewColumn = { Active: 1 };
  t.after(() => { delete vscode.ViewColumn; });
  const p = ctx.store.upsertProblem({ title: '单场复盘' }).problem;
  const { startContest } = require('../src/core/contest');
  const contests = startContest([], { minutes: 1, ids: [p.id] }, () => p, Date.now() - 120000);
  ctx.store.saveProgress({ ...ctx.store.loadProgress(), contests });
  await registered.get('att.contest')();
  const panel = ctx.training.panel;
  const send = panel.events.get('message');
  await send({ type: 'ready' });
  const preview = () => panel.posted.findLast(m => m.type === 'reviewState')?.preview;
  const open = () => send({ type: 'previewReview', id: 1 });
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  return { ctx, panel, send, preview, open, p };
}

test('复盘 · 消息只认当前预览，服务异常不展示原文，保存正文与路径均由宿主决定', async t => {
  const { ctx, send, preview, open } = await contestReportWindow(t);
  const original = fs.readFileSync(ctx.store.progressFile);
  const file = path.join(ctx.storageRoot, '复盘.md');
  await send({ type: 'previewReview', id: '1' });
  assert.equal(preview(), undefined);
  await open();
  const { token, markdown } = preview();
  const mock = t.mock.method(engine.llm, 'llmChat', async () => { throw Error('fixture-private'); });
  await send({ type: 'analyzeReview', token: token + 1 });
  assert.equal(mock.mock.callCount(), 0);
  await send({ type: 'analyzeReview', token });
  assert.match(preview().note, /未完成/);
  assert.doesNotMatch(JSON.stringify(preview()), /fixture-private/);
  assert.equal(preview().markdown, markdown);
  ctx.training.review.dialogs = { showSaveDialog: async () => vscode.Uri.file(file) };
  await send({ type: 'saveReview', token, markdown: '覆盖', file: ctx.store.progressFile });
  assert.equal(fs.readFileSync(file, 'utf8'), markdown);
  assert.deepEqual(fs.readFileSync(ctx.store.progressFile), original);
});

for (const stop of ['切题再切回', '切库', '关闭', '重选历史', '取消']) {
  test('复盘 · ' + stop + '会终止 AI，迟到的建议不会写回', async t => {
    const { ctx, panel, send, preview, open, p } = await contestReportWindow(t);
    const { taskSignal } = require('../src/application/tasks');
    const entered = gate(), release = gate();
    let signal;
    t.mock.method(engine.llm, 'llmChat', async () => {
      signal = taskSignal();
      entered.open();
      await release.wait;
      return { text: JSON.stringify({ items: [{ problem: 'A', choice: 'pace' }], plan: 'timed' }) };
    });
    await open();
    const { token } = preview();
    const action = send({ type: 'analyzeReview', token });
    await entered.wait;
    assert.equal(preview().busy, 'ai');
    if (stop === '切题再切回') {
      ctx.currentTarget = { key: 'changed', problem: p };
      ctx.currentTarget = null;
    } else if (stop === '切库') await ctx.handleConfigurationChanged({ affectsConfiguration: key => key === 'att.storage.path' });
    else if (stop === '关闭') panel.dispose();
    else if (stop === '重选历史') await open();
    else await send({ type: 'cancelReview', token });
    const before = panel.posted.length;
    release.open();
    await action;
    assert.ok(signal.aborted);
    assert.equal(panel.posted.length, before);
    assert.doesNotMatch(preview()?.markdown || '', /后续计划/);
    if (stop === '取消') assert.match(preview().note, /已取消/);
  });
}

test('复盘 · 保存对话框打开期间切题或另一窗口淘汰记录不再写入', async t => {
  const { ctx, send, preview, open, p } = await contestReportWindow(t);
  const file = path.join(ctx.storageRoot, '不应写入.md');
  for (const switchTarget of [true, false]) {
    await open();
    ctx.training.review.dialogs = {
      async showSaveDialog() {
        if (switchTarget) ctx.currentTarget = { key: 'switched', problem: p };
        else {
          const other = new Store({ root: ctx.storageRoot });
          other.saveProgress({ ...other.loadProgress(), contests: [] });
        }
        return vscode.Uri.file(file);
      },
    };
    await send({ type: 'saveReview', token: preview().token });
    assert.equal(fs.existsSync(file), false);
    assert.equal(preview(), null);
  }
});

test('命令和页面可发起模拟赛、更新统计、运行诊断并提前结束，关闭窗口释放计时器', async t => {
  const { ctx, registered } = registeredWindow(t);
  vscode.ViewColumn = { Active: 1 };
  t.after(() => { delete vscode.ViewColumn; });
  const { problem } = ctx.store.upsertProblem({ title: 'fixture' });
  t.mock.method(vscode.window, 'showQuickPick', async items => items.slice(0, 1));
  t.mock.method(vscode.window, 'showWarningMessage', async () => '结束比赛');
  t.mock.method(require('../src/core/judge'), 'runTests', async () => ({ verdict: 'AC' }));
  await registered.get('att.contest')();
  const panel = ctx.training.panel;
  panel.reveal = () => {};
  const send = panel.events.get('message');
  await send({ type: 'ready' });
  await send({ type: 'start', name: '赛', minutes: 5 });
  const contest = panel.posted.at(-1).state.contests[0];
  assert.equal(contest.problems[0].id, problem.id);
  assert.ok(ctx.training.timer);
  assert.match(ctx.training.bar.text, /^\$\(watch\) 00:0[45]:\d\d$/);
  ctx.store.recordRun({ problemId: problem.id, verdict: 'AC' });
  const result = await registered.get('att.getActivityHeatmap')();
  assert.equal(result.totals.runs, 1);
  assert.equal(result.totals.solved, 1);
  assert.doesNotMatch(JSON.stringify(result), /fixture/);
  await registered.get('att.diagnose')();
  assert.equal(panel.posted.at(-1).type, 'report');
  panel.dispose();
  assert.ok(ctx.training.timer);
  await registered.get('att.training')();
  const next = ctx.training.panel;
  await next.events.get('message')({ type: 'ready' });
  await next.events.get('message')({ type: 'finish', id: contest.id });
  assert.equal(next.posted.at(-1).state.contests[0].problems[0].attempts, 1);
  assert.equal(ctx.training.timer, null);
  ctx.dispose();
  assert.equal(ctx.training.panel, null);
});

test('CPH 侧栏按当前来源入库，过期消息和未保存修改不入库，原样例和源码保持不变', async t => {
  const ctx = makeContext(t);
  const file = path.join(ctx.storageRoot, 'foo.py');
  fs.writeFileSync(file, 'print(11)');
  const cache = workspace.cphCachePathFor(file);
  writeJson(cache, { name: 'CPH-test', srcPath: file, tests: [{ input: '', output: '11' }] });
  const before = fs.readFileSync(cache);
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(file));
  const key = ctx.currentTarget.key;
  await ctx.handleTestsViewMessage({ type: 'importCph', key: 'other' });
  ctx._failedTestSaves.set(key, 1);
  await ctx.handleTestsViewMessage({ type: 'importCph', key });
  assert.equal(ctx.store.problems().length, 2);
  ctx._failedTestSaves.clear();
  await ctx.handleTestsViewMessage({ type: 'importCph', key });
  assert.equal(ctx.store.problems().length, 3);
  assert.equal(ctx.store.problems().find(p => p.title === 'CPH-test').tests[0].output, '11');
  assert.deepEqual(fs.readFileSync(cache), before);
  assert.equal(fs.readFileSync(file, 'utf8'), 'print(11)');
});

test('真实窗口组装：清单命令 → QOJ 离线题面 → 侧栏保存 → 判题与提交回执 → 独立实例读回', async t => {
  const { ctx, registered } = registeredWindow(t);
  const root = ctx.storageRoot;
  for (const view of [ctx.treeProvider, ctx.settingsPanel, ctx.testsView, ctx.panel, ctx.kouhuPanel]) {
    assert.notEqual(view.ctx, ctx);
    assert.equal(view.ctx.ext, undefined);
    assert.equal(view.ctx.store?.updateProblem, undefined);
    assert.equal(view.ctx.tasks, undefined);
  }
  settings.set('crawl.translate', false);
  settings.set('crawl.openAfterCrawl', false);
  settings.set('submit.pollIntervalSec', 0.001);
  const input = t.mock.method(vscode.window, 'showInputBox', async () => 'qoj:9');
  ctx.cookieForOj = async () => 'fixture';
  const { crawler, submission } = require('../src/platforms').getPlatform('qoj');
  const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'qoj_9_stmt.html'), 'utf8');
  const requestImpl = async () => ({ status: 200, data: fixture });
  t.mock.method(engine.ojCrawlers, 'crawlQojSingle', (id, options) => crawler.crawlQojSingle(id, { ...options, requestImpl }));
  await registered.get('att.crawl')();
  const problem = ctx.store.findBySourceUrl('https://qoj.ac/problem/9');
  assert.ok(problem?.title);
  assert.ok(ctx.treeProvider.getChildren().length);
  const { sourcePath } = workspace.scaffoldWorkdir(ctx.store.workDirFor(problem), problem, { language: 'python', templateText: 'print(42)' });
  const uri = vscode.Uri.file(sourcePath);
  ctx.ensureTargetFor(uri);
  const sidebar = fakePanel();
  ctx.testsView.resolveWebviewView(sidebar);
  const receive = sidebar.events.get('message');
  await receive({ type: 'ready' });
  const { key, revision, oj, autoSubmit } = sidebar.posted.at(-1).state;
  assert.equal(oj, 'qoj');
  assert.equal(autoSubmit, true);
  const tests = [{ input: '2', output: '42' }];
  await receive({ type: 'save', key, tests, seq: 1, revision });
  assert.ok(sidebar.posted.some(msg => msg.type === 'saved' && msg.ok));
  const run = t.mock.method(require('../src/core/judge'), 'runTests', async () =>
    ({ verdict: 'WA', total: 1, passed: 0, cases: [] }));
  await registered.get('att.runSamples')(uri);
  assert.equal(run.mock.calls[0].arguments[0].tests[0].input, '2');
  assert.equal(ctx.lastResult.verdict, 'WA');
  const send = t.mock.method(submission, 'submit', async () => ({ id: '123' }));
  const poll = t.mock.method(submission, 'poll', async () => ({ done: true, verdict: 'AC' }));
  await receive({ type: 'submit', key, method: 'auto' });
  assert.equal(send.mock.callCount(), 1);
  assert.equal(poll.mock.calls[0].arguments[0].id, '123');
  assert.ok(sidebar.posted.some(msg => msg.state?.submission?.verdict === 'AC'));
  assert.equal(new Store({ root }).isSolved(problem.id), true);
  const ai = t.mock.method(ctx, 'runAi', async () => {});
  const changeFile = async result => {
    ctx.currentTarget = null;
    ctx.ensureTargetFor(uri);
    return result;
  };
  const hintPicker = t.mock.method(vscode.window, 'showQuickPick', () => changeFile({ level: 1 }));
  input.mock.mockImplementation(() => changeFile('旧问题'));
  for (const name of ['hint', 'debug', 'ask']) await registered.get('att.ai.' + name)();
  assert.equal(ai.mock.callCount(), 0);
  hintPicker.mock.mockImplementation(async () => ({ level: 2 }));
  await registered.get('att.ai.hint')();
  assert.deepEqual(ai.mock.calls[0].arguments, ['hint', { level: 2 }]);
  const config = require('../src/config');
  t.mock.method(config, 'getLLMConfig', async () => ({ provider: 'custom', model: 'fixture' }));
  const testModel = t.mock.method(engine.llm, 'llmTest', async () => ({ latency: 1, text: 'OK' }));
  await registered.get('att.ai.test')();
  assert.equal(testModel.mock.callCount(), 1);
  ctx.dispose();
  assert.equal(sidebar.events.size, 0);
  assert.equal(ctx.tasks.running.size, 0);
});

test('控制器获得各自的窗口接口，不能越过写入入口，窗口之间互不共享', t => {
  const ports = require('../src/controller-ports');
  const a = makeContext(t);
  const b = makeContext(t);
  for (const [name, factory] of Object.entries(ports)) {
    const port = factory(a);
    assert.ok(Object.isFrozen(port), name);
    assert.equal(port, factory(a), name);
    assert.notEqual(port, factory(b), name);
    assert.equal(port.ext, undefined, name);
    assert.equal(port.dispose, undefined, name);
    assert.equal(port.store?.repository, undefined, name);
    if (name !== 'lifecycle') {
      assert.equal(port.tasks?.dispose, undefined, name);
      assert.equal(port.panel?.dispose, undefined, name);
    }
    for (const write of ['transaction', 'updateProblem', 'createFolder', 'saveProblems', 'saveFolders']) {
      assert.equal(port.store?.[write], undefined, name + '.' + write);
    }
    const source = ({
      commands: '../src/commands.js', library: '../src/library-controller.js', lifecycle: '../src/application/lifecycle.js',
    })[name] || '../src/controllers/' + name + '.js';
    const code = fs.readFileSync(path.join(__dirname, source), 'utf8');
    for (const [,key,child] of code.matchAll(/\bctx\.(\w+)(?:\??\.(\w+))?/g)) {
      assert.ok(Object.hasOwn(port, key), name + '.' + key);
      if (child && Object.getOwnPropertyDescriptor(port, key).value && Object.isFrozen(port[key])) {
        assert.ok(Object.hasOwn(port[key], child), name + '.' + key + '.' + child);
      }
    }
  }
  for (const factory of [ports.ai, ports.submit, ports.judgeActions, ports.messages, ports.companion, ports.testCases]) {
    assert.equal(factory(a).store, undefined);
  }
  assert.throws(() => { ports.submit(a).currentTarget = null; }, TypeError);
  const judge = ports.judgeActions(a);
  judge._runBusy = true;
  assert.equal(ports.submit(a)._runBusy, true);
  assert.ok(!ports.submit(b)._runBusy);
  assert.equal(ports.crawl(a).store.upsertProblems, undefined);
  assert.equal(ports.problems(a).store.recordOpened, undefined);
  assert.equal(ports.accounts(a).ojLogin.verifyLogin, undefined);
  assert.equal(ports.ai(a).llm.llmTest, undefined);
  assert.equal(ports.crawl(a).translator.translateProblemFree, undefined);
  assert.equal(ports.companion(a).companion.server, undefined);
  assert.equal(ports.companion(a).companion.pendingSubmit, undefined);
  assert.ok(Object.isFrozen(ports.login(a).ojLogin));
  assert.ok(Object.isFrozen(ports.submit(a).ojSubmit));
  for (const factory of Object.values(ports)) {
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(factory(a)))) {
      if (!Object.hasOwn(engine, name) || !Object.hasOwn(descriptor, 'value')) continue;
      for (const key of Object.keys(descriptor.value)) assert.equal(typeof engine[name][key], 'function', name + '.' + key);
    }
  }
  const read = t.mock.method(a, 'readSource', () => 'mock');
  assert.equal(judge.readSource('fixture'), 'mock');
  assert.equal(read.mock.callCount(), 1);
});

test('诊断异步打开文档期间释放窗口，不再落成绩或刷新界面', async t => {
  const ctx = makeContext(t);
  t.mock.method(require('../src/core/judge'), 'runTests', async () =>
    ({ verdict: 'CE', total: 1, passed: 0, cases: [], compileError: 'fixture' }));
  ctx.applyDiagnostics = async () => {
    ctx._disposed = true;
    ctx.tasks.dispose();
    ctx.testsView.update = () => assert.fail('释放后不应推送');
  };
  await ctx.runTests();
  assert.equal(new Store({ root: ctx.storageRoot }).loadProgress().runs.length, 0);
});

test('本地评测与已发提交结束时不能把已换来源的题目标为已解决', async t => {
  const ctx = makeContext(t);
  const other = new Store({ root: ctx.storageRoot });
  const replace = id => other.updateProblem(id, { source_url: 'https://qoj.ac/problem/' + id });
  t.mock.method(require('../src/core/judge'), 'runTests', async () => {
    replace(1);
    return { verdict: 'AC', total: 1, passed: 1, cases: [] };
  });
  ctx.applyDiagnostics = async () => {};
  await ctx.runTests();
  ctx.currentTarget = ctx.target(2);
  ctx.cookieForOj = async () => 'fixture';
  t.mock.method(engine.ojSubmit, 'submitAndPoll', async () => {
    replace(2);
    return { id: '123', done: true, verdict: 'AC' };
  });
  await ctx.submitAuto();
  other.invalidate();
  assert.deepEqual(other.loadProgress().runs, []);
});

test('手动新建题单并保存时，第二份索引失败不能留下空题单', async t => {
  const ctx = makeContext(t);
  t.mock.method(vscode.window, 'showQuickPick', async () => ({ action: 'new' }));
  t.mock.method(vscode.window, 'showInputBox', async () => '训练');
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === ctx.store.userFile) throw new Error('fixture manual');
    return rename(from, to);
  });
  await ctx.saveProblemToList(1);
  assert.match(messages.at(-1), /fixture manual/);
  assert.equal(new Store({ root: ctx.storageRoot }).findListByName('训练'), null);
  assert.equal(ctx.store.findListByName('训练'), null);
});

test('手动归档和移除在确认期间换来源时不能更改同编号的新题', async t => {
  const ctx = makeContext(t);
  const other = new Store({ root: ctx.storageRoot });
  t.mock.method(vscode.window, 'showQuickPick', async () => {
    other.updateProblem(1, { source_url: 'https://qoj.ac/problem/91' });
    return { action: 'new' };
  });
  t.mock.method(vscode.window, 'showInputBox', async () => '旧题单');
  await ctx.saveProblemToList(1);
  t.mock.method(vscode.window, 'showWarningMessage', async () => {
    other.updateProblem(2, { source_url: 'https://qoj.ac/problem/92' });
    return '移除';
  });
  await ctx.deleteProblem(2);
  other.invalidate();
  assert.ok(other.getProblem(2));
  assert.equal(other.findListByName('旧题单'), null);
  assert.equal(other.getProblem(1).collections?.length || 0, 0);
});

test('同路径换来源并已刷新后，旧页面保存、运行和提交消息仍归原题', async t => {
  const ctx = makeContext(t);
  const { key, revision } = ctx.buildTestsViewState();
  const { workDir, testsPath } = ctx.currentTarget;
  const file = path.join(workDir, 'problem.json');
  const bytes = fs.readFileSync(testsPath);
  writeJson(file, { ...readJson(file), source_url: 'https://qoj.ac/problem/89' });
  ctx.refreshActiveFile();
  const run = t.mock.method(ctx, 'runTests', async () => {});
  const submit = t.mock.method(ctx, 'submitAuto', async () => {});
  await ctx.handleTestsViewMessage({ type: 'save', key, revision, tests: [{ input: '旧草稿' }], seq: 1 });
  await ctx.handleTestsViewMessage({ type: 'run', key });
  await ctx.handleWebviewMessage({ type: 'submit', key, method: 'auto' });
  assert.deepEqual([run.mock.callCount(), submit.mock.callCount()], [0, 0]);
  assert.deepEqual(fs.readFileSync(testsPath), bytes);
  assert.equal(ctx._failedTestSaves.has(ctx.currentTarget.key), false);
});

test('提交读源码时原路径已被新题接管，不能继续投递到原站', async t => {
  const ctx = makeContext(t);
  const file = path.join(ctx.currentTarget.workDir, 'problem.json');
  ctx.cookieForOj = async () => 'fixture';
  ctx.readSource = async () => {
    writeJson(file, { ...readJson(file), source_url: 'https://qoj.ac/problem/8' });
    return 'print(42)';
  };
  const send = t.mock.method(engine.ojSubmit, 'submitAndPoll', async () => null);
  await ctx.submitAuto();
  assert.equal(send.mock.callCount(), 0);
});

test('独立文件在保存前更换同名 JSON 的来源且样例相同，不生成旧题的覆盖', t => {
  const ctx = makeContext(t);
  const source = path.join(ctx.storageRoot, 'sample.py');
  const file = path.join(ctx.storageRoot, 'sample.json');
  fs.writeFileSync(source, 'print(42)');
  const record = id => ({ name: '题目', url: 'https://qoj.ac/problem/' + id, tests: [{ input: '1', output: '42' }] });
  writeJson(file, record(1));
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(source));
  writeJson(file, record(2));
  assert.throws(() => ctx.saveTargetTests([{ input: 'old' }]), /来源|变化/);
  assert.equal(fs.existsSync(ctx.currentTarget.testsPath), false);
});

test('跨窗口手动归档、移出与清空只改用户确认的题单', async t => {
  const ctx = makeContext(t);
  const other = new Store({ root: ctx.storageRoot });
  const pick = t.mock.method(vscode.window, 'showQuickPick', async () => ({ action: 'new' }));
  t.mock.method(vscode.window, 'showInputBox', async () => '训练');
  await ctx.saveProblemToList(1);
  const key = other.findListByName('训练').key;
  assert.deepEqual(other.getProblem(1).collections, [key]);
  pick.mock.mockImplementation(async () => ({ action: 'remove', listKey: key }));
  await ctx.saveProblemToList(1);
  assert.equal(ctx.store.getProblem(1).collections?.length || 0, 0);
  pick.mock.mockImplementation(async () => ({ action: 'add', listKey: key }));
  await ctx.saveProblemToList(1);
  pick.mock.mockImplementation(async () => {
    other.addProblemToCollection(1, other.createList('另一个窗口').key);
    return { action: 'clear' };
  });
  await ctx.saveProblemToList(1);
  assert.deepEqual(ctx.store.getProblem(1).collections, [other.findListByName('另一个窗口').key]);
});

test('旧版按路径恢复的侧栏草稿保持待确认，禁止直接运行磁盘样例', async t => {
  const ctx = makeContext(t);
  ctx.testsView.refresh = () => {};
  const key = 'work:' + ctx.currentTarget.filePath;
  await ctx.handleTestsViewMessage({ type: 'ready', drafts: [{ key, seq: 2 }] });
  assert.equal(ctx.buildTestsViewState().legacyKey, key);
  assert.equal(ctx._failedTestSaves.get(ctx.currentTarget.key), 2);
});

test('树节点提示和分组使用同一份题单索引，改名后使用新索引', t => {
  const ctx = makeContext(t);
  ctx.problemViewConfig = () => ({ groupBy: 'list' });
  const tree = Object.assign(Object.create(ProblemTreeProvider.prototype), { ctx });
  vscode.MarkdownString = class {
    value = '';
    appendText(text) { this.value += text; }
    appendMarkdown(text) { this.value += text; }
  };
  t.after(() => { delete vscode.MarkdownString; });
  let scans = 0;
  const entries = name => {
    const lists = [{ key: 'mine', name }];
    lists[Symbol.iterator] = function () { scans++; return Array.prototype.values.call(this); };
    return lists;
  };
  const problem = { ...ctx.store.getProblem(1), collections: ['mine'] };
  let lists = entries('原名');
  t.mock.method(ctx.store, 'lists', () => lists);
  tree.getChildren();
  for (let i = 0; i < 50; i++) assert.match(tree.tooltipFor(problem, false).value, /原名/);
  assert.equal(scans, 1);
  lists = entries('新名');
  assert.match(tree.tooltipFor(problem, false).value, /新名/);
  assert.equal(scans, 2);
});

test('拖动站点文件夹失败后，根和子目录的原站点及源码都保留', async t => {
  const ctx = makeContext(t);
  const source = ctx.store.createFolder('源', '', 'qoj');
  const child = ctx.store.createFolder('子', source.id);
  const destination = ctx.store.createFolder('目标');
  const dir = ctx.store.folderDiskDir(child.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'main.py'), '42');
  ctx.movePathOnDisk = async () => { throw new Error('fixture move'); };
  await ctx.moveFoldersTo([source.id], destination.id);
  const other = new Store({ root: ctx.storageRoot });
  assert.equal(other.folderScope(source.id), 'qoj');
  assert.equal(other.folderScope(child.id), 'qoj');
  assert.equal(fs.readFileSync(path.join(other.folderDiskDir(child.id), 'main.py'), 'utf8'), '42');
});

test('删除文件夹的确认期间新建子目录或移入新题时需重新确认', async t => {
  const ctx = makeContext(t);
  const folder = ctx.store.createFolder('原目录');
  const other = new Store({ root: ctx.storageRoot });
  t.mock.method(vscode.window, 'showWarningMessage', async () => {
    other.createFolder('新建', folder.id);
    other.updateProblem(1, { folderId: folder.id });
    return '删除';
  }, { times: 1 });
  await ctx.deleteFolder(folder.id);
  other.invalidate();
  assert.equal(other.folders().length, 2);
  assert.equal(other.getProblem(1).folderId, folder.id);
});

test('取消重命名按网址推导的比赛不会提前生成题单，确认后一次入库', async t => {
  const ctx = makeContext(t);
  const group = { kind: 'group', mode: 'origin', site: 'qoj', group: '比赛', contestKey: 'qoj:75' };
  const input = t.mock.method(vscode.window, 'showInputBox', async () => undefined);
  await ctx.renameList(group);
  assert.equal(ctx.store.getList(group.contestKey), null);
  input.mock.mockImplementation(async () => '自定义名称');
  await ctx.renameList(group);
  assert.equal(new Store({ root: ctx.storageRoot }).getList(group.contestKey).name, '自定义名称');
});

test('题单改名期间另一窗口占用目标名称，两个题单不能变为同名', async t => {
  const ctx = makeContext(t);
  const list = ctx.store.createList('原名');
  const other = new Store({ root: ctx.storageRoot });
  t.mock.method(vscode.window, 'showInputBox', async () => {
    other.createList('已占用');
    return '已占用';
  });
  await ctx.renameList(list.key);
  other.invalidate();
  assert.equal(other.getList(list.key).name, '原名');
  assert.equal(other.lists().length, 2);
});

test('目录移动后索引失败可回迁，随后正常拖动、改名与删除保留源码', async t => {
  const ctx = makeContext(t);
  const folder = ctx.store.createFolder('原目录', '', 'qoj');
  const parent = ctx.store.createFolder('顶层');
  const before = ctx.store.folderDiskDir(folder.id);
  fs.mkdirSync(before, { recursive: true });
  fs.writeFileSync(path.join(before, 'main.cpp'), 'fixture');
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === ctx.store.foldersFile) throw new Error('fixture folders');
    return rename(from, to);
  });
  await ctx.moveFoldersTo([folder.id], parent.id);
  assert.equal(ctx.store.folderDiskDir(folder.id), before);
  assert.ok(fs.existsSync(path.join(before, 'main.cpp')));
  assert.equal(fault.mock.calls.filter(call => call.arguments[1] === before).length, 1);
  fault.mock.restore();
  await ctx.moveFoldersTo([folder.id], parent.id);
  assert.equal(ctx.store.getFolder(folder.id).parentId, parent.id);
  t.mock.method(vscode.window, 'showInputBox', async () => '新名');
  await ctx.renameFolder(folder.id);
  const after = ctx.store.folderDiskDir(folder.id);
  assert.equal(after, path.join(ctx.store.folderDiskDir(parent.id), '新名'));
  t.mock.method(vscode.window, 'showWarningMessage', async () => '删除');
  await ctx.deleteFolder(parent.id);
  assert.equal(ctx.store.getFolder(folder.id), null);
  assert.equal(fs.readFileSync(path.join(after, 'main.cpp'), 'utf8'), 'fixture');
});

test('改名等待编辑器时不预写标题，另一窗口替换原题后回迁且不刷新为新题', async t => {
  const ctx = makeContext(t);
  const other = new Store({ root: ctx.storageRoot });
  const source = ctx.target(1);
  const original = fs.readFileSync(path.join(source.workDir, 'problem.json'));
  t.mock.method(vscode.window, 'showInputBox', async () => 'Changed');
  let seen;
  ctx.movePathOnDisk = async (from, to) => {
    fs.renameSync(from, to);
    if (from !== source.workDir) return;
    seen = other.getProblem(1).title;
    other.updateProblem(1, { source_url: 'https://example.org/other' });
  };
  await ctx.renameProblem(1);
  assert.equal(seen, 'A1');
  assert.equal(other.getProblem(1).title, 'A1');
  assert.deepEqual(fs.readFileSync(path.join(source.workDir, 'problem.json')), original);
  assert.equal(fs.readFileSync(source.filePath, 'utf8'), 'print(42)');
});

test('选择移动目标期间刷新题库，同号异源题不随原选择移动', async t => {
  const ctx = makeContext(t);
  const target = ctx.store.createFolder('分类');
  const before = ctx.target(1).workDir;
  t.mock.method(vscode.window, 'showQuickPick', async () => {
    new Store({ root: ctx.storageRoot }).updateProblem(1, { source_url: 'https://example.org/replaced' });
    ctx.store.refreshIfChanged();
    return { action: 'move', folderId: target.id };
  });
  await ctx.moveProblemToFolderInteractive(1);
  assert.equal(ctx.store.getProblem(1).folderId, undefined);
  assert.equal(ctx.store.findWorkDir(1), before);
});

test('创建目录失败时不留文件夹索引，窗口关闭后不再执行新建', async t => {
  const ctx = makeContext(t);
  t.mock.method(vscode.window, 'showInputBox', async () => 'cannot-create');
  const mkdir = fs.mkdirSync;
  t.mock.method(fs, 'mkdirSync', (dir, ...args) => {
    if (path.basename(dir) === 'cannot-create') throw new Error('fixture');
    return mkdir(dir, ...args);
  });
  assert.equal(await ctx.createFolderInteractive(''), null);
  assert.deepEqual(new Store({ root: ctx.storageRoot }).folders(), []);
  ctx._disposed = true;
  assert.equal(await ctx.createFolderInteractive(''), null);
  assert.deepEqual(ctx.store.folders(), []);
});

test('迁移命令经过真实窗口，关闭窗口后返回的选择不能触发复制', async t => {
  const { ctx, registered } = registeredWindow(t);
  const old = makeContext(t);
  t.mock.method(vscode.window, 'showOpenDialog', async () => {
    ctx.dispose();
    return [vscode.Uri.file(old.storageRoot)];
  });
  await registered.get('att.migrateLibrary')();
  assert.deepEqual(fs.readdirSync(ctx.storageRoot), []);
});

test('迁移命令可从临时旧库导入，同一来源重试、删除报告后恢复都不重复累计进度', async t => {
  const { ctx, registered } = registeredWindow(t);
  const old = makeContext(t);
  old.store.recordRun({ problemId: 1, verdict: 'AC' });
  t.mock.method(vscode.window, 'showOpenDialog', async () => [vscode.Uri.file(old.storageRoot)]);
  const run = registered.get('att.migrateLibrary');
  await run();
  await run();
  const report = require('../src/core/library').migrationReport(ctx.storageRoot, fs.realpathSync(old.storageRoot));
  fs.unlinkSync(report);
  await run();
  assert.ok(fs.existsSync(report));
  assert.equal(ctx.store.problems().length, 2);
  assert.equal(ctx.store.loadProgress().runs.length, 1);
  assert.equal(fs.readFileSync(path.join(ctx.store.findWorkDir(1), 'main.py'), 'utf8'), 'print(42)');
  assert.ok(fs.existsSync(old.target(1).filePath));
});

function calibrationWindow(t) {
  const { ctx, registered } = registeredWindow(t);
  const { recordRun } = require('../src/core/progress');
  let p = ctx.store.loadProgress();
  for (const at of [new Date(2024, 0, 1), new Date(2024, 0, 2)]) {
    p = recordRun(p, { problemId: 7, verdict: 'AC' }, at).progress;
  }
  p.activity['2024-01-02'].solved = 1;
  ctx.store.saveProgress(p);
  const getConfig = vscode.workspace.getConfiguration;
  t.mock.method(vscode.workspace, 'getConfiguration', () => ({
    ...getConfig(), inspect: () => ({ globalValue: settings.get('storage.path') ?? ctx.storageRoot }),
  }));
  const steps = [];
  t.mock.method(vscode.window, 'showQuickPick', async (rows, options) => {
    const step = steps.shift();
    assert.ok(step !== undefined, options.title);
    return typeof step === 'function' ? step(rows, options) : rows[step];
  });
  const execute = async (...actions) => {
    steps.push(...actions);
    await registered.get('att.calibrateTraining')({ confirm: true });
    assert.deepEqual(steps, []);
  };
  return { ctx, registered, execute };
}

test('校准命令只读预览、取消、确认、二次预览、备份选择与恢复刷新已打开的训练中心', async t => {
  const { ctx, registered, execute } = calibrationWindow(t);
  const content = () => fs.readFileSync(ctx.store.progressFile);
  const original = content();
  vscode.ViewColumn = { Active: 1 };
  t.after(() => { delete vscode.ViewColumn; });
  await registered.get('att.training')();
  const panel = ctx.training.panel;
  await panel.events.get('message')({ type: 'ready' });
  await panel.events.get('message')({ type: 'refresh', year: 2024 });
  const calendar = () => panel.posted.at(-1).state.calendar;
  assert.equal(calendar().totals.solved, 2);
  await execute(1);
  assert.match(messages.at(-1), /还没有训练统计备份/);
  await execute(0, (rows, options) => {
    assert.ok(options.title.includes(ctx.storageRoot));
    for (const period of ['2024', '2024-01', '2024-01-02']) {
      assert.ok(rows.some(row => row.label.startsWith(period + ' ') && row.detail.includes('#7')));
    }
    assert.match(rows[1].description, /证实重复/);
    return rows[1];
  }, -1);
  await execute(0, 0, 0);
  assert.deepEqual(content(), original);
  assert.equal(fs.existsSync(path.join(ctx.storageRoot, 'backups')), false);
  await execute(0, 0, 1);
  assert.match(messages.at(-1), /从备份恢复/);
  assert.equal(calendar().totals.solved, 1);
  assert.deepEqual(calendar(), await registered.get('att.getActivityHeatmap')(2024));
  const corrected = content();
  await execute(0, rows => {
    assert.match(rows[0].label, /没有可更改/);
    return rows[0];
  });
  await execute(1, 0, 0, 0);
  assert.deepEqual(content(), corrected);
  await execute(1, 0, rows => {
    assert.match(rows[1].label, /0 → 1/);
    return rows[0];
  }, 1);
  assert.deepEqual(content(), original);
  assert.equal(calendar().totals.solved, 2);
});

for (const reason of ['切题', '切库', '关闭窗口', '取消进度', '并发更新']) {
  test('校准命令在确认时遇到' + reason + '拒绝过期写回', async t => {
    const { ctx, execute } = calibrationWindow(t);
    const file = ctx.store.progressFile;
    let expected = fs.readFileSync(file);
    await execute(0, 0, rows => {
      if (reason === '切题') ctx.tasks.changeTarget();
      if (reason === '切库') settings.set('storage.path', path.join(ctx.storageRoot, 'other'));
      if (reason === '关闭窗口') ctx.dispose();
      if (reason === '取消进度') t.mock.method(vscode.window, 'withProgress', (_, cb) => cb({}, { isCancellationRequested: true }));
      if (reason === '并发更新') {
        new Store({ root: ctx.storageRoot }).recordRun({ problemId: 8, verdict: 'AC' });
        expected = fs.readFileSync(file);
      }
      return rows[1];
    });
    assert.equal(fs.existsSync(path.join(ctx.storageRoot, 'backups')), false);
    assert.deepEqual(fs.readFileSync(file), expected);
    if (['切题', '切库', '并发更新'].includes(reason)) assert.match(messages.at(-1), /重新预览/);
  });
}

test('迁移命令合并同题后，热力图命令与训练中心逐日、逐月和全年统计一致', async t => {
  const { ctx, registered } = registeredWindow(t);
  const old = makeContext(t);
  const { recordRun } = require('../src/core/progress');
  const first = new Date(2024, 0, 31, 23, 59);
  const later = new Date(2024, 1, 1, 0, 1);
  ctx.store.upsertProblem({ id: 7, title: '目标题', source_url: old.store.getProblem(1).source_url });
  for (const [store, problemId, at] of [[old.store, 1, first], [ctx.store, 7, later]]) {
    store.saveProgress(recordRun(store.loadProgress(), { problemId, verdict: 'AC' }, at).progress);
  }
  t.mock.method(vscode.window, 'showOpenDialog', async () => [vscode.Uri.file(old.storageRoot)]);
  await registered.get('att.migrateLibrary')();
  vscode.ViewColumn = { Active: 1 };
  t.after(() => { delete vscode.ViewColumn; });
  await registered.get('att.training')();
  const panel = ctx.training.panel;
  const send = panel.events.get('message');
  await send({ type: 'ready' });
  await send({ type: 'refresh', year: 2024 });
  const state = panel.posted.at(-1).state;
  const calendar = await registered.get('att.getActivityHeatmap')(2024);
  assert.deepEqual(state.calendar, calendar);
  assert.deepEqual(calendar.totals, { runs: 2, solved: 1, activeDays: 2 });
  assert.deepEqual(calendar.months.slice(0, 2).map(m => m.solved), [1, 0]);
  assert.deepEqual(calendar.days.filter(d => d.runs).map(d => [d.date, d.solved]), [
    ['2024-01-31', 1], ['2024-02-01', 0],
  ]);
  assert.deepEqual(state.recent.map(r => r.id), [7, 7]);
  assert.equal(state.summary.solved, 1);
});

test('拖动题目后同一编号换了来源，落下时不移动新题，正常拖动仍刷新快照', async t => {
  const { ctx } = registeredWindow(t);
  const problem = ctx.store.upsertProblem({ title: 'Drag', source_url: 'https://example.org/before' }).problem;
  const folder = ctx.store.createFolder('放入');
  const target = { kind: 'group', mode: 'folder', folderId: folder.id };
  const transfer = new Map();
  vscode.DataTransferItem = class { constructor(value) { this.value = value; } };
  t.after(() => { delete vscode.DataTransferItem; });
  const drag = item => ctx.treeProvider.handleDrag([{ kind: 'problem', problem: item }], transfer);
  drag(problem);
  assert.ok(![...transfer.values()][0].value.includes(problem.source_url));
  const latest = ctx.store.updateProblem(problem.id, { source_url: 'https://example.org/after' });
  const before = ctx.store.workDirFor(latest);
  workspace.scaffoldWorkdir(before, latest, { language: 'python', templateText: 'print(42)' });
  await ctx.treeProvider.handleDrop(target, transfer);
  assert.equal(ctx.store.getProblem(problem.id).folderId, undefined);
  drag(latest);
  await ctx.treeProvider.handleDrop(target, transfer);
  const moved = ctx.store.findWorkDir(problem.id);
  assert.notEqual(moved, before);
  assert.equal(workspace.readWorkdir(moved).problem.folderId, folder.id);
  assert.equal(fs.readFileSync(path.join(moved, 'main.py'), 'utf8'), 'print(42)');
});

test('全测等待诊断时用例被编辑，旧成绩不能写入当前进度', async t => {
  const ctx = makeContext(t);
  t.mock.method(require('../src/core/judge'), 'runTests', async () =>
    ({ verdict: 'AC', total: 1, passed: 1, cases: [] }));
  ctx.applyDiagnostics = async () => ctx.saveTargetTests([{ input: 'new', output: '43' }]);
  await ctx.runTests();
  assert.equal(ctx.store.loadProgress().runs.length, 0);
  assert.equal(ctx.lastResult, null);
  assert.equal(ctx._runBusy, false);
});

test('全测后台等待时另一窗口改了原题用例，切题后也不能记为已通过', async t => {
  const ctx = makeContext(t);
  const dir = ctx.target(1).workDir;
  t.mock.method(require('../src/core/judge'), 'runTests', async () => {
    ctx.currentTarget = ctx.target(2);
    workspace.saveWorkdirTests(dir, [{ input: 'new', output: '43' }]);
    return { verdict: 'AC', total: 1, passed: 1, cases: [] };
  });
  await ctx.runTests();
  assert.equal(ctx.store.loadProgress().runs.length, 0);
  assert.equal(ctx._runBusy, false);
});

test('att.runSamples 经真实 Python 运行，停用窗口等到进程和本次任务目录都消失', async t => {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  if (require('node:child_process').spawnSync(python, ['--version'], { stdio: 'ignore' }).status !== 0) {
    return t.skip('未安装 Python');
  }
  const { ctx, registered } = registeredWindow(t);
  const source = path.join(ctx.storageRoot, 'closing.py');
  const marker = path.join(ctx.storageRoot, 'started.json');
  fs.writeFileSync(source, [
    'import os, json, time, pathlib',
    'marker = pathlib.Path(input())',
    'tmp = marker.with_suffix(".tmp")',
    'tmp.write_text(json.dumps([os.getpid(),os.getcwd()]), encoding="utf8")',
    'tmp.replace(marker)',
    'time.sleep(30)',
  ].join('\n'));
  writeJson(workspace.cphCachePathFor(source), { tests: [{ input: marker, output: '' }] });
  const running = registered.get('att.runSamples')(vscode.Uri.file(source));
  for (let n = 0; n < 500 && !fs.existsSync(marker); n++) {
    await require('node:timers/promises').setTimeout(20);
  }
  assert.ok(fs.existsSync(marker), '真实程序应写出启动标记');
  const [pid, directory] = readJson(marker);
  assert.ok(fs.existsSync(directory));
  await ctx.dispose();
  assert.equal(fs.existsSync(path.dirname(directory)), false);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await running;
  assert.equal(ctx.lastResult, null);
  assert.equal(ctx.store.loadProgress().runs.length, 0);
});

test('一个页面释放失败也必须继续关闭其他页面、任务、题库监听和输出', t => {
  const { ctx } = registeredWindow(t);
  const closed = [];
  ctx.panel.dispose = () => { throw new Error('fixture dispose'); };
  ctx.testsView.dispose = () => closed.push('tests');
  ctx.output.dispose = () => closed.push('output');
  const warn = t.mock.method(console, 'warn', () => {});
  ctx.dispose();
  ctx.dispose();
  assert.deepEqual(closed, ['tests', 'output']);
  assert.ok(ctx.tasks.closed && ctx.library.closed);
  assert.equal(warn.mock.callCount(), 1);
});

test('单题改名仅变更标题，保留并发归档、手写用例和源码，提交失败时恢复目录', async t => {
  const ctx = makeContext(t);
  const original = ctx.target(1);
  ctx.saveTargetTests([{ input: 'custom', output: 'test' }]);
  const other = new Store({ root: ctx.storageRoot });
  t.mock.method(vscode.window, 'showInputBox', async () => 'New Title');
  const rename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === ctx.store.userFile) throw new Error('fixture');
    return rename(from, to);
  });
  await ctx.renameProblem(1);
  assert.equal(ctx.store.findWorkDir(1), original.workDir);
  fail.mock.restore();
  ctx.movePathOnDisk = async (from, to) => {
    fs.renameSync(from, to);
    other.updateProblem(1, { category: 'DP' });
  };
  await ctx.renameProblem(1);
  const latest = ctx.store.getProblem(1);
  assert.equal(latest.title, 'New Title');
  assert.equal(latest.category, 'DP');
  assert.equal(ctx.target(1).tests[0].input, 'custom');
  assert.equal(fs.readFileSync(ctx.target(1).filePath, 'utf8'), 'print(42)');
});

test('批量准备目录不算打开，用户打开时在同一把写锁内准备并登记进度', async t => {
  const ctx = makeContext(t);
  ctx.showSourceAndPanel = async () => {};
  ctx.syncActive = () => {};
  ctx.prepareProblem(1);
  assert.ok(!ctx.store.lastOpenedAt(1));
  const open = t.mock.method(fs, 'openSync');
  await ctx.openProblem(1);
  assert.ok(ctx.store.lastOpenedAt(1));
  assert.equal(open.mock.calls.filter(call => path.basename(String(call.arguments[0])) === '.write.lock').length, 1);
});

test('旧的题面补全在等待读取配置时被取代，不再启动过期的抓取', async t => {
  const ctx = makeContext(t);
  const crawler = t.mock.method(engine.codeforces, 'crawlCodeforcesSingle', async () => {
    return { title: 'fresh', description: 'fixture' };
  });
  let resume;
  ctx.cookieForOj = () => new Promise(resolve => { resume = resolve; });
  ctx.crawlTranslateOptions = async () => null;
  const first = ctx.enrichProblem(1);
  ctx.cookieForOj = async () => '';
  await ctx.enrichProblem(1);
  resume('');
  await first;
  assert.equal(crawler.mock.callCount(), 1);
  assert.equal(ctx.store.getProblem(1).title, 'fresh');
});

test('只跑一例时其他窗口在运行期间更新用例，结果不覆盖新用例', async t => {
  const ctx = makeContext(t);
  const dir = ctx.target(1).workDir;
  t.mock.method(require('../src/core/judge'), 'runTests', async () => {
    workspace.saveWorkdirTests(dir, [{ input: 'new', output: '43' }]);
    return { verdict: 'AC', total: 1, passed: 1, cases: [{ pass: true }] };
  });
  ctx.applyDiagnostics = async () => {};
  await ctx.runTests({ singleIndex: 0 });
  assert.equal(ctx.currentTarget.tests[0].input, 'new');
  assert.ok(!ctx.lastResult);
  assert.equal(ctx.store.loadProgress().runs.length, 0);
});

test('文件夹索引写入失败仅清理本次新建的空目录，原有空目录保留', async t => {
  const ctx = makeContext(t);
  const dir = path.join(ctx.store.workRoot, 'fixture-folder');
  t.mock.method(vscode.window, 'showInputBox', async () => 'fixture-folder');
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === ctx.store.foldersFile) throw new Error('fixture');
    return rename(from, to);
  });
  assert.equal(await ctx.createFolderInteractive(''), null);
  assert.ok(!fs.existsSync(dir));
  fs.mkdirSync(dir);
  assert.equal(await ctx.createFolderInteractive(''), null);
  assert.ok(fs.existsSync(dir));
  assert.deepEqual(ctx.store.folders(), []);
});

function gate() {
  let open;
  const wait = new Promise(resolve => { open = resolve; });
  return { wait, open };
}

for (const mode of ['输入', '期望', '增加再删除', '删除再恢复', '改回并重复保存', '保存失败', '恢复草稿',
  '诊断等待', '切回后编辑', '切走后原题保存', '单测', '已有首过', '切题', '切题再切回', '编辑其他题', '复刷']) {
  test('判题期间编辑保护 · ' + mode, async t => {
    const ctx = makeContext(t);
    ctx.testsView.refresh = () => {};
    ctx.diagnostics = { clear() {} };
    const { key, revision, tests } = ctx.buildTestsViewState();
    const original = structuredClone(tests);
    const { startContest } = require('../src/core/contest');
    if (['已有首过', '复刷'].includes(mode)) ctx.store.recordRun({ problemId: 1, verdict: 'AC' });
    ctx.store.saveProgress({
      ...ctx.store.loadProgress(),
      contests: startContest([], { ids: [1], minutes: 10 }, () => ({ title: 'A1' })),
    });
    const before = fs.readFileSync(ctx.store.progressFile);
    const start = gate(), finish = gate();
    const pause = () => { start.open(); return finish.wait; };
    const judge = t.mock.method(require('../src/core/judge'), 'runTests', async () => {
      if (mode !== '诊断等待') await pause();
      return { verdict: 'AC', total: 1, passed: 1, cases: [] };
    });
    const diagnose = t.mock.method(ctx, 'applyDiagnostics', async () => {
      if (mode === '诊断等待') await pause();
    });
    const op = ctx.runTests(mode === '单测' ? { singleIndex: 0 } : {});
    await start.wait;
    assert.equal(ctx._runBusy, true);
    if (mode.includes('切') || mode === '编辑其他题') ctx.currentTarget = ctx.target(2);
    if (mode.includes('切回')) ctx.currentTarget = ctx.target(1);
    const editing = () => ctx.handleTestsViewMessage({ type: 'editing', key });
    const save = (seq, next, previous) => ctx.handleTestsViewMessage({
      type: 'save', key, revision, seq, previous, tests: next,
    });
    if (mode === '恢复草稿') {
      await ctx.handleTestsViewMessage({ type: 'ready', drafts: [{ key, seq: 4 }] });
    } else if (mode === '增加再删除' || mode === '删除再恢复') {
      await save(1, mode === '增加再删除' ? [...original, { input: 'more', output: '' }] : []);
      await save(2, original, 1);
      assert.deepEqual(ctx.target(1).tests, original);
    } else if (mode === '编辑其他题') {
      await ctx.handleTestsViewMessage({ type: 'editing', key: ctx.currentTarget.key });
    } else if (!['切题', '切题再切回', '复刷'].includes(mode)) {
      await editing();
      if (mode === '保存失败') {
        t.mock.method(ctx, 'handleSaveTests', () => false);
        await save(1, original);
        assert.equal(ctx._failedTestSaves.get(key), 1);
      } else if (mode === '改回并重复保存' || mode === '切走后原题保存') {
        await save(1, original);
        await save(2, original, 1);
        assert.equal(ctx._failedTestSaves.has(key), false);
      }
    }
    finish.open();
    await op;
    assert.equal(ctx._runBusy, false);
    assert.equal(judge.mock.callCount(), 1);
    const progress = new Store({ root: ctx.storageRoot }).loadProgress();
    if (['切题', '切题再切回', '编辑其他题', '复刷'].includes(mode)) {
      assert.equal(progress.problems[1].attempts, mode === '复刷' ? 2 : 1);
      assert.equal(Object.values(progress.activity)[0].solved, 1);
      assert.ok(!progress.problems[2]?.solved);
      assert.equal(!!ctx.lastResult, mode === '复刷');
    } else {
      assert.deepEqual(fs.readFileSync(ctx.store.progressFile), before, '进度、首过与比赛均不变');
      assert.equal(ctx.buildTestsViewState().result, null);
      assert.equal(diagnose.mock.callCount(), mode === '诊断等待' ? 1 : 0);
      assert.equal(ctx.store.isSolved(1), mode === '已有首过');
      if (mode === '输入') {
        await ctx.runTests();
        assert.equal(judge.mock.callCount(), 1, '待保存时不能再次启动');
      }
    }
  });
}

test('判题期间编辑保护 · 打开诊断文档时编辑，旧诊断和进度均不能发布', async t => {
  const ctx = makeContext(t);
  const judge = require('../src/core/judge');
  const start = gate(), finish = gate();
  const diagnostic = t.mock.fn();
  ctx.diagnostics = { clear() {}, set: diagnostic };
  t.mock.method(judge, 'runTests', async () => ({
    verdict: 'CE', cases: [], compileError: 'solution.cpp:1:1: error: synthetic',
  }));
  t.mock.method(require('../src/core/diagnostics'), 'parseCompileDiagnostics', () => [{ line: 1, column: 1, message: 'old' }]);
  vscode.workspace.openTextDocument = async () => {
    start.open();
    await finish.wait;
    return { lineCount: 1, lineAt: () => ({ text: 'source' }) };
  };
  Object.assign(vscode, { Diagnostic: class {}, Range: class {}, DiagnosticSeverity: { Error: 1 } });
  t.after(() => {
    delete vscode.workspace.openTextDocument;
    for (const k of ['Diagnostic', 'Range', 'DiagnosticSeverity']) delete vscode[k];
  });
  const op = ctx.runTests();
  await start.wait;
  await ctx.handleTestsViewMessage({ type: 'editing', key: ctx.currentTarget.key });
  finish.open();
  await op;
  assert.equal(diagnostic.mock.callCount(), 0);
  assert.equal(ctx.store.loadProgress().runs.length, 0);
  assert.equal(ctx.buildTestsViewState().result, null);
});

test('判题期间编辑保护 · 进入进度事务后收到编辑，落盘前复核运行实例', async t => {
  const ctx = makeContext(t);
  ctx.applyDiagnostics = async () => {};
  const { key } = ctx.currentTarget;
  let edited = false;
  t.mock.method(require('../src/core/judge'), 'runTests', async () => {
    const get = ctx.store.getProblem.bind(ctx.store);
    t.mock.method(ctx.store, 'getProblem', id => {
      if (!edited) {
        edited = true;
        void ctx.handleTestsViewMessage({ type: 'editing', key });
      }
      return get(id);
    });
    return { verdict: 'AC', cases: [] };
  });
  await ctx.runTests();
  assert.equal(edited, true);
  assert.equal(ctx.store.loadProgress().runs.length, 0);
  assert.equal(ctx.buildTestsViewState().result, null);
});

test('03 → 04 · 合成 CPH 的两处差异贯通全测、非首例单测、旧入口与侧栏', async t => {
  const ctx = makeContext(t);
  const code = 'import sys\nsys.stdout.write(sys.stdin.read())\n';
  const file = path.join(ctx.storageRoot, 'pair.py');
  fs.writeFileSync(file, code);
  const pair = { input: '1 2 8 4 6', output: '1 2 3 4 5' };
  const tests = [{ input: 'other', output: 'other' }, pair];
  const cache = workspace.cphCachePathFor(file);
  writeJson(cache, { name: 'Pair', tests });
  ctx.currentTarget = ctx.resolveTarget(vscode.Uri.file(file));
  ctx.diagnostics = { clear() {} };
  const { key } = ctx.currentTarget;
  const { compareOutputs } = require('../src/core/output-comparison');
  const { handleJudge } = require('../src/engine/services/evaluator');
  const check = comparison => {
    assert.deepEqual([comparison.firstDifference, comparison.nextDifference()].map(({ expected, actual }) =>
      [expected.line, expected.column, expected.fragment, actual.line, actual.column, actual.fragment]),
    [[1, 5, '3', 1, 5, '8'], [1, 9, '5', 1, 9, '6']]);
  };
  check(compareOutputs(pair.output, pair.input));
  check((await handleJudge({ tests }, 'python', code)).results[1].comparison);
  let previous;
  for (const type of ['run', 'runIndex']) {
    await ctx.handleTestsViewMessage({ type, key, index: 1 });
    assert.equal(ctx.lastResult.verdict, 'WA');
    check(ctx.lastResult.cases.find(r => r.index === 1).comparison);
    const replies = [];
    ctx.testsView.post = message => replies.push(message);
    const next = cursor => ctx.handleTestsViewMessage({ type: 'difference', action: 'next', cursor, key, index: 1 });
    const first = ctx.buildTestsViewState().result.cases.find(r => r.index === 1).diff;
    if (previous) await next(previous);
    assert.equal(replies.length, 0);
    assert.equal(first.point.expected.column, 5);
    await Promise.all([next(first.cursor), next(first.cursor)]);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].diff.point.expected.column, 9);
    previous = replies[0].diff.cursor;
  }
  assert.equal(ctx.store.loadProgress().runs.length, 0);
  assert.deepEqual(readJson(cache), { name: 'Pair', tests });
});
