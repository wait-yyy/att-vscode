'use strict';

const { smartRequest: smartFetch } = require('../../engine/utils/http-request');
const oj = require('../../core/oj');
const { parseCookieInput, authError, parseJsonSafe, normalizeVerdict } = require('../submit-common');
const crawlers = require('./crawler');

// ===== 牛客 =====

// 牛客现行 ACM 提交链路（validateVia gw-c + submit_cd + /nccommon/status）：
//   1. 题目页 window.pageInfo 提供 questionId（qid）、tagId、subTagId、doneQuestionId；
//   2. gw-c.nowcoder.com/api/sparta/user/info/global/pc 确认登录态与 userId；
//   3. POST ac.nowcoder.com/nccommon/submit_cd 表单提交（依赖完整登录态 Cookie，不需要 csrf_token）；
//   4. GET ac.nowcoder.com/nccommon/status 轮询判题结果。
// 以下常量与解析函数为早期 victorinox 判题接口的历史遗留，仅保留供兼容，主流程已不再使用。
const NOWCODER_JUDGE_BASE = 'https://victorinox.nowcoder.com/api/service/judge';
const NOWCODER_TOKEN_URL = 'https://gw-c.nowcoder.com/api/sparta/base-oauth/access-token';
const NOWCODER_LANG_NAMES = { 1: 'C', 2: 'C++', 4: 'Java', 5: 'Python 2', 11: 'Python 3', 25: 'PyPy 3' };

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

function parseNowcoderLoginFlag(html) {
  const source = String(html || '');
  if (/window\.isLogin\s*=\s*true\b/.test(source)) return true;
  if (/window\.isLogin\s*=\s*false\b/.test(source)) return false;
  return null;
}

function parseNowcoderOwnerId(html) {
  const source = String(html || '');
  const m =
    /window\.globalInfo\.ownerId["']?\s*[:=]\s*["']([1-9]\d{0,11})["']/.exec(source) ||
    /\bownerId["']?\s*:\s*["']([1-9]\d{0,11})["']/.exec(source);
  return m ? m[1] : '';
}

/** 历史遗留：旧 victorinox 接口换判题令牌时只带 csrf_token 与 NOWCODER* Cookie；主流程已不使用。 */
function nowcoderTokenCookies(cookies) {
  const picked = {};
  for (const [name, value] of Object.entries(cookies || {})) {
    if (name === 'csrf_token' || name.startsWith('NOWCODER')) picked[name] = value;
  }
  return picked;
}

/** 解析 gw-c 判题令牌响应：{ success: true, data: { accessToken } }。 */
function parseNowcoderTokenResponse(input) {
  const json = parseJsonSafe(input);
  if (!json || typeof json !== 'object') return { token: '', error: '响应不是 JSON', auth: false };
  const code = json.code !== undefined ? Number(json.code) : NaN;
  if (code === 998 || code === 999) return { token: '', error: String(json.msg || json.message || '登录已失效'), auth: true };
  const raw = json.data && typeof json.data === 'object' ? json.data.accessToken || json.data.token : '';
  const token = typeof raw === 'string' ? raw.replace(/^Bearer\s+/i, '').trim() : '';
  if (json.success !== true || !token) {
    const msg = String(json.msg || json.message || json.errorMessage || (Number.isFinite(code) ? `错误码 ${code}` : '未返回 accessToken'));
    return { token: '', error: msg, auth: true };
  }
  return { token, error: '', auth: false };
}

/** 解析牛客新判题提交响应：{ code: 0, data: { id, submissionId, ... } }。 */
function parseNowcoderJudgeSubmit(input) {
  const json = parseJsonSafe(input);
  if (!json || typeof json !== 'object') return { jobId: '', submissionId: '', data: {}, error: '响应不是 JSON', auth: false };
  const code = json.code !== undefined ? Number(json.code) : json.success === true ? 0 : NaN;
  if (code === 998 || code === 999) return { jobId: '', submissionId: '', data: {}, error: String(json.msg || json.message || '登录已失效'), auth: true };
  if (code !== 0 || !json.data || typeof json.data !== 'object') {
    const msg = json.msg || json.message || json.errorMessage || json.desc || '';
    return { jobId: '', submissionId: '', data: {}, error: String(msg || `响应码 ${json.code != null ? json.code : json.status}`), auth: false };
  }
  const data = json.data;
  const jobId = data.id != null ? String(data.id) : '';
  const submissionId = data.submissionId != null ? String(data.submissionId) : jobId;
  if (!jobId && !submissionId) return { jobId: '', submissionId: '', data, error: '响应中没有任务 ID：' + JSON.stringify(json).slice(0, 160), auth: false };
  return { jobId: jobId || submissionId, submissionId, data, error: '', auth: false };
}

