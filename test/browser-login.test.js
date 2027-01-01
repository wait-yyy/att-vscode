'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const browserLogin = require('../src/engine/services/browser-login');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('findBrowserExecutable：优先设置路径，其次按平台候选查找', () => {
  const custom = path.join('D:/tools', 'chrome.exe');
  const fallback = path.join('C:/PF', 'Google', 'Chrome', 'Application', 'chrome.exe');
  const exists = new Set([custom, fallback]);
  const fsImpl = { existsSync: (file) => exists.has(file) };
  const env = { 'PROGRAMFILES(X86)': 'C:/PF86', PROGRAMFILES: 'C:/PF' };
  assert.equal(browserLogin.findBrowserExecutable({ browserPath: custom, fsImpl, platform: 'win32', env }), custom);
  assert.equal(browserLogin.findBrowserExecutable({ browserPath: 'D:/missing.exe', fsImpl, platform: 'win32', env }), fallback);
  assert.equal(browserLogin.findBrowserExecutable({ fsImpl: { existsSync: () => false }, platform: 'linux', env: {} }), '');
  const winList = browserLogin.browserCandidates('win32', env);
  assert.ok(winList.some((file) => file.endsWith('msedge.exe')));
  assert.ok(winList.some((file) => file.endsWith('chrome.exe')));
  assert.ok(browserLogin.browserCandidates('linux', {}).includes('/usr/bin/google-chrome'));
  assert.ok(browserLogin.browserCandidates('darwin', {}).some((file) => file.includes('Chrome.app')));
});

test('parseDevToolsActivePort：解析端口与 WebSocket 路径，非法输入返回 null', () => {
  assert.deepEqual(browserLogin.parseDevToolsActivePort('9222\n/devtools/browser/abc-123\n'), {
    port: 9222,
    wsPath: '/devtools/browser/abc-123',
  });
  assert.deepEqual(browserLogin.parseDevToolsActivePort(' 12345 \r\n\r\n'), { port: 12345, wsPath: '' });
  assert.equal(browserLogin.parseDevToolsActivePort(''), null);
  assert.equal(browserLogin.parseDevToolsActivePort('not-a-port\n/x'), null);
  assert.equal(browserLogin.parseDevToolsActivePort('0\n/x'), null);
  assert.equal(browserLogin.parseDevToolsActivePort('70000\n/x'), null);
});

test('domainMatches：主域与子域双向匹配', () => {
  assert.equal(browserLogin.domainMatches('.nowcoder.com', 'nowcoder.com'), true);
  assert.equal(browserLogin.domainMatches('.nowcoder.com', 'ac.nowcoder.com'), true);
  assert.equal(browserLogin.domainMatches('.ac.nowcoder.com', 'nowcoder.com'), true);
  assert.equal(browserLogin.domainMatches('nowcoder.com', 'www.nowcoder.com'), true);
  assert.equal(browserLogin.domainMatches('.codeforces.com', 'nowcoder.com'), false);
  assert.equal(browserLogin.domainMatches('', 'nowcoder.com'), false);
  assert.equal(browserLogin.domainMatches('.nowcoder.com', ''), false);
});

test('cookiesForDomain / formatCookieHeader：过滤过期、空值与跨域，同名取更具体域', () => {
  const now = 1_700_000_000_000;
  const cookies = [
    { name: 'csrf_token', value: 'abc', domain: '.nowcoder.com', path: '/', expires: 0 },
    { name: 'NOWCODERUID', value: 'u1', domain: 'nowcoder.com', path: '/' },
    { name: 'NOWCODERUID', value: 'u2', domain: '.ac.nowcoder.com', path: '/' },
    { name: 'expired', value: 'x', domain: '.nowcoder.com', path: '/', expires: now / 1000 - 10 },
    { name: 'empty', value: '', domain: '.nowcoder.com' },
    { name: 'other', value: 'z', domain: '.codeforces.com' },
  ];
  const picked = browserLogin.cookiesForDomain(cookies, 'nowcoder.com', now);
  assert.deepEqual(
    picked.map((item) => `${item.name}=${item.value}`),
    ['csrf_token=abc', 'NOWCODERUID=u2'],
  );
  assert.equal(browserLogin.formatCookieHeader(cookies, 'nowcoder.com', now), 'csrf_token=abc; NOWCODERUID=u2');
  assert.equal(browserLogin.formatCookieHeader(cookies, 'codeforces.com', now), 'other=z');
  assert.equal(browserLogin.formatCookieHeader(null, 'nowcoder.com', now), '');
  // 未过期的持久 Cookie 保留、过期时间恰好等于当前时间视为过期
  const future = [{ name: 'keep', value: '1', domain: '.atcoder.jp', expires: now / 1000 + 60 }];
  assert.equal(browserLogin.formatCookieHeader(future, 'atcoder.jp', now), 'keep=1');
  assert.equal(browserLogin.formatCookieHeader(future, 'atcoder.jp', now + 61_000), '');
});

