'use strict';

// 切换编辑器不影响原题进度，但不能把迟到的结果记到复用编号的另一道题。
function recordResult(store, { problem, language }, result) {
  if (!(problem.id > 0)) return false;
  return store.transaction(() => {
    const latest = store.getProblem(problem.id);
    if (!latest || latest.source_url !== problem.source_url) return false;
    store.recordRun({
      problemId: latest.id, title: latest.title, language,
      verdict: result.verdict || 'OTHERS',
      passed: result.passed, total: result.total, timeMs: Number(result.timeMs) || 0,
    });
    return true;
  });
}

module.exports = { recordResult };
