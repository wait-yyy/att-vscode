'use strict';

// 多 OJ 登录接口：支持三种方式——
// 1. 浏览器登录（通解）：打开本机浏览器独立窗口手动登录，自动抓取完整 Cookie（见 browser-login.js）；
// 2. 账号密码走各平台登录表单 / API（Codeforces / AtCoder / QOJ / HDU / VJudge）；
// 3. 粘贴浏览器 Cookie。
// 纯 Node，不依赖 vscode；网络请求可通过 options.requestImpl 注入以便单测。
// 遇到验证码 / 风控 / SSO（洛谷、牛客等）时，密码登录抛 LoginUnsupportedError，由界面引导浏览器登录或粘贴 Cookie。

const { smartRequest, formatCookieJar, parseCookieString, sameOriginUrl } = require('../utils/http-request');

class LoginUnsupportedError extends Error {
  constructor(message, oj) {
    super(message);
    this.name = 'LoginUnsupportedError';
    this.oj = oj || '';
    this.code = 'LOGIN_UNSUPPORTED';
  }
}

const LOGIN_META = {
  codeforces: {
    label: 'Codeforces',
    mode: 'form',
    loginUrl: 'https://codeforces.com/enter',
    browserUrl: 'https://codeforces.com/enter',
    cookieDomain: 'codeforces.com',
    hint: '账号为 handle 或注册邮箱（推荐用「浏览器登录」自动获取 Cookie）',
  },
  luogu: {
    label: '洛谷',
    mode: 'cookie',
    loginUrl: 'https://www.luogu.com.cn/auth/login',
    browserUrl: 'https://www.luogu.com.cn/auth/login',
    cookieDomain: 'luogu.com.cn',
    hint: '洛谷登录有验证码 / 风控：用「浏览器登录」在独立窗口登录后自动保存完整 Cookie；也可手动粘贴（需含 _uid 与 __client_id）',
  },
  atcoder: {
    label: 'AtCoder',
    mode: 'form',
    loginUrl: 'https://atcoder.jp/login',
    browserUrl: 'https://atcoder.jp/login',
    cookieDomain: 'atcoder.jp',
    hint: '账号为 AtCoder 用户名（推荐用「浏览器登录」自动获取 Cookie）',
  },
  nowcoder: {
    label: '牛客',
    mode: 'cookie',
    loginUrl: 'https://ac.nowcoder.com/login?callBack=/',
    browserUrl: 'https://ac.nowcoder.com/login?callBack=/',
    cookieDomain: 'nowcoder.com',
    hint: '牛客登录有验证码 / 单点登录：用「浏览器登录」在独立窗口扫码或验证码登录，自动获取完整的登录态 Cookie',
  },
  vjudge: {
    label: 'VJudge',
    mode: 'form',
    loginUrl: 'https://vjudge.net/',
    browserUrl: 'https://vjudge.net/',
    cookieDomain: 'vjudge.net',
    hint: '账号为 VJudge 用户名（用于抓取需要登录的题面；推荐用「浏览器登录」）',
  },
  qoj: {
    label: 'QOJ',
    mode: 'form',
    loginUrl: 'https://qoj.ac/login',
    browserUrl: 'https://qoj.ac/login',
    cookieDomain: 'qoj.ac',
    hint: '账号为 QOJ 用户名（推荐用「浏览器登录」自动获取 Cookie）',
  },
  hdu: {
    label: 'HDU',
    mode: 'form',
    loginUrl: 'https://acm.hdu.edu.cn/userloginex.php?action=login',
    browserUrl: 'https://acm.hdu.edu.cn/userloginex.php?action=login',
    cookieDomain: 'hdu.edu.cn',
    hint: '账号为 HDU 用户名（即学号 / Author ID；推荐用「浏览器登录」自动获取 Cookie）',
  },
};

