'use strict';

const { extractHiddenInputs, extractFormAction, ensureNotChallenge, cookieHeaderFromJar, req, isBlockedResponse } = require('../login-common');

const meta = {
  label: 'AtCoder',
  mode: 'form',
  loginUrl: 'https://atcoder.jp/login',
  browserUrl: 'https://atcoder.jp/login',
  cookieDomain: 'atcoder.jp',
  hint: '账号为 AtCoder 用户名（推荐用「浏览器登录」自动获取 Cookie）',
};

const guide = {
  domain: 'atcoder.jp',
  required: ['REVEL_SESSION'],
  optional: ['REVEL_FLASH'],
  steps: [
    '打开 https://atcoder.jp/login 并完成登录；',
    '按 F12 → Network → 刷新页面 → 点任意 atcoder.jp 请求 → Request Headers → 复制 Cookie 整行；',
    '其中 REVEL_SESSION 是登录会话（很长、常以 % 结尾），必需。',
  ],
  note: 'REVEL_SESSION 是 HttpOnly，无法用 document.cookie 读取，只能从开发者工具或「浏览器登录」获取。',
};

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

async function verify(get) {
  const res = await get('https://atcoder.jp/settings');
  if (isBlockedResponse(res)) return { ok: null, message: 'AtCoder 风控拦截，暂时无法校验登录状态' };
  if (res.status !== 200) return { ok: false, message: `HTTP ${res.status}` };
  if (/\/login(?:[?#]|$)/i.test(String(res.url || '')) || (/name=["']username["']/i.test(res.data) && /type=["']password["']/i.test(res.data))) {
    return { ok: false, message: 'AtCoder 未登录或登录已过期' };
  }
  return { ok: true, message: 'AtCoder 已登录' };
}

module.exports = {
  meta,
  guide,
  verify,
  password: loginAtCoder,
};