test('waitForLogin：校验成功立即返回完整 Cookie', async () => {
  const session = {
    exited: () => false,
    fetchCookies: async () => [{ name: 'REVEL_SESSION', value: 's1', domain: '.atcoder.jp' }],
  };
  let calls = 0;
  const res = await browserLogin.waitForLogin(session, {
    domain: 'atcoder.jp',
    intervalMs: 5,
    verifyEveryMs: 1000,
    timeoutMs: 600,
    sleepFn: () => sleep(5),
    verify: async (cookie) => {
      calls++;
      return { ok: /REVEL_SESSION=s1/.test(cookie), username: 'alice' };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.cookie, 'REVEL_SESSION=s1');
  assert.equal(res.verify.username, 'alice');
  assert.ok(calls >= 1);
});

test('waitForLogin：校验未通过时超时返回 timeout', async () => {
  const session = {
    exited: () => false,
    fetchCookies: async () => [{ name: 'REVEL_SESSION', value: 'guest', domain: '.atcoder.jp' }],
  };
  let calls = 0;
  const res = await browserLogin.waitForLogin(session, {
    domain: 'atcoder.jp',
    intervalMs: 5,
    verifyEveryMs: 1000,
    timeoutMs: 70,
    sleepFn: () => sleep(5),
    verify: async () => {
      calls++;
      return { ok: false, message: '未登录' };
    },
  });
  assert.equal(res.ok, false);
  assert.equal(res.timeout, true);
  assert.ok(calls >= 1);
});

test('waitForLogin：窗口被关闭、被取消时立即结束', async () => {
  const closed = await browserLogin.waitForLogin(
    { exited: () => true, fetchCookies: async () => [] },
    { domain: 'nowcoder.com', timeoutMs: 500, sleepFn: () => sleep(5), verify: async () => ({ ok: false }) },
  );
  assert.equal(closed.ok, false);
  assert.equal(closed.closed, true);

  const cancelled = await browserLogin.waitForLogin(
    { exited: () => false, fetchCookies: async () => [] },
    { domain: 'nowcoder.com', timeoutMs: 500, isCancelled: () => true, sleepFn: () => sleep(5), verify: async () => ({ ok: false }) },
  );
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);

  let fetches = 0;
  const crashed = await browserLogin.waitForLogin(
    {
      exited: () => fetches > 0,
      fetchCookies: async () => {
        fetches++;
        if (fetches > 1) throw new Error('浏览器已关闭');
        return [{ name: 'A', value: '1', domain: '.nowcoder.com' }];
      },
    },
    { domain: 'nowcoder.com', intervalMs: 5, timeoutMs: 800, sleepFn: () => sleep(5), verify: async () => ({ ok: false }) },
  );
  assert.equal(crashed.ok, false);
  assert.equal(crashed.closed, true);
});

test('waitForLogin：风控导致无法校验时，Cookie 变化且页面离开登录页可推断成功', async () => {
  let changed = false;
  let fetches = 0;
  const session = {
    exited: () => false,
    fetchCookies: async () => {
      fetches++;
      if (!changed) return [{ name: 'A', value: '1', domain: '.nowcoder.com' }];
      return [
        { name: 'A', value: '1', domain: '.nowcoder.com' },
        { name: 'csrf_token', value: 'tok', domain: '.nowcoder.com' },
      ];
    },
  };
  setTimeout(() => {
    changed = true;
  }, 80);
  const res = await browserLogin.waitForLogin(session, {
    domain: 'nowcoder.com',
    intervalMs: 25,
    verifyEveryMs: 99_999,
    timeoutMs: 4000,
    sleepFn: (ms) => sleep(ms),
    verify: async () => ({ ok: null, message: '风控拦截' }),
    urlCheck: async () => true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.verify.inferred, true);
  assert.match(res.cookie, /csrf_token=tok/);
  assert.ok(fetches > 1);
});

test('waitForLogin：风控且页面仍在登录页时不误判成功', async () => {
  let changed = false;
  const session = {
    exited: () => false,
    fetchCookies: async () => {
      if (!changed) return [{ name: 'A', value: '1', domain: '.nowcoder.com' }];
      return [
        { name: 'A', value: '1', domain: '.nowcoder.com' },
        { name: 'csrf_token', value: 'tok', domain: '.nowcoder.com' },
      ];
    },
  };
  setTimeout(() => {
    changed = true;
  }, 60);
  const res = await browserLogin.waitForLogin(session, {
    domain: 'nowcoder.com',
    intervalMs: 20,
    verifyEveryMs: 99_999,
    timeoutMs: 650,
    sleepFn: (ms) => sleep(ms),
    verify: async () => ({ ok: null, message: '风控拦截' }),
    urlCheck: async () => false,
  });
  assert.equal(res.ok, false);
  assert.equal(res.timeout, true);
});

test('验收 · 登录超时后迟到的拒绝不再执行兜底，兜底异常由调用方接收', async () => {
  let lateFailure, count = 0;
  const pending = new Promise((_, reject) => { lateFailure = reject; });
  assert.equal(await browserLogin.withTimeout(pending, 10, () => ++count), 1);
  lateFailure(new Error('late'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(count, 1);
  await assert.rejects(browserLogin.withTimeout(Promise.reject(new Error('fixture')), 100, () => {
    throw new Error('fallback failed');
  }), /fallback failed/);
});

test('withTimeout：按时返回、超时/失败用 fallback 兜底', async () => {
  assert.equal(await browserLogin.withTimeout(Promise.resolve('ok'), 200, 'fallback'), 'ok');
  const started = Date.now();
  const timed = await browserLogin.withTimeout(new Promise(() => {}), 40, { ok: null, timeout: true });
  assert.deepEqual(timed, { ok: null, timeout: true });
  assert.ok(Date.now() - started < 1000);
  assert.equal(await browserLogin.withTimeout(Promise.reject(new Error('x')), 200, 'fb'), 'fb');
  assert.equal(await browserLogin.withTimeout(new Promise(() => {}), 40, () => 'lazy'), 'lazy');
});

test('waitForLogin：verify 永久挂起时仍按超时返回（不卡住）', async () => {
  const session = {
    exited: () => false,
    fetchCookies: async () => [{ name: 'REVEL_SESSION', value: 's1', domain: '.atcoder.jp' }],
  };
  const started = Date.now();
  const res = await browserLogin.waitForLogin(session, {
    domain: 'atcoder.jp',
    intervalMs: 5,
    verifyEveryMs: 30,
    verifyTimeoutMs: 25,
    timeoutMs: 140,
    sleepFn: (ms) => sleep(ms),
    verify: () => new Promise(() => {}),
    urlCheck: () => new Promise(() => {}),
  });
  const elapsed = Date.now() - started;
  assert.equal(res.ok, false);
  assert.equal(res.timeout, true);
  assert.ok(elapsed < 3000, `等待应在有限时间内结束，实际 ${elapsed}ms`);
});

test('waitForLogin：urlCheck 挂起时不阻塞且不误判成功', async () => {
  let fetchCount = 0;
  const session = {
    exited: () => false,
    fetchCookies: async () => {
      fetchCount++;
      return [
        { name: 'A', value: String(fetchCount), domain: '.nowcoder.com' },
      ];
    },
  };
  const started = Date.now();
  const res = await browserLogin.waitForLogin(session, {
    domain: 'nowcoder.com',
    intervalMs: 5,
    verifyEveryMs: 10,
    urlCheckTimeoutMs: 20,
    timeoutMs: 160,
    sleepFn: (ms) => sleep(ms),
    verify: async () => ({ ok: null, message: '风控拦截' }),
    urlCheck: () => new Promise(() => {}),
  });
  assert.equal(res.ok, false);
  assert.equal(res.timeout, true);
  assert.ok(Date.now() - started < 3000);
  assert.ok(fetchCount >= 2);
});

test('launchLoginBrowser：缺少浏览器或等待调试端口超时给出明确错误码', async () => {
  await assert.rejects(
    () =>
      browserLogin.launchLoginBrowser({
        executablePath: '',
        fsImpl: { existsSync: () => false },
        platform: 'linux',
        env: {},
        profileDir: 'p',
      }),
    (error) => error.code === 'BROWSER_NOT_FOUND',
  );

  const spawns = [];
  const spawnImpl = (file, args) => {
    spawns.push({ file, args });
    const child = new EventEmitter();
    child.pid = 4321;
    child.kill = () => {};
    return child;
  };
  const fakeFs = { mkdirSync() {}, rmSync() {}, existsSync: () => false, readFileSync: () => '' };
  await assert.rejects(
    () =>
      browserLogin.launchLoginBrowser({
        executablePath: 'C:/chrome.exe',
        profileDir: 'profile',
        waitMs: 80,
        spawnImpl,
        fsImpl: fakeFs,
        url: 'https://ac.nowcoder.com/login',
      }),
    (error) => error.code === 'BROWSER_LAUNCH_FAILED',
  );
  assert.equal(spawns.length, 1);
  const args = spawns[0].args;
  assert.ok(args.includes('--remote-debugging-port=0'));
  assert.ok(args.some((arg) => arg.startsWith('--user-data-dir=')));
  assert.ok(args.includes('https://ac.nowcoder.com/login'));

  // 浏览器立即退出时提示配置目录被占用
  const dyingSpawn = () => {
    const child = new EventEmitter();
    child.pid = 99;
    child.kill = () => {};
    setImmediate(() => child.emit('exit', 21));
    return child;
  };
  await assert.rejects(
    () =>
      browserLogin.launchLoginBrowser({
        executablePath: 'C:/chrome.exe',
        profileDir: 'profile',
        waitMs: 100,
        spawnImpl: dyingSpawn,
        fsImpl: fakeFs,
      }),
      (error) => error.code === 'BROWSER_LAUNCH_FAILED' && /同一登录配置/.test(error.message),
  );
});

test('commandUsesProfile：只匹配同一 user-data-dir，不误伤其他浏览器窗口', () => {
  const dir = path.resolve('att-login-profile');
  const other = path.resolve('other-profile');
  assert.equal(browserLogin.commandUsesProfile(`"C:/Program Files/Edge/msedge.exe" --user-data-dir="${dir}" --remote-debugging-port=0`, dir), true);
  assert.equal(browserLogin.commandUsesProfile(`msedge.exe --user-data-dir=${dir.replace(/\//g, '\\')}\\ --no-first-run`, dir), true);
  assert.equal(browserLogin.commandUsesProfile(`msedge.exe --user-data-dir="${other}"`, dir), false);
  assert.equal(browserLogin.commandUsesProfile('msedge.exe', dir), false);
});

test('findProfileBrowserProcesses / terminateProfileBrowsers：清理占用同一配置的残留进程', () => {
  const dir = path.resolve('C:/Users/me/att-login-profile');
  const calls = [];
  const isWin = process.platform === 'win32';
  const spawnSyncImpl = (cmd, args) => {
    calls.push({ cmd, args });
    if (isWin && cmd === 'powershell.exe') {
      return {
        stdout: JSON.stringify([
          { ProcessId: 111, CommandLine: `"C:/Edge/msedge.exe" --user-data-dir="${dir}"` },
          { ProcessId: 222, CommandLine: 'msedge.exe --user-data-dir=C:\\Users\\me\\normal-edge' },
          { ProcessId: 333, CommandLine: `msedge.exe --user-data-dir="${dir}" --type=renderer` },
        ]),
      };
    }
    if (!isWin && cmd === 'ps') {
      return {
        stdout: [
          `111 "C:/Edge/msedge.exe" --user-data-dir="${dir}"`,
          '222 msedge.exe --user-data-dir=/Users/me/normal-edge',
          `333 msedge.exe --user-data-dir="${dir}" --type=renderer`,
        ].join('\n'),
      };
    }
    return { stdout: '' };
  };
  const pids = browserLogin.findProfileBrowserProcesses(dir, { spawnSyncImpl });
  assert.deepEqual(pids, [111, 333]);
  const killed = browserLogin.terminateProfileBrowsers(dir, { spawnSyncImpl });
  assert.deepEqual(killed, [111, 333]);
  if (process.platform === 'win32') {
    const killCalls = calls.filter((c) => /taskkill/.test(c.cmd));
    assert.equal(killCalls.length, 2);
  }
});

test('launchLoginBrowser：启动前清理残留进程并删除旧的 DevToolsActivePort', async () => {
  const dir = path.resolve('C:/Users/me/att-login-profile');
  const calls = [];
  const spawnSyncImpl = (cmd, args) => {
    calls.push({ cmd, args });
    if (process.platform === 'win32' && cmd === 'powershell.exe') {
      return { stdout: JSON.stringify([{ ProcessId: 777, CommandLine: `msedge.exe --user-data-dir="${dir}"` }]) };
    }
    if (process.platform !== 'win32' && cmd === 'ps') {
      return { stdout: `777 msedge.exe --user-data-dir="${dir}"` };
    }
    return { stdout: '' };
  };
  const removed = [];
  const fakeFs = {
    mkdirSync() {},
    rmSync(file) { removed.push(file); },
    existsSync: () => false,
    readFileSync: () => '',
  };
  const dyingSpawn = () => {
    const child = new EventEmitter();
    child.pid = 99;
    child.kill = () => {};
    setImmediate(() => child.emit('exit', 21));
    return child;
  };
  await assert.rejects(
    () =>
      browserLogin.launchLoginBrowser({
        executablePath: 'C:/chrome.exe',
        profileDir: dir,
        waitMs: 60,
        spawnImpl: dyingSpawn,
        spawnSyncImpl,
        fsImpl: fakeFs,
      }),
    (error) => error.code === 'BROWSER_LAUNCH_FAILED' && /已自动结束 1 个/.test(error.message) && error.cleanedPids.length === 1,
  );
  assert.ok(removed.some((f) => String(f).endsWith('DevToolsActivePort')));
  assert.ok(calls.some((c) => /taskkill/.test(c.cmd) || /powershell/.test(c.cmd) || c.cmd === 'ps'));
});

test('waitForLogin：启动器进程退出但 CDP 存活时不误判窗口关闭', async () => {
  // 模拟 Windows 上 Chromium 启动器把任务转交给主进程后自行退出（exited=true），
  // 但 CDP 仍可读到页面（isAlive=true），此时不应立即返回 closed。
  let tick = 0;
  const session = {
    exited: () => true, // 启动器已退出
    async isAlive() {
      return true; // 但浏览器窗口仍存活
    },
    async fetchCookies() {
      tick += 1;
      // 前几次未登录，最后「登录完成」带 csrf_token
      if (tick < 4) return [{ name: 'NOWCODERUID', value: 'u1', domain: '.nowcoder.com' }];
      return [
        { name: 'NOWCODERUID', value: 'u1', domain: '.nowcoder.com' },
        { name: 'csrf_token', value: 'tok', domain: '.nowcoder.com' },
      ];
    },
  };
  const res = await browserLogin.waitForLogin(session, {
    domain: 'nowcoder.com',
    intervalMs: 20,
    verifyEveryMs: 100,
    timeoutMs: 2000,
    sleepFn: (ms) => sleep(ms),
    verify: async (cookie) => (cookie.includes('csrf_token=tok') ? { ok: true } : { ok: false }),
  });
  assert.equal(res.ok, true);
  assert.ok(res.cookie.includes('csrf_token=tok'));
});

test('waitForLogin：CDP 持续不可用且启动器已退出时判定窗口关闭', async () => {
  const session = {
    exited: () => true,
    async isAlive() {
      return false; // CDP 读不到页面
    },
    async fetchCookies() {
      throw new Error('浏览器窗口已关闭');
    },
  };
  const res = await browserLogin.waitForLogin(session, {
    domain: 'nowcoder.com',
    intervalMs: 5,
    timeoutMs: 400,
    sleepFn: (ms) => sleep(ms),
    verify: async () => ({ ok: false }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.closed, true);
});

test('commandUsesProfile：盘符大小写与斜杠风格不一致也能正确匹配', () => {
  // 用户配置目录用大写盘符 C:，进程命令行用小写 c:（实际残留进程就是这么写死的），必须能匹配
  const dirUpper = 'C://Users//12980//AppData//Roaming//Code//User//globalStorage//waityyy.att-vscode//browser-login-profile';
  const cmdLower = '"C://Program Files (x86)//Microsoft//Edge//Application//msedge.exe" --remote-debugging-port=0 --user-data-dir="c://Users//12980//AppData//Roaming//Code//User//globalStorage//waityyy.att-vscode//browser-login-profile" --no-first-run';
  assert.equal(browserLogin.commandUsesProfile(cmdLower, dirUpper), true);

  // 正斜杠风格的命令行（部分浏览器 / 工具输出）也应匹配
  const cmdFwd = 'msedge.exe --user-data-dir=C:/Users/12980/AppData/Roaming/Code/User/globalStorage/waityyy.att-vscode/browser-login-profile --no-first-run';
  assert.equal(browserLogin.commandUsesProfile(cmdFwd, dirUpper), true);

  // 尾部斜杠差异也应匹配
  const cmdTrail = 'msedge.exe --user-data-dir="C://Users//12980//AppData//Roaming//Code//User//globalStorage//waityyy.att-vscode//browser-login-profile//"';
  assert.equal(browserLogin.commandUsesProfile(cmdTrail, dirUpper), true);

  // 其他 profile 不匹配
  const cmdOther = 'msedge.exe --user-data-dir="C://Users//12980//AppData//Roaming//Code//User//globalStorage//waityyy.att-vscode//other-profile"';
  assert.equal(browserLogin.commandUsesProfile(cmdOther, dirUpper), false);
});

test('defaultProfileDirFor：根据浏览器路径推断日常用户配置目录', () => {
  if (process.platform === 'win32') {
    const edge = browserLogin.defaultProfileDirFor('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
    assert.match(edge, /Microsoft[\\/]Edge[\\/]User Data$/);
    const chrome = browserLogin.defaultProfileDirFor('C:/Program Files/Google/Chrome/Application/chrome.exe');
    assert.match(chrome, /Google[\\/]Chrome[\\/]User Data$/);
  }
  assert.equal(browserLogin.defaultProfileDirFor(''), '');
  assert.equal(browserLogin.defaultProfileDirFor('/unknown/browser'), '');
});

test('launchLoginBrowser：preserveExisting 复用日常配置时不杀进程、不删 Singleton 锁', async () => {
  const dir = path.resolve('C:/Users/me/Edge/User Data');
  const calls = [];
  const spawnSyncImpl = (cmd, args) => {
    calls.push({ cmd, args });
    return { stdout: '' };
  };
  const removed = [];
  const fakeFs = {
    mkdirSync() {},
    rmSync(file) { removed.push(file); },
    existsSync: () => false,
    readFileSync: () => '',
  };
  const dyingSpawn = () => {
    const child = new EventEmitter();
    child.pid = 99;
    child.kill = () => {};
    setImmediate(() => child.emit('exit', 21));
    return child;
  };
  await assert.rejects(
    () =>
      browserLogin.launchLoginBrowser({
        executablePath: 'C:/msedge.exe',
        profileDir: dir,
        waitMs: 60,
        preserveExisting: true,
        spawnImpl: dyingSpawn,
        spawnSyncImpl,
        fsImpl: fakeFs,
      }),
    (error) => error.code === 'BROWSER_LAUNCH_FAILED',
  );
  assert.ok(removed.some((f) => String(f).endsWith('DevToolsActivePort')));
  assert.ok(!removed.some((f) => String(f).includes('Singleton')));
  assert.ok(!calls.some((c) => /taskkill|Stop-Process|kill/i.test(c.cmd + ' ' + (c.args || []).join(' '))));
});
