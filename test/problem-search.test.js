'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Store } = require('../src/core/store');
const workspace = require('../src/core/workspace');
const { indexProblems } = require('../src/core/problem-search');
const { searchProblems } = require('../src/application/problem-search');
const { importRecords } = require('../src/application/imports');
const { contestChoices } = require('../src/application/training');
const { changeProblem } = require('../src/application/organization');
const { workTree } = require('../src/infrastructure/storage/work-tree');

const cf = 'https://codeforces.com/problemset/problem/42/A';
const luogu = 'https://www.luogu.com.cn/problem/P1000';
const tests = [{ input: '1', output: '2' }];
const ids = (store, query) => searchProblems(store, query).ids;

function library(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-search-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return new Store({ root });
}

function fixture(t) {
  const store = library(t);
  store.saveFolders([{ id: 'root', name: '专题' }, { id: 'child', parentId: 'root', name: '树形' }]);
  store.saveLists([{ key: 'extra', name: '训练集' }, { key: 'main', name: '寒假' },
    { key: 'cf:contest:42', name: '补赛' }]);
  store.saveProblems([
    { id: 12, title: '改名后', customTitle: true, source_url: cf, source: 'companion', description: '树的直径',
      listKey: 'main', listName: '陈旧名', collections: ['extra', 'main', 'extra'], folderId: 'child',
      category: '复习', tags: ['Codeforces', 'Companion', 'Dp', '树'], difficulty: 1700, tests },
    { id: 2, title: '另一题', source_url: luogu, tags: ['Luogu', '贪心'], difficulty: '3', collections: ['extra'] },
    { id: 120, title: '未分级', folderId: 'gone', tags: [], source: 'import' },
    { id: 4, title: '复习题', source: 'atcoder', difficulty: 'hard', rating: 1700, tags: ['AtCoder'], tests },
  ]);
  store.saveProgress({
    problems: {
      12: { solved: true, attempts: 4, lastAt: '2026-03-05T08:00:00+08:00', lastOpenedAt: '2026-05-01T00:00:00Z' },
      2: { attempts: 1, lastAt: '2026-02-31T00:00:00Z' },
      120: { attempts: 0, lastOpenedAt: '2026-03-05T00:00:00Z', lastAt: '2026-03-05T00:00:00Z' },
    },
    runs: [{ problemId: '12', verdict: 'WA', at: '2026-03-04T00:00:00Z' },
      { problemId: '2', verdict: 'WA', at: '2026-03-06T00:00:00Z' },
      { problemId: '2', verdict: '', at: '2026-04-01T00:00:00Z' }],
    activity: {},
  });
  return store;
}

for (const [description, query, expected] of [
  ['当前题名、全角原站编号和题面关键词', { text: '改名后 ４２ａ 直径' }, [12]],
  ['本地编号精确匹配，保留有 URL 的题', { text: '#12' }, [12]],
  ['OJ 依据来源网址，兼容显示名', { oj: ['CodeForces', '洛谷'] }, [12, 2]],
  ['未知 OJ', { oj: [null] }, [120]],
  ['主题单、附加题单和来源比赛的并集', { lists: ['main', 'extra', 'cf:contest:42'] }, [12, 2]],
  ['另有主题单仍能命中原站比赛', { lists: ['cf:contest:42'] }, [12]],
  ['无题单', { lists: [null] }, [120, 4]],
  ['算法标签精确多选', { tags: ['dp', '贪心'] }, [12, 2]],
  ['无标签及仅含渠道名', { tags: [null] }, [120, 4]],
  ['分级多选', { difficulties: ['easy', 'hard'] }, [2, 4]],
  ['未分级', { difficulties: [null] }, [120]],
  ['统一难度闭区间', { difficultyRange: { min: 'easy', max: 'medium' } }, [12, 2]],
  ['站内分数不可跨站', { difficultyRange: { site: 'codeforces', min: 1700, max: 1700 } }, [12]],
  ['分类和祖先文件夹相交', { categories: ['复习'], folders: ['root'] }, [12]],
  ['无分类和悬空文件夹', { categories: [null], folders: [null] }, [2, 120, 4]],
  ['未通过含零次尝试', { solved: false }, [2, 120, 4]],
  ['有效尝试取真实时刻，排除最近打开', { lastPractice: { min: '2026-03-05T00:00Z', max: '2026-03-05T00:00Z' } }, [12]],
  ['无有效时间', { lastPractice: null }, [120, 4]],
  ['明细补足异常时间', { lastPractice: { min: '2026-03-06T00:00Z', max: '2026-03-06T00:00Z' } }, [2]],
  ['零次尝试', { attempts: { min: 0, max: 0 } }, [120, 4]],
  ['次数取汇总，不叠加保留明细', { attempts: { min: 1, max: 4 } }, [12, 2]],
  ['无目录时使用原题样例', { hasTests: true }, [12, 4]],
  ['空多选不限制', { folders: [], tags: [], text: ' ' }, [12, 2, 120, 4]],
]) {
  test('检索 · ' + description, t => assert.deepEqual(ids(fixture(t), query), expected));
}

