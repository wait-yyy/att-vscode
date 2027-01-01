'use strict';

const path = require('node:path');
const { indexProblems, indexPractice, compileQuery } = require('../core/problem-search');
const { workRevision } = require('../core/workspace');
const { cleanTests } = require('../core/problem-record');
const { workSnapshot, readTests } = require('./test-cases');
const { checkedLibraryPath, revision } = require('../infrastructure/storage/files');

const snapshots = new WeakMap();

function snapshot(store) {
  const problems = store.problems();
  const lists = store.listRegistry();
  const folders = store.folders();
  const progress = store.loadProgress();
  let state = snapshots.get(store);
  if (!state || state.problems !== problems || state.lists !== lists || state.folders !== folders) {
    state = { problems, lists, folders, rows: indexProblems(problems, lists, folders), files: state?.files };
    snapshots.set(store, state);
  }
  if (state.progress !== progress) {
    state.progress = progress;
    state.practice = indexPractice(progress);
  }
  return state;
}

// 与本地成绩写入共用身份、格式和覆盖顺序。仅缓存版本与数量，未知不能当作零组。
function workCount(store, problem, dirs, previous) {
  try {
    const workDir = store.findWorkDir(problem.id, { index: dirs, problem });
    const testsPath = path.join(workDir, 'tests.json');
    const stamp = revision(checkedLibraryPath(store.root, path.join(workDir, 'problem.json')));
    const testsStamp = revision(checkedLibraryPath(store.root, testsPath));
    if (previous && previous.workDir === workDir && previous.url === problem.source_url &&
        previous.stamp === stamp && previous.testsStamp === testsStamp) return previous;
    const target = { kind: 'work', workDir, testsPath, problem };
    const saved = workSnapshot(store.root, target);
    if (!saved) return { count: null };
    const tests = readTests(store.root, target)?.tests ?? saved.tests;
    return { workDir, stamp, testsStamp, url: problem.source_url, count: cleanTests(tests).length };
  } catch {
    // 单个目录损坏或越界时保留原文件，其余题仍能检索。
    return { count: null };
  }
}

// 同步入口与交互入口共享扫描逻辑。中途退出时不发布半份缓存。
function* scanCounts(store, state) {
  const local = workRevision();
  if (state.local === local && state.external === store.workRevision) return state.files;
  const dirs = store.indexWorkDirs();
  const files = new Map();
  let done = 0;
  for (const id of dirs.keys()) {
    const problem = store.getProblem(id);
    if (problem) files.set(id, workCount(store, problem, dirs, state.files?.get(id)));
    if (++done % 50 === 0) yield { done, total: dirs.size };
  }
  state.files = files;
  state.local = local;
  state.external = store.workRevision;
  return files;
}

function effectiveCounts(store, state) {
  const scan = scanCounts(store, state);
  let next;
  do { next = scan.next(); } while (!next.done);
  return next.value;
}

async function interactiveSearch(store, query, current, progress) {
  compileQuery(query);
  await new Promise(resolve => setImmediate(resolve));
  if (!current()) return;
  const state = snapshot(store);
  if (query.hasTests !== undefined) {
    const local = workRevision(), external = store.workRevision;
    for (const batch of scanCounts(store, state)) {
      progress(batch);
      await new Promise(resolve => setImmediate(resolve));
      if (!current()) return;
      if (local !== workRevision() || external !== store.workRevision || state !== snapshot(store)) {
        throw new Error('题库或测试已变化，请重新筛选。');
      }
    }
  }
  return searchProblems(store, query);
}

function filterChoices(store) {
  const { rows, folders } = snapshot(store);
  const lists = new Map(), tags = new Map(), categories = new Map();
  for (const row of rows) {
    row.lists.forEach((key, i) => lists.set(key, row.listLabels[i]));
    for (const tag of row.tags) tags.set(tag, tag);
    if (row.category) categories.set(row.category, row.problem.category);
  }
  const sorted = entries => [...entries].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'));
  return {
    lists: sorted(lists), tags: sorted(tags), categories: sorted(categories),
    folders: sorted(folders.map(f => [f.id, f.name])),
  };
}

// 调用者只对返回的数组排序，不修改 Store 题目。后续抽题、组赛和推荐可直接消费 ids。
function searchProblems(store, query = {}) {
  const matches = compileQuery(query);
  const state = snapshot(store);
  const counts = query.hasTests === undefined ? null : effectiveCounts(store, state);
  const items = [];
  const ids = [];
  let unknownTests = 0;
  for (const row of state.rows) {
    const { problem, group, listNames, token } = row;
    const solved = store.isSolved(problem.id);
    if (!matches(row, state.practice.get(problem.id), solved)) continue;
    let testCount;
    if (counts) {
      testCount = counts.has(problem.id) ? counts.get(problem.id).count : problem.tests.length;
      if (testCount === null) {
        unknownTests++;
        continue;
      }
      if ((testCount > 0) !== query.hasTests) continue;
    }
    ids.push(problem.id);
    items.push({ problem, group, listNames, token, solved, testCount });
  }
  return { ids, count: ids.length, total: state.rows.length, items, unknownTests };
}

function randomId({ items, ids }, random = Math.random) {
  const unsolved = items.filter(item => !item.solved).map(item => item.problem.id);
  const candidates = unsolved.length ? unsolved : ids;
  return candidates[Math.floor(random() * candidates.length)];
}

module.exports = { searchProblems, interactiveSearch, filterChoices, randomId, snapshot };
