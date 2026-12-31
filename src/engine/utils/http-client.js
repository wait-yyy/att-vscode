'use strict';

const dns = require('node:dns');
const { request } = require('./http-request');
const net = require('node:net');

// 文本响应大小上限：避免恶意/异常超大响应占满内存
const MAX_TEXT_RESPONSE_BYTES = 32 * 1024 * 1024;

function parseHttpUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    throw new Error('无效的 URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 HTTP/HTTPS 请求');
  }
  return parsed;
}

function isPrivateIpAddress(rawAddress) {
  const address = String(rawAddress || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    return false;
  }
  if (net.isIPv6(address)) {
    if (address === '::' || address === '::1') return true;
    const firstGroup = address.split(':')[0];
    if (/^f[cd][0-9a-f]{2}$/.test(firstGroup)) return true; // fc00::/7 唯一本地地址
    if (/^fe[89ab][0-9a-f]$/.test(firstGroup)) return true; // fe80::/10 链路本地地址
    if (address.startsWith('64:ff9b:')) return true; // NAT64 映射
    if (address.startsWith('::ffff:')) {
      const mapped = address.slice(7);
      if (net.isIPv4(mapped)) return isPrivateIpAddress(mapped);
      return true;
    }
    return false;
  }
  return true;
}

// 阻止从公网抓取内容时被引导访问本机/内网地址（SSRF 防护，含 DNS 解析结果检查）
async function assertPublicHttpUrl(rawUrl) {
  const target = parseHttpUrl(rawUrl);
  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.localdomain') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa')
  ) {
    throw new Error('不允许访问本机或内网地址');
  }
  if (net.isIP(hostname)) {
    if (isPrivateIpAddress(hostname)) throw new Error('不允许访问本机或内网地址');
    return target;
  }
  let records;
  try {
    records = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('无法解析目标域名');
  }
  if (!records.length || records.some((record) => isPrivateIpAddress(record.address))) {
    throw new Error('不允许访问本机或内网地址');
  }
  return target;
}

// ===== HTTP 请求工具（带 cookie 和重定向处理） =====
async function readResource(url, opts, cookies, binary) {
  const res = await request(url, {
    method: 'GET', signal: opts.signal, timeoutMs: opts.timeoutMs,
    cookies, headers: opts.headers, maxRedirects: 5,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    accept: binary ? 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' : 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
    maxBytes: Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : binary ? 20 * 1024 * 1024 : MAX_TEXT_RESPONSE_BYTES,
    responseType: binary ? 'buffer' : 'text',
    validateUrl: binary && opts.blockPrivate !== false ? assertPublicHttpUrl : parseHttpUrl,
  });
  return { status: res.status, headers: res.headers, data: binary ? res.buffer : res.data };
}

function fetch(url, opts = {}, cookies = {}) {
  return readResource(url, opts, cookies, false);
}

function fetchBuffer(url, opts = {}, cookies = {}) {
  return readResource(url, opts, cookies, true);
}

function fetchJSON(url, opts = {}) {
  return fetch(url, opts).then((r) => {
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    try {
      return JSON.parse(r.data);
    } catch {
      throw new Error('Response is not JSON');
    }
  });
}

// 从 HTML 中提取洛谷嵌入的 JSON 数据
function extractLuoguData(html) {
  // 洛谷数据在 <script id="lentille-context" type="application/json"> 中
  const match = html.match(/<script[^>]*id="lentille-context"[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/);
  if (match) {
    try {
      return JSON.parse(match[1]);
    } catch {}
  }
  // 尝试其他可能的嵌入位置
  const altMatch = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});/);
  if (altMatch) {
    try {
      return JSON.parse(altMatch[1]);
    } catch {}
  }
  return null;
}

// HTML 转纯文本
function htmlToText(html) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = {
  fetch,
  fetchBuffer,
  fetchJSON,
  extractLuoguData,
  htmlToText,
  isPrivateIpAddress,
};
