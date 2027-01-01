'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { Store, readJson, writeJson } = require('../src/core/store');
const { migrateLibrary, libraryRoot, legacyRoot, migrationReport } = require('../src/core/library');
const workspace = require('../src/core/workspace');
const { recordRun, todayKey, MAX_RUNS } = require('../src/core/progress');
const { activityHeatmap } = require('../src/core/activity');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-library-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function seed(root, id, title, source_url, code = title) {
  const s = new Store({ root });
  const { problem } = s.upsertProblem({ id, title, source_url, tests: [{ input: title, output: '1' }] });
  const files = workspace.scaffoldWorkdir(s.workDirFor(problem), problem, { templateText: code });
  s.recordRun({ problemId: id, title, verdict: 'AC', passed: 1, total: 1 });
  return files;
}

test('验收 · 目录被另一题占用时重开不会先写模板、题面或样例', t => {
  const root = temp(t);
  const files = seed(root, 1, 'Original', 'https://example.org/A');
  const original = readJson(files.problemPath);
  for (const patch of [{ id: 2 }, { source_url: 'https://example.org/B' }]) {
    const other = { ...original, ...patch, tests: [] };
    assert.throws(() => workspace.scaffoldWorkdir(files.workDir, other, { language: 'python' }), /题目|来源/);
    assert.equal(fs.existsSync(path.join(files.workDir, 'main.py')), false);
    assert.deepEqual(readJson(files.problemPath), original);
    assert.deepEqual(readJson(files.testsPath).tests, original.tests);
  }
});

test('验收 · 同 URL 的精简导入不清空已有题面、样例、限制与标签', t => {
  const store = new Store({ root: temp(t) });
  const url = 'https://example.org/A';
  const { importRecords } = require('../src/application/imports');
  importRecords(store, { url, title: 'A', description: '题面', timeLimit: 3500, tests: [{ input: '1' }], tags: ['dp'] });
  const original = store.findBySourceUrl(url);
  importRecords(store, { url, title: 'A2' });
  const next = store.findBySourceUrl(url);
  assert.equal(next.title, 'A2');
  for (const key of ['description', 'tests', 'time_limit', 'tags']) assert.deepEqual(next[key], original[key], key);
  importRecords(store, { url, name: 'A3', samples: [{ input: '2' }], timeLimitMs: 800 });
  assert.equal(store.findBySourceUrl(url).tests[0].input, '2');
  assert.equal(store.findBySourceUrl(url).time_limit, 800);
});

test('全局目录仅由主目录或绝对路径决定，跨窗口写题和进度不丢失', (t) => {
  const home = temp(t);
  const root = libraryRoot('', home);
  assert.equal(root, path.join(home, '.att'));
  assert.throws(() => libraryRoot('relative'), /绝对/);
  assert.equal(libraryRoot(root), root);
  const a = new Store({ root });
  const b = new Store({ root });
  assert.deepEqual(a.problems(), b.problems());
  a.upsertProblem({ title: 'A' });
  b.upsertProblem({ title: 'B' });
  assert.ok(a.refreshIfChanged());
  assert.deepEqual(a.problems().map((p) => p.title), ['A', 'B']);
  a.loadProgress();
  b.loadProgress();
  a.recordRun({ problemId: 1, verdict: 'AC' });
  b.recordRun({ problemId: 2, verdict: 'WA' });
  a.recordOpened(1);
  assert.equal(a.loadProgress().runs.length, 2);
  assert.equal(a.isSolved(1), true);
  assert.equal(a.isSolved(2), false);
  const old = a.lists();
  b.createList('另一窗口');
  assert.throws(() => a.saveLists(old), /另一个窗口/);
  assert.ok(a.getList('custom:另一窗口'));
  assert.ok(!fs.existsSync(path.join(root, '.write.lock')));
});

