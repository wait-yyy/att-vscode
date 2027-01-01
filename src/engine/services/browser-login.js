'use strict';

// 浏览器登录「通解」：用本机 Edge / Chrome / Chromium 打开独立登录窗口（专用配置目录），
// 由用户手动完成密码 / 验证码 / 扫码 / SSO 登录；再通过 Chrome DevTools Protocol 读取该窗口的
// 全部 Cookie（包括 HttpOnly 的会话 Cookie），交给各 OJ 的校验函数确认后保存。
// 纯 Node，不依赖 vscode；仅使用本机已安装的浏览器，不破解验证码、不绕过站点验证。

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const WebSocket = require('ws');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 让任意 Promise 在限定时间内返回；超时或失败时返回 fallback（可为值或函数），绝不悬挂。
 * 用于保证网络校验、CDP 调用、页面检查都不会把登录流程卡死。
 */
function withTimeout(promise, ms, fallback) {
  const limit = Number(ms) > 0 ? Number(ms) : 1000;
  const pick = () => (typeof fallback === 'function' ? fallback() : fallback);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(pick()), limit);
    Promise.resolve(promise).then(finish, () => finish(pick()));
  });
}

// ===== 浏览器定位 =====

/** 各平台常见 Chromium 内核浏览器安装路径（按优先级）。 */
function browserCandidates(platform = process.platform, env = process.env) {
  const list = [];
  if (platform === 'win32') {
    const roots = [env['PROGRAMFILES(X86)'], env.PROGRAMFILES, env.LOCALAPPDATA].filter(Boolean);
    for (const root of roots) {
      list.push(path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
      list.push(path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
      list.push(path.join(root, 'Chromium', 'Application', 'chrome.exe'));
    }
  } else if (platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    list.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    list.push('/Applications/Chromium.app/Contents/MacOS/Chromium');
    list.push('/Applications/Brave Browser.app/Contents/MacOS/Brave Browser');
  } else {
    list.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/snap/bin/chromium',
    );
  }
  return [...new Set(list)];
}

/** 找到可用的浏览器可执行文件；可以用设置 att.login.browserPath 覆盖。 */
function findBrowserExecutable(options = {}) {
  const fsImpl = options.fsImpl || fs;
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const exists = (file) => {
    try {
      return !!file && fsImpl.existsSync(file);
    } catch (_) {
      return false;
    }
  };
  const custom = String(options.browserPath || '').trim();
  if (custom && exists(custom)) return custom;
  for (const candidate of browserCandidates(platform, env)) {
    if (exists(candidate)) return candidate;
  }
  return '';
}

// ===== Cookie 处理 =====

/** 解析 `<profile>/DevToolsActivePort`：第一行端口，第二行浏览器 WebSocket 路径。 */
function parseDevToolsActivePort(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const port = Number(lines[0]);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { port, wsPath: lines[1] || '' };
}

function normalizeDomain(value) {
  return String(value || '')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
}

/** Cookie 的 domain 是否适用于目标域名（含子域 / 父域双向匹配）。 */
function domainMatches(cookieDomain, targetDomain) {
  const d = normalizeDomain(cookieDomain);
  const t = normalizeDomain(targetDomain);
  if (!d || !t) return false;
  return d === t || d.endsWith('.' + t) || t.endsWith('.' + d);
}

/**
 * 从 CDP 返回的 Cookie 列表中筛出目标域名可用的项（去掉过期 / 空值，同名取更具体的一个）。
 * @returns {{ name: string, value: string }[]}
 */
function cookiesForDomain(cookies, domain, nowMs = Date.now()) {
  const list = Array.isArray(cookies) ? cookies : [];
  const byName = new Map();
  for (const cookie of list) {
    if (!cookie || !cookie.name) continue;
    const expires = Number(cookie.expires);
    if (Number.isFinite(expires) && expires > 0 && expires * 1000 <= nowMs) continue;
    if (!domainMatches(cookie.domain, domain)) continue;
    const value = cookie.value == null ? '' : String(cookie.value);
    if (!value) continue;
    const score = normalizeDomain(cookie.domain).length * 1000 + String(cookie.path || '/').length;
    const prev = byName.get(cookie.name);
    if (!prev || score >= prev.score) byName.set(cookie.name, { name: cookie.name, value, score });
  }
  return [...byName.values()].map(({ name, value }) => ({ name, value }));
}

/** 生成 `Cookie` 请求头值（`name=value; name2=value2`）。 */
function formatCookieHeader(cookies, domain, nowMs = Date.now()) {
  return cookiesForDomain(cookies, domain, nowMs)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');
}

// ===== CDP 连接 =====

class CdpConnection {
  constructor(wsUrl, options = {}) {
    this.wsUrl = wsUrl;
    this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(this.wsUrl, { perMessageDeflate: false, handshakeTimeout: this.timeoutMs });
      } catch (error) {
        reject(error);
        return;
      }
      this.ws = ws;
      const timer = setTimeout(() => {
        try {
          ws.terminate();
        } catch (_) {}
        reject(new Error('连接浏览器调试端口超时'));
      }, this.timeoutMs);
      ws.once('open', () => {
        clearTimeout(timer);
        resolve(this);
      });
      ws.once('error', (error) => {
        clearTimeout(timer);
        reject(new Error('无法连接浏览器调试端口：' + (error && error.message ? error.message : error)));
      });
      ws.on('message', (raw) => {
        let message;
        try {
          message = JSON.parse(String(raw));
        } catch (_) {
          return;
        }
        if (!message || !message.id || !this.pending.has(message.id)) return;
        const entry = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error.message || JSON.stringify(message.error)));
        else entry.resolve(message.result);
      });
      ws.on('close', () => {
        this.closed = true;
        for (const entry of this.pending.values()) entry.reject(new Error('浏览器已关闭'));
        this.pending.clear();
      });
    });
  }

  send(method, params = {}) {
    if (this.closed || !this.ws) return Promise.reject(new Error('浏览器已关闭'));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('浏览器调试请求超时：' + method));
      }, this.timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params }), (error) => {
          if (!error) return;
          const entry = this.pending.get(id);
          if (!entry) return;
          this.pending.delete(id);
          entry.reject(error);
        });
      } catch (error) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  close() {
    this.closed = true;
    for (const entry of this.pending.values()) entry.reject(new Error('浏览器已关闭'));
    this.pending.clear();
    if (this.ws) {
      try {
        this.ws.close();
      } catch (_) {}
      try {
        this.ws.terminate();
      } catch (_) {}
    }
  }
}

