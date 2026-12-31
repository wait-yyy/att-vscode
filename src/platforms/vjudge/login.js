'use strict';

const { ensureNotChallenge, cookieHeaderFromJar, req, isBlockedResponse } = require('../login-common');

const meta = {
  label: 'VJudge',
  mode: 'form',
  loginUrl: 'https://vjudge.net/',
  browserUrl: 'https://vjudge.net/',
  cookieDomain: 'vjudge.net',
  hint: '账号为 VJudge 用户名（用于抓取需要登录的题面；推荐用「浏览器登录」）',
};

const guide = {
  domain: 'vjudge.net',
  required: ['JSESSIONID'],
  optional: [],
  steps: [
    '打开 https://vjudge.net/ 并完成登录；',
    '按 F12 → Network → 刷新 → 点任意 vjudge.net 请求 → Request Headers → 复制 Cookie 整行（至少含 JSESSIONID）。',
  ],
  note: 'VJudge 仅用于抓取需要登录的题面，不支持自动提交；提交请用「浏览器提交」。',
};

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

async function verify(get) {
  const res = await get('https://vjudge.net/');
  if (isBlockedResponse(res)) return { ok: null, message: 'VJudge 风控拦截，暂时无法校验登录状态' };
  if (res.status !== 200) return { ok: null, message: `HTTP ${res.status}` };
  if (/class=["'][^"']*nav-link login/i.test(res.data)) return { ok: false, message: 'VJudge 未登录或登录已过期' };
  if (/logout/i.test(res.data)) return { ok: true, message: 'VJudge 已登录' };
  return { ok: null, message: '未能识别 VJudge 登录状态' };
}

module.exports = {
  meta,
  guide,
  verify,
  password: loginVjudge,
};
