'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/core/store');
const { recordRun } = require('../src/core/progress');
const { startContest } = require('../src/core/contest');
const { activityHeatmap } = require('../src/core/activity');
const { preview, listBackups } = require('../src/application/calibration');
const { analyzeCalibration } = require('../src/core/calibration');
const backups = require('../src/infrastructure/storage/progress-backups');

function history() {
  let p = { problems: {}, activity: {}, runs: [], migrations: { source: { ids: { 7: 1 } } }, extra: { keep: 1 } };
  for (const [problemId, at] of [
    [1, new Date(2023, 11, 31, 23, 55)], [1, new Date(2024, 0, 1)],
    [2, new Date(2024, 1, 29, 12)], [2, new Date(2024, 1, 29, 12)],
    [3, new Date(2024, 1, 29, 13)],
  ]) {
    p = recordRun(p, { problemId, title: '同名', verdict: 'AC' }, at).progress;
  }
  p.activity['2024-01-01'].solved = 1;
  p.activity['2024-02-29'].solved = 3;
  p.activity['2024-02-29'].legacy = '原有字段';
  return p;
}

const active = () => true;
const bytes = store => fs.readFileSync(store.progressFile);
const backupPath = (store, name) => path.join(store.root, 'backups', 'calibration', name);

function fixture(t, data = history()) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-calibrate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new Store({ root });
  fs.writeFileSync(store.progressFile, '\uFEFF' + JSON.stringify(data) + '\r\n');
  return store;
}

