'use strict';

// 执行真实侧栏脚本。只模拟 Webview 消息、计时器及本组交互用到的 DOM。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { judgeOutput } = require('../src/core/output-comparison');
const { selectionOf, nextSelection } = require('../src/application/output-diff');

function sidebar(memory = {}) {
  const events = {};
  const sent = [];
  const editing = [];
  const runButton = { id: 'tv-run' };
  const app = { querySelectorAll: (selector) => selector.includes('#tv-run') ? [runButton] : [] };
  const hint = {};
  const recovery = {};
  const diff = { querySelectorAll: () => [], contains: () => false };
  const on = (name, listener) => { events[name] = listener; };
  const document = {
    addEventListener: on,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: (id) => ({ app, 'tv-hint': hint, 'tv-recovery': recovery, 'od-0': diff })[id],
  };
  const window = {
    ATTUtil: { escapeHtml: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') },
    addEventListener: on,
    setTimeout: (fn) => { events.timer = fn; return 1; },
    clearTimeout: () => { delete events.timer; },
  };
  const acquireVsCodeApi = () => ({
    getState: () => structuredClone(memory.state),
    setState: (state) => { memory.state = structuredClone(state); },
    postMessage: (data) => (data.type === 'editing' ? editing : sent).push(structuredClone(data)),
  });
  for (const file of ['output-diff.js', 'tests-view.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../media', file), 'utf8');
    vm.runInNewContext(source, { window, document, acquireVsCodeApi });
  }
  const ready = sent.pop();
  assert.equal(ready.type, 'ready');
  const receive = (data) => events.message({ data });
  const show = (key, input, cphSource) => receive({
    type: 'state', state: { key, revision: key + input, tests: [{ input, output: 'ok' }], cphSource },
  });
  const edit = (value) => events.input({ target: { tagName: 'TEXTAREA', dataset: { field: 'input', index: '0' }, value } });
  const click = (id, dataset = {}) => events.click({ target: { closest: (s) => s === 'button' ? { id, dataset } : null } });
  const action = name => events.click({ target: { closest: selector => {
    if (selector === 'button') return { dataset: { diff: name } };
    if (selector === '.tv-card') return { dataset: { index: '0' } };
  } } });
  return { app, sent, editing, events, receive, show, edit, click, hint, recovery, runButton, ready, action, diff };
}

test('测试侧栏只给当前平台标签添加图标，切换到本地题后清除', () => {
  const v = sidebar();
  v.receive({ type: 'state', state: { key: 'a', ojLabel: '洛谷', tests: [] } });
  assert.match(v.app.innerHTML, /data-oj="洛谷">洛谷<\/span>/);
  v.receive({ type: 'state', state: { key: 'b', tests: [] } });
  assert.doesNotMatch(v.app.innerHTML, /data-oj=/);
});

test('未核验的侧栏匹配不报可靠通过，已核验的来源按文本显示，输入改变立即失效', () => {
  const result = { verdict: 'AC', passed: 1, total: 1, cases: [{ index: 0, pass: true, timeMs: 1 }] };
  const row = { input: '1', output: '2', answerSource: 'ai', verified: false };
  const v = sidebar();
  v.receive({ type: 'state', state: { key: 'a', revision: '1', tests: [row], result } });
  assert.match(v.app.innerHTML, /含未验证的期望值/);
  assert.match(v.app.innerHTML, /匹配 · 未验证/);
  assert.doesNotMatch(v.app.innerHTML, /PASS|全部通过/);
  const { verifiedTest } = require('../src/core/problem-record');
  const checked = verifiedTest({ ...row, answerSource: 'reference' }, { name: '<b>.py', version: 'a'.repeat(64) });
  v.receive({ type: 'state', state: { key: 'b', revision: '2', tests: [checked], result } });
  assert.match(v.app.innerHTML, /参考解 · 已核验 · &lt;b&gt;.py/);
  assert.match(v.app.innerHTML, /PASS/);
  v.edit('x');
  v.events.timer();
  assert.equal(v.sent[0].tests[0].verified, false);
  assert.equal(v.sent[0].tests[0].reference, undefined);
});

