'use strict';

const { sameOriginUrl, formatCookieJar } = require('../engine/utils/http-request');

function decodeEntities(value) {
  return String(value == null ? '' : value)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** 解析页面里所有 hidden input 的 name → value。 */
function extractHiddenInputs(html) {
  const out = {};
  const re = /<input\b[^>]*>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const tag = m[0];
    if (!/\btype\s*=\s*["']?hidden\b/i.test(tag)) continue;
    const name = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const value = /\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const key = name ? name[1] ?? name[2] ?? name[3] ?? '' : '';
    if (!key) continue;
    out[key] = decodeEntities(value ? value[1] ?? value[2] ?? value[3] ?? '' : '');
  }
  return out;
}

/** 从登录页 HTML 中提取表单 action（找不到时返回 fallback）。 */
function extractFormAction(html, fallback) {
  const forms = String(html || '').match(/<form\b[\s\S]*?<\/form>/gi) || [];
  for (const form of forms) {
    if (!/type\s*=\s*["']?password/i.test(form)) continue;
    const action = /\baction\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(form);
    const value = action ? action[1] ?? action[2] ?? action[3] ?? '' : '';
    if (value) return sameOriginUrl(fallback, decodeEntities(value));
    return fallback;
  }
  return fallback;
}

function looksLikeChallenge(status, text) {
  if (status !== 403 && status !== 429 && status !== 503 && status !== 200) return false;
  return /just a moment|challenge-platform|cf-challenge|attention required|checking your browser|cf-browser-verification/i.test(String(text || '').slice(0, 6000));
}

function ensureNotChallenge(res, label) {
  if (looksLikeChallenge(res.status, res.data)) {
    throw new Error(`${label} 登录页被 Cloudflare / 风控拦截（HTTP ${res.status}），请改用浏览器登录后粘贴 Cookie`);
  }
}

function cookieHeaderFromJar(jar) {
  return formatCookieJar(jar);
}

async function req(impl, url, options) {
  const response = await impl(url, options);
  if (options.method === 'POST' && (response.status < 200 || response.status >= 300)) {
    ensureNotChallenge(response, new URL(url).hostname);
    throw new Error(`登录请求失败（HTTP ${response.status}）`);
  }
  if (response.url) sameOriginUrl(url, response.url);
  return response;
}

function isBlockedResponse(res) {
  const status = Number(res && res.status);
  const sample = String((res && res.data) || '').slice(0, 6000);
  if (status === 403 || status === 429 || status === 503) return true;
  return /<title>\s*(?:just a moment|attention required)/i.test(sample);
}

module.exports = {
  decodeEntities,
  extractHiddenInputs,
  extractFormAction,
  looksLikeChallenge,
  ensureNotChallenge,
  cookieHeaderFromJar,
  req,
  isBlockedResponse,
};
