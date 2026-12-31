'use strict';

const { isBlockedResponse } = require('../login-common');

const meta = {
  label: '牛客',
  mode: 'cookie',
  loginUrl: 'https://ac.nowcoder.com/login?callBack=/',
  browserUrl: 'https://ac.nowcoder.com/login?callBack=/',
  cookieDomain: 'nowcoder.com',
  hint: '牛客登录有验证码 / 单点登录：用「浏览器登录」在独立窗口扫码或验证码登录，自动获取完整的登录态 Cookie',
};

const guide = {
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
};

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

async function verify(get) {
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

module.exports = {
  meta,
  guide,
  verify,
  parseNowcoderLoginState,
};