test('十类条件相交，比赛候选沿用同一去重顺序和新题单名', t => {
  const store = fixture(t);
  const query = {
    text: '42a 补赛', oj: ['codeforces'], lists: ['main', 'extra'], tags: ['树', 'DP'],
    difficultyRange: { min: 'medium' }, categories: ['复习'], folders: ['child'], solved: true,
    lastPractice: { max: '2026-03-05T00:00Z' }, attempts: { min: 4 }, hasTests: true,
  };
  const result = searchProblems(store, query);
  assert.equal(result.count, 1);
  assert.deepEqual(result.ids, [12]);
  const choices = contestChoices(store, query);
  assert.deepEqual(choices.map(c => c.id), result.ids);
  assert.match(choices[0].description, /寒假.*训练集.*补赛/);
  assert.doesNotMatch(choices[0].description, /陈旧名/);
  assert.deepEqual(ids(store, { ...query, solved: false }), []);
  assert.deepEqual(ids(store, { ...query, hasTests: false }), []);
  assert.deepEqual(ids(store, { ...query, categories: ['其他'] }), []);
  result.ids.length = 0;
  assert.deepEqual(ids(store, query), [12]);
});

test('日期按查询机本地日历，包含首尾毫秒，排除次日零点及无效时刻', t => {
  const store = fixture(t);
  const local = (...parts) => new Date(2026, 2, ...parts).toISOString();
  store.saveProgress({ problems: {
    12: { attempts: 1, lastAt: local(8) },
    2: { attempts: 2, lastAt: local(8, 23, 59, 59, 999) },
    120: { attempts: 1, lastAt: local(9) },
    4: { attempts: 1, lastAt: '2026-02-30T00:00:00Z' },
  }, runs: [], activity: {} });
  assert.deepEqual(ids(store, { lastPractice: { min: '2026-03-08', max: '2026-03-08' } }), [12, 2]);
  assert.deepEqual(ids(store, { lastPractice: null, attempts: { min: 1 } }), [4]);
  store.recordOpened(4);
  assert.deepEqual(ids(store, { lastPractice: null }), [4]);
  store.recordRun({ problemId: 4, verdict: 'AC' });
  assert.deepEqual(ids(store, { lastPractice: null }), []);
  assert.deepEqual(ids(store, { solved: true, attempts: { min: 2 } }), [4]);
});

test('异常筛选拒绝执行，不悄悄退回全库', t => {
  const store = fixture(t);
  for (const query of [null, [], { typo: true }, { text: 1 }, { tags: 'dp' }, { lists: [1] },
    { difficulties: ['x'] }, { difficultyRange: { min: 1200 } }, { difficultyRange: { site: 'no', min: 1 } },
    { difficultyRange: { min: 'hard', max: 'medium' } }, { attempts: { min: -1 } }, { attempts: { max: 1.5 } },
    { hasTests: 1 }, { solved: null }, { lastPractice: {} }, { lastPractice: { min: '2026-02-29' } },
    { lastPractice: { min: '2026-02-01T12:00:00' } }, { lastPractice: { min: '2026-02-02', max: '2026-02-01' } }]) {
    assert.throws(() => searchProblems(store, query), /检索条件无效/);
  }
});

