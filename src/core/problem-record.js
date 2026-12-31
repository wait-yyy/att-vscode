'use strict';

const MAX_TESTS = 500;

function validProblems(value) {
  const ids = new Set();
  for (const item of value) {
    const id = Number(item?.id);
    if (!isPositiveId(id) || ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}
function isPositiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function slugify(text, fallback = 'problem') {
  const ascii = String(text == null ? '' : text)
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (ascii || fallback).slice(0, 40).replace(/-+$/g, '') || fallback;
}

function cleanTests(tests) {
  return (Array.isArray(tests) ? tests : [])
    .filter((test) => test && typeof test === 'object')
    .map((test) => ({
      input: String(test.input == null ? '' : test.input),
      output: String(test.output == null ? '' : test.output),
    }))
    .slice(0, MAX_TESTS);
}

// 去掉 undefined 等不可序列化字段，并保证基础字段类型正确。
function cleanProblem(problem) {
  const raw = JSON.parse(JSON.stringify(problem || {}));
  const record = {
    ...raw,
    id: Number(raw.id),
    title: String(raw.title == null ? '' : raw.title).trim() || '未命名题目',
    difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : 'medium',
    tags: Array.isArray(raw.tags) ? [...new Set(raw.tags.map((tag) => String(tag).trim()).filter(Boolean))] : [],
    description: String(raw.description == null ? '' : raw.description),
    input_format: String(raw.input_format == null ? '' : raw.input_format),
    output_format: String(raw.output_format == null ? '' : raw.output_format),
    constraints: String(raw.constraints == null ? '' : raw.constraints),
    time_limit: Number(raw.time_limit) > 0 ? Math.round(Number(raw.time_limit)) : 2000,
    memory_limit: Number(raw.memory_limit) > 0 ? Math.round(Number(raw.memory_limit)) : 256,
    tests: cleanTests(raw.tests),
  };
  if (raw.source_url) record.source_url = String(raw.source_url).trim();
  if (raw.source) record.source = String(raw.source);
  for (const key of ['listKey', 'listName', 'listKind', 'listUrl', 'listFolder', 'folderId']) {
    const value = String(raw[key] == null ? '' : raw[key]).trim();
    if (value) record[key] = value;
    else delete record[key];
  }
  const collections = Array.isArray(raw.collections)
    ? [...new Set(raw.collections.map((item) => String(item == null ? '' : item).trim()).filter(Boolean))]
    : [];
  if (collections.length) record.collections = collections;
  else delete record.collections;
  const category = String(raw.category == null ? '' : raw.category).trim();
  if (category) record.category = category;
  else delete record.category;
  const createdAt = Number(raw.createdAt);
  if (Number.isFinite(createdAt) && createdAt > 0) record.createdAt = createdAt;
  else delete record.createdAt;
  return record;
}

// 题目来源分组（侧边栏 / 徽章共用）。
function sourceGroupOf(problem) {
  const source = String((problem && problem.source) || '');
  const url = String((problem && problem.source_url) || '');
  if (source === 'companion') return 'Companion';
  if (source === 'codeforces' || /codeforces\./i.test(url)) return 'Codeforces';
  if (source === 'atcoder' || /atcoder\.jp/i.test(url)) return 'AtCoder';
  if (source === 'luogu' || /luogu\./i.test(url)) return '洛谷';
  if (source === 'nowcoder' || /nowcoder\.com/i.test(url)) return '牛客';
  if (source === 'vjudge' || /vjudge\.net/i.test(url)) return 'VJudge';
  if (source === 'qoj' || /qoj\.ac/i.test(url)) return 'QOJ';
  if (source === 'hdu' || /hdu\.edu\.cn/i.test(url)) return 'HDU';
  if (source === 'import') return '导入';
  return '其他';
}

module.exports = { validProblems, cleanProblem, cleanTests, slugify, isPositiveId, MAX_TESTS, sourceGroupOf };
