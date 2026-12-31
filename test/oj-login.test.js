'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ojLogin = require('../src/engine/services/oj-login');

/** 构造一个按 URL / 方法路由的假请求实现；canSetJar 在响应时改写 cookies。 */
function makeRequest(routes) {
  const calls = [];
  const impl = async (url, options = {}) => {
    const method = String(options.method || 'GET').toUpperCase();
    const key = `${method} ${url}`;
    calls.push({ key, url, options });
    const route = routes[key] || routes[`* ${url}`] || routes['*'];
    if (!route) throw new Error('未模拟的请求：' + key);
    const res = typeof route === 'function' ? route(options) : route;
    if (res && typeof res.setCookies === 'function' && options.cookies) {
      res.setCookies(options.cookies);
    } else if (res && res.cookies && options.cookies) {
      Object.assign(options.cookies, res.cookies);
    }
    return { status: 200, headers: {}, data: '', ...res };
  };
  impl.calls = calls;
  return impl;
}

const ATCODER_LOGIN_HTML = `<!DOCTYPE html><html><body>
<form method="POST" action="/login">
  <input type="hidden" name="csrf_token" value="tok-abc">
  <input type="text" name="username">
  <input type="password" name="password">
</form></body></html>`;

const CF_ENTER_HTML = `<html><body>
<form method="post" action="/enter">
  <input type='hidden' name='csrf_token' value='cf-tok'>
  <input name="handleOrEmail"><input type="password" name="password">
</form></body></html>`;

const QOJ_LOGIN_HTML = `<html><body>
<form method="post">
  <input type="hidden" name="_token" value="qoj-tok">
  <input name="username"><input type="password" name="password">
</form></body></html>`;

test('extractHiddenInputs 解析 hidden 字段与 HTML 实体', () => {
  const html = `<input type="hidden" name="csrf_token" value="a&amp;b"><input name="x" value="1"><input type="HIDDEN" name='_token' value='t'>`;
  assert.deepEqual(ojLogin.extractHiddenInputs(html), { csrf_token: 'a&b', _token: 't' });
});

test('extractFormAction 取包含密码框的表单 action', () => {
  assert.equal(ojLogin.extractFormAction(ATCODER_LOGIN_HTML, 'https://atcoder.jp/login'), 'https://atcoder.jp/login');
  assert.equal(ojLogin.extractFormAction(`<form action=""></form>`, 'https://x.test/login'), 'https://x.test/login');
});

test('looksLikeChallenge 识别 Cloudflare 风控页', () => {
  assert.equal(ojLogin.looksLikeChallenge(403, '<title>Just a moment...</title>'), true);
  assert.equal(ojLogin.looksLikeChallenge(200, '<title>Just a moment...</title>'), true);
  assert.equal(ojLogin.looksLikeChallenge(200, '<html>ok</html>'), false);
  assert.equal(ojLogin.looksLikeChallenge(500, 'Just a moment'), false);
});

test('AtCoder：表单登录成功并返回 Cookie 头', async () => {
  const impl = makeRequest({
    'GET https://atcoder.jp/login': () => ({ data: ATCODER_LOGIN_HTML }),
    'POST https://atcoder.jp/login': () => ({
      data: '<html>Welcome</html>',
      setCookies: (jar) => {
        jar.REVEL_SESSION = 'sess-1';
      },
    }),
  });
  const res = await ojLogin.loginWithPassword('atcoder', 'alice', 'pw', { requestImpl: impl });
  assert.equal(res.ok, true);
  assert.equal(res.username, 'alice');
  assert.match(res.cookie, /REVEL_SESSION=sess-1/);
  const post = impl.calls.find((call) => call.key === 'POST https://atcoder.jp/login');
  assert.equal(post.options.form.csrf_token, 'tok-abc');
  assert.equal(post.options.form.username, 'alice');
  assert.equal(post.options.form.password, 'pw');
});

test('AtCoder：密码错误给出中文错误', async () => {
  const impl = makeRequest({
    'GET https://atcoder.jp/login': () => ({ data: ATCODER_LOGIN_HTML }),
    'POST https://atcoder.jp/login': () => ({ data: '<div>Username or Password is invalid.</div>' }),
  });
  await assert.rejects(() => ojLogin.loginWithPassword('atcoder', 'alice', 'bad', { requestImpl: impl }), /用户名或密码错误/);
});

