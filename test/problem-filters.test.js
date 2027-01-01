'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { Store } = require('../src/core/store');
const { searchProblems, randomId } = require('../src/application/problem-search');
const { problemFilters, resultPage, checkSelection } = require('../src/application/problem-filters');
const { begin, choicesFrom } = require('../src/application/training');

const yes = () => true;
const none = () => {};
const query = { oj: ['codeforces'], tags: ['dp'], difficulties: ['medium'], attempts: { min: 2, max: 3 },
  lastPractice: { min: '2026-05-10', max: '2026-05-12' }, hasTests: true };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-filter-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new Store({ root });
  store.saveLists([{ key: 'x', name: '同名' }, { key: 'y', name: '同名' }]);
  store.saveFolders([{ id: 'a', name: '目录' }]);
  const problems = Array.from({ length: 48 }, (_, i) => ({
    id: i + 1, title: '题目 ' + i, tags: [i === 2 ? '图' : 'DP'], collections: ['x', 'x', 'y'],
    source: i === 1 ? 'luogu' : 'codeforces', difficulty: i === 3 ? 'hard' : 'medium',
    tests: i === 6 ? [] : [{ input: '1', output: '2' }], category: '学习', folderId: 'a',
    description: '不下发题面', source_url: 'https://fixture.invalid/' + i,
  }));
  store.saveProblems(problems);
  store.saveProgress({ problems: Object.fromEntries(problems.slice(0, 8).map(({ id }) => [id, {
    attempts: id === 6 ? 4 : 2, lastAt: id === 5 ? '2026-05-01T08:00:00Z' : '2026-05-11T08:00:00Z',
  }])), runs: [], activity: {} });
  return { store, file: path.join(root, 'problem-filters.json'), service: problemFilters(store) };
}

test('六条件每项有独立反例，选择器使用原索引键，结果页仅显示摘要', async t => {
  const { service } = fixture(t);
  const choices = service.choices();
  assert.deepEqual(choices.tags, [['dp', 'dp'], ['图', '图']].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN')));
  assert.deepEqual(choices.lists, [['x', '同名'], ['y', '同名']]);
  assert.deepEqual(choices.folders, [['a', '目录']]);
  assert.deepEqual(choices.categories, [['学习', '学习']]);
  const result = await service.search(query, yes, none);
  assert.deepEqual(result.ids, [1, 8]);
  assert.deepEqual(choicesFrom(result).map(p => p.id), [1, 8]);
  assert.doesNotMatch(JSON.stringify(resultPage(result, 0)), /不下发题面|fixture\.invalid|output/);
  const all = await service.search({}, yes, none);
  assert.equal(resultPage(all, 0).rows.length, 40);
  assert.equal(resultPage(all, 1).rows.at(-1).id, 48);
  assert.throws(() => resultPage(all, 2), /结果页/);
  assert.throws(() => resultPage(all, -1), /结果页/);
  for (let i = 0; i < 100; i++) assert.ok([1, 8].includes(randomId(result, () => i / 100)));
  assert.equal(randomId(await service.search({ text: '#8' }, yes, none)), 8);
  assert.equal(randomId(await service.search({ text: '#999' }, yes, none)), undefined);
});

test('方案按库隔离，跨窗口重开、同名折叠、更新与清空互不影响', async t => {
  const { service, store, file } = fixture(t);
  await service.write('remember', '', query, yes);
  await service.write('save', ' ＤＰ ', query, yes);
  const reopen = problemFilters(new Store({ root: store.root }));
  assert.deepEqual(reopen.load(), query);
  assert.deepEqual(reopen.load('ＤＰ'), query);
  assert.deepEqual(reopen.names(), ['ＤＰ']);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).sort(), ['last', 'plans', 'version']);
  const other = problemFilters(new Store({ root: path.join(store.root, 'other') }));
  assert.deepEqual(other.names(), []);
  assert.deepEqual(other.load(), {});
  assert.throws(() => service.write('save', 'Dp', {}, yes), /同名/);
  for (const name of ['', '  ', 1, 'a'.repeat(49)]) assert.throws(() => service.write('save', name, {}, yes), /名称/);
  const expected = service.version('ＤＰ');
  await reopen.write('update', 'ＤＰ', { solved: false }, yes);
  assert.throws(() => service.write('delete', 'ＤＰ', null, yes, expected), /其他窗口/);
  assert.deepEqual(service.load('ＤＰ'), { solved: false });
  assert.deepEqual(service.load(), query);
  await service.write('remember', '', {}, yes);
  assert.deepEqual(reopen.load(), {});
  await service.write('delete', 'ＤＰ', null, yes);
  assert.throws(() => reopen.load('ＤＰ'), /删除/);
  assert.throws(() => service.write('update', 'ＤＰ', {}, yes), /变化/);
});