/** 构造牛客 submit-status 轮询参数（与提交载荷一致，并附带响应里的原始字段）。 */
function buildNowcoderPollParams(payload, data) {
  const params = {
    id: data && data.id != null ? String(data.id) : '',
    userId: payload.userId,
    appId: 6,
    tagId: 4,
    submitType: 1,
    remark: payload.remark,
    token: payload.token,
    showId: 6,
  };
  if (!params.id && payload.id) params.id = String(payload.id);
  const skip = new Set(['id', 'userId', 'appId', 'tagId', 'submitType', 'remark', 'token', 'showId', 'content', 'selfInputData', 'selfOutputData']);
  for (const [key, value] of Object.entries(data || {})) {
    if (skip.has(key) || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)) continue;
    if (typeof value === 'string' && value.length <= 4096) params[key] = value;
    else if (typeof value === 'number' || typeof value === 'boolean') params[key] = value;
  }
  return params;
}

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
  let json = parseJsonSafe(input);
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
  const textKeys = ['statusText', 'statusDesc', 'statusName', 'statusString', 'judgeResult', 'verdict', 'result', 'statusMsg', 'judgeReplyDesc', 'enJudgeReplyDesc', 'desc'];
  const numKeys = ['status', 'statusCode', 'status_code', 'judgeStatus', 'judge_status', 'resultStatus', 'statusType', 'resultCode'];
  for (const obj of objects) {
    for (const key of textKeys) {
      const value = obj[key];
      if (typeof value !== 'string' || !value.trim()) continue;
      const nv = normalizeVerdict(value);
      if (nv.done) {
        const memo = String(obj.memo || obj.reason || obj.compileError || obj.compileErrorMsg || obj.judgeReplyDesc || obj.enJudgeReplyDesc || obj.desc || '');
        return {
          done: true,
          verdict: nv.verdict,
          verdictText: value,
          memo,
          compileError: nv.verdict === 'CE' ? memo : '',
          raw: obj,
        };
      }
    }
    for (const key of numKeys) {
      const value = obj[key];
      if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) {
        const mapped = NOWCODER_STATUS[Number(value)];
        if (!mapped) continue;
        const memo = String(obj.memo || obj.reason || obj.compileError || obj.judgeReplyDesc || obj.enJudgeReplyDesc || obj.desc || '');
        const timeConsumption = obj.timeConsumption != null ? Number(obj.timeConsumption) : NaN;
        const memoryConsumption = obj.memoryConsumption != null ? Number(obj.memoryConsumption) : NaN;
        return {
          done: mapped.done,
          verdict: mapped.verdict,
          verdictText: mapped.verdict || (mapped.done ? '已结束' : '评测中/等待中'),
          memo: mapped.verdict === 'CE' ? memo : memo && /error/i.test(memo) ? memo : '',
          compileError: mapped.verdict === 'CE' ? memo : '',
          timeMs: Number.isFinite(timeConsumption) ? timeConsumption : undefined,
          memoryKb: Number.isFinite(memoryConsumption) ? Math.round(memoryConsumption / 1024) : undefined,
          raw: obj,
        };
      }
    }
  }
  return { done: false, verdict: '', verdictText: '', memo: '', raw: json };
}

