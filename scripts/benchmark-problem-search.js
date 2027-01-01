'use strict';

// node scripts/benchmark-problem-search.js
// 只在新建的系统临时目录内合成题库。计时不含造数、模块加载和清理。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { Store } = require('../src/core/store');
const { searchProblems } = require('../src/application/problem-search');

const size = 10000;
const workDirs = 100;
const rounds = 40;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-bench-search-'));
const file = name => path.join(root, name);
const save = (name, value) => fs.writeFileSync(file(name), JSON.stringify(value));

function createLibrary() {
  const sample = [{ input: '1', output: '2' }];
  const problems = [];
  const progress = { problems: {}, runs: [], activity: {} };
  for (let id = 1; id <= size; id++) {
    const problem = {
      id, title: '练习 ' + id, source_url: 'https://codeforces.com/contest/' + id + '/problem/A',
      description: '给定一个数组，求满足条件的子序列。'.repeat(8),
      tags: ['Codeforces', id % 2 ? 'DP' : '贪心'], difficulty: id % 3 ? 'easy' : 'medium',
      collections: ['set-' + id % 10], tests: id % 5 ? sample : [],
    };
    problems.push(problem);
    progress.problems[id] = { solved: id % 3 === 0, attempts: id % 7 };
    if (id <= workDirs) {
      const dir = 'work/' + id + '_fixture';
      fs.mkdirSync(file(dir), { recursive: true });
      save(dir + '/problem.json', problem);
      save(dir + '/tests.json', { tests: id % 5 ? [] : sample });
    }
  }
  save('problems.json', problems);
  save('progress.json', progress);
  save('lists.json', Array.from({ length: 10 }, (_, n) => ({ key: 'set-' + n, name: '题单 ' + n })));
  save('folders.json', []);
}

function measure(store) {
  let reads = 0;
  let scans = 0;
  const read = fs.readFileSync;
  const list = fs.readdirSync;
  fs.readFileSync = function (...args) { reads++; return read.apply(this, args); };
  fs.readdirSync = function (...args) { scans++; return list.apply(this, args); };
  const run = text => {
    const query = { text, oj: ['codeforces'], tags: ['DP'], attempts: { max: 5 }, solved: false, hasTests: true };
    const start = performance.now();
    const { count, ids } = searchProblems(store, query);
    const elapsed = performance.now() - start;
    assert.ok(count > 0 && count === ids.length);
    return { elapsed, count };
  };
  try {
    const cold = { ...run('练习'), reads, scans };
    reads = scans = 0;
    const times = Array.from({ length: rounds }, (_, i) => run(['练习', '练习 1', '练习 12', '练习 123'][i % 4]).elapsed);
    const total = times.reduce((a, b) => a + b, 0);
    times.sort((a, b) => a - b);
    console.log({ node: process.version, size, workDirs, cold, rounds, total, mean: total / rounds,
      median: (times[rounds / 2 - 1] + times[rounds / 2]) / 2, reads, scans });
    assert.equal(cold.reads, 4 + 2 * workDirs);
    assert.equal(reads, 0);
    assert.equal(scans, 0);
  } finally {
    fs.readFileSync = read;
    fs.readdirSync = list;
  }
}

try {
  createLibrary();
  measure(new Store({ root }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
