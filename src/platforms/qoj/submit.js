'use strict';

const { smartRequest: smartFetch } = require('../../engine/utils/http-request');
const oj = require('../../core/oj');
const { stripTags, textOf, firstMatch, parseCookieInput, authError, getHiddenInputs, buildMultipart, normalizeVerdict } = require('../submit-common');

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
  if (!/answer_answer_editor|answer_answer_language/.test(page.data)) throw authError('QOJ 登录已失效（题面页没有提交表单），请重新登录后重试');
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
  if (/\/login(?:[/?#]|$)/i.test(finalUrl)) throw authError('QOJ 登录已失效，请重新登录后重试');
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
  if (/\/login(?:[/?#]|$)/i.test(String(res.url || ''))) throw authError('QOJ 登录已失效，请重新登录');
  if (res.status !== 200) return { done: false, verdict: '', text: `HTTP ${res.status}` };
  return parseQojSubmissionHtml(res.data);
}

module.exports = {
  submit: submitQoj,
  poll: pollQoj,
  parseQojSubmissionHtml,
};
