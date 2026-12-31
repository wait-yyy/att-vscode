'use strict';

const { smartRequest, parseCookieString } = require('../utils/http-request');
const { extractHiddenInputs, extractFormAction, looksLikeChallenge } = require('../../platforms/login-common');

class LoginUnsupportedError extends Error {
  constructor(message, oj) {
    super(message);
    this.name = 'LoginUnsupportedError';
    this.oj = oj || '';
    this.code = 'LOGIN_UNSUPPORTED';
  }
}

const { adapters, getPlatform } = require('../../platforms');
const LOGIN_META = Object.fromEntries(adapters.map(s => [s.id, s.login.meta]));
const COOKIE_GUIDE = Object.fromEntries(adapters.map(s => [s.id, s.login.guide]));
const LOGIN_HANDLERS = Object.fromEntries(adapters.filter(s => s.login.password).map(s => [s.id, s.login.password]));
const { parseNowcoderLoginState } = getPlatform('nowcoder').login;

function loginMeta(oj) {
  return LOGIN_META[oj] || { label: oj || 'OJ', mode: 'cookie', loginUrl: '', browserUrl: '', cookieDomain: '', hint: '请登录后在浏览器复制 Cookie 粘贴保存' };
}

function supportsPasswordLogin(oj) {
  return !!(LOGIN_META[oj] && LOGIN_META[oj].mode === 'form');
}

const BROWSER_LOGIN_NOTE =
  '推荐用「浏览器登录」：打开独立浏览器窗口完成登录后自动抓取全部 Cookie（包括 HttpOnly 会话 Cookie），无需手动复制';

/** 返回平台的 Cookie 获取说明（结构见 COOKIE_GUIDE）。 */
function cookieGuide(oj) {
  const meta = loginMeta(oj);
  const guide = COOKIE_GUIDE[oj];
  if (!guide) {
    return {
      oj,
      label: meta.label,
      domain: meta.cookieDomain || '',
      required: [],
      optional: [],
      steps: ['在浏览器登录该站点后，按 F12 → Network → 任意请求 → Request Headers → 复制完整 Cookie 行。'],
      note: '推荐使用「浏览器登录」自动获取完整 Cookie。',
    };
  }
  return { oj, label: meta.label, ...guide };
}

/** 检查 Cookie 中缺少哪些必需项（返回 Cookie 名数组）。 */
function missingCookies(oj, cookie) {
  const parsed = parseCookieString(String(cookie || ''));
  const guide = cookieGuide(oj);
  return (guide.required || []).filter((name) => !parsed[name]);
}

/** 统计 Cookie 中关键项覆盖情况（用于登录成功提示 / 诊断）。 */
function describeCookieCoverage(oj, cookie) {
  const parsed = parseCookieString(String(cookie || ''));
  const guide = cookieGuide(oj);
  const names = Object.keys(parsed);
  const required = guide.required || [];
  return {
    total: names.length,
    names,
    present: required.filter((name) => !!parsed[name]),
    missing: required.filter((name) => !parsed[name]),
  };
}

/** 生成可直接展示的多行说明文本（弹窗 / 日志 / 文档）。 */
function formatCookieGuide(oj) {
  const guide = cookieGuide(oj);
  const lines = [
    `平台：${guide.label}（Cookie 域名：${guide.domain || '以实际站点为准'}）`,
    `必需 Cookie：${guide.required.length ? guide.required.join('、') : '无硬性名称要求（复制完整 Cookie 即可）'}`,
    `可选 / 建议一并带上：${guide.optional.length ? guide.optional.join('、') : '无'}`,
    '',
    '手动获取步骤：',
    ...guide.steps.map((step, index) => `${index + 1}. ${step}`),
    '',
    `说明：${guide.note}`,
    '',
    `提示：${BROWSER_LOGIN_NOTE}。`,
  ];
  return lines.join('\n');
}

/**
 * 用账号密码登录 OJ，返回 Cookie 字符串。
 * @param {string} oj
 * @param {string} username
 * @param {string} password
 * @param {{ requestImpl?: Function, log?: Function }} [options]
 * @returns {Promise<{ ok: boolean, cookie: string, username: string, message: string }>}
 */
