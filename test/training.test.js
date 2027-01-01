'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const vm = require('node:vm');
const { Store } = require('../src/core/store');
const { validProgress, recordRun, MAX_RUNS } = require('../src/core/progress');
const { activityHeatmap } = require('../src/core/activity');
const { analyzeProgress } = require('../src/core/progress-analysis');
const { activeContest, startContest, endContest, scoreRun } = require('../src/core/contest');
const { begin, finish, trainingState } = require('../src/application/training');
const { exampleProblem, importCph } = require('../src/application/imports');
const { diagnose } = require('../src/application/environment');
const judge = require('../src/core/judge');
const { judgeEnvironment } = require('../src/infrastructure/process');
const { runCommand, MAX_OUTPUT_BYTES } = require('../src/engine/services/evaluator');

function library(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-training-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return new Store({ root });
}

const opts = { ids: [1, 2], minutes: 60, name: '练习' };
const problem = id => ({ id, title: '题 ' + id });

test('本地日历按周一排列，闰日、跨年、月度合计和首次通过独立于最近 500 次运行', () => {
  const input = { verdict: 'AC', problemId: 1 };
  let p = { problems: {}, activity: {}, runs: [] };
  for (let i = 0; i <= MAX_RUNS; i++) {
    p = recordRun(p, input, new Date(2024, 1, 29, 23, 59)).progress;
  }
  p = recordRun(p, { ...input, problemId: 2 }, new Date(2024, 2, 1, 0, 1)).progress;
  p = recordRun(p, input, new Date(2025, 0, 1)).progress;
  assert.equal(p.runs.length, 500);
  const calendar = activityHeatmap(p.activity, 2024);
  assert.equal(calendar.offset, 0);
  assert.equal(calendar.days.length, 366);
  assert.deepEqual(calendar.days[59], { date: '2024-02-29', runs: 501, solved: 1 });
  assert.deepEqual(calendar.months[1], { month: 2, activeDays: 1, runs: 501, solved: 1 });
  assert.deepEqual(calendar.totals, { activeDays: 2, runs: 502, solved: 2 });
  assert.equal(activityHeatmap(p.activity, 2025).days.length, 365);
  assert.deepEqual(activityHeatmap(p.activity, 2025).totals, { runs: 1, solved: 0, activeDays: 1 });
  assert.throws(() => activityHeatmap({}, '2025'), /年份/);
  assert.throws(() => activityHeatmap({}, Infinity), /年份/);
});

test('首过分析只读原进度，坏时间仅由完整且有效的该题明细补证', () => {
  const early = new Date(2024, 2, 1, 10);
  const late = new Date(2024, 2, 2, 11);
  let p = { problems: {}, runs: [], activity: {} };
  for (const at of [early, late]) {
    p = recordRun(p, { problemId: 1, verdict: 'AC' }, at).progress;
  }
  p.problems[1].solvedAt = '2024-02-30T00:00:00Z';
  p.problems[1].lastAt = 'invalid';
  p.runs.reverse();
  const before = structuredClone(p);
  const result = analyzeProgress(p);
  assert.deepEqual(p, before);
  assert.equal(result.problems.get('1').solvedAt, early.toISOString());
  assert.equal(result.problems.get('1').lastAt, late.toISOString());
  assert.deepEqual(result.counted.get('1'), { day: '2024-03-01', time: +early });
  p.runs[1].at = '0001';
  assert.equal(analyzeProgress(p).counted.size, 0);
  p.runs.pop();
  const truncated = analyzeProgress(p);
  assert.equal(truncated.problems.get('1').solvedAt, null);
  assert.equal(truncated.counted.size, 0);
});