// ===== 启动 / 关闭登录浏览器 =====

/** 命令行是否指向同一个 user-data-dir（忽略引号与斜杠差异）。 */
function commandUsesProfile(command, profileDir) {
  const m = /--user-data-dir\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))/i.exec(String(command || ''));
  if (!m) return false;
  const dir = String(m[1] || m[2] || m[3] || '');
  if (!dir) return false;
  const norm = (value) => {
    let s = String(value || '').replace(/\\/g, '/');
    // Windows 盘符统一小写（path.resolve 在 win 上会把 / 变回 \，需在替换前先归一化盘符）
    if (/^[A-Za-z]:\//.test(s)) s = s[0].toLowerCase() + s.slice(1);
    let resolved;
    try {
      resolved = path.resolve(s);
    } catch (_) {
      resolved = s;
    }
    // 统一分隔符为 /，并去掉末尾分隔符，便于跨大小写、跨斜杠比较
    return String(resolved).replace(/\\/g, '/').replace(/\/+$/, '');
  };
  try {
    return norm(dir) === norm(profileDir);
  } catch (_) {
    return false;
  }
}

/**
 * 找出仍在使用同一登录配置目录的浏览器进程。
 * Windows 上 Chromium 系浏览器的启动器会把 URL 转交给已有实例后立刻退出，
 * 若旧实例没被彻底结束，后续每次启动都会「立即退出」，必须按命令行精确清理。
 */
