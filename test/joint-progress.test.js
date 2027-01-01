'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { Store } = require('../src/core/store');
const { migrateLibrary, migrationReport } = require('../src/core/library');
const { activityHeatmap } = require('../src/core/activity');
const { trainingState } = require('../src/application/training');
const { preview, listBackups } = require('../src/application/calibration');
const { readBackup } = require('../src/infrastructure/storage/progress-backups');

function library(t, ids) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-joint-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new Store({ root });
  for (const id of ids) store.upsertProblem({
    id, title: '同名', source_url: 'https://example.org/' + (id === 42 ? 7 : id),
  });
  return store;
}

function inZone(tz, script, ...args) {
  execFileSync(process.execPath, ['-e', script, ...args.map(String)], {
    env: { TZ: tz, TEMP: os.tmpdir(), TMP: os.tmpdir(), SystemRoot: process.env.SystemRoot },
    windowsHide: true, cwd: path.resolve(__dirname, '..'), timeout: 15000, maxBuffer: 8192,
  });
}

const bytes = store => fs.readFileSync(store.progressFile);
const disk = store => JSON.parse(bytes(store));
const day = n => '2024-02-0' + n;
const row = (id, n, verdict = 'AC') => ({
  problemId: String(id), verdict, at: day(n) + 'T12:00:00Z', date: day(n),
});

function calendar(store, expected) {
  const { activity } = disk(store);
  assert.deepEqual(Object.fromEntries(Object.entries(activity).map(([d, a]) => [d, a.solved])), expected);
  for (const year of new Set(Object.keys(expected).map(d => Number(d.slice(0, 4))))) {
    const months = Array(12).fill(0);
    for (const [d, n] of Object.entries(expected)) {
      if (d.startsWith(String(year))) months[Number(d.slice(5, 7)) - 1] += n;
    }
    for (const result of [activityHeatmap(activity, year), trainingState(store, year).calendar]) {
      for (const d of result.days) assert.equal(d.solved, expected[d.date] ?? 0, d.date);
      assert.deepEqual(result.months.map(m => m.solved), months);
      assert.equal(result.totals.solved, months.reduce((a, b) => a + b, 0));
    }
  }
}

test('01 · 跨库时区、冬夏令时及 500 条边界独立核对首过和训练统计', t => {
  const zones = [['Asia/Shanghai', 20, 20], ['UTC', 12, 12], ['America/Los_Angeles', 4, 5]];
  for (const [i, size] of [499, 500, 501, 502, 620, 1001].entries()) {
    const old = library(t, [42, 99]);
    const dest = library(t, [7]);
    const seed = `
      const {Store} = require('./src/core/store');
      const {recordRun} = require('./src/core/progress');
      const store = new Store({root: process.argv[1]});
      let p = store.loadProgress();
      const add = (problemId, at, verdict = 'AC') => {
        p = recordRun(p, {problemId, verdict}, new Date(at)).progress;
      };
      if (process.argv[2]) {
        add(99, '2024-01-31T00:15:00+08:00');
        add(42, '2024-02-01T00:15:00+08:00');
        for (let j = 2; j < Number(process.argv[2]); j++) add(42, Date.UTC(2024, 2, 10, 10, 0, j), 'WA');
        if (p.runs.some(r => r.problemId === '42' && r.verdict === 'AC')) delete p.problems[42].solvedDate;
      } else {
        add(7, '2023-12-25T23:55:00-08:00');
        add(7, '2024-03-10T01:59:00-08:00', 'RE');
        add(7, '2024-03-10T03:01:00-07:00', 'RE');
      }
      store.saveProgress(p);
    `;
    inZone('Asia/Shanghai', seed, old.root, size);
    inZone('America/Los_Angeles', seed, dest.root);
    const [zone, winter, summer] = zones[i % zones.length];
    inZone(zone, `
      const [, dest, old, w, s] = process.argv;
      const assert = require('node:assert/strict');
      assert.deepEqual([0, 6].map(m => new Date(Date.UTC(2024,m,1,12)).getHours()), [+w, +s]);
      assert.deepEqual(require('./src/core/library').migrateLibrary(dest,old).ids, {42:7,99:99});
    `, dest.root, old.root, winter, summer);
    const store = new Store({ root: dest.root });
    calendar(store, { '2023-12-25': 1, '2024-01-31': 1, '2024-02-01': 0, '2024-03-10': 0 });
    assert.equal(disk(store).problems[7].attempts, size + 2);
    assert.equal(disk(store).runs.length, 500);
    assert.equal(preview(store).changeCount, 0);
  }
});

function migrate(t, attempts, conflict) {
  const dest = library(t, [7]);
  const old = library(t, [42, 99]);
  const first = row(7, 1);
  dest.saveProgress({
    problems: { 7: { solved: true, solvedAt: first.at, attempts: 1 } },
    activity: { [day(1)]: { runs: 1, solved: 1 } }, runs: [first],
  });
  const runs = [row(42, 2), row(99, 3)];
  if (conflict === 'WA' || conflict === 'RE') runs.push(row(42, 4, conflict));
  runs.push(row(42, 5, 'WA'));
  const solvedAt = row(42, conflict === 'other' ? 3 : conflict === 'absent' ? 6 : 4).at;
  old.saveProgress({
    problems: { 42: { solved: true, solvedAt, attempts, note: '保留' } },
    activity: Object.fromEntries(runs.map(r => [r.date, { runs: 1, solved: +(r.verdict === 'AC') }])), runs,
  });
  const report = migrateLibrary(dest.root, old.root);
  return { store: new Store({ root: dest.root }), old, report };
}

