'use strict';

// node scripts/benchmark.js <旧源码根目录> [轮数]。两版在独立子进程交替执行，只写新建的临时库。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

function compare() {
  const baseline = process.argv[2];
  const rounds = Number(process.argv[3] || 3);
  if (!baseline || !Number.isInteger(rounds) || rounds < 1) throw new Error('需要基线目录和正整数轮数');
  const versions = [path.resolve(baseline), path.resolve(__dirname, '..')];
  const samples = [[], []];
  for (let i = 0; i < rounds; i++) {
    for (const j of i % 2 ? [1, 0] : [0, 1]) {
      const output = execFileSync(process.execPath, ['--expose-gc', __filename, '--worker', versions[j]], { encoding: 'utf8' });
      samples[j].push(JSON.parse(output));
    }
  }
  const median = values => values.sort((a, b) => a - b)[Math.floor(rounds / 2)];
  console.log('Node', process.version, process.platform, os.arch(), os.cpus()[0].model, rounds, '轮');
  console.log('|项目|耗时 ms|堆增量 MiB|回收后 MiB|读 / 写|元数据 / 列目录|');
  console.log('|---|---:|---:|---:|---:|');
  for (const name of Object.keys(samples[0][0])) {
    const values = key => samples.map(group => median(group.map(run => run[name][key])));
    const pair = key => values(key).join(' → ');
    const counts = (a, b) => values(a).map((n, i) => n + '/' + values(b)[i]).join(' → ');
    console.log('|', name, '|', pair('ms'), '|', pair('heap'), '|', pair('retained'), '|', counts('reads', 'writes'), '|', counts('meta', 'dirs'), '|');
  }
}

function host(root, dir) {
  const original = Module._load;
  let close;
  const panel = () => ({
    webview: { cspSource: 'example', asWebviewUri: x => x, onDidReceiveMessage() {} },
    onDidDispose(fn) { close = fn; },
  });
  const vscode = {
    MarkdownString: class {
      value = '';
      appendMarkdown(text) { this.value += text; }
      appendText(text) { this.value += text; }
    },
    Uri: { joinPath: path.join }, window: { createWebviewPanel: panel },
    workspace: { getConfiguration: () => ({ get: (_, fallback) => fallback }) },
  };
  let AttPanel, Context, ProblemTreeProvider;
  try {
    Module._load = function (id, ...args) {
      return id === 'vscode' ? vscode : original.call(this, id, ...args);
    };
    ({ AttPanel } = require(path.join(root, 'src/panel')));
    ({ Context } = require(path.join(root, 'src/context')));
    ({ ProblemTreeProvider } = require(path.join(root, 'src/tree')));
  } finally { Module._load = original; }
  const ui = new AttPanel({ extensionUri: root, panelLayout: () => 'right' });
  const ctx = Object.assign(Object.create(Context.prototype), { storageRoot: dir, _recentTargets: new Map() });
  function cycle() {
    for (let i = 0; i < 500; i++) {
      ui.ensure(true, 2);
      close();
      assert.equal(ui.exists, false);
    }
  }
  function switchTargets(files) {
    for (let i = 0; i < 200; i++) {
      const file = files[i % files.length];
      ctx.currentTarget = ctx.resolveTarget({ scheme: 'file', fsPath: file.sourcePath });
      assert.equal(ctx.currentTarget.problem.id, 1 + i % files.length);
    }
  }
  function tooltips(problems, lists) {
    const tree = Object.create(ProblemTreeProvider.prototype);
    tree.ctx = { store: { lists: () => lists, folderIdOf: () => '' } };
    for (const problem of problems) {
      const tooltip = tree.tooltipFor(problem, false);
      assert.ok(tooltip.value.includes(problem.title));
    }
  }
  return { cycle, switchTargets, tooltips };
}

function sidebar(root) {
  let receive;
  const app = { querySelectorAll: () => [] };
  const window = {
    ATTUtil: { escapeHtml: String }, clearTimeout() {},
    addEventListener(type, fn) { if (type === 'message') receive = fn; },
  };
  const document = { addEventListener() {}, getElementById: id => id === 'app' ? app : null };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'media/tests-view.js'), 'utf8'), {
    window, document, acquireVsCodeApi: () => ({ postMessage() {} }),
  });
  const tests = Array.from({ length: 500 }, (_, i) => ({ input: String(i), output: 'ok' }));
  const cases = tests.map((_, index) => ({ index, pass: true, timeMs: 1 }));
  const state = { key: 'case', revision: 'r1', tests, result: { ts: 1, total: 500, passed: 500, cases } };
  return change => {
    for (let i = 0; i < 50; i++) {
      if (change) state.revision = 'rev' + i;
      receive({ data: { type: 'state', state: structuredClone(state) } });
    }
    assert.match(app.innerHTML, /#500/);
  };
}