function findProfileBrowserProcesses(profileDir, options = {}) {
  const spawnSyncImpl = options.spawnSyncImpl || spawnSync;
  const target = String(profileDir || '');
  if (!target) return [];
  try {
    if (process.platform === 'win32') {
      const ps = spawnSyncImpl(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(msedge|chrome|chromium|brave)\\.exe$' -and $_.CommandLine } | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
        ],
        { encoding: 'utf8', timeout: 10000, windowsHide: true },
      );
      let rows = [];
      try {
        rows = JSON.parse(String((ps && ps.stdout) || ''));
      } catch (_) {
        rows = [];
      }
      if (!Array.isArray(rows)) rows = rows ? [rows] : [];
      return rows
        .filter((row) => row && commandUsesProfile(row.CommandLine, target))
        .map((row) => Number(row.ProcessId))
        .filter((pid) => Number.isInteger(pid) && pid > 0);
    }
    const ps = spawnSyncImpl('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 10000 });
    return String((ps && ps.stdout) || '')
      .split(/\r?\n/)
      .map((line) => {
        const m = /^\s*(\d+)\s+(.*)$/.exec(line);
        return m ? { pid: Number(m[1]), command: m[2] } : null;
      })
      .filter((row) => row && commandUsesProfile(row.command, target))
      .map((row) => row.pid);
  } catch (_) {
    return [];
  }
}