async function submitNowcoder({ ref, language, code, cookie }) {
  const spec = oj.languageSpecFor('nowcoder', language);
  if (!spec) throw new Error('牛客暂不支持当前语言（支持 C++ / C / Python / Java）');
  const cookies = parseCookieInput(cookie);
  const page = await smartFetch(ref.url, { cookies, accept: 'text/html', timeoutMs: 20000 });
  if (page.status !== 200) throw new Error(`牛客题目页获取失败（HTTP ${page.status}）`);
  const info = crawlers.parseNowcoderPageInfo(page.data);
  // questionId 即真实题目 qid（非 problemId）；缺它无法提交
  if (!info.questionId) throw new Error('未能在牛客题目页解析到 questionId（可能需要登录或页面结构变化）');

  // 登录态校验：以 gw-c 的用户信息接口为准（无凭据返回 code 999/need login）
  let loggedIn = false;
  try {
    const user = await smartFetch('https://gw-c.nowcoder.com/api/sparta/user/info/global/pc', {
      cookies,
      headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      accept: 'application/json',
      timeoutMs: 15000,
    });
    const uj = parseJsonSafe(user.data);
    const code = uj && uj.code !== undefined ? Number(uj.code) : NaN;
    loggedIn = code === 0 && !!(uj.data && (uj.data.userId || uj.data.id || uj.data.uid || uj.data.userId === 0));
    if (!loggedIn && user.status !== 200) throw authError(`牛客登录校验失败（HTTP ${user.status}），请重新登录`);
  } catch (error) {
    if (error && error.auth) throw error;
  }
  if (!loggedIn) {
    const home = await smartFetch('https://ac.nowcoder.com/', { cookies, accept: 'text/html', timeoutMs: 15000 });
    const isLogin = parseNowcoderLoginFlag(home.data);
    const ownerId = parseNowcoderOwnerId(home.data);
    if (isLogin === false) throw authError('牛客登录已失效，请重新登录后重试');
    if (isLogin !== true && !ownerId) throw authError('无法确认牛客登录状态（Cookie 可能不完整或已失效），请重新登录');
  }

  // 提交字段（与牛客 ACM 前端 submit_cd 一致）
  const tagId = info.tagId != null && info.tagId !== '' ? String(info.tagId) : '4';
  const subTagId = info.subTagId != null && info.subTagId !== '' ? String(info.subTagId) : '0';
  const doneQuestionId = info.doneQuestionId != null && info.doneQuestionId !== '' ? String(info.doneQuestionId) : String(info.questionId);
  const form = {
    questionId: String(info.questionId),
    tagId,
    subTagId,
    doneQuestionId,
    content: code,
    language: String(spec.id),
    languageName: spec.name || NOWCODER_LANG_NAMES[spec.id] || 'C++',
  };

  const res = await smartFetch('https://ac.nowcoder.com/nccommon/submit_cd', {
    method: 'POST',
    form,
    cookies,
    headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Origin: 'https://ac.nowcoder.com', Referer: ref.url },
    accept: 'application/json',
    timeoutMs: 30000,
  });
  if (res.status === 401 || res.status === 403) throw authError(`牛客提交被拒绝（HTTP ${res.status}），登录可能已失效`);
  const submitted = parseNowcoderSubmitResponse(res.data);
  if (submitted.error) {
    if (/登录|login|need login|请先登录/i.test(submitted.error)) throw authError('牛客登录已失效：' + submitted.error);
    throw new Error('牛客提交失败：' + submitted.error);
  }
  const id = submitted.id;
  return {
    id,
    url: `https://ac.nowcoder.com/acm/contest/view-submission?submissionId=${encodeURIComponent(id)}`,
    info: { nowcoder: { tagId, subTagId, submissionId: id, cookies } },
  };
}

async function pollNowcoder({ id, extra }) {
  const info = extra || {};
  const nc = info.nowcoder || info;
  const cookies = nc.cookies;
  // 主路径：/nccommon/status（字段 tagId、subTagId 与提交一致，submissionId 为提交回执 ID）
  const tagId = nc.tagId != null && nc.tagId !== '' ? String(nc.tagId) : (info.tagId != null ? info.tagId : '4');
  const subTagId = nc.subTagId != null && nc.subTagId !== '' ? String(nc.subTagId) : (info.subTagId != null ? info.subTagId : '0');
  const sid = nc.submissionId != null && nc.submissionId !== '' ? String(nc.submissionId) : String(id);
  const res = await smartFetch(`https://ac.nowcoder.com/nccommon/status?submissionId=${encodeURIComponent(sid)}&tagId=${encodeURIComponent(tagId)}&subTagId=${encodeURIComponent(subTagId)}`, {
    cookies,
    headers: { 'x-requested-with': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01' },
    accept: 'application/json, text/javascript, */*; q=0.01',
    timeoutMs: 15000,
  });
  if (res.status === 401 || res.status === 403) throw authError('牛客登录已失效，请重新登录');
  if (res.status !== 200) return { done: false, verdict: '', text: `HTTP ${res.status}` };
  const json = parseJsonSafe(res.data);
  if (json && json.code !== undefined) {
    const code = Number(json.code);
    if (code === 998 || code === 999) throw authError('牛客登录已失效，请重新登录');
  }
  const parsed = parseNowcoderStatus(res.data);
  if (!parsed) return { done: false, verdict: '', text: '' };
  return parsed;
}

module.exports = {
  submit: submitNowcoder,
  poll: pollNowcoder,
  NOWCODER_JUDGE_BASE,
  NOWCODER_TOKEN_URL,
  NOWCODER_LANG_NAMES,
  NOWCODER_STATUS,
  parseNowcoderLoginFlag,
  parseNowcoderOwnerId,
  nowcoderTokenCookies,
  parseNowcoderTokenResponse,
  parseNowcoderJudgeSubmit,
  buildNowcoderPollParams,
  parseNowcoderSubmitResponse,
  parseNowcoderStatus,
};