test('AI 答案来源随草稿恢复，首次编辑即通知宿主，修改输入或输出均撤销核验', () => {
  for (const field of ['input', 'output']) {
    const memory = {};
    const v = sidebar(memory);
    const row = { input: 'x', output: 'y', answerSource: 'ai', verified: true };
    const state = { key: 'a', revision: 'v1', tests: [row, { input: 'a', output: 'b' }] };
    v.receive({ type: 'state', state });
    assert.match(v.app.innerHTML, /答案来源 · AI · 未验证/);
    for (const value of ['z', 'zz']) v.events.input({ target: { tagName: 'TEXTAREA', dataset: { field, index: '0' }, value } });
    assert.deepEqual(v.editing, [{ type: 'editing', key: 'a' }]);
    assert.equal(v.sent.length, 0);
    v.events.timer();
    const answerSource = field === 'output' ? 'manual' : 'ai';
    assert.deepEqual(v.sent[0].tests, [{ ...row, [field]: 'zz', answerSource, verified: false }, state.tests[1]]);
    const restored = sidebar(memory);
    restored.receive({ type: 'state', state });
    assert.match(restored.app.innerHTML, field === 'output' ? /手动修改 · 未验证/ : /AI · 未验证/);
  }
});

function resultView(output, stdout, extra = {}, mode) {
  const row = { index: 0, exitCode: extra.code ?? 0, ...extra, ...judgeOutput(output, { code: 0, stdout, ...extra }, mode) };
  const view = sidebar();
  const state = { key: 'A', revision: '1', tests: [{ input: '', output }],
    result: { ts: 1, cases: [{ ...row, diff: selectionOf(row) }] } };
  view.receive({ type: 'state', state: structuredClone(state) });
  return { ...view, row, state };
}

