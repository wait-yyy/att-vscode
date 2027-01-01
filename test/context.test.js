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
  workspace: { getConfiguration: () => ({ get: (name, fallback) => settings.get(name) ?? fallback }), textDocuments: [] },
  extensions: { getExtension: () => undefined },
  Uri: { file: (fsPath) => ({ scheme: 'file', fsPath }), joinPath: path.join },
  commands: { executeCommand() {} },
  ProgressLocation: { Notification: 1 },
  TreeItemCollapsibleState: { None: 0 },
  TreeItem: class { constructor(label) { this.label = label; } },
  ThemeIcon: class {},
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

test('题面、设置、口胡和测试侧栏的 HTML 含内容安全策略，脚本标记与本地资源一致', () => {
  const { AttPanel } = require('../src/panel');
  const { SettingsPanel } = require('../src/settings-panel');
  const { TestsSidebarProvider } = require('../src/tests-view');
  const webview = { cspSource: 'https://webview.example.org', asWebviewUri: (uri) => uri };
  const media = path.resolve(__dirname, '../media');
  for (const Panel of [AttPanel, SettingsPanel, KouhuPanel, TestsSidebarProvider]) {
    const html = new Panel({}).buildHtml(webview, media);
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
      assert.deepEqual(value.localResourceRoots, [path.join(extensionUri, 'media')]);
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

test('AI 造测试返回期间切题，两道题的测试都不变', async (t) => {
  const ctx = makeContext(t);
  ctx.ensureAiReady = async () => ({ provider: 'custom' });
  const chat = engine.llm.llmChat;
  t.after(() => { engine.llm.llmChat = chat; });
  engine.llm.llmChat = async () => {
    ctx.currentTarget = ctx.target(2);
    ctx.aiState = null;
    return { text: '[{"input":"不应追加","output":"42"}]' };
  };
  await ctx.runAi('generateTests');
  assert.equal(ctx.target(1).tests.length, 1);
  assert.equal(ctx.target(2).tests.length, 1);
  assert.equal(ctx.aiState, null);
});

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

test('题库来源和网站分组使用站点图标，比赛和无图标分组保留默认图标', (t) => {
  const ctx = makeContext(t);
  const icon = vscode.Uri.file('codeforces.png');
  const tree = Object.assign(Object.create(ProblemTreeProvider.prototype), {
    ctx, siteIcons: new Map([['codeforces', icon]]),
  });
  const [site] = tree.getChildren();
  assert.equal(tree.getTreeItem(site).iconPath, icon);
  assert.equal(tree.siteIconFor({ ...site, contestKey: 'round' }), null);
  assert.equal(tree.siteIconFor({ ...site, site: 'other' }), null);
  ctx.problemViewConfig = () => ({ groupBy: 'source' });
  assert.equal(tree.getTreeItem(tree.getChildren()[0]).iconPath, icon);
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
