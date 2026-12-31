'use strict';

const { isBlockedResponse } = require('../login-common');

const meta = {
  label: '洛谷',
  mode: 'cookie',
  loginUrl: 'https://www.luogu.com.cn/auth/login',
  browserUrl: 'https://www.luogu.com.cn/auth/login',
  cookieDomain: 'luogu.com.cn',
  hint: '洛谷登录有验证码 / 风控：用「浏览器登录」在独立窗口登录后自动保存完整 Cookie；也可手动粘贴（需含 _uid 与 __client_id）',
};

const guide = {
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
};

async function verify(get) {
  const res = await get('https://www.luogu.com.cn/user/setting');
  if (isBlockedResponse(res)) return { ok: null, message: '洛谷风控拦截，暂时无法校验登录状态' };
  if (res.status === 401 || res.status === 403 || /\/auth\/login/i.test(String(res.url || ''))) {
    return { ok: false, message: '洛谷未登录或登录已过期' };
  }
  if (res.status === 200) return { ok: true, message: '洛谷已登录' };
  return { ok: null, message: `HTTP ${res.status}` };
}

module.exports = {
  meta,
  guide,
  verify,
};
