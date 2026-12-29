'use strict';

// Cookie 自动提交 + 判题结果轮询：Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU。
// 由用户提供浏览器 Cookie（存 VS Code SecretStorage），不保存账号密码。
// 纯 Node 模块，解析函数单独导出，可用离线夹具单测。

const oj = require('../../core/oj');
const crawlers = require('./oj-crawlers');
const { request, curlRequest, looksLikeChallenge, parseCookieString, DEFAULT_UA } = require('../utils/http-request');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

/** Node 直连 + Cloudflare 挑战/网络错误时回退系统 curl（与爬虫共用策略）。 */
async function smartFetch(url, options = {}) {
  const cookies = options.cookies && typeof options.cookies === 'object' ? options.cookies : {};
  const opts = { ...options, cookies };
  try {
    const res = await request(url, opts);
    if (looksLikeChallenge(res.status, res.data)) {
      try {
        return await curlRequest(url, opts, cookies);
      } catch (_) {
        return res;
      }
    }
    return res;
  } catch (error) {
    try {
      return await curlRequest(url, opts, cookies);
    } catch (_) {
      throw error;
    }
  }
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
const VERDICT_PATTERNS = [
  [/compil(?:e|ation)\s*error/i, 'CE'],
  [/wrong\s*answer/i, 'WA'],
  [/time\s*limit/i, 'TLE'],
  [/memory\s*limit/i, 'MLE'],
  [/output\s*limit/i, 'OLE'],
  [/runtime\s*error/i, 'RE'],
  [/presentation\s*error/i, 'PE'],
  [/partially\s*accepted/i, 'OTHERS'],
  [/system\s*error|internal\s*error|unknown\s*error/i, 'OTHERS'],
  [/extra\s*test\s*failed/i, 'WA'],
  [/unaccepted/i, 'WA'],
  [/accepted|happy new year/i, 'AC'],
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
  if (PENDING_RE.test(raw) && !/accepted|wrong answer|limit exceeded|error/i.test(raw)) return { done: false, verdict: '', text: raw };
  if (PENDING_WORDS_RE.test(raw) && !/accepted|wrong answer|limit exceeded|error/i.test(raw)) return { done: false, verdict: '', text: raw };
  for (const [re, verdict] of VERDICT_PATTERNS) {
    if (re.test(raw)) return { done: true, verdict, text: raw };
  }
  return { done: false, verdict: '', text: raw };
}

// ===== Codeforces =====

function cfBase(ref) {
  if (ref.kind === 'gym') return `https://codeforces.com/gym/${ref.contestId}`;
  if (ref.kind === 'group') return `https://codeforces.com/group/${ref.groupId}/contest/${ref.contestId}`;
  return `https://codeforces.com/contest/${ref.contestId}`;
}

function parseCodeforcesMyVerdict(html, id) {
  const source = String(html || '');
  const rows = source.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
  const idRe = new RegExp(`/submission/${id}(?:["'?#/\\s]|$)`, 'i');
  for (const row of rows) {
    if (!idRe.test(row)) continue;
    return normalizeVerdict(textOf(row));
  }
  return null;
}

function parseCodeforcesSubmissionPage(html) {
  const source = String(html || '');
  const m =
    /<span[^>]*class=["'][^"']*verdict[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(source) ||
    /<td[^>]*class=["'][^"']*(?:status-cell|verdict)[^"']*["'][^>]*>([\s\S]*?)<\/td>/i.exec(source);
  if (m) return normalizeVerdict(m[1]);
  const text = textOf(source);
  const hit = /\b(Accepted|Happy New Year|Wrong answer|Time limit exceeded|Memory limit exceeded|Runtime error|Compilation error|Output limit exceeded|Presentation error|Skipped|Testing|In queue|Judging|Partially accepted)\b/i.exec(text);
  return hit ? normalizeVerdict(hit[1]) : { done: false, verdict: '', text: '' };
}

function parseCodeforcesMySubmissionId(html) {
  const source = String(html || '');
  let max = 0;
  const re = /\/(?:contest|gym)\/\d+\/submission\/(\d+)|group\/[^/]+\/contest\/\d+\/submission\/(\d+)/gi;
  let m;
  while ((m = re.exec(source))) {
    const id = Number(m[1] || m[2]);
    if (Number.isFinite(id) && id > max) max = id;
  }
  return max || null;
}

async function submitCodeforces({ ref, language, code, cookie }) {
  const spec = oj.languageSpecFor('codeforces', language);
  if (!spec) throw new Error('Codeforces 不支持语言：' + language);
  const cookies = parseCookieInput(cookie);
  const base = cfBase(ref);
  const submitUrl = `${base}/submit`;
  const page = await smartFetch(submitUrl, { cookies, accept: 'text/html', timeoutMs: 25000, referer: base });
  if (page.status === 403) throw new Error('Codeforces 提交页返回 403（可能被 Cloudflare 拦截；请在浏览器中确认已登录并稍后重试）');
  if (page.status !== 200) throw new Error(`Codeforces 提交页获取失败（HTTP ${page.status}）`);
  if (/name=["']handleOrEmail["']/i.test(page.data)) throw new Error('Codeforces 登录已失效，请重新复制已登录的 Cookie');
  const hidden = getHiddenInputs(page.data);
  const csrf = hidden.csrf_token || firstMatch(page.data, /name=["']csrf_token["'][^>]*value=["']([^"']+)["']/i);
  if (!csrf) throw new Error('未在 Codeforces 提交页找到 csrf_token（可能未登录或页面结构变化）');
  const options = oj.parseSelectOptions(page.data, 'programTypeId');
  if (!options.length) throw new Error('未在 Codeforces 提交页找到语言列表（可能未登录、比赛未开放提交或被 Cloudflare 拦截）');
  const chosen = oj.pickOptionByKeywords(options, spec.keywords);
  if (!chosen) throw new Error(`未在 Codeforces 语言列表中找到 ${spec.label}（页面选项：${options.slice(0, 6).map((o) => o.text).join(' / ')}）`);
  const form = {
    csrf_token: csrf,
    action: 'submitSolutionFormSubmitted',
    contestId: ref.contestId,
    submittedProblemIndex: ref.index,
    programTypeId: chosen.value,
    source: code,
    tabSize: '4',
    sourceFile: '',
  };
  const res = await smartFetch(submitUrl, {
    method: 'POST',
    form,
    cookies,
    referer: submitUrl,
    headers: { Origin: 'https://codeforces.com' },
    accept: 'text/html',
    timeoutMs: 35000,
  });
  if (res.status === 403) throw new Error('Codeforces 提交请求被 403 拦截（Cloudflare）；请稍后重试或检查网络');
  const finalUrl = String(res.url || '');
  const errorText = firstMatch(res.data, /<span[^>]*class=["'][^"']*error[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
  if (errorText) throw new Error('Codeforces 拒绝了提交：' + stripTags(errorText).slice(0, 200));
  if (/\/enter(?:[/?#]|$)/i.test(finalUrl)) throw new Error('Codeforces 登录已失效，请重新复制已登录的 Cookie');
  if (!/\/(?:my|submit)(?:[/?#]|$)/i.test(finalUrl) && !/submitted|success/i.test(textOf(res.data).slice(0, 300))) {
    // 不直接失败：仍尝试从 /my 页面找最新提交
  }
  const myUrl = `${base}/my`;
  const myRes = await smartFetch(myUrl, { cookies, referer: submitUrl, accept: 'text/html', timeoutMs: 20000 });
  let id = myRes.status === 200 ? parseCodeforcesMySubmissionId(myRes.data) : null;
  if (!id && res.status === 200) id = parseCodeforcesMySubmissionId(res.data);
  if (!id) throw new Error('提交请求已发送，但未能在 Codeforces「我的提交」页面找到提交记录（请稍后在浏览器确认）');
  return { id: String(id), url: `${base}/submission/${id}` };
}

async function pollCodeforces({ ref, id, cookie }) {
  const cookies = parseCookieInput(cookie);
  const base = cfBase(ref);
  const myRes = await smartFetch(`${base}/my`, { cookies, referer: `${base}/submit`, accept: 'text/html', timeoutMs: 20000 });
  if (myRes.status === 200) {
    const v = parseCodeforcesMyVerdict(myRes.data, id);
    if (v) return v;
  }
  if (myRes.status === 403) return { done: false, verdict: '', text: '被 Codeforces 拦截（403），继续重试' };
  const subRes = await smartFetch(`${base}/submission/${id}`, { cookies, referer: `${base}/my`, accept: 'text/html', timeoutMs: 20000 });
  if (subRes.status === 200) return parseCodeforcesSubmissionPage(subRes.data);
  return { done: false, verdict: '', text: '' };
}

// ===== 洛谷 =====

async function submitLuogu({ ref, language, code, cookie }) {
  const spec = oj.languageSpecFor('luogu', language);
  if (!spec) throw new Error('洛谷不支持语言：' + language);
  const cookies = parseCookieInput(cookie);
  if (!cookies._uid || !cookies.__client_id) throw new Error('洛谷 Cookie 缺少 _uid 或 __client_id，请登录洛谷后从浏览器复制完整 Cookie');
  const res = await smartFetch(`https://www.luogu.com.cn/fe/api/problem/submit/${ref.pid}`, {
    method: 'POST',
    cookies,
    headers: {
      'Content-Type': 'application/json',
      'x-lentille-request': 'content-only',
      'x-luogu-type': 'content-only',
      Origin: 'https://www.luogu.com.cn',
      Referer: `https://www.luogu.com.cn/problem/${ref.pid}`,
    },
    json: { lang: spec.id, code, enableO2: 1 },
    accept: 'application/json, text/plain, */*',
    timeoutMs: 25000,
  });
  let json = null;
  try {
    json = JSON.parse(res.data);
  } catch (_) {
    json = null;
  }
  if (!json) {
    if (res.status === 403 || res.status === 401) throw new Error('洛谷拒绝了提交（可能 Cookie 已失效），请重新复制 Cookie');
    throw new Error(`洛谷提交失败（HTTP ${res.status}）：响应不是 JSON`);
  }
  if (json.code !== undefined && json.code !== 200 && json.code !== 0) {
    throw new Error('洛谷提交失败：' + (json.message || json.msg || json.errorMessage || json.data || `错误码 ${json.code}`));
  }
  if (json.errorType || (json.status && Number(json.status) >= 400)) {
    throw new Error('洛谷提交失败：' + (json.data || json.errorMessage || json.errorType || `HTTP ${json.status}`));
  }
  const data = json.data || json.currentData || {};
  const rid = data.rid || data.id || json.rid || json.id;
  if (!rid) throw new Error('洛谷提交响应中没有记录 ID：' + JSON.stringify(json).slice(0, 200));
  return { id: String(rid), url: `https://www.luogu.com.cn/record/${rid}` };
}

function findStatusRecord(node, rid, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (!Array.isArray(node)) {
    const nodeId = node.id != null ? node.id : node.rid;
    if (nodeId != null && String(nodeId) === String(rid) && node.status != null && typeof node.status !== 'object') return node;
  }
  const children = Array.isArray(node) ? node : Object.values(node);
  for (const child of children) {
    const hit = findStatusRecord(child, rid, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function findFirstRecordWithStatus(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (!Array.isArray(node) && node.status != null && typeof node.status !== 'object' && (node.detail || node.score != null || node.time != null || node.memory != null)) return node;
  const children = Array.isArray(node) ? node : Object.values(node);
  for (const child of children) {
    const hit = findFirstRecordWithStatus(child, depth + 1);
    if (hit) return hit;
  }
  return null;
}

const LUOGU_STATUS = {
  0: { done: false, verdict: '' },
  1: { done: false, verdict: '' },
  2: { done: false, verdict: '' },
  3: { done: true, verdict: 'AC' },
  4: { done: true, verdict: 'WA' },
  5: { done: true, verdict: 'OTHERS' },
  6: { done: true, verdict: 'TLE' },
  7: { done: true, verdict: 'MLE' },
  8: { done: true, verdict: 'OTHERS' },
  9: { done: true, verdict: 'RE' },
  10: { done: true, verdict: 'CE' },
  11: { done: true, verdict: 'OTHERS' },
  12: { done: true, verdict: 'OTHERS' },
  13: { done: true, verdict: 'OTHERS' },
  14: { done: true, verdict: 'OLE' },
};

function parseLuoguRecord(input, rid) {
  let json = input;
  if (typeof input === 'string') {
    try {
      json = JSON.parse(input);
    } catch (_) {
      return null;
    }
  }
  if (!json || typeof json !== 'object') return null;
  let record = rid != null ? findStatusRecord(json, rid) : null;
  if (!record) record = findFirstRecordWithStatus(json);
  if (!record) return null;
  const status = Number(record.status);
  const mapped = LUOGU_STATUS[status] || (status > 2 ? { done: true, verdict: 'OTHERS' } : { done: false, verdict: '' });
  const detail = record.detail && typeof record.detail === 'object' ? record.detail : {};
  let compileError = '';
  if (mapped.verdict === 'CE' && detail.compileResult && detail.compileResult.compileMessage) {
    compileError = String(detail.compileResult.compileMessage).slice(0, 4000);
  }
  return {
    done: mapped.done,
    verdict: mapped.verdict,
    verdictText: mapped.verdict || (mapped.done ? '已结束' : '评测中/等待中'),
    score: record.score,
    timeMs: record.time != null ? Number(record.time) : undefined,
    memoryKb: record.memory != null ? Number(record.memory) : undefined,
    compileError,
    record,
  };
}

async function pollLuogu({ id, cookie }) {
  const cookies = parseCookieInput(cookie);
  const res = await smartFetch(`https://www.luogu.com.cn/record/${id}?_contentOnly=1`, {
    cookies,
    headers: {
      'x-lentille-request': 'content-only',
      'x-luogu-type': 'content-only',
      Referer: `https://www.luogu.com.cn/record/${id}`,
    },
    accept: 'application/json, text/plain, */*',
    timeoutMs: 15000,
  });
  if (res.status !== 200) return { done: false, verdict: '', text: `HTTP ${res.status}` };
  const parsed = parseLuoguRecord(res.data, id);
  if (!parsed) return { done: false, verdict: '', text: '' };
  return parsed;
}

// ===== AtCoder =====

function statusOfAtcoderNode(node) {
  if (!node || typeof node !== 'object') return '';
  const raw = node.status != null ? node.status : node.result != null ? node.result : node.verdict != null ? node.verdict : node.judgeStatus;
  return typeof raw === 'string' ? raw : '';
}

function collectAtcoderSubmissions(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 7 || out.length > 400) return;
  if (Array.isArray(node)) {
    for (const item of node) collectAtcoderSubmissions(item, out, depth + 1);
    return;
  }
  const ownStatus = statusOfAtcoderNode(node);
  if (typeof node.id === 'number' && ownStatus.trim()) {
    out.push({ id: node.id, status: ownStatus, score: node.score, timeMs: node.executionTime != null ? node.executionTime : undefined });
  }
  for (const [key, value] of Object.entries(node)) {
    if (!value || typeof value !== 'object') continue;
    const keyMatch = /(?:submission|submissions)[/_=-]?(\d+)/i.exec(key);
    if (keyMatch && !Array.isArray(value)) {
      const keyStatus = statusOfAtcoderNode(value);
      if (keyStatus.trim()) out.push({ id: Number(keyMatch[1]), status: keyStatus, score: value.score, timeMs: value.executionTime != null ? value.executionTime : undefined });
    }
    collectAtcoderSubmissions(value, out, depth + 1);
  }
}

function parseAtcoderStatusJson(input) {
  let json = input;
  if (typeof input === 'string') {
    try {
      json = JSON.parse(input);
    } catch (_) {
      return null;
    }
  }
  const list = [];
  collectAtcoderSubmissions(json, list);
  if (!list.length) return null;
  const byId = new Map();
  for (const item of list) {
    if (!Number.isFinite(item.id)) continue;
    if (!byId.has(item.id)) byId.set(item.id, item);
  }
  const entries = [...byId.values()].sort((a, b) => b.id - a.id);
  if (!entries.length) return null;
  return { latest: entries[0], entries };
}

function parseAtcoderSubmissionsHtml(html) {
  const source = String(html || '');
  const rows = source.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
  const list = [];
  for (const row of rows) {
    const m = /\/submissions\/(\d+)/.exec(row);
    if (!m) continue;
    const text = textOf(row);
    const nv = normalizeVerdict(text);
    list.push({ id: Number(m[1]), status: nv.text, done: nv.done, verdict: nv.verdict });
  }
  return list.sort((a, b) => b.id - a.id);
}

async function submitAtCoder({ ref, language, code, cookie }) {
  const spec = oj.languageSpecFor('atcoder', language);
  if (!spec) throw new Error('AtCoder 不支持语言：' + language);
  const cookies = parseCookieInput(cookie);
  const contest = ref.contest;
  const task = ref.task;
  const submitUrl = `https://atcoder.jp/contests/${contest}/submit?taskScreenName=${encodeURIComponent(task)}`;
  const page = await smartFetch(submitUrl, { cookies, accept: 'text/html', referer: `https://atcoder.jp/contests/${contest}/tasks/${task}`, timeoutMs: 25000 });
  if (page.status !== 200) throw new Error(`AtCoder 提交页获取失败（HTTP ${page.status}）`);
  if (/^https:\/\/atcoder\.jp\/login/i.test(String(page.url || '')) || (/name=["']username["']/i.test(page.data) && /name=["']password["']/i.test(page.data) && !/sourceCode/i.test(page.data))) {
    throw new Error('AtCoder 登录已失效，请重新复制已登录的 Cookie');
  }
  const form = parseFormAround(page.data, 'sourceCode');
  if (!form) throw new Error('未在 AtCoder 提交页找到提交表单（可能未登录、比赛已结束或不在赛时）');
  const langSelect = form.selects.find((sel) => /language/i.test(sel.name || sel.id || '')) || form.selects.find((sel) => sel.options.some((opt) => /C\+\+|Python|Java/i.test(opt.text)));
  if (!langSelect) throw new Error('未找到 AtCoder 语言选择框');
  const chosen = oj.pickOptionByKeywords(langSelect.options, spec.keywords);
  if (!chosen) throw new Error(`未在 AtCoder 语言列表中找到 ${spec.label}（${langSelect.options.slice(0, 6).map((o) => o.text).join(' / ')}）`);
  const fields = { ...form.hidden, [langSelect.name]: chosen.value, sourceCode: code };
  const action = resolveUrl(submitUrl, form.action || submitUrl);
  const res = await smartFetch(action, {
    method: 'POST',
    form: fields,
    cookies,
    referer: submitUrl,
    headers: { Origin: 'https://atcoder.jp' },
    accept: 'text/html',
    timeoutMs: 35000,
  });
  if (/^https:\/\/atcoder\.jp\/login/i.test(String(res.url || ''))) throw new Error('AtCoder 登录已失效，请重新复制已登录的 Cookie');
  const alert = /<div[^>]*class=["'][^"']*(?:alert-danger|alert-error)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(res.data);
  if (alert) throw new Error('AtCoder 拒绝了提交：' + stripTags(alert[1]).slice(0, 200));
  if (res.status >= 400) throw new Error(`AtCoder 提交失败（HTTP ${res.status}）`);
  return { id: '', url: `https://atcoder.jp/contests/${contest}/submissions/me` };
}

async function pollAtCoder({ ref, cookie }) {
  const cookies = parseCookieInput(cookie);
  const contest = ref.contest;
  const jsonUrl = `https://atcoder.jp/contests/${contest}/submissions/me/status/json`;
  const jsonRes = await smartFetch(jsonUrl, {
    cookies,
    headers: { 'x-requested-with': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01', Referer: `https://atcoder.jp/contests/${contest}/submissions/me` },
    accept: 'application/json, text/javascript, */*; q=0.01',
    timeoutMs: 12000,
  });
  if (jsonRes.status === 200 && /[{[]/.test(String(jsonRes.data || '').trim().slice(0, 1))) {
    const parsed = parseAtcoderStatusJson(jsonRes.data);
    if (parsed && parsed.latest) {
      const latest = parsed.latest;
      const nv = normalizeVerdict(latest.status);
      return { done: nv.done, verdict: nv.verdict, verdictText: latest.status, submissionId: String(latest.id), score: latest.score };
    }
  }
  const page = await smartFetch(`https://atcoder.jp/contests/${contest}/submissions/me`, { cookies, accept: 'text/html', timeoutMs: 15000 });
  if (/^https:\/\/atcoder\.jp\/login/i.test(String(page.url || ''))) throw Object.assign(new Error('AtCoder 登录已失效，请重新复制 Cookie'), { auth: true });
  if (page.status === 200) {
    const list = parseAtcoderSubmissionsHtml(page.data);
    if (list.length) {
      const latest = list[0];
      return { done: latest.done, verdict: latest.verdict, verdictText: latest.status, submissionId: String(latest.id) };
    }
  }
  return { done: false, verdict: '', text: '' };
}

// ===== 牛客 =====

const NOWCODER_STATUS = {
  0: { done: false, verdict: '' },
  1: { done: false, verdict: '' },
  2: { done: false, verdict: '' },
  3: { done: false, verdict: '' },
  4: { done: true, verdict: 'WA' },
  5: { done: true, verdict: 'AC' },
  6: { done: true, verdict: 'TLE' },
  7: { done: true, verdict: 'MLE' },
  8: { done: true, verdict: 'OTHERS' },
  9: { done: true, verdict: 'OTHERS' },
  10: { done: true, verdict: 'OTHERS' },
  11: { done: true, verdict: 'RE' },
  12: { done: true, verdict: 'CE' },
  13: { done: true, verdict: 'OTHERS' },
  14: { done: true, verdict: 'OTHERS' },
};

function parseNowcoderSubmitResponse(input) {
  let json = input;
  if (typeof input === 'string') {
    try {
      json = JSON.parse(input);
    } catch (_) {
      return { id: '', error: '响应不是 JSON：' + String(input).slice(0, 120), message: '' };
    }
  }
  if (!json || typeof json !== 'object') return { id: '', error: '空响应', message: '' };
  const code = json.code !== undefined ? Number(json.code) : 0;
  const message = String(json.msg || json.message || '');
  if (Number.isFinite(code) && code !== 0) return { id: '', error: message || `错误码 ${code}`, message };
  const data = json.data && typeof json.data === 'object' ? json.data : {};
  let id = '';
  for (const candidate of [data.id, data.submissionId, data.submitId, data.submission_id, data.submit_id, json.submissionId, json.submitId, typeof json.data === 'string' || typeof json.data === 'number' ? json.data : '', json.id]) {
    if (candidate != null && /^\d+$/.test(String(candidate)) && String(candidate).length >= 4) {
      id = String(candidate);
      break;
    }
  }
  if (!id) {
    const m = /(?:ID|id|编号)[^\d]{0,8}(\d{4,})/.exec(message) || /(\d{6,})/.exec(message) || /(?:ID|id|编号)[^\d]{0,8}(\d{4,})/.exec(String(json.data || ''));
    if (m) id = m[1];
  }
  if (!id) return { id: '', error: message || '响应中没有提交 ID：' + JSON.stringify(json).slice(0, 160), message };
  return { id, error: '', message };
}

function parseNowcoderStatus(input) {
  let json = input;
  if (typeof input === 'string') {
    try {
      json = JSON.parse(input);
    } catch (_) {
      return null;
    }
  }
  if (!json || typeof json !== 'object') return null;
  const objects = [];
  (function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > 5) return;
    if (Array.isArray(node)) {
      node.forEach((item) => walk(item, depth + 1));
      return;
    }
    objects.push(node);
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') walk(value, depth + 1);
    }
  })(json, 0);
  const textKeys = ['statusText', 'statusDesc', 'statusName', 'statusString', 'judgeResult', 'verdict', 'result', 'statusMsg'];
  const numKeys = ['status', 'statusCode', 'status_code', 'judgeStatus', 'judge_status', 'resultStatus', 'statusType', 'resultCode'];
  for (const obj of objects) {
    for (const key of textKeys) {
      const value = obj[key];
      if (typeof value !== 'string' || !value.trim()) continue;
      const nv = normalizeVerdict(value);
      if (nv.done) return { done: true, verdict: nv.verdict, verdictText: value, memo: String(obj.memo || obj.reason || ''), raw: obj };
    }
    for (const key of numKeys) {
      const value = obj[key];
      if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) {
        const mapped = NOWCODER_STATUS[Number(value)];
        if (!mapped) continue;
        const memo = String(obj.memo || obj.reason || obj.compileError || '');
        return {
          done: mapped.done,
          verdict: mapped.verdict,
          verdictText: mapped.verdict || (mapped.done ? '已结束' : '评测中/等待中'),
          memo: mapped.verdict === 'CE' ? memo : memo && /error/i.test(memo) ? memo : '',
          raw: obj,
        };
      }
    }
  }
  return { done: false, verdict: '', verdictText: '', memo: '', raw: json };
}

async function submitNowcoder({ ref, language, code, cookie }) {
  const spec = oj.languageSpecFor('nowcoder', language);
  if (!spec) throw new Error('牛客 Cookie 自动提交目前支持 C++（ACM Clang18 C++23）');
  const cookies = parseCookieInput(cookie);
  const page = await smartFetch(ref.url, { cookies, accept: 'text/html', timeoutMs: 20000 });
  if (page.status !== 200) throw new Error(`牛客题目页获取失败（HTTP ${page.status}）`);
  const info = crawlers.parseNowcoderPageInfo(page.data);
  if (!info.questionId) throw new Error('未能在牛客题目页解析到 questionId（可能需要登录或页面结构变化）');
  const fields = {
    questionId: info.questionId,
    tagId: info.tagId != null ? info.tagId : '4',
    subTagId: info.subTagId != null ? info.subTagId : '0',
    doneQuestionId: info.doneQuestionId != null ? info.doneQuestionId : info.problemId || info.contestId || '',
    content: code,
    language: spec.id,
    languageName: spec.name,
  };
  const res = await smartFetch('https://ac.nowcoder.com/nccommon/submit_cd', {
    method: 'POST',
    form: fields,
    cookies,
    referer: ref.url,
    headers: { Origin: 'https://ac.nowcoder.com', 'x-requested-with': 'XMLHttpRequest' },
    accept: 'application/json, text/javascript, */*; q=0.01',
    timeoutMs: 30000,
  });
  if (res.status === 401 || /登录/.test(String(res.data || '').slice(0, 300)) && !/^\s*[{[]/.test(String(res.data || '').trim())) {
    throw new Error('牛客登录已失效，请重新复制已登录的 Cookie');
  }
  const parsed = parseNowcoderSubmitResponse(res.data);
  if (parsed.error) throw new Error('牛客提交失败：' + parsed.error);
  return { id: parsed.id, url: ref.url, info: { tagId: fields.tagId, subTagId: fields.subTagId } };
}

async function pollNowcoder({ id, extra }) {
  const info = extra || {};
  const tagId = info.tagId != null ? info.tagId : '4';
  const subTagId = info.subTagId != null ? info.subTagId : '0';
  const res = await smartFetch(`https://ac.nowcoder.com/nccommon/status?submissionId=${encodeURIComponent(id)}&tagId=${encodeURIComponent(tagId)}&subTagId=${encodeURIComponent(subTagId)}`, {
    headers: { 'x-requested-with': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01' },
    accept: 'application/json, text/javascript, */*; q=0.01',
    timeoutMs: 15000,
  });
  if (res.status !== 200) return { done: false, verdict: '', text: `HTTP ${res.status}` };
  const parsed = parseNowcoderStatus(res.data);
  if (!parsed) return { done: false, verdict: '', text: '' };
  return parsed;
}

// ===== QOJ =====

function extractQojError(html) {
  const alert = /<div[^>]*class=["'][^"']*(?:alert|uoj-message)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(String(html || ''));
  return alert ? stripTags(alert[1]).slice(0, 260) : '';
}

function parseQojSubmissionHtml(html) {
  const source = String(html || '');
  const labels =
    '(Accepted|Wrong Answer|Time Limit Exceeded|Memory Limit Exceeded|Runtime Error|Compile(?:r)? Error|Compilation Error|Output Limit Exceeded|Presentation Error|Partially Accepted|System Error|Extra Test Failed|Hacked|Unaccepted|Skipped|Judging|Waiting|Queued|Running|Compiling|Judge Error)';
  // 优先找显式状态元素，否则扫全文
  const classed = /<[a-z0-9]+[^>]*class=["'][^"']*(?:uoj-status|status-text|label|badge)[^"']*["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/i.exec(source);
  if (classed) {
    const nv = normalizeVerdict(classed[1]);
    if (nv.verdict || /(judging|waiting|queued|running|compiling)/i.test(nv.text)) return { done: nv.done, verdict: nv.verdict, verdictText: nv.text };
  }
  const m = new RegExp('\\b' + labels + '\\b', 'i').exec(textOf(source));
  if (!m) return { done: false, verdict: '', verdictText: '' };
  const nv = normalizeVerdict(m[1]);
  return { done: nv.done, verdict: nv.verdict, verdictText: m[1] };
}

async function submitQoj({ ref, language, code, cookie }) {
  const spec = oj.languageSpecFor('qoj', language);
  if (!spec) throw new Error('QOJ 不支持语言：' + language);
  const cookies = parseCookieInput(cookie);
  const problemPage = `https://qoj.ac/problem/${ref.problemId}/statement/default`;
  const page = await smartFetch(problemPage, { cookies, accept: 'text/html', timeoutMs: 25000 });
  if (page.status !== 200) throw new Error(`QOJ 题面页获取失败（HTTP ${page.status}）`);
  if (!/answer_answer_editor|answer_answer_language/.test(page.data)) throw new Error('QOJ 登录已失效（题面页没有提交表单），请重新复制已登录的 Cookie');
  const hidden = getHiddenInputs(page.data);
  const token = hidden._token || firstMatch(page.data, /name=["']_token["'][^>]*value=["']([^"']+)["']/i);
  if (!token) throw new Error('未在 QOJ 题面页找到 _token');
  const options = oj.parseSelectOptions(page.data, 'answer_answer_language');
  const chosen = oj.pickOptionByKeywords(options, spec.keywords);
  if (!chosen) throw new Error(`未在 QOJ 语言列表中找到 ${spec.label}（${options.slice(0, 6).map((o) => o.text).join(' / ')}）`);
  const mp = buildMultipart({
    _token: token,
    answer_answer_upload_type: 'editor',
    answer_answer_language: chosen.value,
    answer_answer_editor: code,
    'submit-answer': 'answer',
  });
  const res = await smartFetch(problemPage, {
    method: 'POST',
    body: mp.body,
    cookies,
    headers: { 'Content-Type': mp.contentType, Origin: 'https://qoj.ac', Referer: `https://qoj.ac/problem/${ref.problemId}` },
    accept: 'text/html',
    timeoutMs: 35000,
  });
  const finalUrl = String(res.url || '');
  if (/\/login(?:[/?#]|$)/i.test(finalUrl)) throw new Error('QOJ 登录已失效，请重新复制已登录的 Cookie');
  let m = /\/submission\/(\d+)/.exec(finalUrl);
  if (!m) m = /\/submission\/(\d+)/.exec(String(res.data || '').slice(0, 20000));
  if (!m) {
    const err = extractQojError(res.data);
    throw new Error('QOJ 提交未成功：' + (err || `HTTP ${res.status}`));
  }
  return { id: m[1], url: `https://qoj.ac/submission/${m[1]}` };
}

async function pollQoj({ id, cookie }) {
  const cookies = parseCookieInput(cookie);
  const res = await smartFetch(`https://qoj.ac/submission/${id}`, { cookies, accept: 'text/html', timeoutMs: 15000 });
  if (/\/login(?:[/?#]|$)/i.test(String(res.url || ''))) throw Object.assign(new Error('QOJ 登录已失效，请重新复制 Cookie'), { auth: true });
  if (res.status !== 200) return { done: false, verdict: '', text: `HTTP ${res.status}` };
  return parseQojSubmissionHtml(res.data);
}

// ===== HDU =====

function parseHduUsername(html) {
  const source = String(html || '');
  const m = /userstatus\.php\?user=([^"'&\s<>]+)/i.exec(source);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch (_) {
    return m[1];
  }
}

function parseHduStatusRows(html) {
  const rows = [];
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(String(html || '')))) {
    const block = m[1];
    const tds = [];
    const tdRe = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
    let tm;
    while ((tm = tdRe.exec(block))) tds.push(tm[1]);
    if (tds.length < 8) continue;
    const runIdStr = stripTags(tds[0]);
    if (!/^\d+$/.test(runIdStr)) continue;
    const verdictText = stripTags(tds[2]);
    const pidMatch = /pid=(\d+)/i.exec(block);
    const userMatch = /userstatus\.php\?user=([^"'&\s<>]+)/i.exec(block);
    let user = '';
    if (userMatch) {
      try {
        user = decodeURIComponent(userMatch[1]);
      } catch (_) {
        user = userMatch[1];
      }
    }
    rows.push({
      runId: Number(runIdStr),
      runIdStr,
      when: stripTags(tds[1]),
      verdict: verdictText,
      pid: pidMatch ? pidMatch[1] : stripTags(tds[3]),
      time: stripTags(tds[4]),
      memory: stripTags(tds[5]),
      length: stripTags(tds[6]),
      language: stripTags(tds[7]),
      user,
    });
  }
  return rows;
}

function pickLatestHduRow(rows, { user, pid, afterRunId }) {
  const list = (rows || []).filter((row) => {
    if (user && row.user && row.user.toLowerCase() !== String(user).toLowerCase()) return false;
    if (pid && row.pid && String(row.pid) !== String(pid)) return false;
    if (afterRunId != null && row.runId <= Number(afterRunId)) return false;
    return true;
  });
  if (!list.length) return null;
  return list.reduce((best, row) => (row.runId > best.runId ? row : best), list[0]);
}

async function submitHdu({ ref, language, code, cookie, options }) {
  const spec = oj.languageSpecFor('hdu', language);
  if (!spec) throw new Error('HDU 自动提交支持 C++ / C / Java');
  const cookies = parseCookieInput(cookie);
  if (!Object.keys(cookies).length) throw new Error('HDU Cookie 为空，请先运行「ATT: 设置 OJ 登录 Cookie」');
  let username = String((options && options.hduUsername) || '').trim();
  if (!username) {
    const home = await smartFetch('https://acm.hdu.edu.cn/', { cookies, accept: 'text/html', timeoutMs: 15000 });
    username = parseHduUsername(home.data);
  }
  if (!username) throw new Error('无法从 Cookie 识别 HDU 用户名：请在设置 att.submit.hduUsername 填入 HDU 用户名（或重新复制已登录 Cookie）');
  // 记录提交前该用户的最大 runid，轮询时只认更新的记录
  let baseline = 0;
  try {
    const before = await smartFetch(`https://acm.hdu.edu.cn/status.php?user=${encodeURIComponent(username)}`, { cookies, accept: 'text/html', timeoutMs: 15000 });
    if (before.status === 200) {
      const latest = pickLatestHduRow(parseHduStatusRows(before.data), { user: username });
      if (latest) baseline = latest.runId;
    }
  } catch (_) {}
  const res = await smartFetch('https://acm.hdu.edu.cn/submit.php?action=submit', {
    method: 'POST',
    form: { check: '0', problemid: ref.pid, language: String(spec.id), usercode: code },
    cookies,
    referer: `https://acm.hdu.edu.cn/submit.php?pid=${ref.pid}`,
    headers: { Origin: 'https://acm.hdu.edu.cn' },
    accept: 'text/html',
    timeoutMs: 30000,
  });
  const finalUrl = String(res.url || '');
  if (/userloginex/i.test(finalUrl)) throw new Error('HDU 登录已失效，请重新复制已登录的 Cookie');
  const pageText = textOf(res.data).slice(0, 1500);
  if (res.status >= 400) throw new Error(`HDU 提交失败（HTTP ${res.status}）`);
  if (/sign in|please login|please log in/i.test(pageText) && !/status|run id|queuing|accepted/i.test(pageText)) {
    throw new Error('HDU 登录已失效，请重新复制已登录的 Cookie');
  }
  return { id: '', url: `https://acm.hdu.edu.cn/status.php?user=${encodeURIComponent(username)}&pid=${ref.pid}`, info: { username, baseline } };
}

async function pollHdu({ ref, cookie, extra }) {
  const info = extra || {};
  const cookies = parseCookieInput(cookie);
  const username = String(info.username || '').trim();
  const url = `https://acm.hdu.edu.cn/status.php?pid=${ref.pid}${username ? '&user=' + encodeURIComponent(username) : ''}`;
  const res = await smartFetch(url, { cookies, accept: 'text/html', timeoutMs: 15000 });
  if (/userloginex\.php\?action=login/i.test(String(res.url || ''))) throw Object.assign(new Error('HDU 登录已失效，请重新复制 Cookie'), { auth: true });
  if (res.status !== 200) return { done: false, verdict: '', text: `HTTP ${res.status}` };
  const rows = parseHduStatusRows(res.data);
  const latest = pickLatestHduRow(rows, { user: username, pid: ref.pid, afterRunId: info.baseline });
  if (!latest) return { done: false, verdict: '', text: '等待评测记录出现…' };
  const nv = normalizeVerdict(latest.verdict);
  return {
    done: nv.done,
    verdict: nv.verdict,
    verdictText: latest.verdict,
    submissionId: latest.runIdStr,
    submissionUrl: `https://acm.hdu.edu.cn/status.php?first=${latest.runIdStr}`,
    timeMs: NaN,
    memory: latest.memory,
    time: latest.time,
    compileError: nv.verdict === 'CE' ? latest.verdict : '',
  };
}

// ===== 统一入口 =====

function supportsOj(ojName) {
  return ['codeforces', 'luogu', 'atcoder', 'nowcoder', 'qoj', 'hdu'].includes(ojName);
}

/** 提交代码到 OJ；返回 { id, url, info }。 */
async function submitToOj(params) {
  const ref = params && params.ref;
  if (!ref || !ref.oj) throw new Error('缺少题目信息（无法识别 OJ 链接）');
  switch (ref.oj) {
    case 'codeforces':
      return submitCodeforces(params);
    case 'luogu':
      return submitLuogu(params);
    case 'atcoder':
      return submitAtCoder(params);
    case 'nowcoder':
      return submitNowcoder(params);
    case 'qoj':
      return submitQoj(params);
    case 'hdu':
      return submitHdu(params);
    default:
      throw new Error(`${oj.ojLabel(ref.oj)} 暂不支持 Cookie 自动提交，请使用「浏览器提交」`);
  }
}

/** 查询一次评测状态。 */
async function pollOj(params) {
  const ref = params && params.ref;
  if (!ref || !ref.oj) throw new Error('缺少题目信息');
  switch (ref.oj) {
    case 'codeforces':
      return pollCodeforces(params);
    case 'luogu':
      return pollLuogu(params);
    case 'atcoder':
      return pollAtCoder(params);
    case 'nowcoder':
      return pollNowcoder(params);
    case 'qoj':
      return pollQoj(params);
    case 'hdu':
      return pollHdu(params);
    default:
      throw new Error(`${oj.ojLabel(ref.oj)} 暂不支持评测结果查询`);
  }
}

/**
 * 提交并轮询到终态（或超时）。
 * @param {object} params { ref, language, code, cookie, options, pollIntervalMs, pollTimeoutMs, onUpdate, sleepFn }
 */
async function submitAndPoll(params) {
  const submit = await submitToOj(params);
  if (params.onUpdate) params.onUpdate({ phase: 'submitted', id: submit.id, url: submit.url });
  const started = Date.now();
  const timeoutMs = Number(params.pollTimeoutMs) > 0 ? Number(params.pollTimeoutMs) : 120000;
  const intervalMs = Number(params.pollIntervalMs) > 0 ? Number(params.pollIntervalMs) : 3000;
  const wait = typeof params.sleepFn === 'function' ? params.sleepFn : sleep;
  let last = null;
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    await wait(intervalMs);
    try {
      last = await pollOj({ ...params, id: submit.id, extra: submit.info });
      lastError = '';
      if (params.onUpdate) params.onUpdate({ phase: 'polling', status: last });
      if (last && last.done) return { ...submit, ...last };
    } catch (error) {
      if (error && error.auth) throw error;
      lastError = error && error.message ? error.message : String(error);
      if (params.onUpdate) params.onUpdate({ phase: 'polling', error: lastError });
    }
  }
  return {
    ...submit,
    done: false,
    verdict: 'PENDING',
    verdictText: last && last.verdictText ? last.verdictText : lastError || '仍在评测中',
    timeout: true,
  };
}

module.exports = {
  submitToOj,
  pollOj,
  submitAndPoll,
  supportsOj,
  normalizeVerdict,
  // 解析函数（可单测）
  getHiddenInputs,
  parseSelects,
  parseFormAround,
  buildMultipart,
  parseCodeforcesMySubmissionId,
  parseCodeforcesMyVerdict,
  parseCodeforcesSubmissionPage,
  parseLuoguRecord,
  parseAtcoderStatusJson,
  parseAtcoderSubmissionsHtml,
  parseNowcoderSubmitResponse,
  parseNowcoderStatus,
  parseQojSubmissionHtml,
  parseHduUsername,
  parseHduStatusRows,
  pickLatestHduRow,
  LUOGU_STATUS,
  NOWCODER_STATUS,
};