test('合并旧库按 URL 去重，同号异题重新编号，源文件与快照不被覆盖', (t) => {
  const dir = temp(t);
  const dest = path.join(dir, 'global');
  const old = path.join(dir, '旧项目', '.att');
  const main = seed(dest, 1, '原有题', 'https://example.org/a', '已有代码');
  const dup = seed(old, 2, '另一份解法', 'https://example.org/a', '旧代码');
  const other = seed(old, 1, '同号新题', 'https://example.org/b');
  const s = new Store({ root: old });
  const folder = s.createFolder('训练');
  const child = s.createFolder('第一轮', folder.id);
  s.setProblemFolder(1, child.id);
  s.addProblemToCollection(2, s.createList('周赛').key);
  workspace.saveWorkdirTests(other.workDir, [{ input: '自测', output: '7' }]);
  fs.mkdirSync(path.join(old, 'templates'));
  fs.writeFileSync(path.join(old, 'templates', 'main.cpp'), '模板');
  assert.equal(legacyRoot(path.dirname(old)), old);
  assert.equal(legacyRoot(old), old);
  const result = migrateLibrary(dest, old);
  assert.deepEqual([result.added, result.merged, result.preserved.length], [1, 1, 1]);
  assert.equal(result.ids[2], 1);
  assert.notEqual(result.ids[1], 1);
  const global = new Store({ root: dest });
  const newId = result.ids[1];
  const newDir = global.findWorkDir(newId);
  assert.match(newDir, /第一轮/);
  assert.equal(workspace.readWorkdir(newDir).problem.id, newId);
  assert.equal(workspace.readWorkdir(newDir).tests[0].input, '自测');
  assert.equal(global.getProblem(1).collections[0], 'custom:周赛');
  assert.equal(fs.readFileSync(main.sourcePath, 'utf8'), '已有代码');
  assert.equal(fs.readFileSync(dup.sourcePath, 'utf8'), '旧代码');
  assert.equal(fs.readFileSync(path.join(dest, 'templates', 'main.cpp'), 'utf8'), '模板');
  const backup = path.join(path.dirname(migrationReport(dest, old)), result.snapshot);
  assert.equal(fs.readFileSync(path.join(backup, path.relative(old, dup.sourcePath)), 'utf8'), '旧代码');
  assert.equal(global.loadProgress().runs.length, 3);
  assert.equal(global.loadProgress().problems[1].attempts, 2);
  assert.ok(global.isSolved(newId));
  assert.equal(migrateLibrary(dest, old).repeated, true);
  assert.equal(new Store({ root: dest }).loadProgress().runs.length, 3);
  assert.throws(() => migrateLibrary(dest, dest), /相同/);
  assert.throws(() => migrateLibrary(path.join(old, 'nested'), old), /包含/);
});

function progressLibrary(root, id, runs, url = 'https://example.org/shared') {
  const store = new Store({ root });
  store.upsertProblem({ id, title: '同名', source_url: url });
  let progress = store.loadProgress();
  for (const [at, verdict = 'AC', channel = 'local'] of runs) {
    progress = recordRun(progress, { problemId: id, verdict, channel }, at).progress;
  }
  store.saveProgress(progress);
  return store;
}

for (const sourceFirst of [true, false]) {
  test(`跨年合并按本地首过日去重，${sourceFirst ? '源库' : '目标库'}更早，重试和报告恢复均幂等`, t => {
    const dir = temp(t);
    const early = new Date(2024, 11, 31, 23, 59);
    const late = new Date(2025, 0, 1, 0, 1);
    const dest = progressLibrary(path.join(dir, 'dest'), 7, [[sourceFirst ? late : early]]);
    const old = progressLibrary(path.join(dir, 'old'), 42, [[sourceFirst ? early : late, 'AC', 'oj']]);
    const sourceBefore = fs.readFileSync(old.progressFile);
    const report = migrateLibrary(dest.root, old.root);
    assert.deepEqual(report.ids, { 42: 7 });
    assert.deepEqual([report.added, report.merged], [0, 1]);
    const file = migrationReport(dest.root, fs.realpathSync(old.root));
    const key = path.basename(path.dirname(file));
    const store = new Store({ root: dest.root });
    const p = store.loadProgress();
    assert.deepEqual(p.migrations[key], report);
    assert.deepEqual(readJson(file), report);
    assert.equal(store.problems().length, 1);
    assert.equal(p.problems[7].attempts, 2);
    assert.equal(p.problems[7].solvedAt, early.toISOString());
    assert.equal(p.problems[7].lastAt, late.toISOString());
    assert.deepEqual(p.runs.map(r => r.problemId), ['7', '7']);
    assert.deepEqual(p.runs.map(r => r.channel), sourceFirst ? ['oj', 'local'] : ['local', 'oj']);
    assert.equal(store.getProgressSummary(early).todaySolved, 1);
    assert.equal(store.getProgressSummary(late).todaySolved, 0);
    for (const [date, solved] of [[early, 1], [late, 0]]) {
      const cal = activityHeatmap(p.activity, date.getFullYear());
      assert.deepEqual(cal.days.find(d => d.date === todayKey(date)), { date: todayKey(date), runs: 1, solved });
      assert.deepEqual(cal.months[date.getMonth()], { month: date.getMonth() + 1, runs: 1, solved, activeDays: 1 });
      assert.deepEqual(cal.totals, { runs: 1, solved, activeDays: 1 });
    }
    for (const lostReport of [false, true]) {
      if (lostReport) fs.unlinkSync(file);
      assert.deepEqual(migrateLibrary(dest.root, old.root), { ...report, repeated: true });
      assert.deepEqual(readJson(file), report);
      assert.deepEqual(new Store({ root: dest.root }).loadProgress(), p);
    }
    assert.deepEqual(fs.readFileSync(old.progressFile), sourceBefore);
  });
}

