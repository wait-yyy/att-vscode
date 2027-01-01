'use strict';

// node scripts/build.js && node scripts/stress-host.js
// 仅给临时扩展副本提供合成文件和确认答复，实际编辑器、快捷输入、命令与进程由 VS Code 驱动。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const sources = {
  generator: 'seed,r,n,s = map(int,input().split())\nprint(r,s%n)',
  reference: 'r,x = map(int,input().split())\nprint(r+x)',
  actual: 'r,x = map(int,input().split())\nprint(r+x+int(r>=3))',
};

function fixtureApi(vscode, project) {
  const state = { reports: [], messages: [], reviews: 0 };
  const exec = vscode.commands.executeCommand;
  async function accept(choice, next = false) {
    await delay(400);
    if (next) await exec('workbench.action.quickOpenSelectNext');
    await exec('workbench.action.acceptSelectedQuickOpenItem');
    return choice;
  }
  const window = {
    showTextDocument: vscode.window.showTextDocument,
    tabGroups: vscode.window.tabGroups,
    async showOpenDialog({ title }) {
      const name = title.includes('生成器') ? 'generator.py' : 'reference.py';
      return [vscode.Uri.file(path.join(project, name))];
    },
    showInputBox(options) {
      if (options.title.startsWith('自动对拍')) options.value = '5 42 100 2000';
      return accept(vscode.window.showInputBox(options));
    },
    showQuickPick(items, opts) {
      return accept(vscode.window.showQuickPick(items, opts), state.continue);
    },
    async showWarningMessage(message, confirm) {
      await delay(100);
      const doc = vscode.window.activeTextEditor.document;
      assert.equal(doc.uri.scheme, 'att-stress');
      const content = doc.getText().replace(/\r\n/g, '\n');
      for (const source of Object.values(sources)) assert.ok(content.includes(source));
      assert.match(message, /完整审阅/);
      assert.match(confirm, /独立参考解/);
      state.reviews++;
      if (state.edit) fs.appendFileSync(path.join(project, 'generator.py'), '\n# new version');
      return state.reject ? undefined : confirm;
    },
    withProgress(options, work) {
      assert.equal(options.cancellable, true);
      return vscode.window.withProgress(options, (progress, token) => work({
        report(update) { state.reports.push(update.message); progress.report(update); },
      }, token));
    },
    async showInformationMessage(text) { state.messages.push(text); },
    async showErrorMessage(text) { state.messages.push(text); },
  };
  return { workspace: vscode.workspace, Uri: vscode.Uri, ProgressLocation: vscode.ProgressLocation, window, state };
}