test('首个本地 AC、后续 OJ AC 分开记录，赛前发起、其他题、到时和提前结束后的尝试不进比赛', () => {
  const list = startContest([], opts, problem, 1000);
  const ac = { verdict: 'AC', problemId: 1 };
  assert.equal(activeContest(list, 1000).name, '练习');
  assert.equal(scoreRun(list, { ...ac, startedAt: 999 }, 1100), list);
  assert.equal(scoreRun(list, { ...ac, problemId: 3 }, 1200), list);
  const wa = scoreRun(list, { problemId: 1, verdict: 'WA' }, 1300);
  const local = scoreRun(wa, ac, 1400);
  const oj = scoreRun(local, { ...ac, channel: 'oj' }, 1500);
  assert.equal(list[0].problems[0].attempts, 0);
  assert.deepEqual(oj[0].problems[0], {
    ...problem(1), attempts: 3, lastVerdict: 'AC', solvedAt: 1400, firstAc: 'local', beforeAc: 1, ojAccepted: true,
  });
  assert.equal(scoreRun(oj, ac, oj[0].deadline), oj);
  assert.equal(activeContest(oj, oj[0].deadline), null);
  const ended = endContest(oj, list[0].id, 1700);
  assert.equal(scoreRun(ended, ac, 1800), ended);
  assert.throws(() => endContest(ended, 1, 2000), /结束/);
});

test('模拟赛选择校验、持久化、旧窗口冲突与删题编号保留', t => {
  const a = library(t);
  const b = new Store({ root: a.root });
  a.upsertProblems([problem(1), problem(2)]);
  b.loadProgress();
  for (const ids of [[], [1, 1], [3], ['1'], Array.from({ length: 27 }, (_, i) => i + 1)]) {
    assert.throws(() => begin(a, { ...opts, ids }), /题/);
  }
  for (const minutes of [-1, 0, 2.5, 601, NaN]) assert.throws(() => begin(a, { ...opts, minutes }), /时长/);
  a.recordRun({ problemId: 1, verdict: 'AC' });
  const first = begin(a, opts);
  assert.throws(() => begin(b, opts), /进行中/);
  b.recordRun({ problemId: 1, verdict: 'WA' });
  a.recordRun({ problemId: 1, verdict: 'AC', channel: 'oj' });
  a.removeProblem(2);
  const added = a.upsertProblem({ id: 2, title: '新题' });
  assert.notEqual(added.problem.id, 2);
  const review = finish(b, first.id);
  assert.equal(review.problems[0].attempts, 2);
  assert.equal(review.problems[0].firstAc, 'oj');
  assert.equal(review.problems[1].title, '题 2');
  const second = begin(b, { ...opts, ids: [1] });
  assert.throws(() => finish(a, first.id), /结束/);
  const reopened = new Store({ root: a.root });
  const history = trainingState(reopened).contests;
  assert.equal(history[0].id, second.id);
  assert.equal(history[0].problems[0].attempts, 0);
  assert.deepEqual(history[1], review);
  assert.ok(validProgress({ runs: [] }));
  assert.ok(!validProgress({ contests: [{}] }));
});

test('滚动保留 20 场复盘，进行中的比赛统计不会随历史运行淘汰', () => {
  let p = { problems: {}, activity: {}, runs: [], contests: [] };
  for (let i = 0; i < 22; i++) p.contests = startContest(p.contests, opts, problem, i * 3600000);
  assert.equal(p.contests.length, 20);
  assert.equal(p.contests[0].id, 22);
  const when = new Date(p.contests[0].start + 500);
  for (let i = 0; i < 510; i++) p = recordRun(p, { problemId: 1, verdict: i === 0 ? 'AC' : 'WA' }, when).progress;
  assert.equal(p.contests[0].problems[0].attempts, 510);
  assert.equal(p.contests[0].problems[0].solvedAt, when.getTime());
  assert.equal(p.runs.length, 500);
});

test('离线向导重复使用同一例题，CPH 快照按来源保留 ATT 内容', t => {
  const s = library(t);
  const id = exampleProblem(s);
  assert.equal(exampleProblem(s), id);
  assert.equal(s.getProblem(id).tests.length, 3);
  const t1 = { kind: 'standalone', cphSource: 'linked', problem: { title: '题目', source_url: 'https://example.org/a' }, tests: [{ input: '1', output: '1' }] };
  const saved = importCph(s, t1).problem;
  s.updateProblem(saved.id, { title: 'ATT 自定义' });
  assert.equal(importCph(s, { ...t1, tests: [{ input: '2', output: '2' }] }).created, false);
  assert.equal(s.getProblem(saved.id).title, 'ATT 自定义');
  assert.deepEqual(s.getProblem(saved.id).tests, t1.tests);
  delete t1.problem.source_url;
  assert.ok(importCph(s, t1).created);
  assert.equal(importCph(s, t1).created, false);
});