test('导入同号异源、同源换标题和历史站内分值都按真实题号检索', t => {
  const store = library(t);
  importRecords(store, [
    { id: 9, title: '一', url: cf, difficulty: 1200 },
    { id: 9, title: '二', url: luogu, difficulty: 'hard', rating: 6 },
    { id: 9, title: '新标题', url: cf },
    { id: 9, title: '三' },
  ]);
  const cold = new Store({ root: store.root });
  assert.deepEqual(ids(cold), [9, 10, 11]);
  assert.deepEqual(ids(cold, { text: '新标题', difficulties: ['easy'] }), [9]);
  assert.deepEqual(ids(cold, { difficultyRange: { site: 'luogu', min: 6 } }), [10]);
  assert.deepEqual(ids(cold, { tags: [null], difficulties: [null] }), [11]);
  cold.updateProblem(9, { rating: undefined, constraints: '来源: Codeforces 42A\n难度评分: 1800' });
  cold.updateProblem(10, { rating: undefined, constraints: '来源: 洛谷 P1000\n难度: 7/10' });
  assert.deepEqual(ids(cold, { difficultyRange: { site: 'codeforces', min: 1800 } }), [9]);
  assert.deepEqual(ids(cold, { difficultyRange: { site: 'luogu', min: 7 } }), [10]);
  assert.deepEqual(indexProblems([{ id: 7 }, { id: 7 }, { id: -1 }, null], [], []).map(r => r.problem.id), [7]);
});

test('题目和题单改名、移入移出、重设父目录、跨窗口刷新、删除与切库不串结果', t => {
  const store = fixture(t);
  const other = library(t);
  other.saveProblems([{ id: 12, title: '另一个库' }]);
  const find = text => ids(store, { text });
  assert.deepEqual(find('改名后 寒假 训练集 树形'), [12]);
  store.updateProblem(12, { title: '全新题名' });
  store.ensureList({ key: 'extra', name: '暑期' });
  store.renameFolder('child', '图论题');
  for (const text of ['改名后', '训练集', '树形', '陈旧名']) assert.deepEqual(find(text), []);
  assert.deepEqual(find('全新题名 暑期 图论题'), [12]);
  store.setFolderParent('child', '');
  assert.deepEqual(ids(store, { folders: ['root'] }), []);
  store.setProblemFolder(12, 'root');
  assert.deepEqual(ids(store, { folders: ['root'] }), [12]);
  assert.deepEqual(ids(store, { folders: ['child'] }), []);
  store.removeProblemFromCollection(12, 'extra');
  assert.deepEqual(ids(store, { lists: ['extra'] }), [2]);
  assert.deepEqual(ids(other, { text: '全新题名' }), []);
  assert.deepEqual(ids(other, { hasTests: true }), []);
  assert.deepEqual(ids(store, { hasTests: true }), [12, 4]);
  const peer = new Store({ root: store.root });
  peer.updateProblem(12, { title: '来自窗口二' });
  peer.recordRun({ problemId: 2, verdict: 'AC' });
  assert.ok(store.refreshIfChanged());
  assert.deepEqual(find('来自窗口二'), [12]);
  assert.deepEqual(ids(store, { solved: true }), [12, 2]);
  store.removeProblem(12);
  assert.deepEqual(find('来自窗口二'), []);
});