test('02 · 完整历史中首过误指 WA、RE、另一题或缺失时刻，校准恢复再迁移', t => {
  for (const reason of ['WA', 'RE', 'other', 'absent']) {
    const extra = ['WA', 'RE'].includes(reason);
    const { store, old, report } = migrate(t, extra ? 3 : 2, reason);
    const dates = { [day(1)]: 1, [day(2)]: 0, [day(3)]: 1, [day(5)]: 0 };
    if (extra) dates[day(4)] = 0;
    calendar(store, dates);
    const p = store.loadProgress();
    assert.deepEqual(report.ids, { 42: 7, 99: 99 });
    assert.equal(p.problems[7].lastVerdict, 'WA');
    assert.equal(p.problems[7].solvedAt, row(7, 1).at);
    assert.equal(p.problems[7].attempts, extra ? 4 : 3);
    assert.equal(p.problems[7].note, '保留');
    assert.equal(preview(store).changeCount, 0);
    p.activity[day(2)].solved = 1;
    store.saveProgress(p);
    const before = bytes(store);
    const plan = preview(store);
    assert.deepEqual(plan.days.filter(d => d.before !== d.after).map(d => d.period), [day(2)]);
    assert.deepEqual(plan.totals.map(r => [r.period, r.before, r.after]), [['2024', 3, 2], ['2024-02', 3, 2]]);
    assert.throws(() => plan.apply(() => false), /变化/);
    assert.deepEqual(listBackups(store), []);
    assert.deepEqual(bytes(store), before);
    const name = preview(store).apply(() => true);
    assert.deepEqual(Buffer.from(readBackup(store.root, name).data.before), before);
    const after = bytes(store);
    calendar(store, dates);
    assert.equal(preview(store).apply(() => true), undefined);
    assert.deepEqual(listBackups(store), [name]);
    const undo = preview(store, name).apply(() => true);
    assert.deepEqual(Buffer.from(readBackup(store.root, undo).data.before), after);
    fs.unlinkSync(migrationReport(store.root, fs.realpathSync(old.root)));
    assert.deepEqual(migrateLibrary(store.root, old.root), { ...report, repeated: true });
    assert.deepEqual(bytes(store), before);
    calendar(store, { ...dates, [day(2)]: 1 });
  }
});

for (const attempts of [1, 3]) {
  test('02 · 尝试数 ' + attempts + ' 与两条明细矛盾，迁移保留后校准也不能扣', t => {
    const { store, report } = migrate(t, attempts, 'other');
    assert.equal(report.unresolvedFirstSolves.length, 1);
    calendar(store, { [day(1)]: 1, [day(2)]: 1, [day(3)]: 1, [day(5)]: 0 });
    const plan = preview(store);
    assert.deepEqual(plan.days.filter(d => d.after !== d.before).map(d => d.period), []);
    assert.match(plan.days.find(d => d.period === day(2)).reason, /保留|无法|冲突/);
  });
}

test('01 → 02 · 复刷只剩 UTC 时刻时，不能拿校准机器的本地日扣除其他题的汇总', t => {
  const store = library(t, [7]);
  const first = row(7, 1);
  const recent = row(7, 2);
  delete recent.date;
  store.saveProgress({
    problems: { 7: { solved: true, solvedAt: first.at, attempts: 2 } }, runs: [first, recent],
    activity: Object.fromEntries([1, 2, 3].map(n => [day(n), { runs: 1, solved: 1 }])),
  });
  inZone('UTC', `
    const {Store} = require('./src/core/store');
    const plan = require('./src/application/calibration').preview(new Store({root:process.argv[1]}));
    require('node:assert/strict').equal(plan.changeCount, 0);
  `, store.root);
});

test('02 · 同日孤立 AC 时间损坏仍占用首过，不能把它让给同源题', t => {
  const dest = library(t, [7]);
  const old = library(t, [42, 99]);
  const saved = row(7, 1);
  dest.saveProgress({
    problems: { 7: { solved: true, solvedAt: saved.at, attempts: 1 } },
    activity: { [day(1)]: { runs: 1, solved: 1 } }, runs: [saved],
  });
  const same = row(42, 2);
  old.saveProgress({
    problems: { 42: { solved: true, solvedAt: same.at, attempts: 1 } },
    activity: { [day(2)]: { runs: 2, solved: 1 } },
    runs: [same, { ...row(99, 2), at: 'invalid' }],
  });
  const report = migrateLibrary(dest.root, old.root);
  const store = new Store({ root: dest.root });
  calendar(store, { [day(1)]: 1, [day(2)]: 1 });
  assert.equal(report.unresolvedFirstSolves.length, 1);
  assert.equal(preview(store).changeCount, 0);
});
