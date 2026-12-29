'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { Store, cleanProblem } = require('../src/core/store');
const { buildProblemTree, normalizeGroupBy, normalizeSortBy } = require('../src/core/problem-list');
const workspace = require('../src/core/workspace');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function problem(id, extra = {}) {
  return {
    id,
    title: `题目 ${id}`,
    difficulty: 'medium',
    tags: [],
    tests: [],
    source: 'codeforces',
    source_url: `https://codeforces.com/contest/${id}/problem/A`,
    ...extra,
  };
}

test('problem-list：按来源分组、最近使用排序', () => {
  const problems = [
    problem(1, { source: 'luogu', source_url: 'https://www.luogu.com.cn/problem/P1000', createdAt: 100 }),
    problem(2, { source: 'codeforces', createdAt: 200 }),
    problem(3, { source: 'atcoder', source_url: 'https://atcoder.jp/contests/abc300/tasks/abc300_a', createdAt: 300 }),
  ];
  const progress = { problems: { 1: { lastOpenedAt: '2026-12-30T10:00:00.000Z' } } };
  const groups = buildProblemTree(problems, { groupBy: 'source', sortBy: 'recent', progress });
  assert.deepEqual(
    groups.map((g) => g.label),
    ['Codeforces', '洛谷', 'AtCoder'],
  );
  assert.equal(groups[0].problems[0].id, 2);
  assert.equal(groups[1].problems[0].id, 1);
  // 不带 lastOpenedAt 时按 createdAt 降序
  const flat = buildProblemTree(problems, { groupBy: 'none', sortBy: 'recent' });
  assert.deepEqual(
    flat[0].problems.map((p) => p.id),
    [3, 2, 1],
  );
});

test('problem-list：自定义分类分组、未分类在最后、隐藏已通过', () => {
  const problems = [
    problem(1, { category: 'DP 专项' }),
    problem(2, { category: '补题' }),
    problem(3),
    problem(4, { category: 'DP 专项' }),
  ];
  const progress = { problems: { 4: { solved: true } } };
  const groups = buildProblemTree(problems, { groupBy: 'category', sortBy: 'id', progress });
  assert.equal(groups.length, 3);
  assert.equal(groups[groups.length - 1].label, '未分类');
  assert.deepEqual(
    groups.slice(0, 2).map((g) => g.label).sort(),
    ['DP 专项', '补题'].sort(),
  );
  const hidden = buildProblemTree(problems, { groupBy: 'category', sortBy: 'id', progress, hideSolved: true });
  assert.deepEqual(
    hidden.find((g) => g.label === 'DP 专项').problems.map((p) => p.id),
    [1],
  );

  const status = buildProblemTree(problems, { groupBy: 'status', sortBy: 'id', progress });
  assert.deepEqual(
    status.map((g) => g.label),
    ['未通过', '已通过'],
  );
  assert.deepEqual(
    status[1].problems.map((p) => p.id),
    [4],
  );
});

test('problem-list：难度 / 标签分组与排序', () => {
  const problems = [
    problem(1, { difficulty: 'hard', tags: ['图论'], tests: [{}, {}] }),
    problem(2, { difficulty: 'easy', tags: ['DP'], tests: [{}] }),
    problem(3, { difficulty: 'medium', tags: [], tests: [{}, {}, {}] }),
  ];
  const diff = buildProblemTree(problems, { groupBy: 'difficulty', sortBy: 'difficulty' });
  assert.deepEqual(
    diff.map((g) => g.label),
    ['简单', '中等', '困难'],
  );
  const tags = buildProblemTree(problems, { groupBy: 'tag', sortBy: 'tests' });
  assert.equal(tags[tags.length - 1].label, '无标签');
  assert.equal(tags[0].label, '图论');
  assert.equal(tags[0].problems[0].id, 1);
  assert.equal(normalizeGroupBy('bad'), 'source');
  assert.equal(normalizeSortBy('bad'), 'recent');
});

test('Store：自定义分类、createdAt 与最近打开时间', () => {
  const root = tempDir('att-store-');
  const store = new Store({ root });
  const { problem: first, created } = store.upsertProblem({ title: 'A', category: '  DP专项 ', source_url: 'https://codeforces.com/contest/1/problem/A', tests: [] });
  assert.equal(created, true);
  assert.equal(first.category, 'DP专项');
  assert.ok(first.createdAt > 0);

  const { problem: second } = store.upsertProblem({ title: 'B', category: '补题', source_url: 'https://www.luogu.com.cn/problem/P1000', tests: [] });
  assert.deepEqual(store.categories().slice().sort(), ['DP专项', '补题'].sort());

  // 再次更新同一题（不带 category）时保留自定义分类
  const { problem: updated } = store.upsertProblem({ id: first.id, title: 'A 更新', tests: [{ input: '1', output: '1' }] });
  assert.equal(updated.category, 'DP专项');
  assert.equal(updated.createdAt, first.createdAt);

  store.recordOpened(second.id);
  assert.ok(store.lastOpenedAt(second.id) > 0);
  assert.equal(store.lastOpenedAt(first.id), 0);
  assert.equal(cleanProblem({ title: 'x', category: '  ' }).category, undefined);
});