/** 结束占用同一登录配置目录的残留浏览器进程树，并同步等待结束。返回被结束的 PID 列表。 */
function terminateProfileBrowsers(profileDir, options = {}) {
  const spawnSyncImpl = options.spawnSyncImpl || spawnSync;
  const pids = findProfileBrowserProcesses(profileDir, options);
  for (const pid of pids) {
    try {
      if (process.platform === 'win32') {
        spawnSyncImpl('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 8000, windowsHide: true });
      } else {
        process.kill(pid, 'SIGKILL');
      }
    } catch (_) {}
  }
  return pids;
}

/** 根据浏览器可执行文件路径推断其日常用户配置目录（Windows/macOS/Linux）。 */
function existingProfileDirFor(executablePath) {
  const dir = defaultProfileDirFor(executablePath);
  return dir && fs.existsSync(dir) ? dir : null;
}

function defaultProfileDirFor(executablePath) {
  const exe = String(executablePath || '').toLowerCase();
  if (!exe) return '';
  const home = process.env.LOCALAPPDATA || process.env.USERPROFILE || process.env.HOME || '';
  if (!home) return '';
  if (process.platform === 'win32') {
    if (/msedge\.exe/i.test(exe)) return path.join(home, 'Microsoft', 'Edge', 'User Data');
    if (/chrome\.exe/i.test(exe)) return path.join(home, 'Google', 'Chrome', 'User Data');
    if (/chromium\.exe/i.test(exe)) return path.join(home, 'Chromium', 'User Data');
  } else if (process.platform === 'darwin') {
    const app = path.join(process.env.HOME || '', 'Library', 'Application Support');
    if (/microsoft edge/i.test(exe)) return path.join(app, 'Microsoft Edge');
    if (/google chrome/i.test(exe)) return path.join(app, 'Google', 'Chrome');
    if (/chromium/i.test(exe)) return path.join(app, 'Chromium');
  } else {
    const cfg = process.env.XDG_CONFIG_HOME || path.join(process.env.HOME || '', '.config');
    if (/chrome/i.test(exe)) return path.join(cfg, 'google-chrome');
    if (/chromium/i.test(exe)) return path.join(cfg, 'chromium');
    if (/microsoft-edge|msedge/i.test(exe)) return path.join(cfg, 'microsoft-edge');
  }
  return '';
}

/**
 * 启动带远程调试端口的浏览器窗口。
 * @param {object} options { executablePath?, profileDir, url, waitMs?, headless?, spawnImpl?, fsImpl?, extraArgs?, preserveExisting? }
 *   preserveExisting=true 用于复用日常浏览器配置：不结束已有进程、不删除锁文件（占用检测由调用方负责）。
 */
async function launchLoginBrowser(options = {}) {
  const executablePath = options.executablePath || findBrowserExecutable(options);
  if (!executablePath) {
    const error = new Error('未找到可用的 Edge / Chrome / Chromium 浏览器，可在设置 att.login.browserPath 中手动填写浏览器路径');
    error.code = 'BROWSER_NOT_FOUND';
    throw error;
  }
  const profileDir = options.profileDir;
  if (!profileDir) throw new Error('缺少浏览器登录配置目录');
  const fsImpl = options.fsImpl || fs;
  const spawnImpl = options.spawnImpl || spawn;
  const spawnSyncImpl = options.spawnSyncImpl || spawnSync;
  const preserveExisting = !!options.preserveExisting;
  // 专用登录配置：先结束占用同一配置的残留浏览器进程，否则 Windows 上新进程会把 URL 转交给旧实例后立即退出
  const cleanedPids = preserveExisting ? [] : terminateProfileBrowsers(profileDir, { spawnSyncImpl });
  fsImpl.mkdirSync(profileDir, { recursive: true });
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  // 复用日常配置时只清掉陈旧的调试端口文件（避免读到旧端口），不碰 Singleton* 锁、不杀进程
  try {
    fsImpl.rmSync(portFile, { force: true });
  } catch (_) {}
  if (!preserveExisting) {
    for (const name of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      try {
        fsImpl.rmSync(path.join(profileDir, name), { force: true });
      } catch (_) {}
    }
  }

  const args = [
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate,msEdgeFirstRunExperience',
    '--disable-sync',
    '--window-size=1100,820',
    ...(Array.isArray(options.extraArgs) ? options.extraArgs : []),
  ];
  if (options.headless) args.unshift('--headless=new');
  if (options.url) args.push(options.url);

  const child = spawnImpl(executablePath, args, {
    stdio: 'ignore',
    detached: false,
    windowsHide: !!options.headless,
  });
  let exited = false;
  let exitCode = null;
  child.once('exit', (code) => {
    exited = true;
    exitCode = code;
  });
  child.once('error', () => {
    exited = true;
  });

  const waitMs = Number(options.waitMs) > 0 ? Number(options.waitMs) : 20000;
  const started = Date.now();
  let portInfo = null;
  let exitedAt = 0;
  while (Date.now() - started < waitMs) {
    try {
      if (fsImpl.existsSync(portFile)) {
        portInfo = parseDevToolsActivePort(fsImpl.readFileSync(portFile, 'utf8'));
        if (portInfo) break;
      }
    } catch (_) {}
    if (exited) {
      // 启动器可能先退出、浏览器进程稍后才写 DevToolsActivePort，给一小段宽限避免误判
      if (!exitedAt) exitedAt = Date.now();
      if (Date.now() - exitedAt >= 700) break;
    }
    await sleep(120);
  }
  if (!portInfo) {
    try {
      child.kill();
    } catch (_) {}
    const error = new Error(
      exited
        ? cleanedPids.length
          ? `浏览器启动后立即退出：已自动结束 ${cleanedPids.length} 个占用同一登录配置的残留进程，请重试或改用粘贴 Cookie`
          : '浏览器启动后立即退出（已有使用同一登录配置的浏览器窗口未关闭，请关闭后重试或改用粘贴 Cookie）'
        : '等待浏览器调试端口超时，请重试或改用粘贴 Cookie',
    );
    error.code = 'BROWSER_LAUNCH_FAILED';
    error.cleanedPids = cleanedPids;
    throw error;
  }

  const wsUrl = `ws://127.0.0.1:${portInfo.port}${portInfo.wsPath || ''}`;
  const cdp = new CdpConnection(wsUrl, { timeoutMs: 8000 });
  let killed = false;
  try {
    await cdp.connect();
  } catch (error) {
    try {
      child.kill();
    } catch (_) {}
    if (!preserveExisting) terminateProfileBrowsers(profileDir, { spawnSyncImpl });
    throw error;
  }

  return {
    executablePath,
    profileDir,
    port: portInfo.port,
    pid: child.pid,
    child,
    cdp,
    // 启动器进程是否已退出。注意：Windows 上 Chromium 启动器常把任务转交给主进程后自行退出，
    // 此时浏览器窗口仍然打开，不能据此判定「窗口已关闭」——请改用 isAlive()。
    exited: () => exited,
    exitCode: () => exitCode,
    /**
     * 浏览器窗口是否真正存活：通过 CDP 是否能读到页面列表来判断。
     * 启动器进程退出（exited）不影响此判定，只有 CDP 连接断开 / 读不到页面才算关闭。
     */
    async isAlive() {
      try {
        const pages = await this.listPageUrls();
        return Array.isArray(pages) && pages.length > 0;
      } catch (_) {
        return false;
      }
    },
    async fetchCookies() {
      const result = await cdp.send('Storage.getCookies', {});
      return result && Array.isArray(result.cookies) ? result.cookies : [];
    },
    async listPageUrls() {
      try {
        const result = await cdp.send('Target.getTargets', {});
        const infos = result && Array.isArray(result.targetInfos) ? result.targetInfos : [];
        return infos.filter((info) => info && info.type === 'page').map((info) => ({ url: String(info.url || ''), title: String(info.title || '') }));
      } catch (_) {
        return [];
      }
    },
    /**
     * 在浏览器里打开一个新标签页访问指定 URL，并等待其加载完成。
     * 用于登录成功后导航到目标域，触发该域下发 HttpOnly 会话 Cookie。
     * 返回新标签页的 targetId，失败返回 ''。
     */
    async navigateTo(url, waitMs = 5000) {
      try {
        const created = await cdp.send('Target.createTarget', { url });
        const targetId = created && created.targetId;
        if (targetId) await sleep(waitMs);
        return targetId || '';
      } catch (_) {
        return '';
      }
    },
    async close() {
      try {
        cdp.close();
      } catch (_) {}
      if (killed) return;
      killed = true;
      if (preserveExisting) {
        // 复用日常浏览器：绝不结束整个进程树（会杀掉用户所有标签页），只断开 CDP 连接
        return;
      }
      try {
        if (!exited) child.kill();
      } catch (_) {}
      // 同步结束整个进程树，避免残留进程占用 profile 导致下次登录秒退
      terminateProfileBrowsers(profileDir, { spawnSyncImpl });
    },
  };
}

// ===== 等待登录完成 =====

/**
 * 轮询浏览器 Cookie，并用 verify(cookie) 判断是否已登录。
 * @param {object} session launchLoginBrowser 返回的会话
 * @param {object} options { domain, verify, timeoutMs?, intervalMs?, verifyEveryMs?, verifyTimeoutMs?, urlCheckTimeoutMs?, isCancelled?, urlCheck?, onTick?, sleepFn? }
 * @returns {Promise<{ ok: boolean, cookie?: string, verify?: object, cancelled?: boolean, closed?: boolean, timeout?: boolean, message?: string }>}
 *   无论 verify / urlCheck 是否卡住，都会在 timeoutMs + verifyTimeoutMs 内返回。
 */
async function waitForLogin(session, options = {}) {
  const domain = options.domain;
  const verify = typeof options.verify === 'function' ? options.verify : async () => ({ ok: null });
  const intervalMs = Number(options.intervalMs) > 0 ? Number(options.intervalMs) : 1200;
  const verifyEveryMs = Number(options.verifyEveryMs) > 0 ? Number(options.verifyEveryMs) : 2500;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 300000;
  const verifyTimeoutMs = Number(options.verifyTimeoutMs) > 0 ? Number(options.verifyTimeoutMs) : 15000;
  const urlCheckTimeoutMs = Number(options.urlCheckTimeoutMs) > 0 ? Number(options.urlCheckTimeoutMs) : 5000;
  const isCancelled = typeof options.isCancelled === 'function' ? options.isCancelled : () => false;
  const onTick = typeof options.onTick === 'function' ? options.onTick : () => {};
  const wait = typeof options.sleepFn === 'function' ? options.sleepFn : sleep;
  const started = Date.now();
  let lastCookie = '';
  let firstCookie = '';
  let lastVerifyAt = 0;
  let lastVerify = null;
  let aliveFailures = 0;

  // 判定窗口是否还开着：优先用 CDP 存活探测（启动器进程退出不代表窗口关闭）。
  const windowClosed = async () => {
    if (typeof session.isAlive === 'function') {
      try {
        const alive = await withTimeout(Promise.resolve().then(() => session.isAlive()), 4000, false);
        if (alive === true) return false;
      } catch (_) {
        // 落到下面的进程状态判断
      }
    }
    // 兜底：CDP 不可用且启动器也已退出，视为窗口关闭
    return !!(session.exited && session.exited());
  };

  while (Date.now() - started < timeoutMs) {
    if (isCancelled()) return { ok: false, cancelled: true, message: '已取消登录' };
    if (await windowClosed()) {
      aliveFailures += 1;
      // 给浏览器一个短暂的宽限（可能只是 CDP 短暂不可用），连续多次仍不可用才判定关闭
      if (aliveFailures >= 3) return { ok: false, closed: true, message: '浏览器窗口已关闭，未检测到登录完成' };
      await wait(intervalMs);
      continue;
    }
    aliveFailures = 0;

    let cookies = [];
    try {
      const fetched = await withTimeout(Promise.resolve().then(() => session.fetchCookies()), 9000, null);
      if (!Array.isArray(fetched)) throw new Error('读取浏览器 Cookie 超时');
      cookies = fetched;
    } catch (error) {
      if (await windowClosed()) {
        aliveFailures += 1;
        if (aliveFailures >= 3) return { ok: false, closed: true, message: '浏览器窗口已关闭，未检测到登录完成' };
      }
      try {
        onTick({ phase: 'waiting', message: '等待浏览器就绪…', elapsedMs: Date.now() - started });
      } catch (_) {}
      await wait(intervalMs);
      continue;
    }
    const cookie = formatCookieHeader(cookies, domain);
    if (cookie && !firstCookie) firstCookie = cookie;
    const now = Date.now();
    const changed = !!cookie && cookie !== lastCookie;

    if (cookie && (changed || now - lastVerifyAt >= verifyEveryMs) && now - lastVerifyAt >= 500) {
      lastCookie = cookie;
      lastVerifyAt = now;
      try {
        lastVerify = await withTimeout(Promise.resolve().then(() => verify(cookie)), verifyTimeoutMs, {
          ok: null,
          timeout: true,
          message: `校验登录状态超时（${Math.max(1, Math.round(verifyTimeoutMs / 1000))} 秒无响应）`,
        });
      } catch (error) {
        lastVerify = { ok: null, message: error && error.message ? error.message : String(error) };
      }
      if (lastVerify && lastVerify.ok === true) return { ok: true, cookie, verify: lastVerify };
      // 校验被风控拦截 / 超时无法判定（ok === null）时：页面已离开登录页且 Cookie 相比初始已变化，也认为登录完成
      if (lastVerify && lastVerify.ok === null && cookie !== firstCookie && typeof options.urlCheck === 'function') {
        let done = false;
        try {
          done = await withTimeout(Promise.resolve().then(() => options.urlCheck(session)), urlCheckTimeoutMs, false);
        } catch (_) {
          done = false;
        }
        if (done) return { ok: true, cookie, verify: Object.assign({}, lastVerify, { ok: true, inferred: true }) };
      }
    }
    try {
      onTick({ phase: 'waiting', cookie, verify: lastVerify, elapsedMs: now - started, timeoutMs });
    } catch (_) {}
    await wait(intervalMs);
  }
  return {
    ok: false,
    timeout: true,
    cookie: lastCookie,
    verify: lastVerify,
    message: `等待登录超时（已超过 ${Math.max(1, Math.round(timeoutMs / 1000))} 秒）`,
  };
}

module.exports = {
  withTimeout,
  browserCandidates,
  findBrowserExecutable,
  defaultProfileDirFor,
  existingProfileDirFor,
  commandUsesProfile,
  findProfileBrowserProcesses,
  terminateProfileBrowsers,
  parseDevToolsActivePort,
  normalizeDomain,
  domainMatches,
  cookiesForDomain,
  formatCookieHeader,
  CdpConnection,
  launchLoginBrowser,
  waitForLogin,
};
