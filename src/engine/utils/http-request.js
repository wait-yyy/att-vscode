'use strict';

// 通用 HTTP 请求（支持 POST、表单 / JSON 请求体、Cookie 罐、重定向、gzip/deflate/br）。
// 供 OJ 爬虫与提交适配器使用；不依赖 vscode，可直接在 Node 下测试。

const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_BODY_BYTES = 8 * 1024 * 1024;

/** 解析 "a=1; b=2" 形式的 Cookie 字符串为对象。 */
function parseCookieString(text) {
  const jar = {};
  for (const part of String(text || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (name) jar[name] = value;
  }
  return jar;
}

function formatCookieJar(jar) {
  return Object.entries(jar || {})
    .filter(([k]) => k)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function absorbSetCookie(jar, setCookieHeaders) {
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : setCookieHeaders ? [setCookieHeaders] : [];
  for (const raw of list) {
    const first = String(raw).split(';')[0];
    const idx = first.indexOf('=');
    if (idx <= 0) continue;
    const name = first.slice(0, idx).trim();
    const value = first.slice(idx + 1).trim();
    if (!name) continue;
    if (value === '' || /max-age=0|expires=thu, 01 jan 1970/i.test(String(raw))) delete jar[name];
    else jar[name] = value;
  }
  return jar;
}

function encodeForm(data) {
  if (data == null) return '';
  if (typeof data === 'string' || Buffer.isBuffer(data)) return data;
  const params = data instanceof URLSearchParams ? data : new URLSearchParams();
  if (!(data instanceof URLSearchParams)) {
    for (const [k, v] of Object.entries(data)) {
      if (v === undefined || v === null) continue;
      params.append(k, String(v));
    }
  }
  return params.toString();
}

function decodeBody(buffer, encoding) {
  const enc = String(encoding || '').toLowerCase().trim();
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buffer);
    if (enc === 'deflate') return zlib.inflateSync(buffer);
    if (enc === 'br' && typeof zlib.brotliDecompressSync === 'function') return zlib.brotliDecompressSync(buffer);
  } catch (_) {
    // 解压失败时退回原始字节
  }
  return buffer;
}

function looksLikeText(headers) {
  const type = String((headers && headers['content-type']) || '');
  return !/image\/|audio\/|video\/|application\/octet-stream|application\/pdf|font\//i.test(type);
}

/**
 * 发起 HTTP 请求。
 * @param {string} url
 * @param {object} [options]
 * @param {string} [options.method='GET']
 * @param {object} [options.headers]
 * @param {string|object|URLSearchParams} [options.form] 以 application/x-www-form-urlencoded 发送
 * @param {object} [options.json] 以 application/json 发送
 * @param {string|Buffer} [options.body] 原始请求体
 * @param {object} [options.cookies] Cookie 罐（会被就地更新）
 * @param {string} [options.cookie] 额外 Cookie 字符串（如从浏览器复制）
 * @param {'follow'|'manual'} [options.redirect='follow']
 * @param {number} [options.timeoutMs=20000]
 * @param {number} [options.maxBytes]
 * @param {string} [options.userAgent]
 * @returns {Promise<{status:number, headers:object, data:string, buffer:Buffer|null, url:string, location:string}>}
 */
