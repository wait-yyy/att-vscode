'use strict';

// 通用 HTTP 请求（支持 POST、表单 / JSON 请求体、Cookie 罐、重定向、gzip/deflate/br）。
// 供 OJ 爬虫与提交适配器使用；不依赖 vscode，可直接在 Node 下测试。

const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_BODY_BYTES = 8 * 1024 * 1024;

// OJ 页面中解析出的表单地址和内嵌页面也必须属于相同来源。
function sameOriginUrl(base, href) {
  let target;
  try {
    target = new URL(href || base, base);
  } catch {
    throw new Error('OJ 页面中的地址无效');
  }
  if (target.origin !== new URL(base).origin || target.username || target.password) {
    throw new Error('OJ 页面中的地址与原站来源不同，已取消请求');
  }
  return target.href;
}

function tooLarge() {
  return Object.assign(new Error('响应过大'), { code: 'REQUEST_TOO_LARGE' });
}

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

function decodeBody(buffer, encoding, maxOutputLength) {
  const enc = String(encoding || '').toLowerCase().trim();
  const options = { maxOutputLength };
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buffer, options);
    if (enc === 'deflate') return zlib.inflateSync(buffer, options);
    if (enc === 'br' && typeof zlib.brotliDecompressSync === 'function') return zlib.brotliDecompressSync(buffer, options);
  } catch (error) {
    if (error.code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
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
  if (options.cookie && redirectCount === 0) Object.assign(jar, parseCookieString(options.cookie));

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
  if (options.referer && !headers.Referer && !headers.referer) headers.Referer = options.referer;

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
            reject(tooLarge());
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          let decoded;
          try {
            decoded = decodeBody(raw, res.headers['content-encoding'], maxBytes);
          } catch (error) {
            return reject(error);
          }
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
    if (new URL(nextUrl).origin !== target.origin) {
      if (nextMethod !== 'GET' && nextMethod !== 'HEAD') throw new Error('拒绝向不同来源重发请求内容');
      delete nextOptions.cookie;
      nextOptions.cookies = {};
      nextOptions.headers = {};
      delete nextOptions.referer;
    }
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

function looksLikeChallenge(status, text) {
  if (status !== 403 && status !== 429 && status !== 503) return false;
  const sample = String(text || '').slice(0, 4000);
  return /just a moment|challenge-platform|cf-challenge|attention required|checking your browser|cf-browser-verification/i.test(sample);
}

// 回退通道只允许未登录的公开读取。含凭据或正文的请求只走内存中的 Node 通道。
function canUseCurl(url, options, jar) {
  const method = String(options.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD'].includes(method) || options.cookie || Object.keys(jar).length ||
      Object.keys(options.cookies || {}).length || options.noCurlFallback ||
      ['body', 'json', 'form'].some((key) => options[key] !== undefined) ||
      Object.keys(options.headers || {}).some((key) => !/^(accept|accept-language|referer|x-requested-with)$/i.test(key))) {
    return false;
  }
  try {
    const target = new URL(url);
    return ['https:', 'http:'].includes(target.protocol) && !target.username && !target.password;
  } catch {
    return false;
  }
}

// 异步执行，避免网络超时期间阻塞整个扩展宿主。正文和元数据都从管道读取，不产生临时文件。
async function curlRequest(url, options = {}, jar = {}) {
  if (!canUseCurl(url, options, jar)) throw new Error('curl 仅支持无凭据的公开读取请求');
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 20000;
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_BODY_BYTES;
  const args = [
    '--disable', '-sS', '--globoff', '--proto', '=http,https', '--proto-redir', '=http,https',
    ...(options.redirect === 'manual' ? [] : ['-L', '--max-redirs', '6']),
    ...(String(options.method || '').toUpperCase() === 'HEAD' ? ['--head'] : []),
    '--compressed', '--max-time', String(Math.ceil(timeoutMs / 1000)),
    '--max-filesize', String(maxBytes), '-A', options.userAgent || DEFAULT_UA,
    '-w', '\\n%{http_code}\\n%{url_effective}\\n%{redirect_url}',
  ];
  const headers = { ...(options.headers || {}) };
  if (options.accept && !headers.Accept) headers.Accept = options.accept;
  if (options.referer && !headers.Referer) headers.Referer = options.referer;
  for (const [key, value] of Object.entries(headers)) {
    if (value != null) args.push('-H', `${key}: ${value}`);
  }
  args.push('--', String(url));
  let stdout;
  try {
    ({ stdout } = await execFileAsync('curl', args, {
      encoding: 'buffer', timeout: timeoutMs + 1000, windowsHide: true, maxBuffer: maxBytes + 16384,
    }));
  } catch (error) {
    if (error.code === 63 || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw tooLarge();
    const message = error.code === 'ENOENT' ? '系统未安装 curl' : 'curl 请求失败';
    throw Object.assign(new Error(message), { code: error.code });
  }
  const locationAt = stdout.lastIndexOf(10);
  const urlAt = stdout.lastIndexOf(10, locationAt - 1);
  const statusAt = stdout.lastIndexOf(10, urlAt - 1);
  if (statusAt < 0) throw new Error('curl 返回格式无效');
  if (statusAt > maxBytes) throw tooLarge();
  return {
    status: Number(stdout.toString('utf8', statusAt + 1, urlAt)),
    headers: {},
    data: String(options.method || '').toUpperCase() === 'HEAD' ? '' : stdout.toString('utf8', 0, statusAt),
    buffer: null,
    url: stdout.toString('utf8', urlAt + 1, locationAt),
    location: stdout.toString('utf8', locationAt + 1),
  };
}

async function smartRequest(url, options = {}) {
  const jar = options.cookies && typeof options.cookies === 'object' ? options.cookies : {};
  if (!canUseCurl(url, options, jar)) return request(url, { ...options, cookies: jar });
  if (options.preferCurl) return curlRequest(url, options, jar);
  let response;
  try {
    response = await request(url, { ...options, cookies: jar });
  } catch (error) {
    if (error.code === 'REQUEST_TOO_LARGE' || Object.keys(jar).length) throw error;
    try {
      return await curlRequest(url, options, jar);
    } catch (curlError) {
      throw curlError.code === 'REQUEST_TOO_LARGE' ? curlError : error;
    }
  }
  if (!Object.keys(jar).length && looksLikeChallenge(response.status, response.data)) {
    try {
      return await curlRequest(url, options, jar);
    } catch {
      return response;
    }
  }
  return response;
}

module.exports = {
  sameOriginUrl,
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
