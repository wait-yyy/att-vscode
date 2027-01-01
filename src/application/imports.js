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
    if (!raw || typeof raw !== 'object' || !(raw.title || raw.name)) continue;
    const record = problemFromImport(raw);
    // 精简导入没有提供的字段不能用解析时的默认值清空。新增记录仍由 Store 补齐默认值。
    if (raw.description == null) delete record.description;
    if (raw.input_format == null && raw.inputFormat == null) delete record.input_format;
    if (raw.output_format == null && raw.outputFormat == null) delete record.output_format;
    if (raw.constraints == null && raw.hints == null) delete record.constraints;
    if (raw.difficulty == null) delete record.difficulty;
    if (raw.timeLimitMs == null && raw.timeLimit == null && raw.time_limit == null) delete record.time_limit;
    if (raw.memoryLimitMb == null && raw.memoryLimit == null && raw.memory_limit == null) delete record.memory_limit;
    if (!Array.isArray(raw.tests) && !Array.isArray(raw.samples)) delete record.tests;
    if (!Array.isArray(raw.tags)) delete record.tags;
    records.push(record);
  }
  const added = records.length ? store.upsertProblems(records, { matchById: false }).length : 0;
  return { added, skipped: list.length - records.length };
}

// 来源相同时沿用 ATT 的题面、代码与用例。外部文件只用于首次快照。
function importCph(store, target) {
  if (target?.kind !== 'standalone' || !target.cphSource || !target.tests.length) {
    throw new Error('请先打开带有 CPH 样例的源文件。');
  }
  const { title, source_url, tags, difficulty, time_limit, memory_limit } = target.problem;
  return store.transaction(() => {
    const previous = source_url ? store.findBySourceUrl(source_url) :
      store.problems().find(p => p.source === 'cph' && !p.source_url && p.title === title &&
        JSON.stringify(p.tests) === JSON.stringify(target.tests));
    if (previous) return { problem: previous, created: false };
    return store.upsertProblem({
      title, source_url, tags, difficulty, time_limit, memory_limit, source: 'cph', tests: target.tests,
    });
  });
}

function exampleProblem(store) {
  return store.transaction(() => {
    const previous = store.problems().find(p => p.source === 'att-example');
    if (previous) return previous.id;
    return store.upsertProblem({
      title: '入门练习 · A + B', source: 'att-example', difficulty: 'easy',
      description: '读入两个整数，输出它们的和。完成代码后，在测试侧栏点击「运行全部」。',
      input_format: '一行两个整数 A 和 B，用空格分隔。', output_format: '输出一个整数 A + B。',
      constraints: '−1000 ≤ A, B ≤ 1000',
      tests: [{ input: '1 2', output: '3' }, { input: '-5 2', output: '-3' }, { input: '0 0', output: '0' }],
    }).problem.id;
  });
}

module.exports = { receiveProblem, importRecords, importCph, exampleProblem };