test('Codeforces：提取 csrf_token 并登录成功', async () => {
  const impl = makeRequest({
    'GET https://codeforces.com/enter': () => ({ data: CF_ENTER_HTML }),
    'POST https://codeforces.com/enter': () => ({
      data: '<html><a href="/logout">Logout</a></html>',
      setCookies: (jar) => {
        jar.JSESSIONID = 'cf-sess';
      },
    }),
  });
  const res = await ojLogin.loginWithPassword('codeforces', 'bob', 'pw', { requestImpl: impl });
  assert.match(res.cookie, /JSESSIONID=cf-sess/);
  const post = impl.calls.find((call) => call.key === 'POST https://codeforces.com/enter');
  assert.equal(post.options.form.csrf_token, 'cf-tok');
  assert.equal(post.options.form.handleOrEmail, 'bob');
  assert.equal(post.options.form.action, 'enter');
});

test('Codeforces：登录页 403 风控时提示改用浏览器 Cookie', async () => {
  const impl = makeRequest({
    'GET https://codeforces.com/enter': () => ({ status: 403, data: '<title>Just a moment...</title>' }),
  });
  await assert.rejects(
    () => ojLogin.loginWithPassword('codeforces', 'bob', 'pw', { requestImpl: impl }),
    /Cloudflare.*粘贴 Cookie/,
  );
});

test('Codeforces：登录失败（仍返回登录表单）', async () => {
  const impl = makeRequest({
    'GET https://codeforces.com/enter': () => ({ data: CF_ENTER_HTML }),
    'POST https://codeforces.com/enter': () => ({ data: CF_ENTER_HTML, setCookies: (jar) => { jar.JSESSIONID = 'x'; } }),
  });
  await assert.rejects(() => ojLogin.loginWithPassword('codeforces', 'bob', 'bad', { requestImpl: impl }), /登录未成功/);
});

test('QOJ：登录成功与密码错误', async () => {
  const ok = makeRequest({
    'GET https://qoj.ac/login': () => ({ data: QOJ_LOGIN_HTML }),
    'POST https://qoj.ac/login': () => ({
      data: '<html>ok</html>',
      setCookies: (jar) => {
        jar['__Host-UOJSESSID'] = 'qoj-sess';
      },
    }),
  });
  const res = await ojLogin.loginWithPassword('qoj', 'carol', 'pw', { requestImpl: ok });
  assert.match(res.cookie, /UOJSESSID=qoj-sess/);
  assert.equal(ok.calls[1].options.form._token, 'qoj-tok');

  const bad = makeRequest({
    'GET https://qoj.ac/login': () => ({ data: QOJ_LOGIN_HTML }),
    'POST https://qoj.ac/login': () => ({ data: '<div>Bad username or password</div>' }),
  });
  await assert.rejects(() => ojLogin.loginWithPassword('qoj', 'carol', 'x', { requestImpl: bad }), /密码错误/);
});

test('HDU：登录成功与失败', async () => {
  const ok = makeRequest({
    'GET https://acm.hdu.edu.cn/userloginex.php?action=login': () => ({ data: '<form><input name="userpass" type="password"></form>' }),
    'POST https://acm.hdu.edu.cn/userloginex.php?action=login': () => ({
      data: '<a href="userloginex.php?action=logout">Log Out</a>',
      setCookies: (jar) => {
        jar.PHPSESSID = 'hdu-sess';
      },
    }),
  });
  const res = await ojLogin.loginWithPassword('hdu', '12345', 'pw', { requestImpl: ok });
  assert.match(res.cookie, /PHPSESSID=hdu-sess/);
  assert.equal(ok.calls[1].options.form.login, 'Sign In');
  assert.equal(ok.calls[1].options.form.userpass, 'pw');

  const bad = makeRequest({
    'GET https://acm.hdu.edu.cn/userloginex.php?action=login': () => ({ data: '<form><input name="userpass" type="password"></form>' }),
    'POST https://acm.hdu.edu.cn/userloginex.php?action=login': () => ({ data: '<form><input name="userpass" type="password">用户名或密码错误</form>' }),
  });
  await assert.rejects(() => ojLogin.loginWithPassword('hdu', '12345', 'bad', { requestImpl: bad }), /HDU 登录未成功/);
});

test('VJudge：JSON 成功与失败', async () => {
  const ok = makeRequest({
    'POST https://vjudge.net/user/login': () => ({
      data: JSON.stringify({ success: true }),
      setCookies: (jar) => {
        jar.JSESSIONID = 'vj-sess';
      },
    }),
  });
  const res = await ojLogin.loginWithPassword('vjudge', 'dave', 'pw', { requestImpl: ok });
  assert.match(res.cookie, /JSESSIONID=vj-sess/);
  assert.equal(ok.calls[0].options.headers['X-Requested-With'], 'XMLHttpRequest');

  const bad = makeRequest({
    'POST https://vjudge.net/user/login': () => ({ data: JSON.stringify({ success: false, error: 'Invalid password' }) }),
  });
  await assert.rejects(() => ojLogin.loginWithPassword('vjudge', 'dave', 'bad', { requestImpl: bad }), /VJudge 登录失败：Invalid password/);
});

