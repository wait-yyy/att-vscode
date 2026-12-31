'use strict';

const { extractHiddenInputs, extractFormAction, ensureNotChallenge, cookieHeaderFromJar, req, isBlockedResponse } = require('../login-common');

const meta = {
  label: 'QOJ',
  mode: 'form',
  loginUrl: 'https://qoj.ac/login',
  browserUrl: 'https://qoj.ac/login',
  cookieDomain: 'qoj.ac',
  hint: '账号为 QOJ 用户名（推荐用「浏览器登录」自动获取 Cookie）',
};

const guide = {
  domain: 'qoj.ac',
  required: ['__Host-UOJSESSID'],
  optional: [],
  steps: [
    '打开 https://qoj.ac/login 并完成登录；',
    '按 F12 → Network → 刷新 → 点任意 qoj.ac 请求 → Request Headers → 复制 Cookie 整行；',
    '其中 __Host-UOJSESSID 是登录会话，必需。',
  ],
  note: 'QOJ 可能被 Cloudflare 拦截（403），此时在线校验无法判定，以「浏览器登录」窗口离开登录页且 Cookie 变化为准。',
};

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

async function verify(get) {
  const res = await get('https://qoj.ac/');
  if (isBlockedResponse(res)) return { ok: null, message: 'QOJ 风控拦截（403），暂时无法校验登录状态' };
  if (res.status !== 200) return { ok: null, message: `HTTP ${res.status}` };
  if (/\/logout\b/i.test(res.data)) return { ok: true, message: 'QOJ 已登录' };
  if (/href=["']\/login\b/i.test(res.data)) return { ok: false, message: 'QOJ 未登录或登录已过期' };
  return { ok: null, message: '未能识别 QOJ 登录状态' };
}

module.exports = {
  meta,
  guide,
  verify,
  password: loginQoj,
};