test('同一时刻的两次 AC 都保留，同日同名异题独立计首过，后续失败只更新最近状态', t => {
  const dir = temp(t);
  const at = new Date(2024, 1, 29, 10);
  const later = new Date(2024, 1, 29, 11);
  const dest = progressLibrary(path.join(dir, 'dest'), 1, [[at]]);
  const old = progressLibrary(path.join(dir, 'old'), 2, [[at], [later, 'WA']]);
  progressLibrary(old.root, 1, [[at]], 'https://example.org/other');
  const report = migrateLibrary(dest.root, old.root);
  const p = new Store({ root: dest.root }).loadProgress();
  assert.equal(report.ids[2], 1);
  assert.notEqual(report.ids[1], 1);
  assert.equal(p.problems[1].attempts, 3);
  assert.equal(p.problems[1].solved, true);
  assert.equal(p.problems[1].lastVerdict, 'WA');
  assert.equal(p.problems[1].lastAt, later.toISOString());
  assert.deepEqual(p.runs.map(r => r.problemId), ['1', '1', String(report.ids[1]), '1']);
  assert.deepEqual(p.activity[todayKey(at)], { runs: 4, solved: 2 });
});

test('首过明细已淘汰或缺失仍按每题时间去重，保留更早汇总和最新 500 条记录', t => {
  const dir = temp(t);
  const first = new Date(2019, 3, 1);
  const other = new Date(2020, 4, 1);
  const recent = new Date(2025, 5, 1);
  const dest = progressLibrary(path.join(dir, 'dest'), 7, [[first]]);
  const prior = dest.loadProgress();
  prior.runs = [];
  prior.activity['2018-03-02'] = { runs: 9, solved: 4 };
  const newest = new Date(+recent + MAX_RUNS);
  dest.saveProgress(recordRun(prior, { problemId: 7, verdict: 'TLE' }, newest).progress);
  const failures = Array.from({ length: MAX_RUNS }, (_, i) => [new Date(+recent + i), 'WA']);
  const old = progressLibrary(path.join(dir, 'old'), 42, [[other], ...failures]);
  assert.ok(old.loadProgress().runs.every(r => r.verdict === 'WA'));
  migrateLibrary(dest.root, old.root);
  const p = new Store({ root: dest.root }).loadProgress();
  assert.equal(p.problems[7].attempts, MAX_RUNS + 3);
  assert.equal(p.problems[7].solvedAt, first.toISOString());
  assert.deepEqual(p.activity, {
    '2018-03-02': { runs: 9, solved: 4 }, '2019-04-01': { runs: 1, solved: 1 },
    '2020-05-01': { runs: 1, solved: 0 }, '2025-06-01': { runs: MAX_RUNS + 1, solved: 0 },
  });
  assert.equal(p.runs.length, MAX_RUNS);
  assert.ok(p.runs.every(r => r.problemId === '7'));
  assert.equal(p.runs[0].at, new Date(+recent + 1).toISOString());
  assert.equal(p.runs.at(-1).verdict, 'TLE');
  assert.equal(p.problems[7].lastVerdict, 'TLE');
});

test('迁移按实际时刻比较带偏移的时间，运行记录与最近状态一致', t => {
  const dir = temp(t);
  const early = '2025-01-01T01:00:00+08:00';
  const late = '2024-12-31T23:00:00Z';
  const dest = progressLibrary(path.join(dir, 'dest'), 1, [[new Date(late)], [new Date(+new Date(late) + 1), 'WA']]);
  const old = progressLibrary(path.join(dir, 'old'), 9, [[new Date(early)]]);
  const source = old.loadProgress();
  Object.assign(source.problems[9], { solvedAt: early, lastAt: early, lastOpenedAt: early });
  source.runs[0].at = early;
  old.saveProgress(source);
  const target = dest.loadProgress();
  target.problems[1].lastOpenedAt = late;
  dest.saveProgress(target);
  migrateLibrary(dest.root, old.root);
  const p = new Store({ root: dest.root }).loadProgress();
  assert.equal(p.problems[1].solvedAt, early);
  assert.equal(p.problems[1].lastVerdict, 'WA');
  assert.equal(p.problems[1].lastOpenedAt, late);
  assert.equal(p.runs[0].at, early);
  assert.equal(p.activity[todayKey(new Date(early))].solved, 1);
  assert.equal(Object.values(p.activity).reduce((n, d) => n + d.solved, 0), 1);
});

test('跨时区迁移沿用首过明细保存的本地自然日，不能扣掉相邻日期的其他首过', t => {
  const dir = temp(t);
  const dest = progressLibrary(path.join(dir, 'dest'), 1, [[new Date(2024, 11, 20)]]);
  const old = progressLibrary(path.join(dir, 'old'), 9, [[new Date(2025, 0, 2, 0, 5)]]);
  const source = old.loadProgress();
  // 原机比当前时区慢一小时。相邻日期还有仅保留在日汇总中的历史题。
  source.runs[0].date = '2025-01-01';
  source.activity = { '2025-01-01': { runs: 1, solved: 1 }, '2025-01-02': { runs: 3, solved: 1 } };
  old.saveProgress(source);
  migrateLibrary(dest.root, old.root);
  const p = new Store({ root: dest.root }).loadProgress();
  assert.deepEqual(p.activity['2025-01-01'], { runs: 1, solved: 0 });
  assert.deepEqual(p.activity['2025-01-02'], { runs: 3, solved: 1 });
});

