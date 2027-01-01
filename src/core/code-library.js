'use strict';

const languages = ['cpp', 'c', 'python', 'java'];
const categories = ['基础算法', '数据结构', '图论', '树上算法', '动态规划', '字符串', '数学', '计算几何',
  '搜索与回溯', '贪心', '常用工具函数', '竞赛模板', '其他'];
const fields = ['name', 'category', 'prefix', 'description', 'time', 'space', 'usage', 'example', 'dependencies', 'notes'];
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][\w.-]{0,99}$/.test(id) && !(id in Object.prototype);
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const now = () => new Date().toISOString();

function check(ok, message = '代码库字段格式不正确') {
  if (!ok) throw new Error(message);
}

function label(value, size = 100) {
  check(typeof value === 'string' && !!value.trim() && value.length <= size && !/[\x00-\x1f]/.test(value), '名称、标签或分类无效');
  return value.trim();
}

function labels(values) {
  check(Array.isArray(values) && values.length <= 100);
  return [...new Set(values.map(value => label(value)))];
}

function source(value) {
  check(typeof value === 'string' && value.trim() && !value.includes('\0') && value.length <= 512 * 1024,
    '代码不能为空、含空字符或超过 512K 字符');
  return value;
}

// 仅接收公开字段。内置标志、文件位置和使用统计不属于可编辑字段。
function entry(input, id, builtin = false) {
  check(record(input) && validId(id) && ['template', 'snippet'].includes(input.kind));
  check(languages.includes(input.language), '不支持该语言');
  const value = { id, builtin, kind: input.kind, language: input.language };
  for (const field of fields) {
    const text = input[field] === undefined ? '' : input[field];
    check(typeof text === 'string' && text.length <= (field === 'description' ? 1000 : 8192));
    value[field] = text.trim();
  }
  value.name = label(input.name);
  value.category = label(input.category === undefined ? '其他' : input.category);
  check(/^[a-zA-Z0-9_]{0,64}$/.test(value.prefix), '前缀仅支持字母、数字和下划线');
  for (const key of ['aliases', 'tags']) value[key] = labels(input[key] === undefined ? [] : input[key]);
  for (const key of ['snippetMode', 'variables']) {
    check(input[key] === undefined || typeof input[key] === 'boolean');
    value[key] = input[key] === true;
  }
  const created = builtin ? '2026-01-01T00:00:00.000Z' : now();
  for (const key of ['created', 'updated']) {
    const stamp = input[key] === undefined ? created : input[key];
    check(typeof stamp === 'string' && Number.isFinite(Date.parse(stamp)));
    value[key] = stamp;
  }
  if (!builtin || input.code !== undefined) value.code = source(input.code);
  return value;
}

function stats(value = {}) {
  check(record(value));
  const { favorite = false, uses = 0, lastUsed = '' } = value;
  check(typeof favorite === 'boolean' && Number.isSafeInteger(uses) && uses >= 0);
  check(typeof lastUsed === 'string' && (!lastUsed || Number.isFinite(Date.parse(lastUsed))));
  return { favorite, uses, lastUsed };
}

function emptyLibrary() {
  return { version: 1, items: [], categories: [], defaults: {}, stats: {} };
}

function validate(data, builtins) {
  check(record(data) && data.version === 1 && Array.isArray(data.items) && Array.isArray(data.categories)
    && record(data.defaults) && record(data.stats), '代码库格式或版本异常，已保留原文件');
  const items = new Map(builtins.map(item => [item.id, item]));
  const custom = new Set(data.categories.map(value => label(value)));
  let invalid = 0;
  for (const row of data.items) {
    try {
      const item = entry(row, row.id);
      check(!items.has(item.id) && !item.id.startsWith('builtin.'));
      check(categories.includes(item.category) || custom.has(item.category));
      items.set(item.id, item);
    } catch { invalid++; }
  }
  for (const [key, value] of Object.entries(data.stats)) {
    try { check(validId(key)); stats(value); } catch { invalid++; }
  }
  for (const [language, id] of Object.entries(data.defaults)) {
    const item = items.get(id);
    if (item?.language !== language || item.kind !== 'template') invalid++;
  }
  return { items, invalid };
}

function summary(item, state) {
  const { id, kind, name, language, category, prefix, description, tags, aliases, time, builtin } = item;
  return { id, kind, name, language, category, prefix, description, tags, aliases, time, builtin,
    ...stats(state.stats[id]), isDefault: state.defaults[language] === id };
}

module.exports = { languages, categories, validId, check, label, labels, source, record, entry, stats, emptyLibrary, validate, summary };
