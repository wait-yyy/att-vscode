'use strict';

// Competitive Companion 载荷 / CPH 缓存数据 ↔ 题目对象。纯函数，可单测。

const path = require('node:path');

const PLATFORM_LABELS = {
  codeforces: 'Codeforces',
  atcoder: 'AtCoder',
  luogu: '洛谷',
  nowcoder: '牛客',
  vjudge: 'VJudge',
  qoj: 'QOJ',
  hdu: 'HDU',
  other: '其他',
};

function detectPlatform(url) {
  const text = String(url || '');
  if (/codeforces\.(com|ru)/i.test(text)) return 'codeforces';
  if (/atcoder\.jp/i.test(text)) return 'atcoder';
  if (/luogu\.(com\.cn|com)/i.test(text)) return 'luogu';
  if (/nowcoder\.com/i.test(text)) return 'nowcoder';
  if (/vjudge\.net/i.test(text)) return 'vjudge';
  if (/qoj\.ac/i.test(text)) return 'qoj';
  if (/hdu\.edu\.cn/i.test(text)) return 'hdu';
  return 'other';
}

// 由 URL / 名称生成稳定的正整数题号（用户库里的 id 不能与内置题库 1..133 冲突）。
function hashId(text) {
  const input = String(text || '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return 100000 + (hash % 800000000);
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function normalizeTests(list) {
  return (Array.isArray(list) ? list : [])
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      input: String(item.input == null ? '' : item.input),
      output: String(item.output == null ? '' : item.output),
    }));
}

function isPlaceholderDescription(problem) {
  const text = String((problem && problem.description) || '');
  return !text.trim() || text.startsWith(COMPANION_NOTE_PREFIX);
}

// 仅保留协议中的标记，供重建 .prob 使用。ATT 本地判题仍按标准输入输出运行。
function companionMetadata(data) {
  const fields = {};
  const group = typeof data.group === 'string' ? data.group.trim() : '';
  if (group) fields.companionGroup = group;
  if (typeof data.interactive === 'boolean') fields.interactive = data.interactive;
  if (data.testType === 'single' || data.testType === 'multiNumber') fields.testType = data.testType;
  return fields;
}

const COMPANION_NOTE_PREFIX = '> 由 Competitive Companion 接收';

function companionDescription(problem) {
  const lines = [];
  lines.push(`${COMPANION_NOTE_PREFIX}${problem._group ? `（${problem._group}）` : ''}。`);
  lines.push('');
  if (problem.source_url) lines.push(`原题链接：<${problem.source_url}>`);
  lines.push('');
  lines.push('可识别的原题链接会在后台尝试补全题面（需联网）。若长时间未更新，可在面板点击「重新抓取题面」。');
  return lines.join('\n');
}

/**
 * Competitive Companion（浏览器扩展）发来的 JSON → 题目对象。
 * @param {object} data Companion 载荷：{ name, group, url, interactive, memoryLimit, timeLimit, tests }
 * @param {object|null} existing 已存在的同题记录（按 URL 匹配），用于保留已有题面并刷新样例
 * @returns {object} 可直接交给 store.upsertUserProblem 的题目
 */
function companionToProblem(data, existing = null) {
  const payload = data && typeof data === 'object' ? data : {};
  const url = String(payload.url || '').trim();
  const group = String(payload.group || '').trim();
  const name = String(payload.name || '').trim() || (existing && existing.title) || '未命名题目';
  const platform = detectPlatform(url);
  const tests = normalizeTests(payload.tests);
  const timeLimit = clampInt(payload.timeLimit, 200, 15000, (existing && existing.time_limit) || 2000);
  const memoryLimit = clampInt(payload.memoryLimit, 64, 2048, (existing && existing.memory_limit) || 256);

  if (existing) {
    const merged = { ...existing, ...companionMetadata(payload) };
    merged.tests = tests.length ? tests : merged.tests || [];
    merged.time_limit = timeLimit;
    merged.memory_limit = memoryLimit;
    if (!merged.title) merged.title = name;
    if (!merged.source_url && url) merged.source_url = url;
    // 已有真实题面时保留；占位说明或为空则重新生成
    if (!merged.description || isPlaceholderDescription(existing)) {
      merged.description = companionDescription({ ...merged, _group: merged.companionGroup });
    }
    return merged;
  }

  const id = hashId(url || `${group}|${name}`);
  const tags = ['Companion', PLATFORM_LABELS[platform] || '其他'];
  if (group) tags.push(group);

  const problem = {
    id,
    title: name,
    difficulty: 'medium',
    tags: [...new Set(tags)],
    description: '',
    input_format: '',
    output_format: '',
    constraints: [
      group ? `比赛：${group}` : '',
      `来源平台：${PLATFORM_LABELS[platform] || '其他'}`,
      `时间限制：${timeLimit}ms`,
      `内存限制：${memoryLimit}MB`,
    ]
      .filter(Boolean)
      .join('\n'),
    time_limit: timeLimit,
    memory_limit: memoryLimit,
    source_url: url || undefined,
    source: 'companion',
    ...companionMetadata(payload),
    tests,
  };
  problem.description = companionDescription({ ...problem, _group: group });
  return problem;
}

// ===== CPH 缓存兼容：.cph/.<文件名>_<md5(绝对路径)>.prob =====

function cphCacheFileName(cppPath, md5) {
  return `.${path.basename(cppPath)}_${md5}.prob`;
}

