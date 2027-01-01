'use strict';

const { companionToProblem, problemFromImport } = require('../core/companion');

// 只有带来源的记录才能按 URL 合并。无链接 Companion 题只匹配之前收到的同组同名题。
function receiveProblem(store, data) {
  const payload = data && typeof data === 'object' ? data : {};
  const url = String(payload.url || '').trim();
  return store.transaction(() => {
    const problem = companionToProblem(payload, url ? store.findBySourceUrl(url) : null);
    if (!url) {
      const previous = store.problems().find(item => !item.source_url && item.source === 'companion' &&
        item.title === problem.title && item.companionGroup === problem.companionGroup);
      if (previous) return store.upsertProblem(companionToProblem(payload, previous));
    }
    return store.upsertProblems([problem], { matchById: false })[0];
  });
}

function importRecords(store, parsed) {
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.problems) ? parsed.problems : [parsed];
  const records = [];
  for (const raw of list) {
    if (raw && typeof raw === 'object' && (raw.title || raw.name)) records.push(problemFromImport(raw));
  }
  const added = records.length ? store.upsertProblems(records, { matchById: false }).length : 0;
  return { added, skipped: list.length - records.length };
}

module.exports = { receiveProblem, importRecords };
