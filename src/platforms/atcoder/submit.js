'use strict';

const { smartRequest: smartFetch } = require('../../engine/utils/http-request');
const oj = require('../../core/oj');
const { stripTags, textOf, parseCookieInput, resolveUrl, authError, parseFormAround, normalizeVerdict } = require('../submit-common');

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
    throw authError('AtCoder 登录已失效，请重新登录后重试');
  }
  const form = parseFormAround(page.data, 'sourceCode');
  if (!form) throw authError('未在 AtCoder 提交页找到提交表单（可能未登录、登录已失效，或比赛已结束）');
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
  if (/^https:\/\/atcoder\.jp\/login/i.test(String(res.url || ''))) throw authError('AtCoder 登录已失效，请重新登录后重试');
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
  if (/^https:\/\/atcoder\.jp\/login/i.test(String(page.url || ''))) throw authError('AtCoder 登录已失效，请重新登录');
  if (page.status === 200) {
    const list = parseAtcoderSubmissionsHtml(page.data);
    if (list.length) {
      const latest = list[0];
      return { done: latest.done, verdict: latest.verdict, verdictText: latest.status, submissionId: String(latest.id) };
    }
  }
  return { done: false, verdict: '', text: '' };
}

module.exports = {
  submit: submitAtCoder,
  poll: pollAtCoder,
  parseAtcoderStatusJson,
  parseAtcoderSubmissionsHtml,
};
