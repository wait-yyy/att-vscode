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