test('只读预览、跨年和闰日同刻同名题、二次零变化、恢复和撤销恢复按原字节往返', t => {
  const store = fixture(t);
  const before = bytes(store);
  const old = store.loadProgress();
  const version = store.progressSnapshot().version;
  const p = preview(store);
  assert.equal(store.progressSnapshot().version, version);
  assert.deepEqual(bytes(store), before);
  assert.deepEqual(fs.readdirSync(store.root), ['progress.json']);
  assert.deepEqual(p.days.map(d => [d.period, d.before, d.after, d.ids]), [
    ['2023-12-31', 1, 1, ['1']], ['2024-01-01', 1, 0, ['1']], ['2024-02-29', 3, 2, ['2']],
  ]);
  assert.match(p.days[1].reason, /#1 首过 2023-12-31/);
  assert.deepEqual(p.totals.map(d => [d.period, d.before, d.after, d.runs]), [
    ['2023', 1, 1, 1], ['2023-12', 1, 1, 1], ['2024', 4, 2, 4], ['2024-01', 1, 0, 1], ['2024-02', 3, 2, 3],
  ]);
  assert.equal(p.changeCount, 2);
  const saved = p.apply(active);
  assert.deepEqual(listBackups(store), [saved]);
  assert.deepEqual(Buffer.from(backups.readBackup(store.root, saved).data.before), before);
  assert.deepEqual(old.activity, history().activity);
  const changed = bytes(store);
  const expected = history();
  expected.activity['2024-01-01'].solved = 0;
  expected.activity['2024-02-29'].solved = 2;
  assert.deepEqual(JSON.parse(changed), expected);
  assert.equal(activityHeatmap(store.loadProgress().activity, 2024).totals.solved, 2);
  const again = preview(store);
  assert.equal(again.changeCount, 0);
  assert.equal(again.apply(active), undefined);
  assert.deepEqual(listBackups(store), [saved]);
  const restore = preview(store, saved);
  assert.deepEqual(bytes(store), changed);
  assert.deepEqual(restore.days.map(d => [d.before, d.after]), [[1, 1], [0, 1], [2, 3]]);
  assert.equal(restore.totals.find(d => d.period === '2024').after, 4);
  const undo = restore.apply(active);
  assert.deepEqual(bytes(store), before);
  assert.deepEqual(store.loadProgress().activity, history().activity);
  preview(store, undo).apply(active);
  assert.deepEqual(bytes(store), changed);
});

test('超过 500 条只剩日汇总，未判明的首过、部分日期和无效日期均保留', t => {
  const p = history();
  for (let i = 0; i < 501; i++) {
    Object.assign(p, recordRun(p, { problemId: 4, verdict: 'WA' }, new Date(2025, 11, 31, 2, 0, i)).progress);
  }
  assert.equal(p.runs.length, 500);
  p.activity['2025-02-29'] = { runs: 11, solved: 3 };
  p.problems[1].solvedAt = '未知';
  const store = fixture(t, p);
  const plan = preview(store);
  assert.equal(plan.changeCount, 0);
  assert.ok(plan.days.every(row => row.status === '明细不足' && row.before === row.after));
  assert.match(plan.days.at(-1).reason, /500\/501/);
  assert.equal(plan.totals.find(row => row.period === '2024').after, 4);
  assert.ok(plan.unresolved.some(row => row.ids.includes('1')));
  assert.ok(plan.unresolved.some(row => row.reason.includes('2025-02-29')));
  const summaries = fixture(t, { activity: { '2018-01-01': { runs: 700, solved: 88 } } });
  assert.match(preview(summaries).days[0].reason, /0\/700/);
  assert.equal(preview(summaries).days[0].after, 88);
  assert.deepEqual(fs.readdirSync(summaries.root), ['progress.json']);
});

test('沿用运行时本地日期，完整明细可补证坏首过时间，正常复刷不重复扣减', () => {
  const p = history();
  p.problems[1].solvedAt = '无效';
  p.runs[0].at = '2024-01-01T05:00:00Z';
  p.runs[1].at = '2024-01-01T07:00:00Z';
  p.activity['2024-02-29'].solved = 2;
  const original = structuredClone(p);
  const { days } = analyzeCalibration(p);
  assert.deepEqual(p, original);
  assert.deepEqual(days.map(d => d.after), [1, 0, 2]);
  assert.match(days[1].reason, /2023-12-31/);
  assert.equal(days[2].status, '一致');
});

test('冲突时间、无法分配给题目的重复、无来源首过和计数异常只提示', () => {
  for (const change of [
    p => { p.runs[0].at = 'bad'; },
    p => { p.runs[0].verdict = 'WA'; },
    p => { p.runs.shift(); p.problems[1].attempts = 1; },
    p => { p.problems[1].attempts = 1; },
    p => { p.activity['2023-12-31'].runs = 0; },
    p => { p.problems[1].solvedAt = p.runs[1].at; },
    p => { delete p.problems[1]; },
    p => { p.activity['2023-12-31'].solved = 0; },
    p => { p.activity['2024-01-01'].solved = -1; },
    p => { p.activity['2024-01-01'].solved = 3; },
    p => { p.runs[1].verdict = 'WA'; },
  ]) {
    const p = history();
    change(p);
    const day = analyzeCalibration(p).days[1];
    assert.equal(day.status, '疑似异常');
    assert.equal(day.after, day.before);
  }
  const p = history();
  p.runs.push({ ...p.runs.at(-1) });
  p.activity['2024-02-29'].runs++;
  assert.equal(analyzeCalibration(p).days.at(-1).status, '疑似异常');
});

test('只修正可证实的日期，不触碰同期缺明细汇总、比赛和迁移标记', t => {
  const p = history();
  p.activity['2024-01-01'].runs = 800;
  p.contests = startContest([], { ids: [1], minutes: 10 }, () => ({ title: '练习' }));
  const store = fixture(t, p);
  const plan = preview(store);
  assert.equal(plan.changeCount, 1);
  plan.apply(active);
  p.activity['2024-02-29'].solved--;
  assert.deepEqual(JSON.parse(bytes(store)), p);
});

test('空库不创建目录，损坏进度即使配置了容错回调也不能按空库处理', t => {
  const tmp = fixture(t);
  const empty = new Store({ root: path.join(tmp.root, 'missing') });
  assert.equal(preview(empty).changeCount, 0);
  assert.deepEqual(listBackups(empty), []);
  assert.ok(!fs.existsSync(empty.root));
  const store = new Store({ root: tmp.root, onReadError() {} });
  for (const bad of ['{', '[]', '{"activity":42}', '{"runs":[null]}', '{"contests":[{}]}']) {
    fs.writeFileSync(store.progressFile, bad);
    assert.throws(() => preview(store), /进度格式无效/);
    assert.equal(bytes(store).toString(), bad);
  }
});

test('确认前的取消、切库及其他窗口更新在创建备份之前中止', t => {
  const store = fixture(t);
  const plan = preview(store);
  assert.throws(() => plan.apply(() => false), /变化/);
  const other = new Store({ root: store.root });
  other.recordRun({ problemId: 1, verdict: 'WA' });
  const after = bytes(store);
  assert.throws(() => plan.apply(active), /预览后/);
  assert.deepEqual(bytes(store), after);
  assert.deepEqual(listBackups(store), []);
  const newer = preview(store);
  fs.renameSync(store.progressFile, path.join(store.root, 'previous.json'));
  fs.writeFileSync(store.progressFile, after);
  assert.throws(() => newer.apply(active), /预览后/);
});

test('备份目录不可用、创建后回读被破坏，均拒绝写进度', t => {
  const store = fixture(t);
  const before = bytes(store);
  const dir = path.join(store.root, 'backups');
  fs.writeFileSync(dir, 'blocked');
  assert.throws(() => preview(store).apply(active), /备份写入/);
  assert.deepEqual(bytes(store), before);
  fs.unlinkSync(dir);
  const sync = fs.fsyncSync;
  t.mock.method(fs, 'fsyncSync', fd => { fs.ftruncateSync(fd, 1); sync(fd); });
  assert.throws(() => preview(store).apply(active), /回读校验/);
  assert.deepEqual(bytes(store), before);
});

test('损坏、错库、非法路径、预览后备份损坏都不能恢复', t => {
  const store = fixture(t);
  const name = preview(store).apply(active);
  const corrected = bytes(store);
  const other = fixture(t);
  fs.writeFileSync(other.progressFile, corrected);
  fs.mkdirSync(path.dirname(backupPath(other, name)), { recursive: true });
  fs.copyFileSync(backupPath(store, name), backupPath(other, name));
  assert.throws(() => preview(other, name), /不属于当前题库/);
  assert.throws(() => preview(store, '../progress.json'), /备份损坏/);
  const restore = preview(store, name);
  const file = backupPath(store, name);
  const bad = JSON.parse(fs.readFileSync(file));
  bad.data.before = '{}';
  fs.writeFileSync(file, JSON.stringify(bad));
  assert.throws(() => restore.apply(active), /备份损坏/);
  assert.throws(() => preview(store, name), /备份损坏/);
  assert.deepEqual(bytes(store), corrected);
  assert.deepEqual(bytes(other), corrected);
});

test('备份即使校验和自洽，也拒绝夹带迁移信息变更', t => {
  const store = fixture(t);
  const name = preview(store).apply(active);
  const corrected = bytes(store);
  const file = backupPath(store, name);
  const { data } = backups.readBackup(store.root, name);
  data.before = JSON.stringify({ ...history(), migrations: {} });
  fs.writeFileSync(file, JSON.stringify({ data, checksum: backups.digest(JSON.stringify(data)) }));
  assert.throws(() => preview(store, name), /首过数以外/);
  assert.deepEqual(bytes(store), corrected);
});

test('备份目录被联接到库外，写入和枚举都被拒绝', t => {
  const store = fixture(t);
  const other = fixture(t);
  const original = bytes(store);
  fs.symlinkSync(other.root, path.join(store.root, 'backups'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => preview(store).apply(active), /备份写入/);
  assert.throws(() => listBackups(store), /符号链接或目录联接/);
  assert.deepEqual(bytes(store), original);
  assert.deepEqual(fs.readdirSync(other.root), ['progress.json']);
});

test('仓储替换失败保留原进度和可校验备份，不留下写锁', t => {
  const store = fixture(t);
  const original = bytes(store);
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === store.progressFile) throw new Error('模拟写入失败');
    return rename(from, to);
  });
  assert.throws(() => preview(store).apply(active), /模拟写入失败/);
  assert.deepEqual(bytes(store), original);
  const saved = listBackups(store);
  assert.equal(saved.length, 1);
  assert.deepEqual(Buffer.from(backups.readBackup(store.root, saved[0]).data.before), original);
  assert.equal(fs.existsSync(path.join(store.root, '.write.lock')), false);
  assert.equal(preview(store).changeCount, 2);
});