function loginMeta(oj) {
  return LOGIN_META[oj] || { label: oj || 'OJ', mode: 'cookie', loginUrl: '', browserUrl: '', cookieDomain: '', hint: '请登录后在浏览器复制 Cookie 粘贴保存' };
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
  if (/type\s*=\s*["']?password\b/i.test(text)) throw new Error('AtCoder 登录未成功，仍停留在登录表单');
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
  if (/type\s*=\s*["']?password\b/i.test(text)) throw new Error('QOJ 登录未成功，仍停留在登录表单');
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
  const success = Object.keys(jar).length > 0 && (json?.success === true || json?.ok === true || /^success$/i.test(String(res.data).trim()));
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

// ===== 各平台需要的 Cookie 与获取说明（与提交 / 校验逻辑实际依赖一致） =====

const BROWSER_LOGIN_NOTE =
  '推荐用「浏览器登录」：打开独立浏览器窗口完成登录后自动抓取全部 Cookie（包括 HttpOnly 会话 Cookie），无需手动复制';

/**
 * 每个平台：Cookie 域名、必需 Cookie 名、可选 Cookie 名、手动获取步骤、注意事项。
 * required 与下方提交逻辑 / verifyLogin 的硬性校验一一对应。
 */
const COOKIE_GUIDE = {
  codeforces: {
    domain: 'codeforces.com',
    required: ['JSESSIONID', 'X-User-Sha1'],
    optional: ['39ce7', 'csrf_token'],
    steps: [
      '打开 https://codeforces.com/enter 并完成登录；',
      '按 F12 打开开发者工具 → Network（网络）→ 刷新页面；',
      '点任意 codeforces.com 请求 → Request Headers → 复制 Cookie 整行（至少含 JSESSIONID、X-User-Sha1）；',
      '粘贴到「粘贴浏览器 Cookie」，或直接使用「浏览器登录」自动获取。',
    ],
    note: 'Cloudflare 风控（HTTP 403）时在线校验无法判定，以「浏览器登录」窗口离开登录页且 Cookie 变化为准；提交用的 csrf_token 由扩展自动从提交页获取。',
  },
  luogu: {
    domain: 'luogu.com.cn',
    required: ['_uid', '__client_id'],
    optional: ['C3VK'],
    steps: [
      '打开 https://www.luogu.com.cn/auth/login 并完成登录（可能需要验证码 / 手机验证）；',
      '按 F12 → Application（应用）→ Storage → Cookies → https://www.luogu.com.cn；',
      '复制 _uid 与 __client_id 两个值，拼成 _uid=...; __client_id=...；',
      '或在 Network 里点任意请求，复制 Request Headers 中完整的 Cookie 行。',
    ],
    note: '提交代码硬性依赖 _uid 与 __client_id，缺少任何一个都会直接失败；过期后请重新登录。',
  },
  atcoder: {
    domain: 'atcoder.jp',
    required: ['REVEL_SESSION'],
    optional: ['REVEL_FLASH'],
    steps: [
      '打开 https://atcoder.jp/login 并完成登录；',
      '按 F12 → Network → 刷新页面 → 点任意 atcoder.jp 请求 → Request Headers → 复制 Cookie 整行；',
      '其中 REVEL_SESSION 是登录会话（很长、常以 % 结尾），必需。',
    ],
    note: 'REVEL_SESSION 是 HttpOnly，无法用 document.cookie 读取，只能从开发者工具或「浏览器登录」获取。',
  },
  nowcoder: {
    domain: 'nowcoder.com',
    required: [],
    optional: ['NOWCODERUID', 'NOWCODERCLINETID', 'csrfToken', 'csrf_token', 'acw_tc', 'acw_sc__v2'],
    steps: [
      '打开 https://ac.nowcoder.com/login，用密码 / 验证码 / 扫码 / 第三方登录任选一种完成登录；',
      '按 F12 → Network → 点任意 ac.nowcoder.com 请求 → Request Headers → 复制完整 Cookie 行；',
      '或在 Application（应用）→ Storage → Cookies → nowcoder.com 复制全部 Cookie；',
      '粘贴到「粘贴浏览器 Cookie」，或直接使用「浏览器登录」自动获取。',
    ],
    note: '提交接口 /nccommon/submit_cd 依赖完整登录态 Cookie，不要求 csrf_token（那是旧判题接口换取 token 才需要的）。是否有登录态会用 gw-c.nowcoder.com 的用户信息接口实际校验；只有 NOWCODERUID / csrfToken 的访客 Cookie 会被判为未登录。',
  },
  qoj: {
    domain: 'qoj.ac',
    required: ['__Host-UOJSESSID'],
    optional: [],
    steps: [
      '打开 https://qoj.ac/login 并完成登录；',
      '按 F12 → Network → 刷新 → 点任意 qoj.ac 请求 → Request Headers → 复制 Cookie 整行；',
      '其中 __Host-UOJSESSID 是登录会话，必需。',
    ],
    note: 'QOJ 可能被 Cloudflare 拦截（403），此时在线校验无法判定，以「浏览器登录」窗口离开登录页且 Cookie 变化为准。',
  },
  hdu: {
    domain: 'hdu.edu.cn',
    required: ['PHPSESSID'],
    optional: [],
    steps: [
      '打开 https://acm.hdu.edu.cn/userloginex.php?action=login 并完成登录；',
      '按 F12 → Network → 点任意 acm.hdu.edu.cn 请求 → Request Headers → 复制 Cookie 整行（至少含 PHPSESSID）；',
      '并在设置面板「提交与账号」→「HDU 用户名」填写用户名 / 学号（浏览器登录成功会自动读取并填入）。',
    ],
    note: 'HDU 需要用户名才能定位你的提交并查询判题结果。',
  },
  vjudge: {
    domain: 'vjudge.net',
    required: ['JSESSIONID'],
    optional: [],
    steps: [
      '打开 https://vjudge.net/ 并完成登录；',
      '按 F12 → Network → 刷新 → 点任意 vjudge.net 请求 → Request Headers → 复制 Cookie 整行（至少含 JSESSIONID）。',
    ],
    note: 'VJudge 仅用于抓取需要登录的题面，不支持自动提交；提交请用「浏览器提交」。',
  },
};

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

// ===== Cookie 登录状态校验（浏览器登录自动识别 / 粘贴 Cookie 校验共用） =====

function isBlockedResponse(res) {
  const status = Number(res && res.status);
  const sample = String((res && res.data) || '').slice(0, 6000);
  if (status === 403 || status === 429 || status === 503) return true;
  return /<title>\s*(?:just a moment|attention required)/i.test(sample);
}

/** 解析牛客首页的登录标记与用户 ID。 */
function parseNowcoderLoginState(html) {
  const source = String(html || '');
  const isLoginTrue = /window\.isLogin\s*=\s*true\b/.test(source);
  const isLoginFalse = /window\.isLogin\s*=\s*false\b/.test(source);
  const ownerMatch =
    /window\.globalInfo\.ownerId["']?\s*[:=]\s*["']([1-9]\d{0,11})["']/.exec(source) ||
    /\bownerId["']?\s*:\s*["']([1-9]\d{0,11})["']/.exec(source);
  return {
    isLogin: isLoginTrue ? true : isLoginFalse ? false : null,
    ownerId: ownerMatch ? ownerMatch[1] : '',
  };
}

function parseHduUsernameFromHome(html) {
  const m = /userstatus\.php\?user=([^"'&\s<>]+)/i.exec(String(html || ''));
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch (_) {
    return m[1];
  }
}

/**
 * 用给定 Cookie 请求各 OJ 的「需要登录」页面，判断 Cookie 是否真的处于登录状态。
 * @param {string} oj
 * @param {string} cookie
 * @param {{ requestImpl?: Function }} [options]
 * @returns {Promise<{ ok: boolean|null, username?: string, ownerId?: string, message?: string }>}
 *   ok=true 已登录；ok=false 未登录 / 已过期；ok=null 被风控拦截或无法判定（调用方可改用页面 URL 等启发式）
 */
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
    requestImpl(url, { cookies: Object.assign({}, cookies), accept: 'text/html,application/json;q=0.9,*/*;q=0.8', timeoutMs: 12000, ...extra });
  try {
    switch (oj) {
      case 'nowcoder': {
        // 优先用 gw-c 用户信息接口判定（未登录明确返回 code 999 / need login，不受首页 URL 跳转影响）
        try {
          const gw = await get('https://gw-c.nowcoder.com/api/sparta/user/info/global/pc', {
            accept: 'application/json, text/plain, */*',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
          });
          const gj = (() => { try { return JSON.parse(String(gw.data || '')); } catch (_) { return null; } })();
          const ownerId = gj?.data?.userId ?? gj?.data?.id ?? gj?.data?.uid;
          if (gw.status === 200 && Number(gj?.code) === 0 && Number(ownerId) > 0) {
            return { ok: true, ownerId: String(ownerId), username: '', message: '牛客已登录' };
          }
          if (gj && [998, 999].includes(Number(gj.code))) {
            return { ok: false, message: '牛客未登录或登录已过期（仅获取到访客 Cookie）' };
          }
        } catch (_) {
          // 接口不可用时回退首页判断
        }
        const res = await get('https://ac.nowcoder.com/');
        if (isBlockedResponse(res)) return { ok: null, message: '牛客风控拦截，暂时无法校验登录状态' };
        if (res.status !== 200) return { ok: false, message: `HTTP ${res.status}` };
        const state = parseNowcoderLoginState(res.data);
        if (state.isLogin === false) return { ok: false, message: '牛客未登录或登录已过期' };
        if (state.isLogin === true || state.ownerId) {
          return { ok: true, ownerId: state.ownerId, username: '', message: '牛客已登录' };
        }
        return { ok: null, message: '未能识别牛客登录状态' };
      }
      case 'codeforces': {
        const res = await get('https://codeforces.com/enter');
        if (isBlockedResponse(res)) return { ok: null, message: 'Codeforces 风控拦截（403），暂时无法校验登录状态' };
        if (res.status !== 200) return { ok: null, message: `HTTP ${res.status}` };
        if (/handleOrEmail/i.test(res.data) && /type=["']password["']/i.test(res.data)) {
          return { ok: false, message: 'Codeforces 未登录或登录已过期' };
        }
        return { ok: true, message: 'Codeforces 已登录' };
      }
      case 'atcoder': {
        const res = await get('https://atcoder.jp/settings');
        if (isBlockedResponse(res)) return { ok: null, message: 'AtCoder 风控拦截，暂时无法校验登录状态' };
        if (res.status !== 200) return { ok: false, message: `HTTP ${res.status}` };
        if (/\/login(?:[?#]|$)/i.test(String(res.url || '')) || (/name=["']username["']/i.test(res.data) && /type=["']password["']/i.test(res.data))) {
          return { ok: false, message: 'AtCoder 未登录或登录已过期' };
        }
        return { ok: true, message: 'AtCoder 已登录' };
      }
      case 'luogu': {
        const res = await get('https://www.luogu.com.cn/user/setting');
        if (isBlockedResponse(res)) return { ok: null, message: '洛谷风控拦截，暂时无法校验登录状态' };
        if (res.status === 401 || res.status === 403 || /\/auth\/login/i.test(String(res.url || ''))) {
          return { ok: false, message: '洛谷未登录或登录已过期' };
        }
        if (res.status === 200) return { ok: true, message: '洛谷已登录' };
        return { ok: null, message: `HTTP ${res.status}` };
      }
      case 'qoj': {
        const res = await get('https://qoj.ac/');
        if (isBlockedResponse(res)) return { ok: null, message: 'QOJ 风控拦截（403），暂时无法校验登录状态' };
        if (res.status !== 200) return { ok: null, message: `HTTP ${res.status}` };
        if (/\/logout\b/i.test(res.data)) return { ok: true, message: 'QOJ 已登录' };
        if (/href=["']\/login\b/i.test(res.data)) return { ok: false, message: 'QOJ 未登录或登录已过期' };
        return { ok: null, message: '未能识别 QOJ 登录状态' };
      }
      case 'hdu': {
        const res = await get('https://acm.hdu.edu.cn/');
        if (isBlockedResponse(res)) return { ok: null, message: 'HDU 风控拦截，暂时无法校验登录状态' };
        if (res.status !== 200) return { ok: null, message: `HTTP ${res.status}` };
        const username = parseHduUsernameFromHome(res.data);
        if (username) return { ok: true, username, message: 'HDU 已登录：' + username };
        if (/action=["']?logout|Sign Out|Log Out/i.test(res.data)) return { ok: true, username: '', message: 'HDU 已登录' };
        if (/userloginex\.php\?action=login|Sign In/i.test(res.data)) return { ok: false, message: 'HDU 未登录或登录已过期' };
        return { ok: null, message: '未能识别 HDU 登录状态' };
      }
      case 'vjudge': {
        const res = await get('https://vjudge.net/');
        if (isBlockedResponse(res)) return { ok: null, message: 'VJudge 风控拦截，暂时无法校验登录状态' };
        if (res.status !== 200) return { ok: null, message: `HTTP ${res.status}` };
        if (/class=["'][^"']*nav-link login/i.test(res.data)) return { ok: false, message: 'VJudge 未登录或登录已过期' };
        if (/logout/i.test(res.data)) return { ok: true, message: 'VJudge 已登录' };
        return { ok: null, message: '未能识别 VJudge 登录状态' };
      }
      default:
        return { ok: null, message: '该平台暂不支持登录状态校验' };
    }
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
  const raw = await withTimeout(
    Promise.resolve()
      .then(() => verifyLoginOnce(oj, cookie, options))
      .catch((error) => ({ ok: null, message: '校验请求失败：' + (error && error.message ? error.message : String(error)) })),
    timeoutMs,
    { ok: null, timeout: true, message: `校验超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒内无响应），请检查网络后重试或改用「浏览器登录」` },
  );
  const result = Object.assign({ missing, cookieCount: Object.keys(parsed).length }, raw || { ok: null, message: '校验无结果' });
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