/**
 * 生成 CPH 格式的 .prob 缓存对象（字段与原版 CPH / cph-add-tool 一致）。
 * @param {object} problem
 * @param {string} cppPath 源文件绝对路径
 * @param {(input: string) => string} md5 由调用方注入（浏览器端/Node crypto 均可）
 */
function cphCachePayload(problem, cppPath, md5) {
  const tests = normalizeTests(problem.tests);
  return {
    name: problem.title || 'problem',
    group: problem.companionGroup || (problem.tags || []).find((tag) =>
      tag !== 'Companion' && tag !== '导入' && !Object.values(PLATFORM_LABELS).includes(tag)) || '',
    url: problem.source_url || '',
    interactive: problem.interactive === true,
    memoryLimit: Number(problem.memory_limit) || 256,
    timeLimit: Number(problem.time_limit) || 2000,
    tests: tests.map((item, index) => ({ ...item, id: index + 1 })),
    testType: problem.testType === 'multiNumber' ? 'multiNumber' : 'single',
    input: '',
    output: '',
    srcPath: cppPath,
    cphCacheFile: cphCacheFileName(cppPath, md5(cppPath)),
  };
}

/**
 * 读取 CPH 缓存对象（或 pull-contest 生成的 <题号>.json）→ 题目片段。
 * @param {object} data
 * @param {string} fallbackTitle
 */
function problemFromAdhocJson(data, fallbackTitle = '未命名题目') {
  const raw = data && typeof data === 'object' ? data : {};
  const tests = normalizeTests(raw.tests);
  const url = String(raw.url || raw.source_url || '').trim();
  return {
    title: String(raw.title || raw.name || fallbackTitle || '未命名题目'),
    difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : 'medium',
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    time_limit: clampInt(raw.timeLimitMs ?? raw.timeLimit ?? raw.time_limit, 200, 15000, 2000),
    memory_limit: clampInt(raw.memoryLimitMb ?? raw.memoryLimit ?? raw.memory_limit, 64, 2048, 256),
    source_url: url || undefined,
    group: String(raw.group || ''),
    tests,
  };
}

/**
 * 解析用户在「爬取题目」输入框里给的内容 → 抓取计划。
 * 支持：CF 题目/比赛/题库链接、纯数字（CF 比赛 ID）、cf:2278、洛谷题号 P1000、洛谷题单链接、ps:123。
 * @returns {null | { target: 'cf-single'|'cf-contest'|'lg-single'|'lg-set', url?: string, contestId?: string, pid?: string, psId?: string }}
 */
function parseCrawlInput(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return null;
  let m;
  if ((m = /codeforces\.(?:com|ru)\/(?:contest|gym|group\/[^/\s]+\/contest)\/\d+\/problem\/[A-Za-z0-9]+/i.exec(text))) {
    return { target: 'cf-single', url: `https://${m[0]}` };
  }
  if ((m = /codeforces\.(?:com|ru)\/problemset\/problem\/\d+\/[A-Za-z0-9]+/i.exec(text))) {
    return { target: 'cf-single', url: `https://${m[0]}` };
  }
  if ((m = /codeforces\.(?:com|ru)\/(?:contest|gym)\/(\d+)/i.exec(text))) {
    return { target: 'cf-contest', contestId: m[1] };
  }
  if ((m = /luogu\.(?:com\.cn|com)\/problem\/([PU]?\d+)/i.exec(text))) {
    return { target: 'lg-single', pid: m[1].toUpperCase() };
  }
  if ((m = /luogu\.(?:com\.cn|com)\/(?:training|problemSet|list)\/(\d+)/i.exec(text))) {
    return { target: 'lg-set', psId: m[1] };
  }
  if (/^cf:?\d+$/i.test(text)) return { target: 'cf-contest', contestId: text.replace(/\D/g, '') };
  if (/^ps:?\d+$/i.test(text)) return { target: 'lg-set', psId: text.replace(/\D/g, '') };
  if (/^\d+$/.test(text)) return { target: 'cf-contest', contestId: text };
  if (/^[PU]\d+$/i.test(text)) return { target: 'lg-single', pid: text.toUpperCase() };
  return null;
}

/**
 * 把「导入题目 JSON」中的单条记录归一化为题目对象（支持 att-web 导出格式与精简格式）。
 */
function problemFromImport(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const base = problemFromAdhocJson(p, String(p.title || p.name || '导入题目'));
  const idNum = Number(p.id);
  const tests = base.tests.length ? base.tests : normalizeTests(p.samples);
  return {
    id: Number.isSafeInteger(idNum) && idNum > 0 ? idNum : undefined,
    title: base.title,
    difficulty: ['easy', 'medium', 'hard'].includes(p.difficulty) ? p.difficulty : base.difficulty,
    tags: [...new Set([...(Array.isArray(p.tags) ? p.tags : []).map(String), '导入'])],
    description: String(p.description ?? ''),
    input_format: String(p.input_format ?? p.inputFormat ?? ''),
    output_format: String(p.output_format ?? p.outputFormat ?? ''),
    constraints: String(p.constraints ?? p.hints ?? ''),
    time_limit: base.time_limit,
    memory_limit: base.memory_limit,
    source_url: base.source_url,
    source: 'import',
    ...companionMetadata(p),
    tests,
  };
}

module.exports = {
  PLATFORM_LABELS,
  COMPANION_NOTE_PREFIX,
  detectPlatform,
  hashId,
  normalizeTests,
  isPlaceholderDescription,
  companionDescription,
  companionToProblem,
  cphCacheFileName,
  cphCachePayload,
  problemFromAdhocJson,
  parseCrawlInput,
  problemFromImport,
};
