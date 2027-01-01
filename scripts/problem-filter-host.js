'use strict';

// node scripts/problem-filter-host.js。仅在临时扩展副本加载 DOM 探针。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');

function probe(api) {
  const find = selector => document.querySelector(selector);
  let error;
  window.addEventListener('error', e => { error = e.error?.name + '@' + e.lineno; });
  window.addEventListener('message', ({ data }) => {
    if (data.type !== 'probe') return;
    const { values, click, narrow } = data;
    const main = find('main');
    try {
      if (narrow && main) main.style.maxWidth = '300px';
      for (const [id, value] of Object.entries(values || {})) {
        const el = document.getElementById(id);
        if (!el || el.matches(':disabled')) throw Error(id);
        if (typeof value === 'boolean') el.checked = value;
        else if (typeof value === 'object') {
          const opt = [...el.options].find(o => o.textContent === value.label);
          if (!opt) throw Error(id);
          el.value = opt.value;
        } else el.value = value;
        for (const event of ['input', 'change']) el.dispatchEvent(new Event(event, { bubbles: true }));
      }
      const btn = click && find(click);
      if (click && (!btn || btn.matches(':disabled'))) throw Error(click);
      const box = find('#f-body');
      api.postMessage({ type: 'probeReply', error, ready: !!box && !box.disabled,
        theme: document.body.className, fits: main?.scrollWidth <= main?.clientWidth + 1,
        width: main?.clientWidth, count: find('#f-count')?.textContent,
        ids: [...document.querySelectorAll('#f-rows button')].map(b => Number(b.dataset.id)),
        chips: document.querySelectorAll('#f-chips button').length,
        plans: find('#f-plan')?.options.length, status: find('#f-status')?.textContent,
        randomDisabled: find('[data-filter=random]')?.disabled,
        details: !!find('#f-output details'), live: !!find('#countdown') });
      if (btn) btn.click();
    } catch (e) { api.postMessage({ type: 'probeReply', error: e.name + ' ' + (click || 'input') }); }
  });
}

function seed(root) {
  const { Store } = require('../src/core/store');
  const store = new Store({ root });
  // 2–7 各违反一个条件。9–46 无练习记录。期望值不调用检索模块计算。
  store.saveLists([{ key: 'main', name: '周赛' }, { key: 'also', name: '训练' }]);
  store.saveProblems(Array.from({ length: 46 }, (_, i) => ({
    id: i + 1, title: i === 7 ? '<b>题目 8</b>' : '题目 ' + (i + 1), source: i === 1 ? 'luogu' : 'codeforces',
    tags: [i === 2 ? '树' : 'dp'], difficulty: i === 3 ? 'hard' : 'medium',
    listKey: 'main', collections: ['main', 'also'], tests: i === 6 ? [] : [{ input: '1', output: '2' }],
  })));
  store.saveProgress({ problems: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, {
    attempts: i === 5 ? 4 : 2, lastAt: i === 4 ? '2026-05-01T08:00:00Z' : '2026-05-11T08:00:00Z',
  }])), activity: {}, runs: [] });
}