test('首差、所属数字、导航、复制和 AI 使用同一游标，过期回包不串卡', () => {
  const v = resultView('00123\nx3', '00128\nx8');
  assert.match(v.app.innerHTML, /第 1 行第 5 列/);
  assert.match(v.app.innerHTML, /od-token">0012<mark>3<\/mark>/);
  assert.match(v.app.innerHTML, /od-token">0012<mark>8<\/mark>/);
  assert.equal(v.sent.length, 0);
  v.action('next');
  const request = v.sent.shift();
  assert.deepEqual(request, { type: 'difference', key: 'A', index: 0, action: 'next', cursor: selectionOf(v.row).cursor });
  const diff = nextSelection(v.row);
  v.receive({ ...request, diff });
  assert.match(v.diff.innerHTML, /第 2 行第 2 列/);
  assert.match(v.diff.innerHTML, /x<mark>8/);
  const snapshot = v.diff.innerHTML;
  v.receive({ ...request, diff: nextSelection(v.row) });
  assert.equal(v.diff.innerHTML, snapshot);
  for (const action of ['copy', 'debug']) {
    v.action(action);
    assert.deepEqual(v.sent.shift(), { ...request, action, cursor: diff.cursor });
  }
  v.edit('未保存');
  assert.deepEqual(v.sent.shift(), { ...request, action: 'edit', cursor: diff.cursor });
  v.action('debug');
  v.action('copy');
  assert.equal(v.sent.length, 0);
  v.show('B', '未运行');
  assert.equal(v.sent[0].tests[0].input, '未保存');
  v.receive({ ...request, cursor: diff.cursor, diff: selectionOf(v.row) });
  assert.doesNotMatch(v.app.innerHTML, /output-diff/);
  assert.equal(v.diff.innerHTML, snapshot);
});

test('缺行、多余、空输出、行尾和保留的空白有独立标记；恶意文本不可执行', () => {
  for (const [expected, actual, pattern] of [
    ['a\nb\nc', 'a\nc', /实际缺少[\s\S]*∅ 缺口/],
    ['a\nc', 'a\nb\nc', /实际多余/],
    ['a', '', /∅ 空输出/],
    ['a\nb', 'a', /↵ 行尾[\s\S]*⟂ 输出结束/],
    ['abc', 'abc\n', /⟂ 输出结束[\s\S]*↵ 行尾/],
  ]) assert.match(resultView(expected, actual, {}, 'strict').app.innerHTML, pattern);
  const v = resultView('\n  \nx\t3\n', 'x 3');
  assert.match(v.app.innerHTML, /第 3 行第 2 列/);
  assert.match(v.app.innerHTML, /<mark>⇥<\/mark>/);
  v.action('spaces');
  assert.match(v.diff.innerHTML, /aria-pressed="true"/);
  assert.match(v.diff.innerHTML, /<mark>·<\/mark>/);
  const attack = '</textarea><img src=x onerror=alert(1)><script>x</script>';
  const evil = resultView('a' + attack, 'b' + attack, { stderr: attack });
  assert.doesNotMatch(evil.app.innerHTML, /<img|<script/);
  assert.match(evil.app.innerHTML, /&lt;img/);
});

test('超长行按需展开，布局与折叠均保留码点位置，片段截断独立于 OLE', () => {
  const prefix = '😀'.repeat(100000);
  const v = resultView(prefix + '3', prefix + '8');
  for (const action of ['layout', 'expand', 'more', 'spaces', 'expand']) {
    v.action(action);
    assert.match(v.diff.innerHTML, /od-columns/);
    assert.match(v.diff.innerHTML, /第 1 行第 100001 列/);
    assert.match(v.diff.innerHTML, /<mark>8<\/mark>/);
    assert.doesNotMatch(v.diff.innerHTML, /\p{Surrogate}/u);
  }
  assert.ok(v.diff.innerHTML.length < 3000);
  assert.equal(v.sent.length, 0);
  const missing = resultView('a'.repeat(300), '');
  assert.match(missing.app.innerHTML, /差异片段截断/);
  assert.doesNotMatch(missing.app.innerHTML, /超过 2 MiB/);
});

test('默认忽略的空白、RE、OLE、TLE 都没有 WA 操作，stderr 单独超限仍可比较', () => {
  for (const [actual, extra, badge] of [['\n42\t  \r\n', {}, 'PASS'], ['wrong', { code: 2 }, 'RE'],
    ['wrong', { outputExceeded: true, truncated: true }, 'OLE'], ['wrong', { timeOut: true }, 'TLE']]) {
    const v = resultView('42', actual, extra);
    assert.match(v.app.innerHTML, new RegExp('>' + badge + '<'));
    assert.doesNotMatch(v.app.innerHTML, /output-diff|>WA</);
    v.action('debug');
    assert.equal(v.sent.length, 0);
  }
  const v = resultView('42', '43', { truncated: true });
  assert.match(v.app.innerHTML, /output-diff/);
  assert.match(v.app.innerHTML, /标准错误超过/);
});

test('旧版路径草稿只迁入当前来源一次，换来源后不会复用', () => {
  const memory = { state: { drafts: [{ key: 'work:a', seq: 1, revision: 'old', tests: [{ input: '手动编辑' }] }] } };
  const v = sidebar(memory);
  v.show('work:a#1', 'disk');
  v.receive({ type: 'state', state: { key: 'work:a#1', legacyKey: 'work:a', tests: [], revision: 'old' } });
  assert.match(v.app.innerHTML, /手动编辑/);
  assert.equal(v.runButton.disabled, true);
  assert.equal(memory.state.drafts[0].key, 'work:a#1');
  v.show('work:a#2', 'new');
  assert.doesNotMatch(v.app.innerHTML, /手动编辑/);
  assert.equal(v.sent.length, 0);
});

test('侧栏重建恢复未确认草稿，禁止自动重放，重试成功后清理缓存', () => {
  const memory = {};
  const initial = sidebar(memory);
  initial.show('a', 'old');
  initial.edit('draft');
  initial.events.pagehide();
  const v = sidebar(memory);
  assert.deepEqual(v.ready.drafts, [{ key: 'a', seq: initial.sent[0].seq }]);
  v.show('a', 'disk');
  assert.match(v.app.innerHTML, /draft/);
  assert.equal(v.runButton.disabled, true);
  v.edit('next');
  v.events.blur();
  assert.equal(v.sent.length, 0);
  const reopened = sidebar(memory);
  reopened.show('a', 'disk');
  assert.match(reopened.app.innerHTML, /next/);
  reopened.click('tv-retry');
  const save = reopened.sent[0];
  assert.equal(save.revision, 'aold');
  reopened.receive({ type: 'saved', key: 'a', seq: save.seq, ok: true, revision: 'new' });
  assert.deepEqual(memory.state.drafts, []);
});

test('重复的测试状态保留编辑控件，新版本刷新，判题结果依序号对应', () => {
  const v = sidebar();
  v.show('a', 'old');
  let writes = 0;
  let html = '';
  Object.defineProperty(v.app, 'innerHTML', { set(value) { writes++; html = value; } });
  v.show('a', 'old');
  assert.equal(writes, 0);
  v.show('a', 'new');
  assert.equal(writes, 1);
  v.receive({ type: 'state', state: { key: 'a', revision: 'anew', tests: [{ input: 'new' }],
    result: { ts: 10, total: 1, passed: 1, cases: [{ index: 0, pass: true, timeMs: 5 }] } } });
  assert.match(html, /tv-card pass/);
  assert.equal(writes, 2);
});

test('实际侧栏脚本在切题前向原文件保存，失败草稿能跨题恢复，失焦不重复提交', () => {
  const v = sidebar();
  v.show('file:a', '旧样例', 'linked');
  assert.match(v.hint.textContent, /CPH 样例/);
  v.edit('我的修改');
  v.show('file:b', '新题');
  assert.equal(v.sent.length, 1);
  const save = v.sent[0];
  assert.equal(save.key, 'file:a');
  assert.equal(save.tests[0].input, '我的修改');
  v.receive({ type: 'saved', key: save.key, seq: save.seq, ok: false });
  assert.match(v.app.innerHTML, /新题/);
  v.show('file:a', '别处修改', 'linked');
  assert.match(v.app.innerHTML, /我的修改/);
  assert.equal(v.recovery.hidden, false);
  assert.equal(v.runButton.disabled, true);
  v.events.blur();
  v.events.pagehide();
  v.click('tv-run');
  assert.equal(v.sent.length, 1);
  v.click('tv-reload');
  assert.equal(v.sent[1].type, 'reloadTests');
  v.receive({ type: 'reloaded', state: { key: save.key, tests: [{ input: '磁盘用例' }], revision: 'new' }, seq: save.seq });
  assert.equal(v.recovery.hidden, true);
  assert.equal(v.runButton.disabled, false);
  assert.match(v.app.innerHTML, /磁盘用例/);
  v.events.blur();
  assert.equal(v.sent.length, 3);
  assert.deepEqual(v.sent[2], { type: 'reloadApplied', key: save.key, seq: save.seq });
});

test('侧栏在运行前保存，只接受最后一次回执，重试成功后可以切回 CPH 样例', () => {
  const v = sidebar();
  v.show('file:a', '1', 'override');
  v.edit('2');
  v.events.timer();
  v.edit('3');
  v.click('tv-run');
  assert.deepEqual(v.sent.map((m) => m.type), ['save', 'save', 'run']);
  assert.equal(v.sent[1].previous, v.sent[0].seq);
  const ack = (m, ok) => v.receive({ type: 'saved', key: m.key, seq: m.seq, ok, revision: 'saved' });
  ack(v.sent[0], true);
  ack(v.sent[1], false);
  assert.equal(v.recovery.hidden, false);
  v.click('tv-retry');
  assert.equal(v.sent[3].tests[0].input, '3');
  ack(v.sent[3], true);
  assert.equal(v.recovery.hidden, true);
  v.click('tv-cph');
  assert.equal(v.sent.at(-1).type, 'followCph');
  assert.equal(v.sent.at(-1).key, 'file:a');
});

test('保存过程中继续输入，失败后增删用例和切题都保留最新草稿，等待主动重试', () => {
  const v = sidebar();
  v.show('file:a', '最初版本');
  v.edit('第一次编辑');
  v.events.timer();
  const save = v.sent[0];
  v.edit('保存期间输入');
  v.receive({ type: 'saved', key: save.key, seq: save.seq, ok: false });
  assert.equal(v.recovery.hidden, false);
  v.events.timer?.();
  v.show('file:b', '另一题');
  v.show('file:a', '磁盘内容');
  assert.match(v.app.innerHTML, /保存期间输入/);
  v.edit('失败后输入');
  v.click('tv-add');
  v.click('tv-add');
  v.click('', { action: 'delete', index: '1' });
  v.events.blur();
  v.show('file:b', '另一题');
  v.show('file:a', '磁盘内容');
  assert.equal(v.sent.length, 1);
  assert.match(v.app.innerHTML, /失败后输入/);
  assert.equal(v.recovery.hidden, false);
  v.click('tv-retry');
  assert.equal(v.sent.length, 2);
  assert.deepEqual(v.sent[1].tests, [{ input: '失败后输入', output: 'ok' }, { input: '', output: '' }]);
});

test('连续保存的后一版失败，重试沿用前一版实际写入的版本，过期的读取确认不能丢弃新输入', () => {
  const v = sidebar();
  v.show('file:a', '初始');
  v.edit('第一版');
  v.events.timer();
  v.edit('第二版');
  v.events.timer();
  v.receive({ type: 'saved', key: 'file:a', seq: v.sent[0].seq, ok: true, revision: 'first' });
  v.receive({ type: 'saved', key: 'file:a', seq: v.sent[1].seq, ok: false, revision: 'first' });
  v.click('tv-reload');
  v.edit('第三版');
  v.receive({ type: 'reloaded', state: { key: 'file:a', tests: [{ input: '磁盘' }] }, seq: v.sent[2].seq });
  v.show('file:b', '别的题');
  v.show('file:a', '磁盘');
  assert.match(v.app.innerHTML, /第三版/);
  assert.equal(v.recovery.hidden, false);
  v.click('tv-retry');
  assert.equal(v.sent.at(-1).revision, 'first');
});

test('接近 2 MiB 的末端差异、组合标记和编译失败不会丢失位置或误显操作', () => {
  const prefix = 'x'.repeat(2 * 1024 * 1024 - 1);
  const v = resultView(prefix + '3', prefix + '8');
  assert.match(v.app.innerHTML, /第 1 行第 2097152 列/);
  v.action('expand');
  v.action('more');
  assert.match(v.diff.innerHTML, /<mark>8<\/mark>/);
  v.action('expand');
  assert.ok(v.diff.innerHTML.length < 3000);
  const unicode = resultView('中😀e\u0301\tA', '中😀e\u0301\tB');
  assert.match(unicode.app.innerHTML, /第 1 行第 6 列/);
  const view = sidebar();
  view.receive({ type: 'state', state: { key: 'a', revision: '0', tests: [{ input: 'x', output: '42' }],
    result: { ts: 1, verdict: 'CE', cases: [], compileError: 'fixture' } } });
  assert.doesNotMatch(view.app.innerHTML, /data-diff=|output-diff|>WA</);
});

for (const field of ['input', 'output']) {
  test('运行期间编辑 ' + field + ' 后忙碌刷新、旧成绩和迟到回执不能覆盖新输入', () => {
    const v = sidebar();
    const state = { key: 'a', revision: 'old', busy: '运行中', tests: [{ input: 'other', output: 'other' }] };
    v.receive({ type: 'state', state: structuredClone(state) });
    v.events.input({ target: { tagName: 'TEXTAREA', dataset: { field, index: '0' }, value: 'changed' } });
    assert.deepEqual(v.editing, [{ type: 'editing', key: 'a' }]);
    v.receive({ type: 'state', state: { ...state, busy: '', result: { ts: 9, verdict: 'AC', cases: [{ index: 0, pass: true }] } } });
    assert.match(v.app.innerHTML, /changed/);
    assert.doesNotMatch(v.app.innerHTML, /data-run-result|>PASS</);
    v.events.timer();
    const first = v.sent.at(-1);
    assert.equal(first.tests[0][field], 'changed');
    v.events.input({ target: { tagName: 'TEXTAREA', dataset: { field, index: '0' }, value: 'newer' } });
    v.events.timer();
    const last = v.sent.at(-1);
    v.receive({ type: 'saved', key: 'a', seq: first.seq, ok: true, revision: 'stale' });
    v.show('a', 'stale');
    assert.match(v.app.innerHTML, /newer/);
    assert.equal(last.tests[0][field], 'newer');
  });
}
