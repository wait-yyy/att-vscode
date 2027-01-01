'use strict';

const path = require('node:path');
const { entry, check, stats, validId, record, label, categories, languages } = require('./code-library');

const extensions = new Map([['cpp','cpp'], ['cc','cpp'], ['cxx','cpp'], ['c','c'], ['py','python'], ['java','java']]);
const format = 'att-code-library';

function serialize(items, custom = []) {
  return JSON.stringify({ format, version: 1, categories: custom, items: items.map(item => {
    const { builtin, ...value } = entry(item, item.id);
    return { ...value, ...stats(item), isDefault: !!item.isDefault };
  }) }, null, 2) + '\n';
}

function parseFiles(files, { kind = 'snippet', language = 'cpp' } = {}) {
  check(files.length <= 200, '一次至多选择 200 个文件');
  const items = [], custom = new Set();
  let invalid = 0, total = 0, warnings = 0;
  function add(make) {
    check(++total <= 5000, '一次至多导入 5000 条');
    try {
      const row = make();
      check(record(row) && (row.id === undefined || validId(row.id)));
      check(row.isDefault === undefined || (typeof row.isDefault === 'boolean' && (!row.isDefault || row.kind === 'template')));
      const value = entry(row, row.id || 'new');
      if (!row.id || row.id.startsWith('builtin.')) delete value.id;
      items.push({ value, state: stats(row), isDefault: !!row.isDefault });
    } catch { invalid++; }
  }
  for (const { name, text } of files) {
    const suffix = path.extname(name).slice(1).toLowerCase();
    const base = path.basename(name, path.extname(name));
    if (extensions.has(suffix)) {
      add(() => ({ kind, name: base, language: extensions.get(suffix), code: text }));
      continue;
    }
    check(['json','code-snippets'].includes(suffix), '未知文件类型');
    let data;
    try { data = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch { throw new Error('无法解析 JSON，请去除注释、尾逗号并使用 UTF-8。'); }
    check(record(data), '需要 JSON 对象');
    if (Object.hasOwn(data, 'format')) {
      check(data.format === format && data.version === 1 && Array.isArray(data.items), '未知代码库格式或版本');
      check(data.categories === undefined || (Array.isArray(data.categories) && data.categories.length <= 5000));
      for (const c of data.categories || []) custom.add(label(c));
      for (const row of data.items) add(() => { check(validId(row?.id)); return row; });
      continue;
    }
    for (const [title, row] of Object.entries(data)) {
      add(() => {
        check(record(row));
        const code = Array.isArray(row.body) ? (check(row.body.every(v => typeof v === 'string')), row.body.join('\n')) : row.body;
        const prefixes = Array.isArray(row.prefix) ? row.prefix : [row.prefix ?? ''];
        check(prefixes.every(p => typeof p === 'string'));
        const scopes = row.scope === undefined ? [] : row.scope.split(',').map(s => s.trim());
        const lang = scopes.length ? scopes.find(s => languages.includes(s)) :
          languages.includes(base) ? base : language;
        const valid = /^[a-zA-Z0-9_]{1,64}$/.test(prefixes[0]);
        if (scopes.length > 1 || !valid || prefixes.length > 1 || /\$/.test(code) || row.isFileTemplate || row.include || row.exclude) warnings++;
        return { name: title, language: lang, kind: 'snippet', code, prefix: valid ? prefixes[0] : '',
          aliases: prefixes.filter(Boolean), description: row.description, snippetMode: false };
      });
    }
  }
  return { items, custom: [...custom], invalid, total, warnings };
}

function planImport(data, parsed, policy, makeId) {
  check(['skip', 'both', 'overwrite'].includes(policy));
  const draft = structuredClone(data);
  const counts = { total: parsed.total, invalid: parsed.invalid, added: 0, conflicts: 0, duplicates: 0,
    skipped: parsed.invalid, replaced: 0, warnings: parsed.warnings, defaults: 0 };
  const key = v => [v.kind, v.language, v.name.toLowerCase()].join('/');
  const normalize = code => code.replace(/\r\n?/g, '\n').trim();
  const ids = new Map(), names = new Map(), bodies = new Map();
  function index(item, i) {
    ids.set(item.id, i);
    names.set(key(item), i);
    const body = normalize(item.code);
    bodies.set(body, (bodies.get(body) || 0) + 1);
  }
  draft.items.forEach(index);
  const custom = new Set(draft.categories);
  for (const c of parsed.custom) if (!categories.includes(c)) custom.add(c);
  for (const { value, state, isDefault } of parsed.items) {
    const item = { ...value };
    const byId = ids.get(item.id), byName = names.get(key(item));
    const match = byId ?? byName;
    const duplicate = bodies.get(normalize(item.code)) > 0;
    if (duplicate) counts.duplicates++;
    if (match !== undefined) counts.conflicts++;
    const ambiguous = byId !== undefined && byName !== undefined && byId !== byName;
    if ((policy === 'skip' && (match !== undefined || duplicate)) ||
        (policy === 'overwrite' && (ambiguous || (duplicate && match === undefined)))) {
      counts.skipped++;
      continue;
    }
    let i = draft.items.length;
    if (policy === 'overwrite' && match !== undefined) {
      i = match;
      const old = draft.items[i];
      item.id = old.id;
      names.delete(key(old));
      const body = normalize(old.code);
      bodies.set(body, bodies.get(body) - 1);
      if (draft.defaults[old.language] === old.id && (old.kind !== item.kind || old.language !== item.language))
        delete draft.defaults[old.language];
      counts.replaced++;
    } else {
      if (!item.id || ids.has(item.id)) item.id = makeId();
      if (byName !== undefined) {
        let n = 2;
        while (names.has(key(item))) item.name = value.name.slice(0, 85) + ' (' + n++ + ')';
      }
      counts.added++;
    }
    if (!categories.includes(item.category)) custom.add(item.category);
    draft.items[i] = item;
    index(item, i);
    draft.stats[item.id] = state;
    if (isDefault && (policy === 'overwrite' || !draft.defaults[item.language])) {
      draft.defaults[item.language] = item.id;
      counts.defaults++;
    }
  }
  draft.categories = [...custom];
  return { draft, counts };
}

module.exports = { parseFiles, planImport, serialize };
