'use strict';

// node scripts/stress-host.js --panel。探针只插入隔离扩展副本，直接操作真实 DOM。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

function probe(api) {
  let failure = '';
  window.addEventListener('error', e => { failure = e.error?.name + ' ' + e.filename.split('/').pop().split('?')[0] + ':' + e.lineno; });
  const get = id => document.getElementById(id);
  window.addEventListener('message', ({ data }) => {
    if (data.type !== 'probe') return;
    const { click, values, twice, narrow } = data;
    const main = document.querySelector('main');
    if (narrow) main.style.maxWidth = '260px';
    if (data.expandShrink) get('shrink-settings').querySelector('summary').click();
    for (const [key, value] of Object.entries(values || {})) {
      const input = get(key);
      if (typeof value === 'boolean') input.checked = value;
      else input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const enabled = [...document.querySelectorAll('button:enabled, #ai-draft input:enabled')].map(node => node.id);
    const first = document.querySelector('#history-list button:last-child');
    const next = document.querySelector('[data-diff="next"]');
    if (first && !first.disabled) enabled.push('original');
    if (next && !next.disabled) enabled.push('next');
    const ids = ['round', 'phase', 'failed', 'passed', 'roundSeed', 'latest', 'times', 'elapsed',
      'percent', 'diagnostic', 'actual-language', 'summary', 'history-feedback', 'history-description',
      'history-warning', 'history-diff', 'raw-input', 'raw-reference', 'raw-actual',
      'shrink-status', 'shrink-original', 'shrink-best', 'ai-status', 'history-analysis-text'];
    const text = Object.fromEntries(ids.map(id => [id, get(id).textContent]));
    let perf;
    if (!get('performance').hidden) {
      const table = get('perf-table');
      const chart = get('perf-chart');
      const points = [...chart.querySelectorAll('title')].map(node => node.textContent);
      const rows = [...table.tBodies].map(body => [...body.rows].map(row =>
        [...row.cells].map(cell => cell.textContent)));
      if (data.focus) chart.focus();
      perf = { rows, points, wall: get('perf-wall').textContent, count: get('perf-count').textContent,
        focused: document.activeElement === chart, memory: /内存|MiB|MB/.test(get('performance').textContent),
        lines: [...chart.querySelectorAll('path')].map(line => line.getAttribute('d')),
        sizeDisabled: get('size').disabled };
    }
    if (click) {
      const button = click === 'original' ? first : click === 'next' ? next : get(click);
      button?.click();
      if (twice) button?.click();
    }
    const drafts = [...document.querySelectorAll('#ai-draft textarea')].map(node => node.value);
    api.postMessage({ type: 'probeReply', enabled, text, perf, failure, drafts, round: get('replayRound').value,
      marks: document.querySelectorAll('#history-diff mark').length,
      theme: document.body.className, fits: main.clientWidth > 0 && main.scrollWidth <= main.clientWidth + 1 });
  });
}

function install(ext) {
  const file = path.join(ext, 'media/stress.js');
  const source = fs.readFileSync(file, 'utf8');
  const ready = "api.postMessage({ type: 'ready' });";
  // 探针只装在初始化处，历史增量丢失时也可能重新请求 ready。
  const start = source.lastIndexOf(ready);
  assert.ok(start > 0);
  fs.writeFileSync(file, source.slice(0, start) + '(' + probe.toString() + ')(api);\n  ' + source.slice(start));
  const sidebar = path.join(ext, 'media/tests-view.js');
  fs.writeFileSync(sidebar, fs.readFileSync(sidebar, 'utf8').replace("  post({ type: 'ready'", `
    window.addEventListener('message', ({data}) => {
      if (data.type === 'checkSource') post({type:'answerLabel', label:document.getElementById('tv-answer-1')?.textContent});
    });
    post({ type: 'ready'`));
}

function fixtureApi(vscode, project) {
  const state = { reviews: 0, saved: 0 };
  const window = {
    tabGroups: vscode.window.tabGroups, showTextDocument: vscode.window.showTextDocument, withProgress: vscode.window.withProgress,
    async showOpenDialog() {
      return state.pick ? [vscode.Uri.file(path.join(project, state.pick))] : undefined;
    },
    async showSaveDialog({ defaultUri }) {
      return vscode.Uri.file(path.join(project, 'template-' + path.basename(defaultUri.fsPath)));
    },
    async showInformationMessage(_, options, yes) {
      assert.ok(options.modal && options.detail.includes('主种子 轮次 规模 本轮种子'));
      state.saved++;
      return state.cancel ? undefined : yes;
    },
    async showWarningMessage(message, confirm) {
      if (!confirm) { state.warning = message; return; }
      await delay(90);
      const doc = vscode.window.activeTextEditor?.document;
      assert.equal(doc?.uri.scheme, 'att-stress');
      assert.match(message, /完整审阅/);
      const preview = doc.getText().replace(/\r\n/g, '\n');
      if (message.includes('自定义校验') || message.includes('所选程序的校验')) {
        assert.ok(preview.includes(fs.readFileSync(path.join(project, state.pick), 'utf8')));
      }
      for (const role of ['generator', 'actual', 'reference']) {
        if (confirm.includes('调试') && role !== 'actual') continue;
        if (state.drafts?.[role]) {
          const skipped = role === 'generator' && message.includes('跳过生成器');
          assert.equal(preview.includes(state.drafts[role]), !skipped);
          assert.match(preview, /当前题「Sum1」/);
          continue;
        }
        const file = state.sources ? state.sources[role] : path.join(project, 'template-' + role + '.py');
        if (role === 'generator' && message.includes('跳过生成器')) assert.ok(!preview.includes(file));
        else assert.ok(preview.includes(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')));
      }
      state.review = message;
      state.reviews++;
      await state.onReview?.();
      return state.reject ? undefined : confirm;
    },
    async showQuickPick(items, options) {
      assert.match(options.title, /加入第 1 轮/);
      assert.deepEqual(items, ['取消', '确认追加']);
      state.confirmations = (state.confirmations || 0) + 1;
      return items[state.accept ? 1 : 0];
    },
  };
  const env = { clipboard: { async writeText(value) { state.clip = value; } } };
  return { workspace: vscode.workspace, Uri: vscode.Uri, ProgressLocation: vscode.ProgressLocation, ViewColumn: vscode.ViewColumn, window, state, env,
    extensions: vscode.extensions, debug: vscode.debug };
}

async function exercise({ root, ctx, ui, vscode, log, phase }) {
  const exec = vscode.commands.executeCommand;
  const project = path.join(root, 'project');
  const file = role => path.join(project, 'template-' + role + '.py');
  const panel = ctx.stressPanel;
  const wait = async (predicate, action) => {
    for (let i = 0; i < (phase.startsWith('debug') || phase === 'ai' ? 900 : 260); i++) {
      if (predicate()) return;
      await delay(50);
    }
    throw Error(action + ' 超时，状态 ' + panel.run.phase + ' ' + (panel.run.error || panel.error || ''));
  };
  await exec('att.stress.open');
  await wait(() => panel.ready, '打开面板');
  const surface = panel.panel;
  await exec('att.stress.open');
  assert.equal(panel.panel, surface);
  let reply;
  const listener = surface.webview.onDidReceiveMessage(m => { if (m.type === 'probeReply') reply = m; });
  async function dom(click, options = {}) {
    reply = null;
    assert.ok(await surface.webview.postMessage({ type: 'probe', click, ...options }));
    await wait(() => reply, click || 'DOM');
    assert.ok(!reply.failure, reply.failure);
    if (click) assert.ok(reply.enabled.includes(click), click + ' 不可用，' + reply.text.phase);
    return reply;
  }
  async function choose(action) {
    const before = panel.epoch;
    await dom(action);
    await wait(() => panel.epoch > before && !panel.picking, action);
  }
  const idle = () => panel.run.phase === 'idle' && !ctx.tasks.running.has('stress');
  async function run(click, options) {
    const before = panel.epoch;
    await dom(click, options);
    await wait(() => panel.epoch > before && idle(), click);
    assert.ok(panel.run.stats, panel.run.error || panel.run.message);
    return dom();
  }

  if (phase === 'ai') return require('./stress-ai-host').exercise({
    ctx, ui, vscode, log, panel, dom, run, choose, wait, idle, exec,
  });
  if (phase === 'shrink') return require('./shrink-host').exercise({
    ctx, ui, vscode, log, panel, dom, run, choose, wait, project, idle,
  });
  if (phase.startsWith('debug')) return require('./debug-host').exercise({
    root, ctx, ui, vscode, log, panel, dom, run, choose, wait, project, idle, phase,
  });
  if (phase) return require('./counterexamples-host').exercise({
    root, ctx, ui, vscode, log, phase, panel, dom, run, choose, wait, project, exec,
  });
  assert.ok(!(await dom()).enabled.includes('start'));
  await choose('actual-current');
  assert.equal(panel.files.actual, ctx.currentTarget.filePath);
  await choose('generator-current');
  assert.match(panel.error, /不同/);
  await choose('actual-pick');
  assert.equal(panel.files.actual, ctx.currentTarget.filePath);
  ui.pick = 'generator.py';
  await choose('generator-pick');
  assert.ok(panel.files.generator.endsWith('generator.py'));
  ui.cancel = true;
  await choose('reference-template');
  assert.ok(!fs.existsSync(file('reference')));
  ui.cancel = false;
  for (const role of ['actual', 'reference', 'generator']) await choose(role + '-template');
  const actual = fs.readFileSync(file('actual'), 'utf8');
  fs.appendFileSync(file('actual'), '# keep\n');
  await choose('actual-template');
  assert.match(panel.error, /未覆盖/);
  assert.equal(fs.readFileSync(file('actual'), 'utf8'), actual + '# keep\n');
  log('真实面板复用、当前源、冲突、文件选择与取消、模板确认与拒绝覆盖通过');
  assert.ok(!(await dom(null, { values: { seed: -1 } })).enabled.includes('start'));
  const ok = await run('start', { twice: true, values: { seed: 42, rounds: 5, timeoutMs: 3000 } });
  assert.equal(ui.reviews, 1);
  assert.equal(ok.text['actual-language'], 'Python');
  assert.equal(ok.text.passed, '5');
  assert.equal(ok.text.percent, '100%');
  assert.match(ok.text.times, /待测 \d+ ms.*参考 \d+ ms/);
  assert.ok(ok.enabled.includes('start') && !ok.enabled.includes('pause'));
  assert.ok(!(await dom(null, { values: { sizes: '8,8' } })).enabled.includes('start'));
  assert.ok(!(await dom(null, { values: { sizes: '8,32', rounds: 1 } })).enabled.includes('start'));
  const generator = fs.readFileSync(file('generator'), 'utf8');
  fs.writeFileSync(file('generator'), '_,r,n,s=map(int,input().split())\nprint(*[(s+i)%17 for i in range(n)])');
  fs.writeFileSync(file('actual'), 'total=0\nfor x in input().split(): total+=int(x)\nprint(total)');
  const compared = await run('start', { values: { sizes: '256， 8', rounds: 6 } });
  assert.equal(compared.perf.count, '6 对 / 已完成 6 轮');
  assert.ok(compared.perf.sizeDisabled && !compared.perf.memory);
  const { groups, wallMs } = ctx.stressResult.result.performance;
  assert.deepEqual(groups.map(g => [g.size, g.samples]), [[8, 3], [256, 3]]);
  assert.ok(compared.perf.wall.startsWith('墙钟 ' + wallMs + ' ms'));
  assert.equal(compared.perf.rows.length, 3);
  assert.equal(compared.perf.points.length, 4);
  assert.equal(compared.perf.lines.length, 2);
  for (const line of compared.perf.lines) assert.match(line, /^M.+L/);
  for (const [i, g] of groups.entries()) {
    const [a, b] = compared.perf.rows[i + 1];
    assert.deepEqual(a.slice(0, 2), [String(g.size), '3 / 3']);
    for (const [metrics, row] of [[g.actual, a.slice(2)], [g.reference, b]]) {
      const [role, mean] = row;
      assert.deepEqual(row.slice(1), [metrics.totalMs / 3, metrics.minMs, metrics.maxMs, metrics.totalMs]
        .map(n => String(Number(n.toFixed(2)))));
      assert.ok(compared.perf.points.includes(role + ' · 规模 ' + g.size + ' · ' + mean + ' ms'));
    }
  }
  for (const [theme, name] of [['Default Light Modern', 'vscode-light'], ['Default High Contrast', 'vscode-high-contrast'],
    ['Default Dark Modern', 'vscode-dark']]) {
    await vscode.workspace.getConfiguration('workbench').update('colorTheme', theme, vscode.ConfigurationTarget.Global);
    await delay(650);
    const view = await dom(null, { narrow: true, focus: true });
    assert.ok(view.theme.includes(name), name);
    assert.ok(view.fits && view.perf.focused, '260px 宽度与图表焦点');
    assert.deepEqual(view.perf.points, compared.perf.points);
  }
  const repeated = await run('replay', { values: { replayRound: 6 } });
  assert.equal(repeated.perf.rows[0][0][0], '256');
  assert.match(repeated.perf.rows[0][2][0], /样本不足/);
  assert.equal(ctx.stressResult.result.lastRound.input.trim().split(' ').length, 256);
  fs.writeFileSync(file('actual'), 'xs=list(map(int,input().split()))\nprint(sum(xs)+int(len(xs)==32))');
  const gap = await run('start', { values: { sizes: '8 32 256', rounds: 3, stopOnFailure: false } });
  assert.equal(gap.perf.points.length, 4);
  assert.match(gap.perf.rows[2][2][0], /无可比样本.*输出不一致 1/);
  for (const line of gap.perf.lines) assert.match(line, /^M[^L]+M[^L]+$/);
  log('性能比较 8、256 各 3 对，图点、数值表、墙钟一致，三主题 260px、焦点、按规模重放和失败断线通过');
  fs.writeFileSync(file('generator'), generator);
  fs.writeFileSync(file('actual'), actual.replace('a + b', 'a + b + int(a == 3)'));
  const fail = await run('start', { values: { mode: 'strict', sizes: '', rounds: 5, stopOnFailure: true } });
  assert.equal(fail.text.round, '3 / 5');
  assert.equal(fail.text.percent, '60%');
  assert.equal(fail.text.failed, '1');
  assert.equal(fail.text.roundSeed, '3668340053');
  assert.equal(fail.round, '3');
  assert.ok(fail.enabled.includes('failure'));
  const before = ctx.stressResult;
  assert.equal(before.result.config.mode, 'strict');
  const replay = await run('replay');
  assert.equal(replay.text.round, '3');
  assert.match(replay.text.summary, /输入一致/);
  assert.equal(ctx.stressResult, before);
  const changed = await run('replay', { values: { seed: 43, size: 51, replayRound: 4 } });
  assert.equal(changed.text.passed, '1');
  assert.equal(changed.text.round, '4');
  assert.match(changed.text.summary, /主种子 43/);
  log('模板 5/5、快速连点只启动一次、严格模式第 3 轮即停、首错重放与修改参数通过');

  const startPaused = async () => {
    await dom('start', { values: { stopOnFailure: false } });
    await wait(() => panel.run.phase === 'running', '开始');
    const active = await dom('pause', { twice: true });
    assert.ok(!active.enabled.includes('start') && !active.enabled.includes('resume'));
    await wait(() => panel.run.phase === 'paused', '暂停');
    const paused = await dom();
    assert.ok(paused.enabled.includes('resume') && paused.enabled.includes('stop') && !paused.enabled.includes('pause'));
  };
  await startPaused();
  await dom('resume');
  await wait(idle, '继续');
  assert.equal(ctx.stressResult.result.completed, 5);
  assert.equal(ctx.stressResult.result.failed, 1);
  await startPaused();
  await dom('stop');
  await wait(idle, '终止');
  assert.equal(ctx.stressResult.result.state, 'cancelled');
  assert.equal((await dom()).perf.count, '0 对 / 已完成 0 轮');
  const originalPath = process.env.PATH;
  try {
    process.env.PATH = project;
    const missing = await run('start');
    assert.match(missing.text.latest, /编译 CE/);
    assert.match(missing.perf.rows[0][2][0], /无可比样本/);
    assert.match(missing.text.diagnostic, /PATH|工具链/);
    assert.ok(missing.enabled.includes('start'));
  } finally { process.env.PATH = originalPath; }
  fs.writeFileSync(file('actual'), 'raise RuntimeError("fixture error")\n');
  const crash = await run('start', { values: { stopOnFailure: true } });
  assert.match(crash.text.latest, /待测解 RE/);
  assert.match(crash.text.diagnostic, /fixture error/);
  assert.deepEqual(crash.perf.rows[0][0].slice(-3), ['0', '1', '0']);
  assert.deepEqual(crash.perf.rows[0][1].slice(-3), ['0', '0', '0']);
  assert.ok(crash.fits);
  log('真实暂停、继续跑满、暂停后终止、隔离进程缺少编译命令与运行异常恢复通过');

  const marker = path.join(project, 'pid');
  fs.writeFileSync(file('generator'), 'import os,time\nwith open(' + JSON.stringify(marker) +
    ', "w") as f: f.write(str(os.getpid()))\ntime.sleep(20)\n');
  await dom('start', { values: { timeoutMs: 15000 } });
  await wait(() => fs.existsSync(marker) && fs.statSync(marker).size > 0, '生成器启动');
  const pid = Number(fs.readFileSync(marker, 'utf8'));
  const previous = ctx.stressResult;
  listener.dispose();
  surface.dispose();
  await wait(() => !panel.panel, '关闭面板');
  await exec('att.stress.open');
  await wait(() => panel.ready && idle(), '重开与回收');
  assert.deepEqual(panel.files, {});
  assert.ok(!panel.run.stats && ctx.stressResult === previous);
  assert.ok(pid > 1);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(ctx.tasks.cleanups.size, 0);
  log('关闭时终止真实生成器并回收 PID，重开无过期回写');
}

module.exports = { install, fixtureApi, exercise };