test('带原名的题单键仍可精确选择，原名不再命中；原对象回存也更换版本', t => {
  const store = fixture(t);
  const { key } = store.createList('临时旧名');
  store.addProblemToCollection(12, key);
  assert.deepEqual(ids(store, { text: '临时旧名' }), [12]);
  const lists = store.lists();
  lists.find(entry => entry.key === key).name = '当前名';
  store.saveLists(lists);
  assert.deepEqual(ids(store, { text: '临时旧名' }), []);
  assert.deepEqual(ids(store, { text: '当前名', lists: [key] }), [12]);
  const progress = store.loadProgress();
  progress.problems[12].attempts++;
  store.saveProgress(progress);
  assert.deepEqual(ids(store, { attempts: { min: 5 } }), [12]);
});

test('工作目录显式空列表覆盖样例，增删后按版本读取，移动和改名后保留自建测试', async t => {
  const store = fixture(t);
  const has = () => ids(store, { hasTests: true });
  const work = p => workspace.scaffoldWorkdir(store.workDirFor(p), p, { writeCphCache: false }).workDir;
  assert.deepEqual(has(), [12, 4]);
  const first = work(store.getProblem(12));
  const second = work(store.getProblem(2));
  workspace.saveWorkdirTests(first, []);
  workspace.saveWorkdirTests(second, tests);
  assert.deepEqual(has(), [2, 4]);
  const access = { store, disk: workTree(store.root), move(from, to) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
  } };
  const { to } = await changeProblem(access, store.getProblem(2), { title: '真实搬迁', folderId: 'child' });
  assert.deepEqual(ids(store, { text: '真实搬迁', folders: ['root'], hasTests: true }), [2]);
  workspace.saveWorkdirTests(to, []);
  assert.deepEqual(has(), [4]);
  fs.unlinkSync(path.join(first, 'tests.json'));
  store.refreshIfChanged();
  assert.deepEqual(has(), [12, 4]);
  fs.writeFileSync(path.join(to, 'tests.json'), JSON.stringify({ tests }));
  store.refreshIfChanged();
  assert.deepEqual(has(), [12, 2, 4]);
});

test('工作目录损坏或同号异源标记未知，不借用其他题的测试，修复后重试', t => {
  const store = fixture(t);
  const p = store.getProblem(2);
  const dir = store.workDirFor(p);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'problem.json');
  fs.writeFileSync(file, JSON.stringify({ ...p, source_url: cf, tests }));
  workspace.saveWorkdirTests(dir, tests);
  const check = () => {
    for (const hasTests of [true, false]) {
      const result = searchProblems(store, { text: '#2', hasTests });
      assert.equal(result.count, 0);
      assert.equal(result.unknownTests, 1);
    }
  };
  check();
  fs.writeFileSync(file, JSON.stringify(p));
  fs.writeFileSync(path.join(dir, 'tests.json'), '{');
  store.refreshIfChanged();
  check();
  workspace.saveWorkdirTests(dir, tests);
  assert.deepEqual(ids(store, { text: '#2', hasTests: true }), [2]);
});

test('普通搜索不碰工作文件；连续筛选和成绩变动不重读用例，单题变动不重读邻题', t => {
  const store = fixture(t);
  const paths = [12, 2].map(id => {
    const p = store.getProblem(id);
    return workspace.scaffoldWorkdir(store.workDirFor(p), p, { writeCphCache: false }).workDir;
  });
  const reads = t.mock.method(fs, 'readFileSync');
  const scans = t.mock.method(store, 'indexWorkDirs');
  ids(store, { text: '改名' });
  assert.equal(scans.mock.callCount(), 0);
  ids(store, { hasTests: true });
  assert.equal(reads.mock.callCount(), 4);
  store.recordRun({ problemId: 2, verdict: 'WA' });
  reads.mock.resetCalls();
  for (const text of ['改', '改名', '树', '']) ids(store, { text, hasTests: false });
  assert.equal(scans.mock.callCount(), 1);
  assert.equal(reads.mock.callCount(), 0);
  workspace.saveWorkdirTests(paths[1], tests);
  reads.mock.resetCalls();
  assert.deepEqual(ids(store, { hasTests: true }), [12, 2, 4]);
  assert.ok(reads.mock.calls.every(call => path.dirname(call.arguments[0]) === paths[1]));
});