async function launch() {
  const history = process.argv.includes('--history');
  const debugging = process.argv.find(arg => ['--debug', '--debug-c', '--debug-cpp'].includes(arg))?.slice(2);
  const shrink = process.argv.includes('--shrink');
  const ai = process.argv.includes('--ai');
  const panel = ai || history || debugging || shrink || process.argv.includes('--panel');
  const restricted = process.argv.includes('--untrusted');
  const { Store, writeJson } = require('../src/core/store');
  const { scaffoldWorkdir } = require('../src/core/workspace');
  const { startContest } = require('../src/core/contest');
  const exe = process.env.VSCODE_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), debugging ? 'att-host-stress-中 & (A) $-' : 'att-host-stress-'));
  const ext = path.join(root, 'extension');
  const project = path.join(root, 'project');
  const repo = path.resolve(__dirname, '..');
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(root, 'extensions'));
  fs.cpSync(path.join(repo, 'media'), path.join(ext, 'media'), { recursive: true });
  if (panel) require('./stress-panel-host').install(ext);
  const bundle = fs.readFileSync(path.join(repo, 'dist/extension.js'), 'utf8');
  const copy = bundle.replace(/("src\/controllers\/stress\.js"[^]*?\brequire\()"vscode"\)/, '$1"./dialogs")');
  assert.ok(copy !== bundle, '请先构建');
  fs.writeFileSync(path.join(ext, 'extension.js'), ai ? require('./stress-ai-host').instrument(copy) : copy);
  writeJson(path.join(ext, 'package.json'), { ...require('../package.json'), main: './driver.js' });
  const driver = panel ? require.resolve('./stress-panel-host') : __filename;
  fs.writeFileSync(path.join(ext, 'dialogs.js'), 'module.exports = require(' + JSON.stringify(driver) +
    ').fixtureApi(require("vscode"),' + JSON.stringify(project) + ');');
  fs.writeFileSync(path.join(ext, 'driver.js'), [
    "const att = require('./extension');",
    'exports.activate = context => {',
    '  att.activate(context);',
    "  const ctx = context.subscriptions.find(item => typeof item.runTests === 'function');",
    "  return { ctx, ui: require('./dialogs').state };",
    '};',
    'exports.deactivate = att.deactivate;',
  ].join('\n'));
  const library = path.join(root, 'library');
  const store = new Store({ root: library });
  for (const id of [1, 2]) {
    const { problem } = store.upsertProblem({ id,
      ...(ai ? { description: '读入两个整数，输出两数之和。', constraints: '0 ≤ a,b ≤ 1000' } : {}),
      title: 'Sum' + id, source_url: 'https://example.org/sum/' + id,
      tests: [{ input: '1 2', output: '3' }] });
    scaffoldWorkdir(store.workDirFor(problem), problem, {
      language: 'python', templateText: sources.actual, writeCphCache: false,
    });
  }
  store.saveProgress({ ...store.loadProgress(), contests: startContest([], { minutes: 30, ids: [1, 2] }, id => store.getProblem(id)) });
  for (const role of ['reference', 'generator']) fs.writeFileSync(path.join(project, role + '.py'), sources[role]);
  if (history) require('./counterexamples-host').setup(project, path.join(store.findWorkDir(1), 'main.py'));
  if (shrink) require('./shrink-host').setup(project, path.join(store.findWorkDir(1), 'main.py'));
  if (debugging) require('./debug-host').setup(root, project, store.findWorkDir(1), debugging);
  const profile = path.join(root, 'profile');
  writeJson(path.join(profile, 'User', 'settings.json'), {
    ...(debugging ? { 'C_Cpp.intelliSenseEngine': 'disabled', 'C_Cpp.updateChannel': 'Disabled',
      'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false } : {}),
    'security.workspace.trust.startupPrompt': 'never',
    'att.storage.path': library, 'att.companion.enabled': false, 'att.panel.autoOpen': false,
    'att.crawl.translate': false, 'telemetry.telemetryLevel': 'off', 'workbench.startupEditor': 'none',
  });
  const args = ['--new-window', '--disable-telemetry', '--disable-updates', '--skip-welcome', '--skip-release-notes',
    '--use-inmemory-secretstorage', '--user-data-dir=' + profile, '--extensions-dir=' + path.join(root, 'extensions'),
    '--extensionDevelopmentPath=' + ext, '--extensionTestsPath=' + __filename,
    ...(restricted ? [] : ['--disable-workspace-trust']), project];
  const env = { ATT_STRESS_ROOT: root, ATT_STRESS_PANEL: panel ? '1' : '0', ATT_STRESS_RESTRICTED: restricted ? '1' : '0' };
  for (const name of ['SystemRoot', 'WINDIR', 'COMSPEC', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
    'ProgramFiles', 'TEMP', 'TMP', 'PATH', 'HOME', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  for (const phase of history ? ['capture', 'recover'] : [debugging || (ai ? 'ai' : shrink ? 'shrink' : '')]) {
    env.ATT_HISTORY_PHASE = phase;
    if (phase === 'recover') {
      const clean = path.join(root, 'second-profile');
      fs.cpSync(path.join(profile, 'User', 'settings.json'), path.join(clean, 'User', 'settings.json'));
      args[args.indexOf('--user-data-dir=' + profile)] = '--user-data-dir=' + clean;
    }
    const code = await new Promise((resolve, reject) => {
      const child = spawn(exe, args, { env, stdio: 'ignore', windowsHide: true, timeout: debugging || ai ? 150000 : 90000 });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    const result = path.join(root, 'result.txt');
    if (fs.existsSync(result) && (code !== 0 || phase !== 'capture')) console.log(fs.readFileSync(result, 'utf8').trim());
    assert.ok(code === 0 && fs.existsSync(path.join(root, 'ok' + phase)), '隔离宿主未通过');
  }
}

async function run() {
  const root = process.env.ATT_STRESS_ROOT;
  assert.ok(root && path.basename(root).startsWith('att-host-stress-'));
  const log = text => fs.appendFileSync(path.join(root, 'result.txt'), text + '\n');
  const ext = path.join(root, 'extension');
  const vscode = createRequire(path.join(ext, 'package.json'))('vscode');
  const exec = vscode.commands.executeCommand;
  const stress = command => exec('att.stress.' + command);
  const wait = async predicate => {
    for (let i = 0; i < 120; i++) {
      if (predicate()) return;
      await delay(50);
    }
    throw Error('timeout');
  };
  try {
    const extension = vscode.extensions.getExtension('waityyy.algorithm-training-tool');
    if (process.env.ATT_STRESS_RESTRICTED === '1') {
      assert.equal(vscode.workspace.isTrusted, false);
      assert.ok(!extension?.isActive);
      assert.ok(!(await vscode.commands.getCommands(true)).some(name => name.startsWith('att.stress.')));
      log('VS Code ' + vscode.version + ' · 未信任，ATT 未激活，所有对拍命令不可用');
      fs.writeFileSync(path.join(root, 'ok'), '');
      return;
    }
    assert.equal(path.relative(ext, extension.extensionPath), '');
    assert.ok(vscode.workspace.isTrusted);
    assert.equal(vscode.workspace.getConfiguration('att').get('storage.path'), path.join(root, 'library'));
    const { ctx, ui } = await extension.activate();
    log('VS Code ' + vscode.version);
    await exec('att.openProblemById', 1);
    await wait(() => ctx.currentTarget?.problem.id === 1);
    const progress = ctx.store.loadProgress();
    const tests = path.join(ctx.currentTarget.workDir, 'tests.json');
    const before = fs.readFileSync(tests, 'utf8');
    assert.equal(progress.contests.length, 1);
    if (process.env.ATT_STRESS_PANEL === '1') {
      const phase = process.env.ATT_HISTORY_PHASE || '';
      if (phase.startsWith('debug-')) {
        const file = path.join(ctx.currentTarget.workDir, 'main.' + phase.slice(6));
        await vscode.window.showTextDocument(vscode.Uri.file(file));
        await wait(() => ctx.currentTarget?.filePath === file);
      }
      await require('./stress-panel-host').exercise({ root, ctx, ui, vscode, log, phase });
      assert.deepEqual(ctx.store.loadProgress(), progress);
      if (!['recover', 'shrink'].includes(phase)) assert.equal(fs.readFileSync(tests, 'utf8'), before);
      fs.writeFileSync(path.join(root, 'ok' + phase), '');
      return;
    }
    await stress('start');
    const first = ctx.stressResult?.result;
    assert.equal(first?.completed, 3);
    assert.equal(first.firstFailure.params.round, 3);
    assert.equal(first.firstFailure.verdict, 'WA');
    await stress('showFailure');
    const report = vscode.window.activeTextEditor.document;
    assert.equal(report.uri.scheme, 'att-stress');
    assert.match(report.getText(), /3 53/);
    await stress('replay');
    assert.ok(ui.messages.at(-1).includes('与首次失败输入一致'));
    assert.equal(ctx.stressResult.result, first);
    assert.equal(ui.reviews, 2);
    log('第 3 轮即停，报告原文与重放一致，保留原始失败');
    ui.continue = true;
    const paused = async () => {
      ui.reports.length = 0;
      const work = stress('start');
      try {
        await wait(() => ui.reports.some(m => m.includes('准备程序')));
        await stress('pause');
        await wait(() => ui.reports.some(m => m.includes('已暂停')));
      } catch (error) {
        log('暂停检查 · 已审阅 ' + ui.reviews + ' · ' + ui.reports.slice(-3).join(' / ') + ' · ' + ui.messages.at(-1));
        throw error;
      }
      return { work };
    };
    const running = await paused();
    await stress('start');
    assert.match(ui.messages.at(-1), /已有对拍/);
    await stress('resume');
    await running.work;
    assert.equal(ctx.stressResult.result.completed, 5);
    assert.equal(ctx.stressResult.result.firstFailure.params.round, 3);
    const stopped = await paused();
    await stress('stop');
    await stopped.work;
    assert.equal(ctx.stressResult.result.state, 'cancelled');
    assert.equal(ctx.stressResult.result.completed, 0);
    log('拒绝重复启动，暂停后继续跑满 5 轮，暂停后终止 0 轮');
    const current = ctx.stressResult;
    ui.reject = true;
    await stress('start');
    assert.equal(ctx.stressResult, current);
    ui.reject = false;
    ui.edit = true;
    await stress('start');
    assert.match(ui.messages.at(-1), /重新预览/);
    assert.equal(ctx.stressResult, current);
    ui.edit = false;
    log('拒绝确认及确认期间改动生成器均未运行');
    const closing = await paused();
    assert.equal(vscode.window.activeTextEditor.document.uri.scheme, 'att-stress');
    await exec('workbench.action.closeActiveEditor');
    await wait(() => !ctx.tasks.running.has('stress'));
    await closing.work;
    assert.equal(ctx.stressResult, current);
    assert.deepEqual(ctx.store.loadProgress(), progress);
    const switching = await paused();
    // 直接切换文件。打开题目命令自身会调用 recordOpened 修改浏览记录。
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(ctx.store.findWorkDir(2), 'main.py')));
    await switching.work;
    await wait(() => ctx.currentTarget?.problem.id === 2);
    assert.equal(ctx.stressResult, null);
    const library = await paused();
    await vscode.workspace.getConfiguration('att').update('storage.path', path.join(root, 'other'), vscode.ConfigurationTarget.Global);
    await library.work;
    assert.equal(ctx.stressResult, null);
    assert.equal(ctx.lastResult, null);
    assert.deepEqual(ctx.store.loadProgress(), progress);
    assert.equal(fs.readFileSync(tests, 'utf8'), before);
    log('关闭审阅、切题、切库均丢弃回写，原测试、日常进度和比赛记录未变');
    fs.writeFileSync(path.join(root, 'ok'), '');
  } catch (error) {
    const line = error.stack?.match(/(?:shrink|debug|counterexamples|stress(?:-panel|-ai)?)-host\.js:(\d+)/)?.[1];
    const reason = String(error.message).split('\n')[0].replace(/[A-Za-z]:\\.*/, '[path]').slice(0, 90);
    log('失败 ' + error.name + ' 行 ' + line + ' ' + reason);
    throw error;
  }
}

if (require.main === module) launch().catch(error => { console.error(error.name, '对拍宿主检查失败'); process.exitCode = 1; });
module.exports = { run, fixtureApi };