test('诊断只使用内置代码，不展示自定义参数、环境值或运行输出，未信任时跳过', async t => {
  const s = library(t);
  const run = t.mock.method(judge, 'runTests', async ({ language }) =>
    ({ verdict: language === 'cpp' ? 'CE' : 'AC', compileError: 'fake-output' }));
  const options = { root: s.root, healthy: true, compiler: { extraArgs: ['fake-flag'] }, cph: { installed: true }, receiver: { port: 27121 }, language: 'cpp' };
  await diagnose({ ...options, trusted: false });
  assert.equal(run.mock.callCount(), 0);
  const report = await diagnose({ ...options, trusted: true });
  assert.equal(run.mock.callCount(), 4);
  assert.equal(report.find(r => r.name.includes('默认')).ok, false);
  assert.equal(report.find(r => r.name === 'Companion').ok, true);
  assert.doesNotMatch(JSON.stringify(report), /fake-output|fake-flag/);
  assert.ok(run.mock.calls.every(c => !c.arguments[0].compileOptions.extraArgs?.includes('fake-flag')));
});

test('编译与运行进程只保留工具链所需变量，标准输出超限会提前终止', async () => {
  const env = judgeEnvironment('/fixture', { PATH: '/bin', OTHER: 'fake-private', PYTHONPATH: 'fake-path', TMP: 'old' });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.TMP, '/fixture');
  assert.doesNotMatch(JSON.stringify(env), /fake/);
  const r = await runCommand(process.execPath, ['-e', 'process.stdout.write("a".repeat(2100000));setTimeout(()=>{},30000)'], { timeout: 10000 });
  assert.ok(r.outputExceeded);
  assert.equal(r.stdout.length, MAX_OUTPUT_BYTES);
  assert.equal(r.timeOut, false);
  assert.ok(r.time < 9900);
});

test('真实训练页面脚本渲染热力图、比赛与报告，题名及诊断内容按文本转义', t => {
  const store = library(t);
  const html = '<b>fixture</b>';
  const { problem } = store.upsertProblem({ title: html });
  store.recordRun({ problemId: problem.id, verdict: 'AC', title: html });
  begin(store, { ...opts, ids: [problem.id], name: html });
  const handlers = {}, sent = [];
  const app = { addEventListener: (k, fn) => { handlers[k] = fn; } };
  const window = { addEventListener: app.addEventListener, ATTUtil: { escapeHtml: s => String(s).replaceAll('<', '&lt;') } };
  const js = fs.readFileSync(path.join(__dirname, '../media/training.js'), 'utf8');
  vm.runInNewContext(js, {
    window, document: { getElementById: () => app }, setInterval: () => 1, clearInterval() {},
    acquireVsCodeApi: () => ({ postMessage: m => sent.push(structuredClone(m)) }),
  });
  assert.equal(sent.shift().type, 'ready');
  const state = trainingState(store);
  const show = tab => handlers.message({ data: { type: 'state', tab, state } });
  show('stats');
  assert.equal(app.innerHTML.match(/data-act="day"/g).length, state.calendar.days.length);
  assert.match(app.innerHTML, /月度统计表/);
  assert.ok(!app.innerHTML.includes(html));
  handlers.change({ target: { id: 'year', value: '2024' } });
  assert.deepEqual(sent.pop(), { type: 'refresh', year: 2024 });
  show('contest');
  assert.match(app.innerHTML, /countdown/);
  assert.ok(!app.innerHTML.includes(html));
  show('guide');
  handlers.message({ data: { type: 'report', rows: [{ name: 'C++', ok: false, detail: html }] } });
  assert.match(app.innerHTML, /请检查/);
  assert.ok(!app.innerHTML.includes(html));
});
