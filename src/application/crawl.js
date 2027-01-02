'use strict';

const { listInfoForPlan } = require('../core/problem-origin');
const statement = require('../core/statement');
const { validateCrawledStatement } = require('../core/oj');

function normalizeCrawled(problem) {
  const { _cfInfo, _lgInfo, _ojInfo, descriptionIsNote, ...rest } = problem || {};
  const id = Number(rest.id);
  return { ...rest, id: Number.isSafeInteger(id) && id > 0 ? id : undefined };
}

// 网络和翻译结束后才获得写锁。目录生成和打开文件需等两个索引都提交成功。
function saveCrawl(store, plan, result, normalize = normalizeCrawled) {
  const batch = Array.isArray(result?.problems);
  const records = (batch ? result.problems : [result]).map(item => normalize(item));
  for (const record of records) validateCrawledStatement(record, plan?.url);
  const proposed = batch && listInfoForPlan(plan, { name: result.title || result.contestName });
  return store.transaction(() => {
    const listInfo = proposed && (store.getList(proposed.key) || store.ensureList(proposed));
    if (listInfo) {
      for (const record of records) {
        Object.assign(record, {
          listKey: listInfo.key, listName: listInfo.name, listKind: listInfo.kind,
          listUrl: listInfo.url, listFolder: listInfo.folder,
        });
      }
    }
    const added = store.upsertProblems(records, { matchById: false, fromCrawl: true }).map(item => item.problem);
    return { added, listInfo, batch };
  });
}

// 刷新期间其他窗口可能改名、翻译、更新样例或删除题目。只写仍等于请求起点的字段。
function mergeStatement(store, problem, localized) {
  validateCrawledStatement(localized, problem.source_url);
  return store.transaction(() => {
    const latest = store.getProblem(problem.id);
    if (!latest || latest.source_url !== problem.source_url) return null;
    const patch = { tags: [...new Set([...statement.tagsOf(latest), ...statement.tagsOf(localized)])] };
    for (const key of ['title', 'difficulty', 'description', 'input_format', 'output_format', 'constraints']) {
      if (key === 'title' && latest.customTitle) continue;
      if (latest[key] === problem[key] && localized[key]) patch[key] = localized[key];
    }
    for (const key of ['time_limit', 'memory_limit']) {
      if (latest[key] === problem[key] && Number(localized[key]) > 0) patch[key] = localized[key];
    }
    if (Array.isArray(localized.tests) && localized.tests.length && JSON.stringify(latest.tests) === JSON.stringify(problem.tests)) {
      patch.tests = localized.tests;
    }
    return store.updateProblem(problem.id, patch);
  });
}

module.exports = { normalizeCrawled, saveCrawl, mergeStatement };
