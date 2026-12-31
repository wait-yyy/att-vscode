'use strict';

const { parseCookieString } = require('../engine/utils/http-request');
const oj = require('../core/oj');

// ===== 通用小工具 =====

function decodeEntities(text) {
  return String(text == null ? '' : text)
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function textOf(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function firstMatch(text, regex, group = 1) {
  const m = regex.exec(String(text || ''));
  return m ? m[group] : '';
}

function attr(tag, name) {
  const re = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const m = re.exec(String(tag || ''));
  if (!m) return '';
  return m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : '';
}

function parseCookieInput(cookie) {
  if (!cookie) return {};
  if (typeof cookie === 'object') return { ...cookie };
  return parseCookieString(String(cookie));
}

function resolveUrl(base, href) {
  const value = String(href || '').trim();
  if (!value) return base;
  try {
    return new URL(value, base).toString();
  } catch (_) {
    return base;
  }
}

/** 登录失效 / 未登录类错误：调用方据此自动触发重新登录并重试提交。 */
function authError(message) {
  return Object.assign(new Error(message), { auth: true });
}

function parseJsonSafe(text) {
  if (text && typeof text === 'object') return text;
  try {
    return JSON.parse(String(text == null ? '' : text));
  } catch (_) {
    return null;
  }
}

/** 解析页面中所有 `<input type="hidden">` 的 name → value。 */
function getHiddenInputs(html) {
  const out = {};
  const re = /<input\b[^>]*>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const tag = m[0];
    if (!/type\s*=\s*["']?hidden/i.test(tag)) continue;
    const name = decodeEntities(attr(tag, 'name'));
    if (!name) continue;
    out[name] = decodeEntities(attr(tag, 'value'));
  }
  return out;
}

function parseSelects(html) {
  const list = [];
  const re = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const tag = `<select ${m[1]}>`;
    const name = attr(tag, 'name') || attr(tag, 'id');
    list.push({ name, id: attr(tag, 'id'), options: oj.parseOptionsHtml(m[2]) });
  }
  return list;
}

/** 找到包含指定表单字段（name=fieldName 的 textarea/input/select）的 `<form>`。 */
function parseFormAround(html, fieldName) {
  const source = String(html || '');
  const escaped = String(fieldName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fieldRe = new RegExp(`name\\s*=\\s*["']${escaped}["']`, 'i');
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = formRe.exec(source))) {
    if (!fieldRe.test(m[2])) continue;
    const openTag = `<form ${m[1]}>`;
    return {
      action: decodeEntities(attr(openTag, 'action')),
      method: (attr(openTag, 'method') || 'GET').toUpperCase(),
      hidden: getHiddenInputs(m[2]),
      selects: parseSelects(m[2]),
      body: m[2],
    };
  }
  return null;
}

/** 构造 multipart/form-data 请求体（Node http 与 curl 回退都能直接发送）。 */
function buildMultipart(fields) {
  const boundary = '----ATTFormBoundary' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  const chunks = [];
  for (const [name, value] of Object.entries(fields || {})) {
    if (value === undefined || value === null) continue;
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n`, 'utf8'));
    chunks.push(Buffer.from(String(value), 'utf8'));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

// ===== 判题结果文本归一化 =====

const SHORT_CODES = {
  AC: 'AC',
  ACCEPTED: 'AC',
  WA: 'WA',
  TLE: 'TLE',
  MLE: 'MLE',
  RE: 'RE',
  CE: 'CE',
  OLE: 'OLE',
  PE: 'PE',
  UKE: 'OTHERS',
  OTHERS: 'OTHERS',
};

const PENDING_RE = /\b(testing|in queue|queued|queueing|queuing|judging|judged|running|compiling|waiting|pending|being judged|wj)\b/i;
const PENDING_WORDS_RE = /\b(testing|in queue|queued|queueing|queuing|judging|judged|running|compiling|waiting|pending|being judged)\b/i;
// 中文评测中的提示（牛客等站点返回中文判题文案）
const PENDING_ZH_RE = /(评测中|判题中|等待评测|等待判题|排队中|等待中|正在评测|正在判题|运行中|编译中)/;
const VERDICT_PATTERNS = [
  [/compil(?:e|ation)\s*error|编译(?:错误|失败|出错)/i, 'CE'],
  [/wrong\s*answer|答案(?:错误|不正确)|解答错误|回答错误/i, 'WA'],
  [/time\s*limit|运行超时|时间超限|超出时间限制|超过时间限制/i, 'TLE'],
  [/memory\s*limit|内存超限|内存溢出|超出内存限制|超过内存限制/i, 'MLE'],
  [/output\s*limit|输出超限|超出输出限制/i, 'OLE'],
  [/runtime\s*error|运行(?:时)?错误|段错误/i, 'RE'],
  [/presentation\s*error|格式错误/i, 'PE'],
  [/partially\s*accepted|部分(?:通过|正确)/i, 'OTHERS'],
  [/system\s*error|internal\s*error|unknown\s*error|系统错误|内部错误|未知错误/i, 'OTHERS'],
  [/extra\s*test\s*failed/i, 'WA'],
  [/unaccepted/i, 'WA'],
  [/accepted|happy new year|答案正确|通过全部测试|全部通过/i, 'AC'],
];

/**
 * 把各 OJ 的判题状态文本归一化为 AC/WA/TLE/MLE/RE/CE/OLE/PE/OTHERS。
 * @returns {{ done: boolean, verdict: string, text: string }}
 */
function normalizeVerdict(text) {
  const raw = stripTags(text);
  if (!raw) return { done: false, verdict: '', text: '' };
  const short = raw.trim().replace(/[.:!]+$/, '');
  if (SHORT_CODES[short.toUpperCase()]) return { done: true, verdict: SHORT_CODES[short.toUpperCase()], text: raw };
  const waLike = /accepted|wrong answer|limit exceeded|error/i;
  if (PENDING_RE.test(raw) && !waLike.test(raw)) return { done: false, verdict: '', text: raw };
  if (PENDING_WORDS_RE.test(raw) && !waLike.test(raw)) return { done: false, verdict: '', text: raw };
  if (PENDING_ZH_RE.test(raw) && !waLike.test(raw) && !/超时|超限|错误|溢出/.test(raw)) return { done: false, verdict: '', text: raw };
  for (const [re, verdict] of VERDICT_PATTERNS) {
    if (re.test(raw)) return { done: true, verdict, text: raw };
  }
  return { done: false, verdict: '', text: raw };
}

module.exports = {
  decodeEntities,
  stripTags,
  textOf,
  firstMatch,
  attr,
  parseCookieInput,
  resolveUrl,
  authError,
  parseJsonSafe,
  getHiddenInputs,
  parseSelects,
  parseFormAround,
  buildMultipart,
  SHORT_CODES,
  PENDING_RE,
  PENDING_WORDS_RE,
  PENDING_ZH_RE,
  VERDICT_PATTERNS,
  normalizeVerdict,
};
