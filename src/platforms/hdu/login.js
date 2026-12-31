'use strict';

const { ensureNotChallenge, cookieHeaderFromJar, req, isBlockedResponse } = require('../login-common');

const meta = {
  label: 'HDU',
  mode: 'form',
  loginUrl: 'https://acm.hdu.edu.cn/userloginex.php?action=login',
  browserUrl: 'https://acm.hdu.edu.cn/userloginex.php?action=login',
  cookieDomain: 'hdu.edu.cn',
  hint: '账号为 HDU 用户名（即学号 / Author ID；推荐用「浏览器登录」自动获取 Cookie）',
};

const guide = {
  domain: 'hdu.edu.cn',
  required: ['PHPSESSID'],
  optional: [],
  steps: [
    '打开 https://acm.hdu.edu.cn/userloginex.php?action=login 并完成登录；',
    '按 F12 → Network → 点任意 acm.hdu.edu.cn 请求 → Request Headers → 复制 Cookie 整行（至少含 PHPSESSID）；',
    '并在设置面板「提交与账号」→「HDU 用户名」填写用户名 / 学号（浏览器登录成功会自动读取并填入）。',
  ],
  note: 'HDU 需要用户名才能定位你的提交并查询判题结果。',
};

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

function parseHduUsernameFromHome(html) {
  const m = /userstatus\.php\?user=([^"'&\s<>]+)/i.exec(String(html || ''));
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch (_) {
    return m[1];
  }
}

async function verify(get) {
  const res = await get('https://acm.hdu.edu.cn/');
  if (isBlockedResponse(res)) return { ok: null, message: 'HDU 风控拦截，暂时无法校验登录状态' };
  if (res.status !== 200) return { ok: null, message: `HTTP ${res.status}` };
  const username = parseHduUsernameFromHome(res.data);
  if (username) return { ok: true, username, message: 'HDU 已登录：' + username };
  if (/action=["']?logout|Sign Out|Log Out/i.test(res.data)) return { ok: true, username: '', message: 'HDU 已登录' };
  if (/userloginex\.php\?action=login|Sign In/i.test(res.data)) return { ok: false, message: 'HDU 未登录或登录已过期' };
  return { ok: null, message: '未能识别 HDU 登录状态' };
}

module.exports = {
  meta,
  guide,
  verify,
  password: loginHdu,
};
