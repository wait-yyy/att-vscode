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
  assert.equal(normalizeGroupBy('bad'), 'origin');
  assert.equal(normalizeGroupBy(''), 'origin');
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

test('problem-list：网站来源默认分组 + 来源下 / 顶层文件夹 + 比赛改名', () => {
  const lists = [{ key: 'nc:145137', name: '牛客周赛 Round 100', kind: 'contest', site: 'nowcoder', folder: '牛客周赛-Round-100' }];
  const folders = [
    { id: 'g1', name: '面试高频', parentId: '', scope: '' },
    { id: 's1', name: '补题', parentId: '', scope: 'nowcoder' },
    { id: 's2', name: '子专题', parentId: 's1', scope: 'nowcoder' },
  ];
  const problems = [
    problem(1, { source: 'nowcoder', source_url: 'https://ac.nowcoder.com/acm/contest/145137/A', title: 'A-小红排序' }),
    problem(2, { source: 'nowcoder', source_url: 'https://ac.nowcoder.com/acm/contest/145137/B', title: 'B', folderId: 's1' }),
    problem(3, { source: 'luogu', source_url: 'https://www.luogu.com.cn/problem/P1000', folderId: 'g1' }),
    problem(4, { source: 'nowcoder', source_url: 'https://ac.nowcoder.com/acm/contest/145137/C', title: 'C', folderId: 's2' }),
    problem(5, { source: 'nowcoder', source_url: 'https://ac.nowcoder.com/acm/contest/145137/D', title: 'D' }),
  ];
  const groups = buildProblemTree(problems, { groupBy: 'origin', sortBy: 'id', lists, folders });
  // 最外层：顶层文件夹在前，网站来源在后
  assert.equal(groups[0].label, '面试高频');
  assert.equal(groups[0].mode, 'folder');
  assert.deepEqual(groups[0].problems.map((p) => p.id), [3]);
  assert.equal(groups[0].count, 1);
  const nc = groups.find((g) => g.label === '牛客');
  assert.ok(nc);
  assert.equal(nc.mode, 'origin');
  assert.equal(nc.site, 'nowcoder');
  // 牛客下：来源专属文件夹在前，比赛在后
  assert.equal(nc.children[0].label, '补题');
  assert.equal(nc.children[0].mode, 'folder');
  assert.equal(nc.children[0].count, 2);
  assert.equal(nc.children[0].children[0].label, '子专题');
  assert.deepEqual(nc.children[0].problems.map((p) => p.id), [2]);
  assert.equal(nc.count, 4, '牛客计数包含放进来源文件夹的题目');
  const contest = nc.children.find((c) => c.contestKey === 'nc:145137');
  assert.ok(contest);
  assert.equal(contest.label, '牛客周赛 Round 100', 'lists 注册表里的新名字优先');
  assert.deepEqual(contest.problems.map((p) => p.id), [1, 5], '放进文件夹的题目不重复出现在比赛下');
  // 只有来源下空文件夹时也要显示该来源节点
  const onlyFolder = buildProblemTree([], { groupBy: 'origin', sortBy: 'id', folders: [{ id: 'e1', name: '空', parentId: '', scope: 'luogu' }] });
  assert.deepEqual(onlyFolder.map((g) => g.label), ['洛谷']);
  assert.equal(onlyFolder[0].children[0].label, '空');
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

test('problem-list：按自定义文件夹分组（多级、空文件夹、未归档）', () => {
  const folders = [
    { id: 'f1', name: 'DP 专项', parentId: '' },
    { id: 'f2', name: '背包', parentId: 'f1' },
    { id: 'f3', name: '图论', parentId: '' },
    { id: 'f4', name: '空文件夹', parentId: '' },
  ];
  const problems = [
    problem(1, { folderId: 'f1' }),
    problem(2, { folderId: 'f2' }),
    problem(3, { folderId: 'f3' }),
    problem(4),
    problem(5, { folderId: 'missing' }),
  ];
  const groups = buildProblemTree(problems, { groupBy: 'folder', sortBy: 'id', folders });
  assert.equal(groups[groups.length - 1].label, '未归档');
  const dp = groups.find((g) => g.label === 'DP 专项');
  assert.deepEqual(dp.problems.map((p) => p.id), [1]);
  assert.equal(dp.children.length, 1);
  assert.equal(dp.children[0].label, '背包');
  assert.deepEqual(dp.children[0].problems.map((p) => p.id), [2]);
  const graph = groups.find((g) => g.label === '图论');
  assert.deepEqual(graph.problems.map((p) => p.id), [3]);
  // 空文件夹也要显示，方便继续拖题目进去
  const empty = groups.find((g) => g.label === '空文件夹');
  assert.ok(empty);
  assert.deepEqual(empty.problems, []);
  // 没有归属 / 归属已失效的题目都进「未归档」
  assert.deepEqual(groups[groups.length - 1].problems.map((p) => p.id), [4, 5]);
  assert.equal(normalizeGroupBy('folder'), 'folder');
});

test('Store：自定义文件夹增删改、名称校验与层级路径', () => {
  const root = tempDir('att-folder-store-');
  const store = new Store({ root });
  const dp = store.createFolder('DP 专项');
  assert.equal(dp.name, 'DP 专项');
  assert.equal(dp.parentId, '');
  const bag = store.createFolder('背包', dp.id);
  assert.equal(bag.parentId, dp.id);
  assert.throws(() => store.createFolder('DP 专项'), /同名文件夹/);
  assert.throws(() => store.createFolder('背包', dp.id), /同名文件夹/);
  assert.throws(() => store.createFolder('a/b'), /不能包含/);
  assert.throws(() => store.createFolder('x', 'missing-parent'), /父文件夹不存在/);
  assert.equal(store.folderLabel(bag.id), 'DP 专项 / 背包');
  assert.deepEqual(store.folderSegments(bag.id), ['DP-专项', '背包']);
  assert.equal(store.folderDiskDir(bag.id), path.join(root, 'work', 'DP-专项', '背包'));

  // 重命名任意层级：子文件夹的磁盘路径跟着变
  store.renameFolder(dp.id, '动态规划');
  assert.equal(store.getFolder(dp.id).name, '动态规划');
  assert.deepEqual(store.folderSegments(bag.id), ['动态规划', '背包']);
  assert.equal(store.validateFolderName('  ', { parentId: dp.id }), '文件夹名称不能为空');

  // 拖拽调整层级：防环
  assert.throws(() => store.setFolderParent(dp.id, bag.id), /自己或子文件夹/);
  store.setFolderParent(bag.id, '');
  assert.equal(store.getFolder(bag.id).parentId, '');
  assert.equal(store.folderLabel(bag.id), '背包');
});

test('Store：网站来源下新建文件夹（scope）与磁盘分层', () => {
  const root = tempDir('att-scope-');
  const store = new Store({ root });
  const ncFolder = store.createFolder('高频', '', 'nowcoder');
  assert.equal(ncFolder.scope, 'nowcoder');
  const child = store.createFolder('DP', ncFolder.id);
  assert.equal(child.scope, 'nowcoder');
  assert.equal(store.folderLabel(child.id), '牛客 / 高频 / DP');
  assert.deepEqual(store.folderSegments(child.id), ['牛客', '高频', 'DP']);
  assert.equal(store.folderDiskDir(child.id), path.join(root, 'work', '牛客', '高频', 'DP'));
  // 不同来源 / 顶层允许同名
  const lgFolder = store.createFolder('高频', '', 'luogu');
  assert.equal(lgFolder.scope, 'luogu');
  assert.deepEqual(store.folderSegments(lgFolder.id), ['洛谷', '高频']);
  const rootFolder = store.createFolder('高频', '');
  assert.deepEqual(store.folderSegments(rootFolder.id), ['高频']);
  // 同一层级同一来源不允许同名
  assert.throws(() => store.createFolder('高频', '', 'nowcoder'), /同名文件夹/);
  assert.throws(() => store.createFolder('DP', ncFolder.id), /同名文件夹/);
  // 移动到顶层后清除来源归属
  store.setFolderParent(child.id, '');
  assert.equal(store.getFolder(child.id).scope, '');
  assert.deepEqual(store.folderSegments(child.id), ['DP']);
  // 题目工作目录跟随来源文件夹
  const { problem } = store.upsertProblem({ title: 'Shortest Path', source_url: 'https://ac.nowcoder.com/acm/contest/145137/A' });
  const inFolder = store.setProblemFolder(problem.id, ncFolder.id);
  assert.equal(store.workDirFor(inFolder), path.join(root, 'work', '牛客', '高频', `${problem.id}_shortest-path`));
});

test('Store：folders.json 异常父级清理（缺失父级 / 循环 / 重复 id）', () => {
  const root = tempDir('att-folder-bad-');
  fs.writeFileSync(
    path.join(root, 'folders.json'),
    JSON.stringify([
      { id: 'a', name: 'A', parentId: 'b' },
      { id: 'b', name: 'B', parentId: 'a' },
      { id: 'c', name: 'C', parentId: 'nope' },
      { id: 'c', name: '重复', parentId: '' },
    ]),
  );
  const store = new Store({ root });
  const folders = store.folders();
  assert.equal(folders.length, 3);
  assert.equal(store.getFolder('a').parentId, '');
  assert.equal(store.getFolder('c').parentId, '');
  assert.equal(store.getFolder('c').name, 'C');
});

test('Store：题目归属自定义文件夹后工作目录分层并递归查找', () => {
  const root = tempDir('att-folder-work-');
  const store = new Store({ root });
  const parent = store.createFolder('专题');
  const child = store.createFolder('图论', parent.id);
  const { problem: created } = store.upsertProblem({ title: 'Shortest Path', source_url: 'https://codeforces.com/contest/1/problem/A' });
  const inFolder = store.setProblemFolder(created.id, child.id);
  assert.equal(inFolder.folderId, child.id);
  const expectedDir = path.join(root, 'work', '专题', '图论', `${created.id}_shortest-path`);
  assert.equal(store.workDirFor(inFolder), expectedDir);
  fs.mkdirSync(expectedDir, { recursive: true });
  fs.writeFileSync(path.join(expectedDir, 'problem.json'), '{}');
  assert.equal(store.findWorkDir(created.id), expectedDir);

  // 清除归属后回到 .att/work 根目录；递归查找仍能找到原目录
  const out = store.setProblemFolder(created.id, '');
  assert.equal(out.folderId, undefined);
  assert.equal(store.workDirFor(out), path.join(root, 'work', `${created.id}_shortest-path`));
  assert.equal(store.findWorkDir(created.id), expectedDir);

  // 删除父文件夹：子文件夹一并移除，题目回到未归档
  store.setProblemFolder(created.id, child.id);
  const removed = store.removeFolder(parent.id);
  assert.deepEqual(removed.removed.slice().sort(), [parent.id, child.id].sort());
  assert.equal(removed.cleared, 1);
  assert.equal(store.getFolder(child.id), null);
  assert.equal(store.getProblem(created.id).folderId, undefined);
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

test('网站和题单分组各只遍历一次题单注册表，下一轮分组能看到更名', () => {
  const lists = [{ key: 'cf:contest:1', name: '原名', site: 'codeforces' }];
  let scans = 0;
  lists[Symbol.iterator] = function () {
    scans++;
    return Array.prototype.values.call(this);
  };
  const records = Array.from({ length: 50 }, (_, i) => problem(i + 1, { listKey: lists[0].key }));
  for (const groupBy of ['origin', 'list']) {
    for (const name of ['原名', '新名']) {
      scans = 0;
      lists[0].name = name;
      const tree = buildProblemTree(records, { groupBy, lists });
      assert.ok(JSON.stringify(tree).includes(name));
      assert.equal(scans, 1, groupBy);
    }
  }
});
