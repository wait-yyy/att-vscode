'use strict';

// 执行真实侧栏脚本。只模拟 Webview 消息、计时器及本组交互用到的 DOM。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function sidebar(memory = {}) {
  const events = {};
  const sent = [];
  const runButton = { id: 'tv-run' };
  const app = { querySelectorAll: (selector) => selector.includes('#tv-run') ? [runButton] : [] };
  const hint = {};
  const recovery = {};
  const on = (name, listener) => { events[name] = listener; };
  const document = {
    addEventListener: on,
    querySelectorAll: () => [],
    getElementById: (id) => ({ app, 'tv-hint': hint, 'tv-recovery': recovery })[id],
  };
  const window = {
    ATTUtil: { escapeHtml: String },
    addEventListener: on,
    setTimeout: (fn) => { events.timer = fn; return 1; },
    clearTimeout: () => { delete events.timer; },
  };
  const acquireVsCodeApi = () => ({
    getState: () => structuredClone(memory.state),
    setState: (state) => { memory.state = structuredClone(state); },
    postMessage: (data) => sent.push(structuredClone(data)),
  });
  const source = fs.readFileSync(path.join(__dirname, '../media/tests-view.js'), 'utf8');
  vm.runInNewContext(source, { window, document, acquireVsCodeApi });
  const ready = sent.pop();
  assert.equal(ready.type, 'ready');
  const receive = (data) => events.message({ data });
  const show = (key, input, cphSource) => receive({
    type: 'state', state: { key, revision: key + input, tests: [{ input, output: 'ok' }], cphSource },
  });
  const edit = (value) => events.input({ target: { tagName: 'TEXTAREA', dataset: { field: 'input', index: '0' }, value } });
  const click = (id, dataset = {}) => events.click({ target: { closest: (s) => s === 'button' ? { id, dataset } : null } });
  return { app, sent, events, receive, show, edit, click, hint, recovery, runButton, ready };
}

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