async function loginWithPassword(oj, username, password, options = {}) {
  const meta = loginMeta(oj);
  const user = String(username || '').trim();
  const pass = String(password == null ? '' : password);
  if (!user || !pass) throw new Error('请填写账号与密码');
  const handler = LOGIN_HANDLERS[oj];
  if (!handler) throw new LoginUnsupportedError(`${meta.label}：${meta.hint}`, oj);
  const requestImpl = options.requestImpl || smartRequest;
  try {
    return await handler(requestImpl, { username: user, password: pass, log: options.log });
  } catch (error) {
    if (error && error.code === 'LOGIN_UNSUPPORTED') throw error;
    throw new Error(error && error.message ? error.message : String(error));
  }
}

/** 在限定时间内完成一个 Promise；超时或失败都返回 fallback（不抛错、不悬挂）。 */
function withTimeout(promise, ms, fallback) {
  const limit = Number(ms) > 0 ? Number(ms) : 1000;
  const pick = () => (typeof fallback === 'function' ? fallback() : fallback);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(pick()), limit);
    Promise.resolve(promise).then(finish, () => finish(pick()));
  });
}
async function verifyLoginOnce(oj, cookie, options = {}) {
  const requestImpl = options.requestImpl || smartRequest;
  const cookies = parseCookieString(String(cookie || ''));
  if (!cookie || !Object.keys(cookies).length) return { ok: false, message: 'Cookie 为空' };
  const missing = missingCookies(oj, cookie);
  // 提交硬性依赖的关键 Cookie 缺失时直接判定未登录，避免“保存成功却无法提交”
  if (oj === 'luogu' && missing.length) {
    return {
      ok: false,
      missing,
      message: `洛谷 Cookie 缺少 ${missing.join('、')}，登录未完成或 Cookie 不完整，请重新登录（推荐浏览器登录）`,
    };
  }
  const get = (url, extra = {}) =>
    requestImpl(url, { cookies: Object.assign({}, cookies), accept: 'text/html,application/json;q=0.9,*/*;q=0.8', timeoutMs: 12000, ...extra, signal: options.signal });
  try {
    const site = getPlatform(oj);
    if (!site) return { ok: null, message: '该平台暂不支持登录状态校验' };
    return await site.login.verify(get);
  } catch (error) {
    return { ok: null, message: '校验请求失败：' + (error && error.message ? error.message : String(error)) };
  }
}

/**
 * 校验 Cookie 是否为有效登录态。带硬超时（默认 15 秒），无论网络如何都会返回结果。
 * @param {string} oj
 * @param {string} cookie
 * @param {{ requestImpl?: Function, timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: boolean|null, missing: string[], cookieCount: number, username?: string, ownerId?: string, message?: string, timeout?: boolean }>}
 */
async function verifyLogin(oj, cookie, options = {}) {
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
  const parsed = parseCookieString(String(cookie || ''));
  const missing = missingCookies(oj, cookie);
  const controller = new AbortController();
  const raw = await withTimeout(
    Promise.resolve()
      .then(() => verifyLoginOnce(oj, cookie, { ...options, signal: controller.signal }))
      .catch((error) => ({ ok: null, message: '校验请求失败：' + (error && error.message ? error.message : String(error)) })),
    timeoutMs,
    { ok: null, timeout: true, message: `校验超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒内无响应），请检查网络后重试或改用「浏览器登录」` },
  );
  const result = Object.assign({ missing, cookieCount: Object.keys(parsed).length }, raw || { ok: null, message: '校验无结果' });
  if (raw?.timeout) controller.abort();
  if (result.ok === true && Array.isArray(result.missing) && result.missing.length && !/缺少/.test(String(result.message || ''))) {
    result.message = `${result.message || '已登录'}；但缺少关键 Cookie：${result.missing.join('、')}（可能导致提交失败）`;
  }
  return result;
}

module.exports = {
  LOGIN_META,
  COOKIE_GUIDE,
  LOGIN_HANDLERS,
  LoginUnsupportedError,
  loginMeta,
  cookieGuide,
  missingCookies,
  describeCookieCoverage,
  formatCookieGuide,
  supportsPasswordLogin,
  loginWithPassword,
  verifyLogin,
  parseNowcoderLoginState,
  extractHiddenInputs,
  extractFormAction,
  looksLikeChallenge,
};