for (const kind of ['成绩', '比赛', '迁移']) {
  test('恢复预览之前或之后新增' + kind + '均不会被旧备份覆盖', t => {
    const store = fixture(t);
    const name = preview(store).apply(active);
    const restore = preview(store, name);
    const peer = new Store({ root: store.root });
    const current = peer.loadProgress();
    if (kind === '成绩') peer.recordRun({ problemId: 4, verdict: 'AC' });
    if (kind === '比赛') peer.saveProgress({ ...current, contests: startContest([], { minutes: 5, ids: [1] }, () => ({ title: 'A' })) });
    if (kind === '迁移') peer.saveProgress({ ...current, migrations: { ...current.migrations, other: {} } });
    const after = bytes(store);
    assert.throws(() => preview(store, name), /已停止恢复/);
    assert.throws(() => restore.apply(active), /预览后进度已更新/);
    assert.deepEqual(bytes(store), after);
    assert.deepEqual(listBackups(store), [name]);
  });
}

test('备份后外部改写，仓储最终提交前仍会拒绝冲突', t => {
  const store = fixture(t);
  const before = bytes(store);
  const modified = Buffer.concat([before, Buffer.from(' ')]);
  const stage = store.writeProgressSnapshot.bind(store);
  t.mock.method(store, 'writeProgressSnapshot', (...args) => {
    stage(...args);
    fs.writeFileSync(store.progressFile, modified);
  });
  assert.throws(() => preview(store).apply(active), /另一个窗口/);
  assert.deepEqual(bytes(store), modified);
  assert.equal(listBackups(store).length, 1);
});
