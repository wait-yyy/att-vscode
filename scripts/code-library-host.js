'use strict';

// 与隔离题库筛选验收相同，只给临时副本注入 DOM 探针和原生文件对话框应答。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

function probe(api) {
  const find = selector => document.querySelector(selector);
  window.addEventListener('message', ({ data }) => {
    if (data.type !== 'probe') return;
    try {
      const main = find('#library');
      if (data.width) main.style.width = data.width + 'px';
      for (const [selector, value] of Object.entries(data.inputs || {})) {
        const el = find(selector);
        if (typeof value === 'boolean') el.checked = value;
        else el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (data.click) find(data.click).click();
      api.postMessage({ type: 'reply', total: find('#total').textContent,
        dialog: !!find('dialog[open]'), title: find('article h2')?.textContent,
        code: find('article code')?.textContent, theme: document.body.className,
        rows: find('#rows').textContent, fits: main.scrollWidth <= main.clientWidth + 1,
        favorite: find('article [data-action="favorite"]')?.textContent });
    } catch (error) { api.postMessage({ type: 'reply', error: error.name }); }
  });
}

function fixture(vscode, file) {
  const answers = ['选区样例', '测试', 'probe'];
  const window = Object.create(vscode.window);
  const controls = {
    showInputBox: async () => answers.shift(),
    showOpenDialog: async () => [vscode.Uri.file(file)],
    showSaveDialog: async () => vscode.Uri.file(file),
    showQuickPick: async rows => rows[0],
    showWarningMessage: async (_message, _options, yes) => yes,
    createQuickPick() {
      const picker = vscode.window.createQuickPick();
      setTimeout(async () => {
        picker.value = '选区样例';
        await delay(450);
        picker.activeItems = picker.items.slice(0, 1);
        await delay(180);
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      }, 350);
      return picker;
    },
  };
  for (const [key, value] of Object.entries(controls)) Object.defineProperty(window, key, { value });
  return { ...vscode, window };
}

async function launch() {
  const { writeJson, Store } = require('../src/core/store');
  const repo = path.resolve(__dirname, '..');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-host-code-'));
  const ext = path.join(root, 'extension');
  for (const dir of ['media','resources']) fs.cpSync(path.join(repo, dir), path.join(ext, dir), { recursive: true });
  const script = path.join(ext, 'media/code-library.js');
  fs.writeFileSync(script, fs.readFileSync(script, 'utf8').replace("post('ready');", () => `(${probe.toString()})(api);post('ready');`));
  await require('esbuild').build({ entryPoints: [path.join(repo, 'src/extension.js')], bundle: true, platform: 'node',
    target: 'node18', external: ['vscode'], outfile: path.join(ext, 'extension.js'),
    plugins: [{ name: 'dialogs', setup(build) {
      build.onLoad({ filter: /controllers[\\/](snippet-editor|codeLibrary)\.js$/ }, args => ({
        contents: fs.readFileSync(args.path, 'utf8').replace("require('vscode')", "globalThis.attCodeTest"),
      }));
    } }] });
  writeJson(path.join(ext, 'package.json'), { ...require('../package.json'), main: './driver.js' });
  fs.writeFileSync(path.join(ext, 'driver.js'), `
    globalThis.attCodeTest = (${fixture.toString()})(require('vscode'), ${JSON.stringify(path.join(root, 'backup.json'))});
    const delay = require('node:timers/promises').setTimeout;
    const att = require('./extension');
    exports.activate = context => {
      att.activate(context);
      return context.subscriptions.find(item => item.codeUI);
    };
    exports.deactivate = att.deactivate;`);
  new Store({ root: path.join(root, 'A') }).upsertProblem({ id: 7, title: '模拟题目', source_url: 'https://example.org/problem' });
  const exe = process.env.VSCODE_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
  async function start(phase, theme) {
    const project = path.join(root, phase + '-workspace'), profile = path.join(root, phase + '-profile');
    fs.mkdirSync(project);
    writeJson(path.join(profile, 'User/settings.json'), {
      'att.storage.path': path.join(root, phase === 'restore' ? 'B' : 'A'), 'att.companion.enabled': false,
      'att.panel.autoOpen': false, 'att.crawl.translate': false, 'telemetry.telemetryLevel': 'off',
      'workbench.colorTheme': theme, 'workbench.startupEditor': 'none',
      'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'window.restoreWindows': 'none',
    });
    const args = ['--new-window','--disable-telemetry','--disable-updates','--skip-welcome','--skip-release-notes',
      '--disable-workspace-trust','--use-inmemory-secretstorage','--user-data-dir=' + profile,
      '--extensions-dir=' + path.join(root, phase + '-extensions'),'--extensionDevelopmentPath=' + ext,
      '--extensionTestsPath=' + __filename, project];
    const env = { ATT_CODE_ROOT: root, ATT_CODE_PHASE: phase };
    for (const key of ['SystemRoot','WINDIR','COMSPEC','USERPROFILE','APPDATA','LOCALAPPDATA','ProgramFiles',
      'TEMP','TMP','PATH','HOME','LANG','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR']) if (process.env[key]) env[key] = process.env[key];
    const code = await new Promise((resolve,reject) => {
      const child = spawn(exe, args, { env, stdio: 'ignore', windowsHide: true, timeout: 90000 });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    const file = path.join(root, phase + '.txt');
    const result = fs.existsSync(file) && fs.readFileSync(file, 'utf8');
    console.log(phase, code, result);
    assert.ok(code === 0 && result && result.endsWith('OK'));
  }
  await Promise.all([start('primary','Default Dark Modern'), start('peer','Default High Contrast')]);
  await start('restore','Default Light Modern');
}

async function run() {
  const root = process.env.ATT_CODE_ROOT, phase = process.env.ATT_CODE_PHASE;
  assert.ok(path.basename(root).startsWith('att-host-code-'));
  const ext = path.join(root, 'extension');
  const vscode = createRequire(path.join(ext,'package.json'))('vscode');
  const exec = vscode.commands.executeCommand;
  const kindsForPhase = key => ({ primary: 'Dark', peer: 'HighContrast', restore: 'Light' })[key];
  const log = text => fs.appendFileSync(path.join(root, phase + '.txt'), text + '\n');
  let step = '激活', reply, listener;
  const wait = async (fn, what, loops = 90) => {
    step = what;
    for (let i = 0; i < loops; ++i) {
      const value = await fn();
      if (value) return value;
      await delay(80);
    }
    throw Error('timeout');
  };
  try {
    const extension = vscode.extensions.getExtension('waityyy.algorithm-training-tool');
    assert.equal(path.relative(ext, extension.extensionPath), '');
    const ctx = await extension.activate();
    assert.equal(ctx.storageRoot, path.join(root, phase === 'restore' ? 'B' : 'A'));
    const lib = ctx.codes, ui = ctx.codeUI;
    const dom = async (click, inputs, width) => {
      reply = null;
      await ui.session.surface.webview.postMessage({ type:'probe', click, inputs, width });
      for (let i=0; i<20 && !reply; ++i) await delay(25);
      if (reply?.error) throw Error('DOM');
      return reply || {};
    };
    async function open() {
      const start = Date.now();
      await exec('att.templates.open');
      listener?.dispose();
      listener = ui.session.surface.webview.onDidReceiveMessage(m => { if (m.type === 'reply') reply = m; });
      await wait(async () => (await dom()).title, '列表与详情');
      log('VS Code ' + vscode.version + ' · ' + kindsForPhase(phase) + ' · 打开到 DOM 回执 ' + (Date.now()-start) + 'ms');
    }
    async function close() {
      ui.session.surface.dispose();
      await wait(() => !ui.session, '关闭');
    }
    const fragment = () => lib.list({ query: '选区样例' }).rows[0];
    if (phase === 'restore') {
      // 独占窗口，避免另一测试窗口抢焦点。模拟先在首字母返回候选的语言服务。
      const other = vscode.languages.registerCompletionItemProvider('cpp', {
        provideCompletionItems: () => [new vscode.CompletionItem('att_dsu_copy')],
      });
      const doc = await vscode.workspace.openTextDocument({ language: 'cpp', content: '' });
      await vscode.window.showTextDocument(doc);
      await exec('workbench.action.focusActiveEditorGroup');
      for (let i = 1; i <= 2; i++) {
        step = '直接输入前缀 ' + i;
        for (const text of 'att_dsu') {
          await exec('type', { text });
          await delay(90);
        }
        await delay(500);
        await exec('acceptSelectedSuggestion');
        await wait(() => doc.getText().includes('struct DSU'), '未打开模板库的自动补全 ' + i);
        await wait(() => lib.get('builtin.cpp.dsu').uses === i, '补全记录 ' + i);
        assert.ok(!ui.session);
        await exec('editor.action.selectAll');
        await exec('deleteLeft');
        await wait(() => doc.getText() === '', '清空补全文档');
      }
      other.dispose();
      await exec('workbench.action.revertAndCloseActiveEditor');
      log('未打开模板库连续两次自动补全通过');
    }
    await open();
    assert.equal(lib.list({ origin: 'builtin', kind: 'template' }).rows.length, 12);
    assert.equal(lib.list({ origin: 'builtin', kind: 'snippet' }).rows.length, 40);
    assert.ok((await dom(null, null, 310)).fits);
    const kinds = { primary: 'Dark', peer: 'HighContrast', restore: 'Light' };
    assert.equal(vscode.window.activeColorTheme.kind, vscode.ColorThemeKind[kinds[phase]]);
    if (phase === 'peer') {
      await wait(async () => (await dom()).rows?.includes('选区样例') && fragment()?.favorite, '另一窗口自动刷新', 450);
      log('共享更新通过');
    } else if (phase === 'restore') {
      step = '导入';
      await exec('att.snippets.import');
      assert.equal(lib.selected('cpp').name, '宿主模板');
      assert.equal(fragment().favorite, true);
      assert.equal(fragment().uses, 1);
      assert.equal(lib.get(fragment().id).code, 'int a;\nint b;');
      log('恢复通过');
    } else {
      assert.equal(reply.total, '52 项');
      await dom('[data-view="1"]');
      await wait(async () => (await dom()).total === '12 项', '模板列表');
      await dom('[data-action=create]');
      await wait(async () => (await dom()).dialog, '新建表单');
      await dom('#edit [type=submit]', { '[name=name]':'宿主模板', '[name=code]':'// {{problemTitle}} {{problemId}}\n    {{cursor}}\n', '[name=variables]':true });
      await wait(async () => (await dom()).title === '宿主模板', '模板创建');
      await dom('[data-action=default]');
      await wait(() => lib.selected('cpp'), '设默认');
      await close();
      step = '源码生成';
      await exec('att.openProblemById', 7);
      let editor = vscode.window.activeTextEditor;
      const doc = editor.document;
      assert.equal(doc.getText().replaceAll('\r',''), '// 模拟题目 7\n    \n');
      assert.equal(editor.selection.active.character, 4);
      const replace = async value => assert.ok(await editor.edit(e => e.replace(new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)), value)));
      await replace('    int a;\n    int b;\n');
      assert.ok(await doc.save());
      await exec('att.openProblemById', 7);
      editor = vscode.window.activeTextEditor;
      assert.ok(doc.getText().includes('int b;'));
      await replace('    int a;\n    int b;\n// unsaved');
      editor.selection = new vscode.Selection(0,0,1,10);
      await exec('att.snippets.fromSelection');
      assert.ok(fragment());
      await replace('void f() {\n    \n}');
      const original = doc.getText();
      editor.selection = new vscode.Selection(1,4,1,4);
      await open();
      await dom(null, { '#search':'选区样例' });
      await wait(async () => (await dom()).title === '选区样例', '搜索');
      await dom('[data-action=favorite]');
      await wait(() => fragment().favorite, '收藏');
      await close();
      editor = await vscode.window.showTextDocument(doc);
      editor.selection = new vscode.Selection(1,4,1,4);
      await delay(250);
      step = 'QuickPick';
      await exec('att.snippets.insert');
      await wait(() => fragment().uses === 1, '插入');
      assert.equal(doc.getText().replaceAll('\r',''), 'void f() {\n    int a;\n    int b;\n}');
      assert.equal(editor.selection.active.line, 2);
      assert.equal(editor.selection.active.character, 10);
      await exec('undo');
      await wait(() => doc.getText() === original, '一次撤销');
      await open();
      await dom(null, { '#search':'选区样例' });
      await wait(async () => (await dom()).favorite?.includes('已收藏') && reply.rows.includes('1 次'), '重开收藏与记录');
      await exec('att.snippets.export');
      assert.ok(fs.existsSync(path.join(root,'backup.json')));
      await dom('[data-action=insert]');
      await wait(() => fragment().uses === 2, '从管理页插入之前编辑器');
      assert.ok(doc.getText().includes('int b;'));
      await exec('undo');
      await wait(() => doc.getText() === original, '管理页插入撤销');
      await close();
      await vscode.window.showTextDocument(doc);
      await replace('att_probe');
      const suggestions = await exec('vscode.executeCompletionItemProvider', doc.uri, new vscode.Position(0,9), undefined, 10);
      assert.ok(suggestions.items.some(x => (x.label.label || x.label) === 'att_probe'));
      log('模板、选区、插入、撤销、收藏、导出与补全通过');
    }
    if (ui.session) await close();
    await ctx.dispose();
    assert.throws(() => lib.list());
    assert.ok(!ui.session);
    fs.appendFileSync(path.join(root, phase + '.txt'), 'OK');
  } catch (error) {
    log('失败 ' + step + ' · ' + error.name + ' · ' + error.stack?.match(/code-library-host\.js:\d+/)?.[0] + ' · ' + reply?.error);
    throw error;
  } finally { listener?.dispose(); }
}

if (require.main === module) launch().catch(error => { console.error(error.name); process.exitCode = 1; });
module.exports = { run };
