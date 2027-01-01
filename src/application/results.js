'use strict';

const { workSnapshot, readTests } = require('./test-cases');
const { cleanTests } = require('../core/problem-record');

// 切换编辑器不影响原题进度，但不能把迟到的结果记到复用编号的另一道题。
function recordResult(store, target, result, evaluatedTests, valid = () => true) {
  const { problem, language } = target;
  if (!(problem.id > 0)) return false;
  return store.transaction(() => {
    const latest = store.getProblem(problem.id);
    if (!latest || latest.source_url !== problem.source_url) return false;
    // 只有本地全测依赖原样例。已发出的 OJ 提交按回执归原题。
    if (evaluatedTests && target.kind === 'work') {
      const snapshot = workSnapshot(store.root, target);
      if (!snapshot) return false;
      const tests = readTests(store.root, target)?.tests ?? snapshot.tests;
      if (JSON.stringify(cleanTests(tests)) !== JSON.stringify(evaluatedTests)) return false;
    }
    if (!valid()) return false;
    store.recordRun({
      problemId: latest.id, title: latest.title, language,
      channel: evaluatedTests ? 'local' : 'oj', startedAt: result.startedAt,
      verdict: result.verdict || 'OTHERS',
      passed: result.passed, total: result.total, timeMs: Number(result.timeMs) || 0,
    });
    return true;
  });
}

module.exports = { recordResult };