test('无明细且时间损坏时保留有效状态，不推测重复日期或改写既有日汇总', t => {
  const dir = temp(t);
  const first = new Date(2024, 0, 1);
  const dest = progressLibrary(path.join(dir, 'dest'), 1, [[first]]);
  const old = progressLibrary(path.join(dir, 'old'), 9, [[new Date(2024, 1, 1)]]);
  const source = old.loadProgress();
  Object.assign(source.problems[9], { solvedAt: '0000', lastAt: 'zzz', lastVerdict: 'WA', lastOpenedAt: 'bad' });
  source.runs = [];
  old.saveProgress(source);
  migrateLibrary(dest.root, old.root);
  const p = new Store({ root: dest.root }).loadProgress();
  assert.equal(p.problems[1].solvedAt, first.toISOString());
  assert.equal(p.problems[1].lastAt, first.toISOString());
  assert.equal(p.problems[1].lastVerdict, 'AC');
  assert.equal(p.problems[1].lastOpenedAt, undefined);
  assert.equal(p.problems[1].attempts, 2);
  assert.deepEqual(p.activity, { '2024-01-01': { runs: 1, solved: 1 }, '2024-02-01': { runs: 1, solved: 1 } });
});

test('同日首过数不足时不挪用别题或另一库的计数', t => {
  const dir = temp(t);
  const day = new Date(2024, 6, 15);
  const dest = progressLibrary(path.join(dir, 'dest'), 1, [[day]]);
  progressLibrary(path.join(dir, 'old'), 1, [[day]]);
  const old = progressLibrary(path.join(dir, 'old'), 2, [[day]], 'https://example.org/other');
  const source = old.loadProgress();
  source.activity[todayKey(day)].solved = 1;
  old.saveProgress(source);
  migrateLibrary(dest.root, old.root);
  const p = new Store({ root: dest.root }).loadProgress();
  assert.deepEqual(p.activity[todayKey(day)], { runs: 3, solved: 2 });
});

test('旧索引多个题号映射到同题，没有逐次明细仍保留唯一最早首过', t => {
  const dir = temp(t);
  const dest = progressLibrary(path.join(dir, 'dest'), 3, [[new Date(2025, 2, 1)]]);
  const root = path.join(dir, 'old');
  progressLibrary(root, 5, [[new Date(2025, 0, 1)]]);
  const old = progressLibrary(root, 7, [[new Date(2025, 1, 1)]], 'https://example.org/other');
  old.saveProblems(old.problems().map(item => ({ ...item, source_url: dest.getProblem(3).source_url })));
  for (const store of [dest, old]) store.saveProgress({ ...store.loadProgress(), runs: [] });
  assert.deepEqual(migrateLibrary(dest.root, root).ids, { 5: 3, 7: 3 });
  const p = new Store({ root: dest.root }).loadProgress();
  assert.equal(p.problems[3].attempts, 3);
  assert.deepEqual(p.runs, []);
  assert.deepEqual(p.activity, {
    '2025-01-01': { runs: 1, solved: 1 }, '2025-02-01': { runs: 1, solved: 0 }, '2025-03-01': { runs: 1, solved: 0 },
  });
});

test('非法索引保留，修复后可继续使用，兼容 UTF-8 BOM', (t) => {
  const root = temp(t);
  const s = new Store({ root });
  fs.writeFileSync(s.userFile, '{坏数据');
  assert.throws(() => s.upsertProblem({ title: '不会覆盖' }), /保留/);
  assert.equal(fs.readFileSync(s.userFile, 'utf8'), '{坏数据');
  const warnings = [];
  const ui = new Store({ root, onReadError: (e) => warnings.push(e.message) });
  assert.equal(ui.problems().length, 0);
  assert.equal(warnings.length, 1);
  assert.throws(() => ui.upsertProblem({ title: '也不能覆盖' }), /保留/);
  fs.writeFileSync(s.userFile, '\uFEFF[]');
  assert.ok(s.upsertProblem({ title: '修复完成' }).created);
  writeJson(s.progressFile, []);
  assert.throws(() => s.recordRun({ problemId: 1, verdict: 'AC' }), /格式/);
  assert.deepEqual(readJson(s.progressFile), []);
});

test('批量更新同题沿用 ID，不同 URL 发生 ID 冲突时两题都保留', (t) => {
  const s = new Store({ root: temp(t) });
  const results = s.upsertProblems([
    { id: 2, title: 'A', source_url: 'a' }, { id: 2, title: 'B', source_url: 'b' },
    { id: 3, title: 'A2', source_url: 'a' },
  ]);
  assert.deepEqual(results.map((r) => r.created), [true, true, false]);
  assert.equal(s.getProblem(2).title, 'A2');
  assert.equal(s.getProblem(3).title, 'B');
});

