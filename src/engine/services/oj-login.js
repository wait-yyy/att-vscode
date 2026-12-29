'use strict';

// 多 OJ 登录接口：用账号密码走各平台登录表单 / API，成功后返回 Cookie 字符串。
// 纯 Node，不依赖 vscode；网络请求可通过 options.requestImpl 注入以便单测。
// 遇到验证码 / 风控 / SSO（洛谷、牛客等）时抛出 LoginUnsupportedError，由界面引导浏览器登录后保存 Cookie。

const { smartRequest, formatCookieJar } = require('../utils/http-request');

class LoginUnsupportedError extends Error {
  constructor(message, oj) {
    super(message);
    this.name = 'LoginUnsupportedError';
    this.oj = oj || '';
    this.code = 'LOGIN_UNSUPPORTED';
  }
}

const LOGIN_META = {
  codeforces: { label: 'Codeforces', mode: 'form', loginUrl: 'https://codeforces.com/enter', hint: '账号为 handle 或注册邮箱' },
  luogu: { label: '洛谷', mode: 'cookie', loginUrl: 'https://www.luogu.com.cn/auth/login', hint: '洛谷登录有验证码 / 风控，请在浏览器登录后粘贴 Cookie（需含 _uid 与 __client_id）' },
  atcoder: { label: 'AtCoder', mode: 'form', loginUrl: 'https://atcoder.jp/login', hint: '账号为 AtCoder 用户名' },
  nowcoder: { label: '牛客', mode: 'cookie', loginUrl: 'https://ac.nowcoder.com/login', hint: '牛客登录有验证码 / 单点登录，请在浏览器登录后粘贴 Cookie' },
  vjudge: { label: 'VJudge', mode: 'form', loginUrl: 'https://vjudge.net/user/login', hint: '账号为 VJudge 用户名' },
  qoj: { label: 'QOJ', mode: 'form', loginUrl: 'https://qoj.ac/login', hint: '账号为 QOJ 用户名' },
  hdu: { label: 'HDU', mode: 'form', loginUrl: 'https://acm.hdu.edu.cn/userloginex.php?action=login', hint: '账号为 HDU 用户名（即学号 / Author ID）' },
};

function loginMeta(oj) {
  return LOGIN_META[oj] || { label: oj || 'OJ', mode: 'cookie', loginUrl: '', hint: '请登录后在浏览器复制 Cookie 粘贴保存' };
}

function supportsPasswordLogin(oj) {
  return !!(LOGIN_META[oj] && LOGIN_META[oj].mode === 'form');
}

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
    if (value) {
      try {
        return new URL(value, fallback).toString();
      } catch {
        return fallback;
      }
    }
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
  return impl(url, options);
}

// ===== 各平台登录适配 =====