async function launch() {
  const { writeJson } = require('../src/core/store');
  const repo = path.resolve(__dirname, '..');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-host-filter-'));
  const ext = path.join(root, 'extension'), profile = path.join(root, 'profile');
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(root, 'extensions'));
  fs.cpSync(path.join(repo, 'media'), path.join(ext, 'media'), { recursive: true });
  const script = path.join(ext, 'media', 'training.js');
  const source = fs.readFileSync(script, 'utf8');
  assert.ok(source.includes("post('ready');"));
  fs.writeFileSync(script, source.replace("post('ready');", `(${probe.toString()})(api);\n  post('ready');`));
  require('esbuild').buildSync({ entryPoints: [path.join(repo, 'src/extension.js')], bundle: true,
    platform: 'node', target: 'node18', external: ['vscode'], outfile: path.join(ext, 'extension.js') });
  writeJson(path.join(ext, 'package.json'), { ...require('../package.json'), main: './driver.js' });
  fs.writeFileSync(path.join(ext, 'driver.js'), `
    const att = require('./extension');
    exports.activate = context => {
      att.activate(context);
      return context.subscriptions.find(item => typeof item.runTests === 'function');
    };
    exports.deactivate = att.deactivate;`);
  seed(path.join(root, 'A'));
  seed(path.join(root, 'B'));
  const exe = process.env.VSCODE_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
  const args = ['--new-window', '--disable-telemetry', '--disable-updates', '--skip-welcome', '--skip-release-notes',
    '--disable-workspace-trust', '--use-inmemory-secretstorage', '--user-data-dir=' + profile,
    '--extensions-dir=' + path.join(root, 'extensions'), '--extensionDevelopmentPath=' + ext,
    '--extensionTestsPath=' + __filename, project];
  const env = { ATT_FILTER_ROOT: root };
  for (const name of ['SystemRoot', 'WINDIR', 'COMSPEC', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
    'ProgramFiles', 'TEMP', 'TMP', 'PATH', 'HOME', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  for (const phase of ['A', 'B', 'again']) {
    env.ATT_FILTER_PHASE = phase;
    writeJson(path.join(profile, 'User', 'settings.json'), {
      'att.storage.path': path.join(root, phase === 'B' ? 'B' : 'A'), 'att.companion.enabled': false,
      'att.panel.autoOpen': false, 'att.crawl.translate': false, 'telemetry.telemetryLevel': 'off',
      'workbench.startupEditor': 'none', 'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false,
      'window.restoreWindows': 'none',
    });
    const code = await new Promise((resolve, reject) => {
      const child = spawn(exe, args, { env, stdio: 'ignore', windowsHide: true, timeout: 90000 });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    const result = path.join(root, phase + '.txt');
    if (fs.existsSync(result)) console.log(fs.readFileSync(result, 'utf8').trim());
    assert.ok(code === 0 && fs.existsSync(result) && fs.readFileSync(result, 'utf8').endsWith('OK'), '隔离宿主未通过');
  }
}

async function run() {
  const root = process.env.ATT_FILTER_ROOT, phase = process.env.ATT_FILTER_PHASE;
  assert.ok(root && path.basename(root).startsWith('att-host-filter-'));
  assert.ok(['A', 'B', 'again'].includes(phase));
  const ext = path.join(root, 'extension');
  const vscode = createRequire(path.join(ext, 'package.json'))('vscode');
  const exec = vscode.commands.executeCommand;
  const file = path.join(root, phase + '.txt');
  const log = text => fs.appendFileSync(file, text + '\n');
  let step = '激活';
  let reply, listener;
  const wait = async (fn, label) => {
    step = label;
    for (let i = 0; i < 55; i++) {
      const value = await fn();
      if (value) return value;
      await delay(60);
    }
    throw Error('timeout');
  };
  try {
    const extension = vscode.extensions.getExtension('waityyy.algorithm-training-tool');
    assert.equal(path.relative(ext, extension.extensionPath), '');
    const library = path.join(root, phase === 'B' ? 'B' : 'A');
    assert.equal(vscode.workspace.getConfiguration('att').get('storage.path'), library);
    const ctx = await extension.activate();
    assert.equal(ctx.storageRoot, library);
    log('VS Code ' + vscode.version + ' · ' + phase);
    const panel = ctx.training;
    async function dom(click, values, narrow = false) {
      reply = undefined;
      assert.ok(await panel.panel.webview.postMessage({ type: 'probe', click, values, narrow }));
      for (let i = 0; i < 100 && !reply; i++) await delay(20);
      assert.ok(reply && !reply.error);
      return reply;
    }
    async function until(fn, label, narrow) {
      return wait(async () => {
        const view = await dom(null, null, narrow);
        return fn(view) && view;
      }, label);
    }
    const count = n => until(v => v.ready && v.count === `匹配 ${n} / 46 题`, '结果 ' + n);
    const action = name => `[data-filter="${name}"]`;
    async function open() {
      await exec('att.problems.filter');
      await wait(() => panel.ready, '题库筛选');
      listener?.dispose();
      listener = panel.panel.webview.onDidReceiveMessage(m => { if (m.type === 'probeReply') reply = m; });
    }
    await open();
    if (phase === 'A') {
      const initial = await count(46);
      assert.equal(initial.ids.length, 40);
      await dom(action('next'));
      await until(v => v.ready && v.ids.at(-1) === 46, '下一页');
      await dom('#f-apply', { 'f-oj': { label: 'Codeforces' }, 'f-tags': { label: 'dp' },
        'f-difficulties': { label: '中等' }, 'f-lastPractice-min': '2026-05-10', 'f-lastPractice-max': '2026-05-12',
        'f-attempts-min': '2', 'f-attempts-max': '3', 'f-hasTests': 'true' });
      const filtered = await count(2);
      assert.equal(filtered.chips, 6);
      assert.deepEqual(filtered.ids, [1, 8]);
      await dom(action('save'), { 'f-name': '周练' });
      await until(v => v.ready && v.plans === 2, '保存');
      await dom(action('save'), { 'f-name': ' 周练 ' });
      await until(v => v.status?.includes('同名'), '同名');
      log('分页、六项交集 2/46 [1,8]、保存与同名提示通过');
      for (const [theme, cls] of [['Default Light Modern', 'vscode-light'], ['Default High Contrast', 'vscode-high-contrast'],
        ['Default Dark Modern', 'vscode-dark']]) {
        await vscode.workspace.getConfiguration('workbench').update('colorTheme', theme, vscode.ConfigurationTarget.Global);
        const view = await until(v => v.theme.includes(cls), cls, true);
        assert.ok(view.fits && view.width === 300);
      }
      log('300px 浅色、高对比度、深色通过');
      await dom(action('back'));
      await wait(() => !panel.panel, '返回题库');
      await open();
      assert.deepEqual((await count(2)).ids, [1, 8]);
      await dom(action('remove'));
      assert.deepEqual((await count(3)).ids, [1, 2, 8]);
      await dom(action('clear'));
      assert.equal((await count(46)).chips, 0);
      await dom('#f-apply', { 'f-text': '#999' });
      const empty = await count(0);
      assert.ok(empty.randomDisabled && !empty.details);
      await dom(action('load'), { 'f-plan': '周练' });
      assert.deepEqual((await count(2)).ids, [1, 8]);
      log('返回重开、移除 OJ、全库、空集、加载通过');
    } else if (phase === 'B') {
      assert.equal((await count(46)).plans, 1);
      log('切库 B 无 A 方案或条件');
    } else {
      const restored = await count(2);
      assert.equal(restored.plans, 2);
      assert.deepEqual(restored.ids, [1, 8]);
      await dom('#f-apply', { 'f-text': '#8' });
      assert.deepEqual((await count(1)).ids, [8]);
      await dom(action('random'));
      await wait(() => ctx.currentTarget?.problem?.id === 8, '抽题打开');
      log('重启回到 A 恢复条件和方案，单题抽中 #8');
      await open();
      await count(1);
      await dom(action('load'), { 'f-plan': '周练' });
      await count(2);
      await dom('#f-output summary');
      await dom('#start button', { minutes: '15', name: '周赛' });
      await delay(600);
      await exec('workbench.action.closeQuickOpen');
      await until(v => v.status?.includes('取消选题'), '取消选题');
      assert.equal(ctx.store.loadProgress().contests.length, 0);
      await dom('#start button');
      await delay(600);
      await exec('workbench.action.quickOpenSelectNext');
      await delay(120);
      await exec('workbench.action.quickPickManyToggle');
      await delay(120);
      await exec('workbench.action.acceptSelectedQuickOpenItem');
      await until(v => v.live, '模拟赛');
      const [contest] = ctx.store.loadProgress().contests;
      assert.equal(contest.deadline - contest.start, 900000);
      assert.equal(contest.problems.length, 1);
      assert.ok([1, 8].includes(contest.problems[0].id));
      log('原生多选取消、二选一开赛与 15 分钟倒计时通过');
    }
    fs.appendFileSync(file, 'OK');
  } catch (e) {
    log(`失败 · ${step} · ${e.name} · ${e.stack?.match(/problem-filter-host\.js:\d+/)?.[0] || ''} · ${reply?.error || ''}`);
    log(`探针 · ${reply?.ready} · ${reply?.count} · ${reply?.plans} · ${reply?.width} · ${reply?.fits} · ${reply?.status?.slice(0, 42)}`);
    throw e;
  } finally { listener?.dispose(); }
}

if (require.main === module) launch().catch(e => { console.error('题库筛选宿主失败', e.name); process.exitCode = 1; });
module.exports = { run };