test('导入 JSON 只按地址合并，旧目录与历史保留的编号不会分给新题', (t) => {
  const dir = temp(t);
  const root = path.join(dir, 'global');
  const files = seed(root, 1, '已移除', 'https://example.org/old', '以前的代码');
  const store = new Store({ root });
  store.removeProblem(1);
  assert.equal(store.nextProblemId(), 2);
  const fresh = store.upsertProblem({ title: '新题' }).problem;
  assert.equal(fresh.id, 2);
  assert.equal(store.isSolved(fresh.id), false);
  assert.equal(store.findWorkDir(fresh.id), null);
  const imported = store.upsertProblems([
    { id: 2, title: '同号手动题' },
    { id: 2, title: '有来源', source_url: 'https://example.org/new' },
    { id: 1, title: '更新有来源', source_url: 'https://example.org/new' },
  ], { matchById: false });
  assert.deepEqual(imported.map((r) => r.problem.id), [3, 4, 4]);
  assert.equal(store.getProblem(2).title, '新题');
  const old = path.join(dir, 'legacy');
  seed(old, 1, '待迁移', 'https://example.org/import', '待迁移代码');
  const report = migrateLibrary(root, old);
  assert.equal(report.ids[1], 5);
  assert.equal(fs.readFileSync(files.sourcePath, 'utf8'), '以前的代码');
  assert.equal(fs.readFileSync(path.join(new Store({ root }).findWorkDir(5), 'main.cpp'), 'utf8'), '待迁移代码');
});

test('工作目录没有进度也要保留，数字开头的分类不能被误认作题目', (t) => {
  const root = temp(t);
  const store = new Store({ root });
  const dir = path.join(root, 'work', '1_专题', '2_code');
  workspace.scaffoldWorkdir(dir, { id: 2, title: '旧题' });
  assert.equal(store.findWorkDir(1), null);
  assert.equal(store.findWorkDir(2), dir);
  assert.equal(store.upsertProblem({ id: 2, title: '新题' }).problem.id, 1);
  assert.equal(store.nextProblemId(), 3);
});

test('多窗口对同一题修改不同字段可以合并，已删除的题不会通过旧窗口复活', (t) => {
  const root = temp(t);
  const a = new Store({ root });
  const b = new Store({ root });
  a.upsertProblem({ title: '原题' });
  b.updateProblem(1, { title: 'B 改名' });
  a.addProblemToCollection(1, 'list-A');
  b.addProblemToCollection(1, 'list-B');
  const current = a.updateProblem(1, { category: 'DP' });
  assert.equal(current.title, 'B 改名');
  assert.deepEqual(current.collections, ['list-A', 'list-B']);
  assert.equal(current.category, 'DP');
  b.removeProblem(1);
  assert.throws(() => a.updateProblem(1, { category: '另一类' }), /没有找到/);
  assert.deepEqual(a.problems(), []);
});

test('拒绝异常的题目编号与进度结构，保留用户文件', (t) => {
  const root = temp(t);
  const store = new Store({ root });
  for (const invalid of [[{ id: 1 }, { id: '1' }], [{ id: 1 }, { title: '无编号' }]]) {
    writeJson(store.userFile, invalid);
    assert.throws(() => store.upsertProblem({ title: '新题' }), /格式/);
    assert.deepEqual(readJson(store.userFile), invalid);
  }
  for (const invalid of [{ problems: [] }, { runs: [null] }, { problems: { 1: '错误' } }]) {
    writeJson(store.progressFile, invalid);
    assert.throws(() => store.recordRun({ problemId: 1, verdict: 'AC' }), /格式/);
    assert.deepEqual(readJson(store.progressFile), invalid);
  }
});

test('无链接的手动题在目录复制中断后重试，编号不重复，进度只累计一次', (t) => {
  const dir = temp(t);
  const dest = path.join(dir, 'dest');
  const source = path.join(dir, 'old');
  seed(dest, 1, '本地题', undefined, '原代码');
  seed(source, 1, '待迁移题', undefined, '旧库代码');
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(from).startsWith('work-')) throw new Error('模拟复制中断');
    return rename(from, to);
  });
  assert.throws(() => migrateLibrary(dest, source), /模拟复制中断/);
  mock.mock.restore();
  assert.equal(fs.existsSync(path.join(dest, '.write.lock')), false);
  const store = new Store({ root: dest });
  assert.equal(store.problems().length, 2);
  assert.equal(store.findWorkDir(2), null);
  const report = migrateLibrary(dest, source);
  assert.equal(report.ids[1], 2);
  assert.match(report.snapshot, /^retry-/);
  store.invalidate();
  assert.equal(store.problems().length, 2);
  assert.equal(store.loadProgress().runs.length, 2);
  assert.equal(fs.readFileSync(path.join(store.findWorkDir(2), 'main.cpp'), 'utf8'), '旧库代码');
  // 进度已保存但报告写入前异常退出，重试只补写报告。
  const reportPath = migrationReport(dest, fs.realpathSync(source));
  fs.unlinkSync(reportPath);
  assert.equal(migrateLibrary(dest, source).repeated, true);
  assert.equal(fs.existsSync(reportPath), true);
  assert.equal(new Store({ root: dest }).loadProgress().runs.length, 2);
});