async function loginAtCoder(requestImpl, { username, password, log }) {
  const jar = {};
  const base = 'https://atcoder.jp/login';
  const page = await req(requestImpl, base, { cookies: jar, accept: 'text/html', timeoutMs: 20000 });
  ensureNotChallenge(page, 'AtCoder');
  if (page.status !== 200) throw new Error(`无法打开 AtCoder 登录页（HTTP ${page.status}）`);
  const hidden = extractHiddenInputs(page.data);
  const csrf = hidden.csrf_token || (page.data.match(/name=["']csrf_token["'][^>]*value=["']([^"']+)["']/i) || [])[1] || '';
  const action = extractFormAction(page.data, 'https://atcoder.jp/login');
  const res = await req(requestImpl, action, {
    method: 'POST',
    form: { csrf_token: csrf, username, password },
    cookies: jar,
    referer: 'https://atcoder.jp/login',
    accept: 'text/html',
    timeoutMs: 20000,
  });
  ensureNotChallenge(res, 'AtCoder');
  const text = String(res.data || '');
  if (/Username or Password is invalid|invalid username or password|パスワードが正しくありません/i.test(text)) {
    throw new Error('AtCoder 用户名或密码错误');
  }
  if (!jar.REVEL_SESSION && !Object.keys(jar).some((key) => /session/i.test(key))) {
    throw new Error('AtCoder 登录未成功：未收到会话 Cookie（可能触发验证码或账号异常）');
  }
  log?.(`AtCoder 登录成功：${username}`);
  return { ok: true, cookie: cookieHeaderFromJar(jar), username, message: 'AtCoder 登录成功' };
}

async function loginCodeforces(requestImpl, { username, password, log }) {
  const jar = {};
  const enter = 'https://codeforces.com/enter';
  const page = await req(requestImpl, enter, { cookies: jar, accept: 'text/html', timeoutMs: 20000 });
  ensureNotChallenge(page, 'Codeforces');
  if (page.status !== 200) throw new Error(`无法打开 Codeforces 登录页（HTTP ${page.status}）`);
  const hidden = extractHiddenInputs(page.data);
  const csrf =
    hidden.csrf_token ||
    (page.data.match(/csrf_token["']?\s*[:=]\s*["']([^"']+)["']/i) || [])[1] ||
    (page.data.match(/<meta[^>]+name=["']X-Csrf-Token["'][^>]+content=["']([^"']+)["']/i) || [])[1] ||
    '';
  const res = await req(requestImpl, 'https://codeforces.com/enter', {
    method: 'POST',
    form: { csrf_token: csrf, action: 'enter', handleOrEmail: username, password, remember: 'on' },
    cookies: jar,
    referer: enter,
    accept: 'text/html',
    timeoutMs: 25000,
  });
  ensureNotChallenge(res, 'Codeforces');
  const text = String(res.data || '');
  if (/Invalid handle\/email or password|invalid handle or password|Incorrect password/i.test(text)) {
    throw new Error('Codeforces 账号或密码错误');
  }
  const loggedIn = !/action=["']enter["']|name=["']handleOrEmail["']/i.test(text) || Boolean(jar.JSESSIONID && /logout|profile/i.test(text));
  if (!loggedIn) throw new Error('Codeforces 登录未成功（可能需要验证码或被风控拦截）');
  if (!jar.JSESSIONID) throw new Error('Codeforces 登录未返回 JSESSIONID');
  log?.(`Codeforces 登录成功：${username}`);
  return { ok: true, cookie: cookieHeaderFromJar(jar), username, message: 'Codeforces 登录成功' };
}

async function loginQoj(requestImpl, { username, password, log }) {
  const jar = {};
  const loginUrl = 'https://qoj.ac/login';
  const page = await req(requestImpl, loginUrl, { cookies: jar, accept: 'text/html', timeoutMs: 20000 });
  ensureNotChallenge(page, 'QOJ');
  if (page.status !== 200) throw new Error(`无法打开 QOJ 登录页（HTTP ${page.status}）`);
  const hidden = extractHiddenInputs(page.data);
  const token = hidden._token || (page.data.match(/name=["']_token["'][^>]*value=["']([^"']+)["']/i) || [])[1] || '';
  const action = extractFormAction(page.data, loginUrl);
  const res = await req(requestImpl, action, {
    method: 'POST',
    form: { _token: token, username, password, remember: 'on' },
    cookies: jar,
    referer: loginUrl,
    accept: 'text/html',
    timeoutMs: 20000,
  });
  ensureNotChallenge(res, 'QOJ');
  const text = String(res.data || '');
  if (/Bad username or password|用户名或密码错误|Wrong password/i.test(text)) {
    throw new Error('QOJ 用户名或密码错误');
  }
  const hasSession = Object.keys(jar).some((key) => /UOJSESSID|uoj/i.test(key));
  if (!hasSession) throw new Error('QOJ 登录未成功：未收到会话 Cookie（可能触发人机验证）');
  log?.(`QOJ 登录成功：${username}`);
  return { ok: true, cookie: cookieHeaderFromJar(jar), username, message: 'QOJ 登录成功' };
}

async function loginHdu(requestImpl, { username, password, log }) {
  const jar = {};
  const url = 'https://acm.hdu.edu.cn/userloginex.php?action=login';
  const page = await req(requestImpl, url, { cookies: jar, accept: 'text/html', timeoutMs: 20000 });
  ensureNotChallenge(page, 'HDU');
  if (page.status !== 200) throw new Error(`无法打开 HDU 登录页（HTTP ${page.status}）`);
  const res = await req(requestImpl, 'https://acm.hdu.edu.cn/userloginex.php?action=login', {
    method: 'POST',
    form: { username, userpass: password, login: 'Sign In' },
    cookies: jar,
    referer: url,
    accept: 'text/html',
    timeoutMs: 20000,
  });
  ensureNotChallenge(res, 'HDU');
  const text = String(res.data || '');
  const loggedIn = /Log ?Out|Sign Out|logout/i.test(text) || (text.includes(username) && !/name=["']?userpass/i.test(text));
  if (!loggedIn) throw new Error('HDU 登录未成功：账号或密码错误，或该账号受验证码限制');
  if (!jar.PHPSESSID && !Object.keys(jar).length) throw new Error('HDU 登录未返回会话 Cookie');
  log?.(`HDU 登录成功：${username}`);
  return { ok: true, cookie: cookieHeaderFromJar(jar), username, message: 'HDU 登录成功' };
}

async function loginVjudge(requestImpl, { username, password, log }) {
  const jar = {};
  const res = await req(requestImpl, 'https://vjudge.net/user/login', {
    method: 'POST',
    form: { username, password },
    cookies: jar,
    referer: 'https://vjudge.net/',
    accept: 'application/json, text/plain, */*',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
    timeoutMs: 20000,
  });
  ensureNotChallenge(res, 'VJudge');
  let json = null;
  try {
    json = JSON.parse(res.data);
  } catch {
    json = null;
  }
  if (json && (json.success === false || json.error)) {
    throw new Error(`VJudge 登录失败：${json.error || json.msg || '账号或密码错误'}`);
  }
  const success = (json && (json.success === true || json.ok === true)) || Object.keys(jar).length > 0;
  if (!success) throw new Error('VJudge 登录未成功（账号或密码错误）');
  log?.(`VJudge 登录成功：${username}`);
  return { ok: true, cookie: cookieHeaderFromJar(jar), username, message: 'VJudge 登录成功' };
}

const LOGIN_HANDLERS = {
  atcoder: loginAtCoder,
  codeforces: loginCodeforces,
  qoj: loginQoj,
  hdu: loginHdu,
  vjudge: loginVjudge,
};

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

module.exports = {
  LOGIN_META,
  LOGIN_HANDLERS,
  LoginUnsupportedError,
  loginMeta,
  supportsPasswordLogin,
  loginWithPassword,
  extractHiddenInputs,
  extractFormAction,
  looksLikeChallenge,
};