test('不支持密码登录的平台（洛谷 / 牛客 / 未知）抛出 LoginUnsupportedError', async () => {
  for (const oj of ['luogu', 'nowcoder', 'unknown']) {
    await assert.rejects(
      () => ojLogin.loginWithPassword(oj, 'user', 'pw', { requestImpl: async () => ({ status: 200, data: '' }) }),
      (error) => error instanceof ojLogin.LoginUnsupportedError && error.code === 'LOGIN_UNSUPPORTED' && error.oj === oj,
    );
  }
  assert.equal(ojLogin.supportsPasswordLogin('luogu'), false);
  assert.equal(ojLogin.supportsPasswordLogin('atcoder'), true);
  assert.equal(ojLogin.supportsPasswordLogin('hdu'), true);
});

test('账号或密码为空时直接报错', async () => {
  await assert.rejects(() => ojLogin.loginWithPassword('atcoder', '', 'pw', { requestImpl: async () => ({}) }), /请填写账号与密码/);
  await assert.rejects(() => ojLogin.loginWithPassword('atcoder', 'u', '', { requestImpl: async () => ({}) }), /请填写账号与密码/);
});

// ===== verifyLogin：浏览器登录 / 粘贴 Cookie 后的登录态校验 =====

test('verifyLogin：空 Cookie 直接判定未登录', async () => {
  const res = await ojLogin.verifyLogin('atcoder', '');
  assert.equal(res.ok, false);
  assert.match(res.message, /Cookie 为空/);
});