test('目录联接不能把目标写入重定向到库外，也不能通过别名把快照复制进旧库', (t) => {
  const dir = temp(t);
  const source = path.join(dir, 'old');
  const dest = path.join(dir, 'dest');
  const outside = path.join(dir, 'external');
  const alias = path.join(dir, 'linked');
  seed(source, 7, '旧题');
  fs.mkdirSync(dest);
  fs.mkdirSync(outside);
  fs.symlinkSync(source, alias, 'junction');
  assert.throws(() => migrateLibrary(path.join(alias, 'subdir'), source), /包含/);
  assert.equal(fs.existsSync(path.join(source, 'subdir')), false);
  fs.writeFileSync(path.join(outside, 'only.txt'), '保留');
  fs.symlinkSync(outside, path.join(source, 'standalone'), 'junction');
  fs.symlinkSync(outside, path.join(dest, 'templates'), 'junction');
  fs.mkdirSync(path.join(source, 'templates'));
  fs.writeFileSync(path.join(source, 'templates', 'main.cpp'), '外部模板');
  const report = migrateLibrary(dest, source);
  assert.equal(report.skipped.length, 2);
  assert.deepEqual(fs.readdirSync(outside), ['only.txt']);
  assert.equal(fs.existsSync(path.join(dest, 'standalone')), false);
  const other = path.join(dir, 'other');
  fs.mkdirSync(other);
  fs.symlinkSync(outside, path.join(other, 'work'), 'junction');
  assert.throws(() => migrateLibrary(other, source), /联接/);
  assert.deepEqual(fs.readdirSync(outside), ['only.txt']);
  assert.equal(fs.existsSync(path.join(other, 'problems.json')), false);
});

test('独立文件用例统一收纳，区分同名目录和语言，旧覆盖文件只读', (t) => {
  const dir = temp(t);
  const root = path.join(dir, 'global');
  const a = path.join(dir, 'a', 'main.cpp');
  const b = path.join(dir, 'b', 'main.cpp');
  const c = path.join(dir, 'a', 'main.py');
  const original = workspace.saveStandaloneTests(a, [{ input: 'legacy' }]);
  assert.equal(workspace.readPlainFile(a, { root }).tests[0].input, 'legacy');
  for (const [i, file] of [a, b, c].entries()) workspace.saveStandaloneTests(file, [{ input: i }], root);
  for (const [i, file] of [a, b, c].entries()) {
    const result = workspace.readPlainFile(file, { root });
    assert.equal(result.tests[0].input, String(i));
    assert.equal(path.dirname(result.testsPath), path.join(root, 'standalone'));
  }
  assert.equal(readJson(original.testsPath).tests[0].input, 'legacy');
  assert.ok(!fs.existsSync(path.dirname(b)));
});

test('CPH 只读共存、缓存外部修改和手动测试在重开后保留', (t) => {
  const dir = temp(t);
  const p = { id: 1, title: 'A', tests: [{ input: '1' }, { input: '2' }] };
  const { sourcePath } = workspace.scaffoldWorkdir(dir, p, { writeCphCache: false });
  const file = workspace.cphCachePathFor(sourcePath);
  assert.equal(fs.existsSync(file), false);
  workspace.scaffoldWorkdir(dir, p);
  assert.deepEqual(readJson(file).tests.map((item) => item.id), [1, 2]);
  workspace.saveWorkdirTests(dir, [{ input: '自测' }]);
  workspace.scaffoldWorkdir(dir, p);
  assert.equal(readJson(file).tests[0].input, '自测');
  const edited = { ...readJson(file), customCheckerPath: 'checker', tests: [{ input: 'CPH' }] };
  writeJson(file, edited);
  workspace.updateWorkdir(dir, { ...p, title: '新标题' });
  assert.deepEqual(readJson(file), edited);
  writeJson(file, { name: 'CPH 旧版', tests: [] });
  workspace.scaffoldWorkdir(dir, p);
  assert.equal(readJson(file).name, 'CPH 旧版');
});

test('CPH 集中缓存精确匹配，同名无关 JSON 不影响读取，旧缓存歧义不猜测', (t) => {
  const dir = temp(t);
  const cpp = path.join(dir, 'A.cpp');
  const cacheDir = path.join(dir, '集中目录');
  const exact = workspace.cphCachePathFor(cpp);
  writeJson(path.join(dir, 'A.json'), { version: 1 });
  writeJson(path.join(cacheDir, path.basename(exact)), { name: '集中', tests: [] });
  writeJson(path.join(cacheDir, '.other_123.prob'), { name: '其他', tests: [] });
  assert.equal(workspace.readStandalone(cpp, { cacheDir }).problem.title, '集中');
  writeJson(path.join(path.dirname(exact), '.A.cpp_1.prob'), { name: '旧', tests: [] });
  assert.equal(workspace.readStandalone(cpp).problem.title, '旧');
  writeJson(path.join(path.dirname(exact), '.A.cpp_2.prob'), { name: '旧二', tests: [] });
  assert.equal(workspace.readStandalone(cpp), null);
});