function run(root, dir) {
  const { Store } = require(path.join(root, 'src/core/store'));
  const workspace = require(path.join(root, 'src/core/workspace'));
  const { cycle, switchTargets, tooltips } = host(root, path.join(dir, '100'));
  const render = sidebar(root);
  const results = {};
  let count;
  for (const [method, key] of Object.entries({
    readFileSync: 'reads', writeFileSync: 'writes', lstatSync: 'meta',
    statSync: 'meta', existsSync: 'meta', readdirSync: 'dirs',
  })) {
    const original = fs[method];
    fs[method] = function (...args) {
      if (count) count[key]++;
      return original.apply(this, args);
    };
  }
  function measure(name, fn) {
    global.gc();
    const heap = process.memoryUsage().heapUsed;
    count = { reads: 0, writes: 0, meta: 0, dirs: 0 };
    const start = performance.now();
    fn();
    const elapsed = performance.now() - start;
    results[name] = { ...count, ms: +elapsed.toFixed(2), heap: +((process.memoryUsage().heapUsed - heap) / 1048576).toFixed(2) };
    count = null;
    global.gc();
    results[name].retained = +((process.memoryUsage().heapUsed - heap) / 1048576).toFixed(2);
  }
  for (const n of [100, 1000, 10000]) {
    const options = { root: path.join(dir, String(n)) };
    const rows = Array.from({ length: n }, (_, i) => ({
      id: i + 1, title: 'Example ' + i, source_url: 'https://example.org/p/' + i,
      description: '练习题'.repeat(32), tests: [{ input: String(i), output: '42' }], createdAt: 100,
    }));
    const writer = new Store(options);
    measure(n + ' 批量导入', () => assert.equal(writer.upsertProblems(rows).length, n));
    const reader = new Store(options);
    measure(n + ' 冷读', () => assert.equal(reader.problems().length, n));
    measure(n + ' 切题查找', () => {
      for (let i = 0; i < 2000; i++) {
        const row = rows[(i * 7919) % n];
        assert.equal(reader.getProblem(row.id), reader.findBySourceUrl(row.source_url));
      }
    });
    if (n === 10000) {
      const { buildProblemTree } = require(path.join(root, 'src/core/problem-list'));
      const lists = Array.from({ length: 500 }, (_, i) => ({ key: 'set-' + i, name: 'Set ' + i }));
      const problems = rows.map((row, i) => ({ ...row, listKey: lists[i % lists.length].key }));
      measure('10000 树提示', () => tooltips(problems, lists));
      for (const groupBy of ['origin', 'list']) {
        measure(n + ' 分组 ' + groupBy, () => {
          const groups = buildProblemTree(problems, { groupBy, lists });
          assert.ok(groups.length);
        });
      }
    }
    reader.loadProgress();
    measure(n + ' 两窗口', () => {
      for (let i = 1; i <= 10; i++) {
        writer.recordOpened(i);
        reader.refreshIfChanged();
        assert.ok(reader.lastOpenedAt(i));
        assert.equal(reader.getProblem(i).id, i);
      }
    });
    if (n === 100) {
      const files = rows.slice(0, 10).map(p => workspace.scaffoldWorkdir(writer.workDirFor(p), p));
      measure('重开工作目录 100 次', () => {
        for (let i = 0; i < 100; i++) workspace.scaffoldWorkdir(files[i % 10].workDir, rows[i % 10]);
      });
      measure('切换源文件 200 次', () => switchTargets(files));
    }
  }
  measure('500 用例变更 50 次', () => render(true));
  measure('500 用例重复 50 次', () => render(false));
  measure('面板开关 500 次', cycle);
  console.log(JSON.stringify(results));
}

if (process.argv[2] === '--worker') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-bench-'));
  try { run(path.resolve(process.argv[3]), dir); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
} else compare();