test('problem-list：按网址三级分类（网站 › 比赛 / 题单 › 题目）', () => {
  const problems = [
    problem(1, { title: '2278A', source_url: 'https://codeforces.com/contest/2278/problem/A' }),
    problem(2, { title: '2278B', source_url: 'https://codeforces.com/contest/2278/problem/B' }),
    problem(3, { title: 'P1000', source: 'luogu', source_url: 'https://www.luogu.com.cn/problem/P1000' }),
    problem(4, { title: 'abc402_a', source: 'atcoder', source_url: 'https://atcoder.jp/contests/abc402/tasks/abc402_a' }),
    problem(5, { title: 'NC 5657 A', source: 'nowcoder', source_url: 'https://ac.nowcoder.com/acm/contest/5657/A' }),
  ];
  const groups = buildProblemTree(problems, { groupBy: 'origin', sortBy: 'id' });
  assert.deepEqual(
    groups.map((g) => g.label),
    ['Codeforces', '洛谷', 'AtCoder', '牛客'],
  );
  const cf = groups[0];
  assert.equal(cf.children.length, 1);
  assert.equal(cf.children[0].label, 'Codeforces 2278');
  assert.deepEqual(
    cf.children[0].problems.map((p) => p.id),
    [1, 2],
  );
  const luogu = groups[1];
  assert.equal(luogu.children[0].label, '单题');
  assert.equal(groups[2].children[0].label, 'AtCoder ABC402');
  assert.equal(groups[3].children[0].label, '牛客比赛 5657');
});

test('problem-list：按题单分组，支持题目保存到多个题单与未归类', () => {
  const lists = [
    { key: 'cf:contest:2278', name: 'Codeforces 2278', kind: 'contest', site: 'codeforces', folder: 'cf-contest-2278' },
    { key: 'custom:补题', name: '补题', kind: 'custom', site: 'custom', folder: 'custom-补题' },
  ];
  const problems = [
    problem(1, { listKey: 'cf:contest:2278', listName: 'Codeforces 2278', listKind: 'contest', listFolder: 'cf-contest-2278' }),
    problem(2, { listKey: 'cf:contest:2278', listName: 'Codeforces 2278', listKind: 'contest', listFolder: 'cf-contest-2278', collections: ['custom:补题'] }),
    problem(3, { source_url: 'https://www.luogu.com.cn/problem/P1000', source: 'luogu', collections: ['custom:补题'] }),
    problem(4),
  ];
  const groups = buildProblemTree(problems, { groupBy: 'list', sortBy: 'id', lists });
  assert.deepEqual(
    groups.map((g) => g.label),
    ['Codeforces 2278', '补题', '未归类'],
  );
  assert.deepEqual(
    groups[0].problems.map((p) => p.id),
    [1, 2],
  );
  assert.deepEqual(
    groups[1].problems.map((p) => p.id),
    [2, 3],
  );
  assert.deepEqual(
    groups[2].problems.map((p) => p.id),
    [4],
  );
});

test('Store：题单注册表、工作文件夹分层与题目多题单归属', () => {
  const root = tempDir('att-list-store-');
  const store = new Store({ root });
  const list = store.ensureList({ key: 'cf:contest:2278', name: 'Codeforces 2278', kind: 'contest', site: 'codeforces', folder: 'cf-contest-2278' });
  assert.equal(list.folder, 'cf-contest-2278');
  assert.equal(store.getList('cf:contest:2278').name, 'Codeforces 2278');

  const { problem } = store.upsertProblem({
    title: 'A. Test',
    source_url: 'https://codeforces.com/contest/2278/problem/A',
    listKey: list.key,
    listName: list.name,
    listKind: list.kind,
    listFolder: list.folder,
  });
  const expectedDir = path.join(root, 'work', 'cf-contest-2278', `${problem.id}_a-test`);
  assert.equal(store.workDirFor(problem), expectedDir);
  fs.mkdirSync(expectedDir, { recursive: true });
  assert.equal(store.findWorkDir(problem.id), expectedDir);

  // 自定义题单：同名复用，可创建多个不同题单
  const custom = store.createList('DP 专项');
  assert.equal(custom.key, 'custom:DP 专项');
  assert.equal(custom.folder, 'custom-DP-专项');
  assert.equal(store.createList('DP 专项').key, custom.key);
  assert.throws(() => store.createList('  '), /题单名称不能为空/);

  // 保存到别的题单：可多归属，主题单 / 文件夹不变
  const added = store.addProblemToCollection(problem.id, custom.key);
  assert.deepEqual(added.collections, [custom.key]);
  assert.equal(store.workDirFor(added), expectedDir);
  const again = store.addProblemToCollection(problem.id, list.key);
  assert.equal(again.collections.length, 1, '保存到来源题单不重复记录');
  const removed = store.removeProblemFromCollection(problem.id, custom.key);
  assert.equal(removed.collections, undefined);
});

test('workspace.readPlainFile：独立文件读取同名测试与 md', () => {
  const dir = tempDir('att-plain-');
  const file = path.join(dir, 'main.cpp');
  fs.writeFileSync(file, 'int main(){return 0;}\n');
  const empty = workspace.readPlainFile(file);
  assert.deepEqual(empty.tests, []);
  assert.equal(empty.statementMarkdown, null);
  assert.equal(path.basename(empty.testsPath), 'main.att-tests.json');

  workspace.saveStandaloneTests(file, [{ input: '1 2', output: '3' }]);
  fs.writeFileSync(path.join(dir, 'main.md'), '# 我的题面\n');
  const loaded = workspace.readPlainFile(file);
  assert.deepEqual(loaded.tests, [{ input: '1 2', output: '3' }]);
  assert.equal(loaded.statementMarkdown, '# 我的题面\n');
});