test('另一窗口只写进度时保留题目和 URL 索引，无整库重读', (t) => {
  const root = temp(t);
  const a = new Store({ root }), b = new Store({ root });
  a.upsertProblem({ id: 1, title: 'p', source_url: 'url' });
  const item = a.getProblem(1);
  b.recordOpened(1);
  const read = t.mock.method(fs, 'readFileSync');
  assert.equal(a.refreshIfChanged(), true);
  assert.equal(a.findBySourceUrl('url'), item);
  assert.ok(a.lastOpenedAt(1));
  assert.ok(!read.mock.calls.some(c => c.arguments[0] === a.userFile));
});

test('删除文件夹的第二次索引替换失败，原始目录索引逐字节恢复', (t) => {
  const store = new Store({ root: temp(t) });
  const folder = store.createFolder('保留');
  store.upsertProblem({ id: 7, title: 'p', folderId: folder.id });
  const bytes = fs.readFileSync(store.foldersFile);
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === store.userFile) throw new Error('disk full');
    return rename(from, to);
  });
  assert.throws(() => store.removeFolder(folder.id), /disk full/);
  assert.deepEqual(fs.readFileSync(store.foldersFile), bytes);
  assert.equal(store.getProblem(7).folderId, folder.id);
  assert.equal(store.getFolder(folder.id).name, '保留');
  assert.deepEqual(fs.readdirSync(store.root).sort(), ['folders.json', 'problems.json']);
});

test('事务失败不会落盘，同一事务的多次变更合并为一次索引替换', (t) => {
  const store = new Store({ root: temp(t) });
  assert.throws(() => store.transaction(() => {
    store.createList('undo');
    throw new Error('cancel');
  }), /cancel/);
  assert.equal(fs.existsSync(store.listsFile), false);
  const rename = t.mock.method(fs, 'renameSync');
  store.transaction(() => {
    store.createList('a');
    store.createList('b');
  });
  assert.deepEqual(readJson(store.listsFile).map(v => v.name), ['a', 'b']);
  assert.equal(rename.mock.callCount(), 1);
});

test('没有读取版本时阻止全量覆写已有文件，失败进度不污染已读对象', (t) => {
  const root = temp(t);
  const store = new Store({ root });
  store.recordOpened(1);
  assert.throws(() => new Store({ root }).saveProgress({}), /另一个窗口/);
  const progress = store.loadProgress();
  t.mock.method(fs, 'renameSync', () => { throw new Error('locked'); });
  assert.throws(() => store.recordRun({ problemId: 1, verdict: 'AC' }), /locked/);
  assert.deepEqual(progress, store.loadProgress());
  assert.equal(progress.problems[1].attempts, 0);
});

test('同一实例分批导入时识别期间恢复的工作目录，不能复用旧代码编号', t => {
  const store = new Store({ root: temp(t) });
  store.upsertProblem({ id: 1, title: 'A' });
  const orphan = path.join(store.workRoot, '旧题', '2_restored');
  fs.mkdirSync(orphan, { recursive: true });
  fs.writeFileSync(path.join(orphan, 'main.cpp'), 'old');
  const result = store.upsertProblem({ id: 2, title: 'B' });
  assert.notEqual(result.problem.id, 2);
  assert.equal(fs.readFileSync(path.join(orphan, 'main.cpp'), 'utf8'), 'old');
});

test('工作目录重复准备时只读一次每个快照且不重写，损坏的旧快照保留', t => {
  const root = temp(t);
  const files = seed(root, 9, 'Old', '');
  const problem = new Store({ root }).getProblem(9);
  const reads = new Map();
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    reads.set(file, 1 + (reads.get(file) || 0));
    return read(file, ...args);
  });
  const writes = t.mock.method(fs, 'writeFileSync');
  workspace.scaffoldWorkdir(files.workDir, problem);
  assert.equal(writes.mock.calls.length, 0);
  for (const file of [files.testsPath, files.problemPath]) assert.equal(reads.get(file), 1);
  fs.writeFileSync(files.problemPath, '{broken');
  assert.throws(() => workspace.scaffoldWorkdir(files.workDir, problem), /保留/);
  assert.equal(read(files.problemPath, 'utf8'), '{broken');
});

test('三份索引最后写入失败且中间恢复失败时，仍逐字节恢复第一份索引', t => {
  const root = temp(t);
  const store = new Store({ root });
  store.upsertProblem({ id: 1, title: '题目一' });
  store.ensureList({ key: 'one', name: '原名' });
  const bytes = fs.readFileSync(store.userFile);
  const rename = fs.renameSync;
  let listWrites = 0;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === store.progressFile) throw new Error('fixture commit');
    if (to === store.listsFile && ++listWrites === 2) throw new Error('fixture undo');
    return rename(from, to);
  });
  assert.throws(() => store.transaction(() => {
    store.updateProblem(1, { title: '未完成' });
    store.ensureList({ key: 'one', name: '新名' });
    store.recordOpened(1);
  }), error => error instanceof AggregateError && error.errors.length === 2 && error.message.includes('lists.json'));
  assert.deepEqual(fs.readFileSync(store.userFile), bytes);
  assert.equal(store.getProblem(1).title, '题目一');
  assert.equal(store.getList('one').name, '新名');
  assert.equal(fs.existsSync(path.join(root, '.write.lock')), false);
});