test('未知条件不回退全库，失效方案可覆盖或删除，写失败及过期写入保留原值', async t => {
  const { service, file } = fixture(t);
  await service.write('save', '旧', query, yes);
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  record.plans[0].query = { removedField: true };
  record.last = { attempts: { min: -1 } };
  fs.writeFileSync(file, JSON.stringify(record));
  assert.throws(() => service.load('旧'), /过期/);
  assert.throws(() => service.load(), /过期/);
  await service.write('update', '旧', { lists: ['已失效的题单键'] }, yes);
  assert.equal((await service.search(service.load('旧'), yes, none)).count, 0);
  await service.write('delete', '旧', null, () => false);
  assert.deepEqual(service.load('旧'), { lists: ['已失效的题单键'] });
  for (const broken of ['{', '{"version":99}']) {
    fs.writeFileSync(file, broken);
    assert.throws(() => service.write('remember', null, {}, yes));
    assert.equal(fs.readFileSync(file, 'utf8'), broken);
  }
});

test('任务取消不发布不完整的测试缓存，过期写入作废', async t => {
  const { service, store } = fixture(t);
  let current = true, batches = 0;
  t.mock.method(store, 'indexWorkDirs', () => new Map(Array.from({ length: 60 }, (_, i) => [i + 1, ''])));
  t.mock.method(store, 'findWorkDir', () => undefined);
  store.saveProblems(Array.from({ length: 60 }, (_, i) => ({ id: i + 1, title: 'p' + i })));
  const first = await service.search({ hasTests: false }, () => current, () => { current = false; batches++; });
  assert.equal(first, undefined);
  assert.equal(batches, 1);
  await service.search({ hasTests: false }, yes, () => batches++);
  assert.equal(batches, 2);
  service.write('remember', null, query, yes);
  service.write('remember', null, {}, () => current);
  assert.deepEqual(service.load(), query);
});

test('事务中再次核对候选、来源和成员，跨窗口删除或成绩变化不开始比赛', t => {
  const { store } = fixture(t);
  const result = searchProblems(store, query);
  const filter = { query, result };
  const start = ids => begin(store, { ids, minutes: 10 }, filter);
  assert.throws(() => start([2]), /不再匹配/);
  assert.throws(() => start([1, 1]), /26/);
  assert.throws(() => checkSelection(result, { items: [{ problem: { id: 1, source_url: 'other' } }] }, [1]), /来源/);
  const other = new Store({ root: store.root });
  other.saveProblems(other.problems().filter(p => p.id !== 8));
  assert.throws(() => start([8]), /删除/);
  other.recordRun({ problemId: 1, verdict: 'WA' });
  assert.throws(() => start([1]), /不再匹配/);
  assert.equal(store.loadProgress().contests.length, 0);
  const all = { query: {}, result: searchProblems(store) };
  assert.throws(() => begin(store, { ids: all.result.ids.slice(0, 27), minutes: 5 }, all), /26/);
  const contest = begin(store, { ids: all.result.ids.slice(-26), minutes: 600 }, all);
  assert.equal(contest.problems.length, 26);
  assert.equal(contest.problems.at(-1).id, 48);
  assert.throws(() => begin(store, { ids: [2], minutes: 1 }, all), /已有/);
  store.recordRun({ problemId: 48, verdict: 'AC' });
  assert.equal(store.loadProgress().contests[0].problems.at(-1).attempts, 1);
});