test('verifyLogin：牛客 登录成功 / 未登录 / 风控', async () => {
  const ok = await ojLogin.verifyLogin('nowcoder', 'csrf_token=a; NOWCODERUID=1', {
    requestImpl: makeRequest({
      'GET https://ac.nowcoder.com/': () => ({
        data: '<script>window.isLogin = true; window.globalInfo.ownerId = "123456";</script>',
      }),
    }),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.ownerId, '123456');

  const out = await ojLogin.verifyLogin('nowcoder', 'csrf_token=a; NOWCODERUID=1', {
    requestImpl: makeRequest({ 'GET https://ac.nowcoder.com/': () => ({ data: '<script>window.isLogin = false;</script>' }) }),
  });
  assert.equal(out.ok, false);
  assert.match(out.message, /未登录|过期/);

  const blocked = await ojLogin.verifyLogin('nowcoder', 'csrf_token=a; NOWCODERUID=1', {
    requestImpl: makeRequest({ 'GET https://ac.nowcoder.com/': () => ({ status: 403, data: '<title>Just a moment...</title>' }) }),
  });
  assert.equal(blocked.ok, null);
});

test('verifyLogin：缺少提交必需 Cookie 时直接判定失败并列出缺失项', async () => {
  // 牛客：提交不再依赖 csrf_token，登录态以 gw-c / 首页在线校验为准；无硬性名称要求
  let requested = 0;
  const nowcoder = await ojLogin.verifyLogin('nowcoder', 'NOWCODERUID=1', {
    requestImpl: async () => {
      requested++;
      return { status: 200, data: '' };
    },
  });
  assert.equal(nowcoder.ok, null); // 无法识别登录态（而不是「未登录」）
  assert.deepEqual(nowcoder.missing, []);
  assert.equal(requested, 2); // 先查 gw-c 用户信息接口，再回退首页

  // 牛客：gw-c 明确 code 999（仅访客 Cookie）→ 判未登录，不再请求首页
  let guestRequests = 0;
  const guest = await ojLogin.verifyLogin('nowcoder', 'NOWCODERUID=1; csrfToken=guest', {
    requestImpl: async (url) => {
      guestRequests++;
      return /gw-c\.nowcoder\.com/.test(url)
        ? { status: 200, data: '{"success":false,"code":999,"msg":"need login","data":null}' }
        : { status: 200, data: 'window.isLogin = false' };
    },
  });
  assert.equal(guest.ok, false);
  assert.match(guest.message, /访客/);
  assert.equal(guestRequests, 1);

  // 牛客：gw-c 返回 code 0 且有 userId → 判已登录，缺 csrf_token 不算缺失（实测无 csrf_token 也能提交）
  const byGw = await ojLogin.verifyLogin('nowcoder', 'NOWCODERUID=1; csrfToken=main', {
    requestImpl: async () => ({ status: 200, data: '{"success":true,"code":0,"data":{"userId":98765}}' }),
  });
  assert.equal(byGw.ok, true);
  assert.equal(byGw.ownerId, '98765');
  assert.deepEqual(byGw.missing, []);

  // 牛客：首页登录态为 true 时同样判已登录，无 csrf_token 警告
  const loggedIn = await ojLogin.verifyLogin('nowcoder', 'NOWCODERUID=1', {
    requestImpl: async () => ({ status: 200, data: 'window.isLogin = true; window.globalInfo.ownerId = "12345"' }),
  });
  assert.equal(loggedIn.ok, true);
  assert.deepEqual(loggedIn.missing, []);

  const luogu = await ojLogin.verifyLogin('luogu', '_uid=1', { requestImpl: async () => ({ status: 200, data: '' }) });
  assert.equal(luogu.ok, false);
  assert.deepEqual(luogu.missing, ['__client_id']);
  assert.match(luogu.message, /__client_id/);
});

test('verifyLogin：底层请求挂起时按 timeoutMs 返回 ok:null（不卡住）', async () => {
  let observed;
  const started = Date.now();
  const res = await ojLogin.verifyLogin('codeforces', 'JSESSIONID=abc', {
    timeoutMs: 60,
    requestImpl: (_, options) => { observed = options.signal; return new Promise(() => {}); },
  });
  const elapsed = Date.now() - started;
  assert.equal(res.ok, null);
  assert.equal(res.timeout, true);
  assert.match(res.message, /校验超时/);
  assert.equal(observed?.aborted, true);
  assert.ok(elapsed < 2000, `应在超时后立即返回，实际 ${elapsed}ms`);
});

test('cookieGuide / missingCookies / describeCookieCoverage / formatCookieGuide', () => {
  for (const oj of ['codeforces', 'luogu', 'atcoder', 'nowcoder', 'qoj', 'hdu', 'vjudge']) {
    const guide = ojLogin.cookieGuide(oj);
    assert.ok(guide.domain, `${oj} 应有 Cookie 域名`);
    assert.ok(Array.isArray(guide.required), `${oj} 应列出必需 Cookie 数组`);
    assert.ok(Array.isArray(guide.steps) && guide.steps.length >= 2, `${oj} 应给出手动获取步骤`);
    assert.ok(guide.note.length > 0);
    const text = ojLogin.formatCookieGuide(oj);
    for (const name of guide.required) assert.ok(text.includes(name), `${oj} 说明应包含必需 Cookie ${name}`);
    assert.match(text, /F12|Network|Application/);
  }
  // 牛客提交不依赖 csrf_token 等特定名称，登录态由服务端校验
  assert.deepEqual(ojLogin.missingCookies('nowcoder', 'NOWCODERUID=1'), []);
  assert.deepEqual(ojLogin.missingCookies('nowcoder', 'csrf_token=t; NOWCODERUID=1'), []);
  assert.match(ojLogin.cookieGuide('nowcoder').note, /不要求 csrf_token/);
  assert.deepEqual(ojLogin.missingCookies('luogu', '_uid=1; __client_id=x'), []);
  const cover = ojLogin.describeCookieCoverage('luogu', '_uid=1; __client_id=x; C3VK=y');
  assert.equal(cover.total, 3);
  assert.deepEqual(cover.present, ['_uid', '__client_id']);
  assert.deepEqual(cover.missing, []);
  assert.match(ojLogin.cookieGuide('unknown-oj').steps[0], /F12/);
});

test('verifyLogin：Codeforces 登录页 / 已登录 / Cloudflare 风控', async () => {
  const out = await ojLogin.verifyLogin('codeforces', 'JSESSIONID=abc', {
    requestImpl: makeRequest({ 'GET https://codeforces.com/enter': () => ({ data: CF_ENTER_HTML }) }),
  });
  assert.equal(out.ok, false);

  const ok = await ojLogin.verifyLogin('codeforces', 'JSESSIONID=abc', {
    requestImpl: makeRequest({
      'GET https://codeforces.com/enter': () => ({ url: 'https://codeforces.com/', data: '<a href="/logout">Logout</a>' }),
    }),
  });
  assert.equal(ok.ok, true);

  const blocked = await ojLogin.verifyLogin('codeforces', 'JSESSIONID=abc', {
    requestImpl: makeRequest({ 'GET https://codeforces.com/enter': () => ({ status: 403, data: '<title>Just a moment...</title>' }) }),
  });
  assert.equal(blocked.ok, null);
});

test('verifyLogin：AtCoder 重定向到登录页判定失效', async () => {
  const out = await ojLogin.verifyLogin('atcoder', 'REVEL_SESSION=x', {
    requestImpl: makeRequest({
      'GET https://atcoder.jp/settings': () => ({ url: 'https://atcoder.jp/login?continue=https%3A%2F%2Fatcoder.jp%2Fsettings', data: '' }),
    }),
  });
  assert.equal(out.ok, false);

  const ok = await ojLogin.verifyLogin('atcoder', 'REVEL_SESSION=x', {
    requestImpl: makeRequest({ 'GET https://atcoder.jp/settings': () => ({ url: 'https://atcoder.jp/settings', data: '<h1>Settings</h1>' }) }),
  });
  assert.equal(ok.ok, true);
});

test('verifyLogin：洛谷 401 / 200，QOJ 登录链接 / 登出链接', async () => {
  const lgOut = await ojLogin.verifyLogin('luogu', '_uid=1; __client_id=x', {
    requestImpl: makeRequest({ 'GET https://www.luogu.com.cn/user/setting': () => ({ status: 401, data: '' }) }),
  });
  assert.equal(lgOut.ok, false);
  const lgOk = await ojLogin.verifyLogin('luogu', '_uid=1; __client_id=x', {
    requestImpl: makeRequest({ 'GET https://www.luogu.com.cn/user/setting': () => ({ status: 200, data: 'settings' }) }),
  });
  assert.equal(lgOk.ok, true);

  const qojOut = await ojLogin.verifyLogin('qoj', '__Host-UOJSESSID=x', {
    requestImpl: makeRequest({ 'GET https://qoj.ac/': () => ({ data: '<a href="/login">Login</a>' }) }),
  });
  assert.equal(qojOut.ok, false);
  const qojOk = await ojLogin.verifyLogin('qoj', '__Host-UOJSESSID=x', {
    requestImpl: makeRequest({ 'GET https://qoj.ac/': () => ({ data: '<a href="/logout">Logout</a>' }) }),
  });
  assert.equal(qojOk.ok, true);
  const qojBlocked = await ojLogin.verifyLogin('qoj', '__Host-UOJSESSID=x', {
    requestImpl: makeRequest({ 'GET https://qoj.ac/': () => ({ status: 403, data: '' }) }),
  });
  assert.equal(qojBlocked.ok, null);
});

test('verifyLogin：HDU 解析用户名，VJudge 检测登录链接', async () => {
  const hduOk = await ojLogin.verifyLogin('hdu', 'PHPSESSID=x', {
    requestImpl: makeRequest({
      'GET https://acm.hdu.edu.cn/': () => ({ data: '<a href="userstatus.php?user=alice">alice</a>' }),
    }),
  });
  assert.equal(hduOk.ok, true);
  assert.equal(hduOk.username, 'alice');

  const hduOut = await ojLogin.verifyLogin('hdu', 'PHPSESSID=x', {
    requestImpl: makeRequest({
      'GET https://acm.hdu.edu.cn/': () => ({ data: '<a href="userloginex.php?action=login">Sign In</a>' }),
    }),
  });
  assert.equal(hduOut.ok, false);

  const vjOut = await ojLogin.verifyLogin('vjudge', 'JSESSIONID=x', {
    requestImpl: makeRequest({
      'GET https://vjudge.net/': () => ({ data: '<a class="nav-link login" href="/login">Login</a>' }),
    }),
  });
  assert.equal(vjOut.ok, false);
  const vjOk = await ojLogin.verifyLogin('vjudge', 'JSESSIONID=x', {
    requestImpl: makeRequest({ 'GET https://vjudge.net/': () => ({ data: '<a href="/user/logout">Logout</a>' }) }),
  });
  assert.equal(vjOk.ok, true);
});

test('parseNowcoderLoginState 解析登录标记与 ownerId', () => {
  assert.deepEqual(ojLogin.parseNowcoderLoginState('<script>window.isLogin = true; window.globalInfo.ownerId = "456789";</script>'), {
    isLogin: true,
    ownerId: '456789',
  });
  assert.deepEqual(ojLogin.parseNowcoderLoginState('<script>window.isLogin = false;</script>'), { isLogin: false, ownerId: '' });
  assert.deepEqual(ojLogin.parseNowcoderLoginState('<html></html>'), { isLogin: null, ownerId: '' });
});