async function request(url, options = {}, redirectCount = 0) {
  const method = String(options.method || 'GET').toUpperCase();
  const jar = options.cookies && typeof options.cookies === 'object' ? options.cookies : {};
  if (options.cookie) Object.assign(jar, parseCookieString(options.cookie));

  let target;
  try {
    target = new URL(url);
  } catch (error) {
    throw new Error('无效的 URL: ' + url);
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('仅支持 http/https: ' + url);
  }

  const headers = {
    'User-Agent': options.userAgent || DEFAULT_UA,
    Accept: options.accept || 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    ...(options.headers || {}),
  };

  let bodyBuffer = null;
  if (options.json !== undefined) {
    bodyBuffer = Buffer.from(JSON.stringify(options.json), 'utf8');
    if (!headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
  } else if (options.form !== undefined) {
    bodyBuffer = Buffer.from(encodeForm(options.form), 'utf8');
    if (!headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    }
  } else if (options.body !== undefined) {
    bodyBuffer = Buffer.isBuffer(options.body) ? options.body : Buffer.from(String(options.body), 'utf8');
  }
  if (bodyBuffer) headers['Content-Length'] = String(bodyBuffer.length);
  const cookieHeader = formatCookieJar(jar);
  if (cookieHeader && !headers.Cookie && !headers.cookie) headers.Cookie = cookieHeader;

  const mod = target.protocol === 'https:' ? https : http;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 20000;
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_BODY_BYTES;

  const response = await new Promise((resolve, reject) => {
    const req = mod.request(
      target,
      { method, headers, timeout: timeoutMs },
      (res) => {
        absorbSetCookie(jar, res.headers['set-cookie']);
        const chunks = [];
        let bytes = 0;
        res.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > maxBytes) {
            res.destroy();
            req.destroy();
            reject(new Error('响应过大'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          const decoded = decodeBody(raw, res.headers['content-encoding']);
          const text = looksLikeText(res.headers) ? decoded.toString('utf8') : '';
          resolve({
            status: res.statusCode,
            headers: res.headers,
            data: text,
            buffer: looksLikeText(res.headers) ? null : decoded,
            location: res.headers.location || '',
          });
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('请求超时'));
    });
    if (bodyBuffer && bodyBuffer.length) req.write(bodyBuffer);
    req.end();
  });

  const canFollow = options.redirect !== 'manual';
  const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && response.location;
  if (canFollow && isRedirect) {
    if (redirectCount >= 6) throw new Error('重定向次数过多');
    const nextUrl = new URL(response.location, target).toString();
    const nextMethod = response.status === 307 || response.status === 308 ? method : 'GET';
    const nextOptions = { ...options, method: nextMethod, cookies: jar };
    if (nextMethod === 'GET') {
      delete nextOptions.form;
      delete nextOptions.json;
      delete nextOptions.body;
    }
    return request(nextUrl, nextOptions, redirectCount + 1);
  }

  return { ...response, url: target.toString() };
}

async function requestJson(url, options = {}) {
  const res = await request(url, { ...options, accept: 'application/json, text/plain, */*' });
  let json = null;
  try {
    json = JSON.parse(res.data);
  } catch (_) {
    json = null;
  }
  return { ...res, json };
}

const os = require('node:os');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

function looksLikeChallenge(status, text) {
  if (status !== 403 && status !== 429 && status !== 503) return false;
  const sample = String(text || '').slice(0, 4000);
  return /just a moment|challenge-platform|cf-challenge|attention required|checking your browser|cf-browser-verification/i.test(sample);
}

/**
 * 用系统 curl 发起请求（Cloudflare 对 Node TLS 指纹不友好时的回退通道）。
 */
function curlRequest(url, options = {}, jar = {}) {
  const tmpBase = pathJoinTemp('attreq-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2));
  const bodyFile = tmpBase + '.body';
  const headerFile = tmpBase + '.hdr';
  const postFile = tmpBase + '.post';
  try {
    const method = String(options.method || 'GET').toUpperCase();
    const userAgent = options.userAgent || DEFAULT_UA;
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 20000;
    const args = [
      '-sS',
      '-L',
      '--compressed',
      '--max-time',
      String(Math.max(5, Math.ceil(timeoutMs / 1000))),
      '-A',
      userAgent,
      '-D',
      headerFile,
      '-o',
      bodyFile,
      '-w',
      '%{http_code}\n%{url_effective}',
    ];
    const headers = { ...(options.headers || {}) };
    if (options.accept && !headers.Accept) headers.Accept = options.accept;
    if (options.referer && !headers.Referer) headers.Referer = options.referer;
    const cookieStr = options.cookie ? String(options.cookie) : formatCookieJar(jar);
    if (cookieStr && !headers.Cookie) headers.Cookie = cookieStr;
    if (options.json !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    if (options.form !== undefined && !options.multipart && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    }
    for (const [k, v] of Object.entries(headers)) {
      if (v === undefined || v === null) continue;
      args.push('-H', `${k}: ${v}`);
    }
    if (options.json !== undefined) {
      args.push('--data-raw', JSON.stringify(options.json));
    } else if (options.form !== undefined) {
      const entries = options.form instanceof URLSearchParams ? [...options.form.entries()] : Object.entries(options.form || {});
      for (const [k, v] of entries) {
        if (v === undefined || v === null) continue;
        if (options.multipart) args.push('-F', `${k}=${String(v)}`);
        else args.push('--data-urlencode', `${k}=${String(v)}`);
      }
    } else if (options.body !== undefined) {
      fs.writeFileSync(postFile, Buffer.isBuffer(options.body) ? options.body : Buffer.from(String(options.body), 'utf8'));
      args.push('--data-binary', '@' + postFile);
    }
    if (method !== 'GET' && options.json === undefined && options.form === undefined && options.body === undefined) {
      args.push('-X', method);
    } else if (method !== 'GET' && method !== 'POST') {
      args.push('-X', method);
    }
    args.push(url);

    const res = spawnSync('curl', args, { encoding: 'utf8', timeout: timeoutMs + 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    if (res.error) {
      const error = new Error(res.error.code === 'ENOENT' ? '系统未安装 curl，且 Node 直连被目标站点拦截' : 'curl 请求失败: ' + res.error.message);
      error.code = res.error.code;
      throw error;
    }
    const out = String(res.stdout || '').trim().split(/\r?\n/);
    const status = Number(out[out.length - 2]) || 0;
    const finalUrl = out[out.length - 1] || url;
    let rawHeaders = '';
    try {
      rawHeaders = fs.readFileSync(headerFile, 'utf8');
    } catch (_) {}
    // 解析每个响应块（重定向会有多个）中的 set-cookie
    for (const line of rawHeaders.split(/\r?\n/)) {
      const m = /^set-cookie:\s*(.+)$/i.exec(line.trim());
      if (m) absorbSetCookie(jar, m[1]);
    }
    const body = fs.existsSync(bodyFile) ? fs.readFileSync(bodyFile) : Buffer.alloc(0);
    const data = body.toString('utf8');
    return {
      status,
      headers: {},
      data,
      buffer: null,
      url: finalUrl,
      location: '',
    };
  } finally {
    for (const file of [bodyFile, headerFile, postFile]) {
      try {
        fs.rmSync(file, { force: true });
      } catch (_) {}
    }
  }
}

function pathJoinTemp(name) {
  return pathJoin(os.tmpdir(), name);
}

function pathJoin(dir, name) {
  return dir.replace(/[\\/]+$/, '') + (process.platform === 'win32' ? '\\' : '/') + name;
}

/**
 * 优先 Node 直连；遇到 Cloudflare 挑战或网络错误时自动用系统 curl 重试。
 */
async function smartRequest(url, options = {}) {
  const jar = options.cookies && typeof options.cookies === 'object' ? options.cookies : {};
  if (options.preferCurl) return curlRequest(url, options, jar);
  try {
    const res = await request(url, { ...options, cookies: jar });
    if (looksLikeChallenge(res.status, res.data)) {
      try {
        return curlRequest(url, options, jar);
      } catch (_) {
        return res;
      }
    }
    return res;
  } catch (error) {
    if (options.noCurlFallback) throw error;
    try {
      return curlRequest(url, options, jar);
    } catch (curlError) {
      throw error;
    }
  }
}

module.exports = {
  DEFAULT_UA,
  parseCookieString,
  formatCookieJar,
  absorbSetCookie,
  request,
  requestJson,
  curlRequest,
  smartRequest,
  looksLikeChallenge,
};