test('两个真实进程同时编辑同题和写入进度，保留冲突副本与全部尝试', { timeout: 20000 }, async t => {
  const { fork } = require('node:child_process');
  const { once } = require('node:events');
  const root = temp(t);
  const store = new Store({ root });
  const { problem } = store.upsertProblem({ id: 1, title: 'Fixture', tests: [{ input: 'base', output: '42' }] });
  const { sourcePath, testsPath } = workspace.scaffoldWorkdir(store.workDirFor(problem), problem, { writeCphCache: false });
  const children = ['first', 'second'].map(name => fork(path.join(__dirname, 'fixtures', 'store-writer.js'),
    [root, sourcePath, name], { windowsHide: true, execArgv: [] }));
  t.after(() => { for (const child of children) if (child.exitCode === null) child.kill(); });
  const exits = children.map(child => once(child, 'exit'));
  const ready = await Promise.all(children.map(child => once(child, 'message')));
  assert.deepEqual(ready.map(([message]) => message), ['ready', 'ready']);
  const results = children.map(child => once(child, 'message'));
  for (const child of children) child.send('go');
  const outcomes = (await Promise.all(results)).map(([row]) => row);
  for (const [code] of await Promise.all(exits)) assert.equal(code, 0);
  assert.equal(outcomes.filter(item => item.saved).length, 1);
  const conflicts = fs.readdirSync(path.join(root, 'conflicts'));
  assert.equal(conflicts.length, 1);
  assert.equal(readJson(testsPath).tests[0].input, outcomes.find(item => item.saved).name);
  assert.equal(readJson(path.join(root, 'conflicts', conflicts[0])).tests[0].input, outcomes.find(item => !item.saved).name);
  const progress = new Store({ root }).loadProgress();
  assert.equal(progress.problems[1].attempts, 16);
  assert.equal(progress.problems[1].solved, true);
  for (const name of ['first', 'second']) assert.equal(progress.runs.filter(run => run.language === name).length, 8);
  assert.equal(fs.existsSync(path.join(root, '.write.lock')), false);
});

test('工作目录不跨越联接，拒绝编辑器等待期间替换的父级，外部内容保留', async t => {
  const root = temp(t);
  const disk = require('../src/infrastructure/storage/work-tree').workTree(root);
  const source = path.join(root, 'work', 'source');
  const parent = path.join(root, 'work', 'next');
  const outside = path.join(root, 'other');
  fs.mkdirSync(outside);
  disk.create(source);
  await assert.rejects(disk.move(source, path.join(parent, 'child'), async () => {
    fs.rmdirSync(parent);
    fs.symlinkSync(outside, parent, 'junction');
    return false;
  }), /符号链接|联接/);
  assert.throws(() => disk.prune(parent), /符号链接|联接/);
  assert.throws(() => disk.create(outside), /路径/);
  assert.ok(fs.existsSync(source));
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('模板默认路径和指定路径均不覆盖原文件，导入解析失败不回显正文', async t => {
  const root = temp(t);
  const { ensureTemplate } = require('../src/application/workdirs');
  const { readImport } = require('../src/infrastructure/storage/files');
  const file = ensureTemplate(root, 'python');
  assert.equal(file, path.join(root, 'templates', 'main.py'));
  fs.writeFileSync(file, 'fixture-text');
  assert.equal(ensureTemplate(root, 'python', file), file);
  assert.equal(fs.readFileSync(file, 'utf8'), 'fixture-text');
  await assert.rejects(readImport(file), error => !error.message.includes('fixture-text') && /JSON/.test(error.message));
});

test('整库冷读只解析一次 JSON，保留规范化与外部记录深拷贝', t => {
  const root = temp(t);
  const store = new Store({ root });
  const input = Array.from({ length: 100 }, (_, i) => ({
    id: String(i + 1), title: '  测试  ', tags: ['a', 'a'], tests: [{ input: 4 }], extra: { notes: ['old'] },
  }));
  writeJson(store.userFile, input);
  const parse = t.mock.method(JSON, 'parse');
  const row = store.getProblem(1);
  assert.equal(parse.mock.callCount(), 1);
  parse.mock.restore();
  assert.equal(row.title, '测试');
  assert.equal(row.source, 'user');
  assert.deepEqual(row.tags, ['a']);
  assert.deepEqual(row.tests, [{ input: '4', output: '' }]);
  store.saveProblems(input);
  input[0].extra.notes.push('outside');
  assert.deepEqual(store.getProblem(1).extra.notes, ['old']);
});
