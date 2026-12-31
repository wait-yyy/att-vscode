'use strict';

const { smartRequest: smartFetch } = require('../../engine/utils/http-request');
const oj = require('../../core/oj');
const { parseCookieInput, authError } = require('../submit-common');

// ===== 洛谷 =====

async function submitLuogu({ ref, language, code, cookie }) {
  const spec = oj.languageSpecFor('luogu', language);
  if (!spec) throw new Error('洛谷不支持语言：' + language);
  const cookies = parseCookieInput(cookie);
  if (!cookies._uid || !cookies.__client_id) throw authError('洛谷 Cookie 缺少 _uid 或 __client_id，请重新登录后重试');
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
    if (res.status === 403 || res.status === 401) throw authError('洛谷拒绝了提交（Cookie 已失效），请重新登录后重试');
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

module.exports = {
  submit: submitLuogu,
  poll: pollLuogu,
  LUOGU_STATUS,
  parseLuoguRecord,
};
