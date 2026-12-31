'use strict';

const { extractHiddenInputs, ensureNotChallenge, cookieHeaderFromJar, req, isBlockedResponse } = require('../login-common');

const meta = {
  label: 'Codeforces',
  mode: 'form',
  loginUrl: 'https://codeforces.com/enter',
  browserUrl: 'https://codeforces.com/enter',
  cookieDomain: 'codeforces.com',
  hint: '账号为 handle 或注册邮箱（推荐用「浏览器登录」自动获取 Cookie）',
};

const guide = {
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
};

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

async function verify(get) {
  const res = await get('https://codeforces.com/enter');
  if (isBlockedResponse(res)) return { ok: null, message: 'Codeforces 风控拦截（403），暂时无法校验登录状态' };
  if (res.status !== 200) return { ok: null, message: `HTTP ${res.status}` };
  if (/handleOrEmail/i.test(res.data) && /type=["']password["']/i.test(res.data)) {
    return { ok: false, message: 'Codeforces 未登录或登录已过期' };
  }
  return { ok: true, message: 'Codeforces 已登录' };
}

module.exports = {
  meta,
  guide,
  verify,
  password: loginCodeforces,
};
