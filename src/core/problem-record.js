'use strict';

const catalog = require('../platforms/catalog');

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

// 绑定精确输入、期望、来源和参考版本。摘要用于发现过期数据，不能用于认证外部文件。
function verifiedTest({ input, output, answerSource }, { name, version }) {
  const text = JSON.stringify([input, output, answerSource, name, version]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  const binding = (hash >>> 0).toString(16);
  return { input, output, answerSource, verified: true, reference: { name, version, binding } };
}

function cleanTest(test) {
  const input = String(test.input ?? '');
  const output = String(test.output ?? '');
  const { answerSource, reference } = test;
  if (!['ai', 'manual', 'reference'].includes(answerSource)) return { input, output };
  if (test.verified === true && answerSource !== 'manual' && typeof reference?.name === 'string' &&
      /^[^/\\\x00-\x1f]{1,255}$/.test(reference.name) && typeof reference.version === 'string' && /^[a-f0-9]{64}$/.test(reference.version)) {
    const checked = verifiedTest({ input, output, answerSource }, reference);
    if (checked.reference.binding === reference.binding) return checked;
  }
  return { input, output, answerSource, verified: false };
}

function cleanTests(tests) {
  return (Array.isArray(tests) ? tests : [])
    .filter((test) => test && typeof test === 'object')
    .map(cleanTest)
    .slice(0, MAX_TESTS);
}

// 去掉 undefined 等不可序列化字段，并保证基础字段类型正确。
function cleanProblem(problem) {
  return normalizeRecord(JSON.parse(JSON.stringify(problem || {})));
}

// 已经从 JSON 解析的记录由仓储独占；与外部传入的对象共用字段规范化。
function normalizeRecord(raw) {
  // 输入是仓储解析结果或 cleanProblem 的私有副本，避免再创建一份万题对象数组。
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { ...raw };
  record.id = Number(raw.id);
  record.title = String(raw.title == null ? '' : raw.title).trim() || '未命名题目';
  // 保留站内原分。没有难度的旧记录不能在第一次保存后变成中等题。
  const level = String(raw.difficulty ?? '').trim().toLowerCase();
  const score = /^\d+(?:\.\d+)?$/.test(level) ? level : raw.rating;
  if (score != null && /^\d+(?:\.\d+)?$/.test(String(score).trim()) && Number.isFinite(Number(score))) {
    record.rating = Number(score);
  } else delete record.rating;
  record.difficulty = ['easy', 'medium', 'hard'].includes(level) ? level : '';
  if (!record.difficulty && record.rating != null) {
    const site = catalog.detect(raw.source_url || '')?.id || raw.source;
    if (site === 'codeforces' && record.rating > 0) {
      record.difficulty = record.rating <= 1200 ? 'easy' : record.rating <= 1900 ? 'medium' : 'hard';
    } else if (site === 'luogu' && Number.isInteger(record.rating) && record.rating >= 1 && record.rating <= 10) {
      record.difficulty = record.rating <= 3 ? 'easy' : record.rating <= 5 ? 'medium' : 'hard';
    }
  }
  record.tags = Array.isArray(raw.tags) && raw.tags.length ? [...new Set(raw.tags.map((tag) => String(tag ?? '').trim()).filter(Boolean))] : [];
  record.description = String(raw.description == null ? '' : raw.description);
  record.input_format = String(raw.input_format == null ? '' : raw.input_format);
  record.output_format = String(raw.output_format == null ? '' : raw.output_format);
  record.constraints = String(raw.constraints == null ? '' : raw.constraints);
  record.time_limit = Number(raw.time_limit) > 0 ? Math.round(Number(raw.time_limit)) : 2000;
  record.memory_limit = Number(raw.memory_limit) > 0 ? Math.round(Number(raw.memory_limit)) : 256;
  record.tests = cleanTests(raw.tests);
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
  if (source === 'cph') return 'CPH';
  if (source === 'att-example') return 'ATT 入门';
  const site = catalog.detect(url) || catalog.byId(source);
  if (site) return site.meta.label;
  if (source === 'import') return '导入';
  return '其他';
}

module.exports = { verifiedTest, validProblems, cleanProblem, normalizeRecord, cleanTests, slugify, isPositiveId, MAX_TESTS, sourceGroupOf };
