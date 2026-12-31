'use strict';

const { parseCookieString } = require('../engine/utils/http-request');
const { htmlToCleanMarkdown, normalizeMarkdown, decodeHtmlEntities } = require('../engine/utils/rich-text-source');

const UA_HOSTS = {
  atcoder: 'https://atcoder.jp',
  nowcoder: 'https://ac.nowcoder.com',
  qoj: 'https://qoj.ac',
  hdu: 'https://acm.hdu.edu.cn',
  vjudge: 'https://vjudge.net',
};

// ===== 通用小工具 =====

function stripTags(html) {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|pre|section)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function preToText(html) {
  // <br> 与块级结束标签（HDU / Codeforces 旧版把每一行放在一个 div 里）都要还原成换行
  const text = decodeHtmlEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:div|p|li|tr)\s*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
  return normalizeSampleText(text);
}

/** 样例文本归一化：统一换行、去 NBSP、只去掉首尾空行，不破坏行首缩进。 */
function normalizeSampleText(value) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/\n+$/, '');
}

function cookieJarFrom(options) {
  const text = String((options && options.cookie) || '').trim();
  return text ? parseCookieString(text) : {};
}

function toNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function toMs(seconds) {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : 2000;
}

function firstMatch(text, regex, group = 1) {
  const m = regex.exec(String(text || ''));
  return m ? m[group] : '';
}

function ensureAbsoluteUrl(base, src) {
  const value = String(src || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('//')) return 'https:' + value;
  if (value.startsWith('/')) return base.replace(/\/$/, '') + value;
  return value;
}

/** 把 HTML 片段转成干净 Markdown，并把相对图片地址补成绝对地址。 */
function richMarkdown(html, base) {
  if (!html || !String(html).trim()) return '';
  const withImages = String(html).replace(/<img\b[^>]*>/gi, (tag) => {
    const src = firstMatch(tag, /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i, 1) || firstMatch(tag, /src\s*=\s*'([^']+)'/i) || '';
    const abs = ensureAbsoluteUrl(base, src);
    return abs ? `<img src="${abs}">` : tag;
  });
  return normalizeMarkdown(htmlToCleanMarkdown(withImages)).trim();
}

function makeProblem({ title, difficulty = 'medium', tags, description, input_format = '', output_format = '', constraints = '', time_limit = 2000, memory_limit = 256, source_url, source, tests = [], extra = {} }) {
  return {
    title: String(title || '未命名题目').trim(),
    difficulty,
    tags: [...new Set((tags || []).filter(Boolean))],
    description: description || '请参考原题页面',
    input_format: input_format || '',
    output_format: output_format || '',
    constraints: constraints || '',
    time_limit,
    memory_limit,
    source_url,
    source,
    tests: tests.filter((t) => t && (t.input != null || t.output != null)).map((t) => ({ input: String(t.input == null ? '' : t.input), output: String(t.output == null ? '' : t.output) })),
    ...extra,
  };
}

/** 从 startIndex（指向 '<div'）开始提取一个平衡的 div 的内部 HTML。 */
function extractBalancedDiv(html, startIndex) {
  const openEnd = html.indexOf('>', startIndex);
  if (openEnd < 0) return '';
  let depth = 1;
  let i = openEnd + 1;
  const re = /<\/?div\b[^>]*>/gi;
  re.lastIndex = i;
  let m;
  while ((m = re.exec(html))) {
    if (m[0][1] === '/') depth--;
    else depth++;
    if (depth === 0) return html.slice(openEnd + 1, m.index);
  }
  return html.slice(openEnd + 1);
}

module.exports = {
  UA_HOSTS,
  stripTags,
  preToText,
  normalizeSampleText,
  cookieJarFrom,
  toNumber,
  toMs,
  firstMatch,
  ensureAbsoluteUrl,
  richMarkdown,
  makeProblem,
  extractBalancedDiv,
};
