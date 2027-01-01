'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Store, readJson } = require('../src/core/store');
const { migrateLibrary, migrationReport } = require('../src/core/library');
const { recordRun } = require('../src/core/progress');
const { activityHeatmap } = require('../src/core/activity');
const { trainingState } = require('../src/application/training');
const { preview, listBackups } = require('../src/application/calibration');

function library(t, id) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-first-ac-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new Store({ root });
  store.upsertProblem({ id, title: '同名', source_url: 'https://example.org/shared' });
  return store;
}

function runInZone(zone, script, ...args) {
  const result = spawnSync(process.execPath, ['-e', script, ...args], {
    cwd: path.resolve(__dirname, '..'), windowsHide: true, timeout: 15000, maxBuffer: 16384,
    env: { TZ: zone, SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir() },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
}

test('上海首过明细淘汰后，三个时区迁移均保留相邻日期的另一题首过', t => {
  const old = library(t, 42);
  old.upsertProblem({ id: 99, title: '同名', source_url: 'https://example.org/other' });
  runInZone('Asia/Shanghai', `
    const { Store } = require('./src/core/store');
    const { recordRun } = require('./src/core/progress');
    const store = new Store({ root: process.argv[1] });
    let p = store.loadProgress();
    function add(problemId, at, verdict = 'AC') {
      p = recordRun(p, { problemId, verdict }, new Date(at)).progress;
    }
    add(99, '2024-01-31T00:15:00+08:00');
    add(42, '2024-02-01T00:15:00+08:00');
    for (let i = 0; i < 500; i++) add(42, Date.UTC(2024, 1, 3, 12, 0, i), 'WA');
    store.saveProgress(p);
  `, old.root);
  const original = readJson(old.progressFile);
  assert.equal(original.runs.length, 500);
  assert.ok(original.runs.every(r => r.verdict === 'WA'));
  assert.equal(original.activity['2024-01-31'].solved, 1);
  assert.equal(original.activity['2024-02-01'].solved, 1);
  for (const [zone, winter, summer] of [['UTC', 12, 12], ['America/Los_Angeles', 4, 5], ['Asia/Shanghai', 20, 20]]) {
    const target = library(t, 7);
    const first = new Date('2023-12-25T12:00Z');
    target.saveProgress(recordRun(target.loadProgress(), { problemId: 7, verdict: 'AC' }, first).progress);
    runInZone(zone, `
      const assert = require('node:assert/strict');
      const { migrateLibrary } = require('./src/core/library');
      const [, dest, old, winter, summer] = process.argv;
      assert.equal(new Date('2024-01-01T12:00Z').getHours(), Number(winter));
      assert.equal(new Date('2024-07-01T12:00Z').getHours(), Number(summer));
      assert.deepEqual(migrateLibrary(dest, old).ids, {42: 7, 99: 99});
    `, target.root, old.root, String(winter), String(summer));
    const merged = new Store({ root: target.root });
    const p = merged.loadProgress();
    assert.deepEqual(p.activity['2024-01-31'], { runs: 1, solved: 1 }, zone);
    assert.deepEqual(p.activity['2024-02-01'], { runs: 1, solved: 0 }, zone);
    assert.equal(p.problems[7].solvedAt, first.toISOString());
    assert.equal(p.problems[7].solvedDate, '2023-12-25');
    assert.equal(p.problems[99].solvedDate, '2024-01-31');
    assert.equal(p.problems[7].attempts, 502);
    assert.equal(p.problems[7].lastVerdict, 'WA');
    assert.ok(p.runs.length === 500 && p.runs.every(r => r.problemId === '7'));
    const calendar = activityHeatmap(p.activity, 2024);
    assert.deepEqual(calendar.months.slice(0, 2).map(m => m.solved), [1, 0]);
    assert.deepEqual(calendar.totals, { runs: 502, solved: 1, activeDays: 3 });
    assert.deepEqual(trainingState(merged, 2024).calendar, calendar);
    assert.equal(preview(merged).changeCount, 0);
  }
  assert.deepEqual(readJson(old.progressFile), original);
});

function pair(t) {
  const target = library(t, 7);
  const old = library(t, 42);
  const first = new Date('2024-02-01T12:00Z');
  target.saveProgress(recordRun(target.loadProgress(), { problemId: 7, verdict: 'AC' }, first).progress);
  return { target, old };
}

test('旧库只剩 UTC 时刻且日期不明，保留两日原值并在补写报告时保留原因', t => {
  const { target, old } = pair(t);
  old.saveProgress({
    problems: { 42: { solved: true, solvedAt: '2024-02-02T16:15:00Z', attempts: 1 } },
    activity: { '2024-02-02': { runs: 1, solved: 1 }, '2024-02-03': { runs: 1, solved: 1 } },
    runs: [],
  });
  const report = migrateLibrary(target.root, old.root);
  const before = fs.readFileSync(target.progressFile);
  const p = JSON.parse(before);
  assert.equal(p.activity['2024-02-02'].solved, 1);
  assert.equal(p.activity['2024-02-03'].solved, 1);
  assert.deepEqual(report.unresolvedFirstSolves.map(r => [r.oldId, r.id]), [[42, 7]]);
  assert.match(report.unresolvedFirstSolves[0].reason, /日期/);
  const file = migrationReport(target.root, fs.realpathSync(old.root));
  fs.unlinkSync(file);
  assert.equal(migrateLibrary(target.root, old.root).repeated, true);
  assert.deepEqual(readJson(file), report);
  assert.deepEqual(fs.readFileSync(target.progressFile), before);
});

test('首过时间误指仅有另一题 AC 的日期，按完整明细去重，校准不再扣减', t => {
  const { target, old } = pair(t);
  old.upsertProblem({ id: 99, title: '同名', source_url: 'https://example.org/other' });
  const other = '2024-02-03T12:00:00Z';
  old.saveProgress({
    problems: { 42: { solved: true, solvedAt: other, attempts: 1 } },
    activity: { '2024-02-02': { runs: 1, solved: 1 }, '2024-02-03': { runs: 1, solved: 1 } },
    runs: [
      { problemId: '42', at: '2024-02-02T12:00:00Z', date: '2024-02-02', verdict: 'AC' },
      { problemId: '99', at: other, date: '2024-02-03', verdict: 'AC' },
    ],
  });
  migrateLibrary(target.root, old.root);
  const store = new Store({ root: target.root });
  const p = store.loadProgress();
  assert.deepEqual(p.runs.map(r => r.problemId), ['7', '7', '99']);
  assert.equal(p.activity['2024-02-03'].solved, 1);
  assert.equal(p.activity['2024-02-02'].solved, 0);
  assert.equal(preview(store).changeCount, 0);
  assert.deepEqual(listBackups(store), []);
});

test('旧版记录在复刷或合并其他题挤掉首过明细之前，保留原记录的日期', t => {
  for (const byMerge of [false, true]) {
    const { old, target } = pair(t);
    const at = '2024-02-02T16:15:00Z';
    const p = {
      problems: { 42: { solved: true, solvedAt: at, attempts: 500 } },
      activity: { '2024-02-02': { runs: 1, solved: 1 }, '2024-02-03': { runs: 500, solved: 1 } },
      runs: [{ problemId: '42', verdict: 'AC', at, date: '2024-02-03' }],
    };
    for (let i = 1; i < 500; i++) {
      p.runs.push({ problemId: '42', verdict: 'WA', at: new Date(Date.parse(at) + i).toISOString(), date: '2024-02-03' });
    }
    const later = new Date('2024-02-05T12:00Z');
    if (byMerge) {
      old.saveProgress(p);
      const another = library(t, 53);
      another.updateProblem(53, { source_url: 'https://example.org/other' });
      another.saveProgress(recordRun(another.loadProgress(), { problemId: 53, verdict: 'WA' }, later).progress);
      migrateLibrary(old.root, another.root);
    } else {
      old.saveProgress(recordRun(p, { problemId: 42, verdict: 'AC' }, later).progress);
      assert.equal(p.problems[42].solvedDate, undefined, '不修改原对象');
    }
    const saved = readJson(old.progressFile);
    assert.ok(!saved.runs.some(r => r.at === at));
    assert.equal(saved.problems[42].solvedDate, '2024-02-03');
    migrateLibrary(target.root, old.root);
    const merged = readJson(target.progressFile);
    assert.equal(merged.activity['2024-02-02'].solved, 1);
    assert.equal(merged.activity['2024-02-03'].solved, 0);
  }
});

test('部分明细反驳首过时刻、当天只有其他题或日期不可能时都不借用首过', t => {
  const at = '2024-02-03T12:00:00Z';
  const other = { problemId: '99', verdict: 'AC', at, date: '2024-02-03' };
  for (const [solvedAt, runs] of [
    [at, [other]],
    [at, [{ ...other, problemId: '42', verdict: 'WA' }]],
    [at, [{ problemId: '42', date: '2024-02-02', at: '2024-02-02T12:00:00Z', verdict: 'AC' }]],
    ['2024-01-05T12:00:00Z', []],
  ]) {
    const { target, old } = pair(t);
    old.saveProgress({
      problems: { 42: { solved: true, solvedAt, solvedDate: '2024-02-03', attempts: 2 } },
      activity: { '2024-02-02': { runs: 1, solved: 1 }, '2024-02-03': { runs: 1, solved: 1 } },
      runs,
    });
    const report = migrateLibrary(target.root, old.root);
    const p = readJson(target.progressFile);
    assert.equal(p.activity['2024-02-01'].solved, 1);
    assert.equal(p.activity['2024-02-02'].solved, 1);
    assert.equal(p.activity['2024-02-03'].solved, 1);
    assert.equal(report.unresolvedFirstSolves.length, 1);
  }
});

test('当天两题均有 AC，缺少另一题的进度项且首过总数只有一份时不扣减', t => {
  const { target, old } = pair(t);
  old.upsertProblem({ id: 99, title: '同名', source_url: 'https://example.org/other' });
  const at = '2024-02-02T12:00:00Z';
  old.saveProgress({
    problems: { 42: { solved: true, solvedAt: at, attempts: 1 } },
    activity: { '2024-02-02': { runs: 2, solved: 1 } },
    runs: [42, 99].map(id => ({ problemId: String(id), verdict: 'AC', date: '2024-02-02', at })),
  });
  migrateLibrary(target.root, old.root);
  const store = new Store({ root: target.root });
  assert.equal(store.loadProgress().activity['2024-02-02'].solved, 1);
  assert.equal(preview(store).changeCount, 0);
});

test('带显式偏移的旧库首过早于目标，时间和当地日期一起保留，恢复后重试不累加', t => {
  const { target, old } = pair(t);
  const at = '2024-01-01T00:05:00+08:00';
  old.saveProgress({
    problems: { 42: { solved: true, solvedAt: at, attempts: 1 } }, runs: [],
    activity: { '2023-12-31': { runs: 950, solved: 35 }, '2024-01-01': { runs: 1, solved: 1 } },
  });
  const report = migrateLibrary(target.root, old.root);
  const store = new Store({ root: target.root });
  const p = store.loadProgress();
  assert.equal(p.problems[7].solvedAt, at);
  assert.equal(p.problems[7].solvedDate, '2024-01-01');
  assert.deepEqual(p.activity['2023-12-31'], { runs: 950, solved: 35 });
  assert.equal(p.activity['2024-02-01'].solved, 0);
  assert.equal(preview(store).changeCount, 0);
  const repeat = recordRun(p, { problemId: 7, verdict: 'AC' }, new Date('2024-03-01T10:00Z')).progress;
  repeat.activity['2024-03-01'].solved = 1;
  store.saveProgress(repeat);
  const before = fs.readFileSync(store.progressFile);
  const plan = preview(store);
  assert.deepEqual(plan.days.filter(d => d.before !== d.after).map(d => d.period), ['2024-03-01']);
  const backup = plan.apply(() => true);
  assert.equal(preview(store).changeCount, 0);
  preview(store, backup).apply(() => true);
  assert.deepEqual(fs.readFileSync(store.progressFile), before);
  assert.deepEqual(migrateLibrary(target.root, old.root), { ...report, repeated: true });
  assert.deepEqual(fs.readFileSync(store.progressFile), before);
});
