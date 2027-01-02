'use strict';

const catalog = require('../platforms/catalog');
const { sites, byId, byTarget } = catalog;
const OJ_META = Object.fromEntries(sites.map(site => [site.id, site.meta]));
const OJ_ORDER = sites.map(site => site.id);
const LIST_TARGETS = sites.flatMap(site => site.lists);

function ojLabel(oj) {
  return byId(oj)?.meta.label || '其他';
}

function detectOjByUrl(url) {
  return catalog.detect(String(url || ''))?.id || null;
}

function stripHash(url) {
  return String(url || '').replace(/#.*$/, '');
}

function parseProblemUrl(rawUrl) {
  const url = stripHash(String(rawUrl || '').trim());
  return catalog.detect(url)?.parse(url) || null;
}

// 翻译或后台补全也可能返回占位文本。落库前按原题来源复用平台校验。
function validateCrawledStatement(problem, sourceUrl) {
  const site = byId(parseProblemUrl(sourceUrl || problem?.source_url)?.oj || problem?.source);
  site?.validateStatement?.(problem);
}

function parseCrawlInput(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const isUrl = /^https?:\/\//i.test(text);
  if (isUrl) {
    const ref = parseProblemUrl(text);
    if (ref) return byId(ref.oj).single(ref);
  }
  for (const site of sites) {
    const plan = site.input(text, isUrl);
    if (plan) return plan;
  }
  return null;
}

function isListPlan(plan) {
  return !!(plan && LIST_TARGETS.includes(plan.target));
}

function planOj(plan) {
  return byTarget(plan?.target)?.id || '';
}

function describeCrawlPlan(plan) {
  return plan ? byTarget(plan.target)?.descriptions[plan.target] || '正在抓取题目…' : '';
}

function submitPageUrl(ref) {
  return ref?.oj ? byId(ref.oj)?.submitPage(ref) ?? ref.url ?? '' : '';
}

function problemToken(ref) {
  return byId(ref?.oj)?.token(ref) ?? '';
}

const LUOGU_LANG = byId('luogu').languages;
const HDU_LANG = byId('hdu').languages;
const NOWCODER_LANG = byId('nowcoder').languages;
const LANG_KEYWORDS = Object.fromEntries(sites.filter(s => Array.isArray(s.languages.cpp)).map(s => [s.id, s.languages]));
const LOCAL_LANG_NAMES = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };

function languageSpecFor(oj, language) {
  const lang = String(language || '').toLowerCase();
  const spec = byId(oj)?.languages[lang];
  if (!Object.hasOwn(LOCAL_LANG_NAMES, lang) || spec == null) return null;
  if (Array.isArray(spec)) return { keywords: spec, label: LOCAL_LANG_NAMES[lang] };
  if (typeof spec === 'object') return { ...spec, label: spec.name };
  return { id: spec, label: LOCAL_LANG_NAMES[lang] };
}

function supportsCphSubmit(oj) {
  return byId(oj)?.cphSubmit === true;
}

function supportsAutoSubmit(oj) {
  return !!(OJ_META[oj] && OJ_META[oj].autoSubmit);
}

// ===== 公共：从 HTML <option> 里按关键字匹配语言 =====

/**
 * 解析 `<select>` 中的 `<option value="...">文本</option>` 列表。
 * @param {string} html
 * @param {string} selectName 选择器匹配：name="..." 或 id="..."（传子串）
 * @returns {{ value: string, text: string }[]}
 */
function parseSelectOptions(html, selectName) {
  const source = String(html || '');
  const selectRe = new RegExp(`<select[^>]*(?:name|id)\\s*=\\s*["']?[^"'>]*${selectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"'>]*["']?[^>]*>([\\s\\S]*?)</select>`, 'i');
  const m = selectRe.exec(source);
  if (!m) return [];
  return parseOptionsHtml(m[1]);
}

function parseOptionsHtml(inner) {
  const list = [];
  const re = /<option\b[^>]*\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/option>/gi;
  let m;
  while ((m = re.exec(inner))) {
    const value = String(m[1] != null ? m[1] : m[2] != null ? m[2] : m[3] != null ? m[3] : '').trim();
    const text = m[4]
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/\s+/g, ' ')
      .trim();
    if (value) list.push({ value, text });
  }
  return list;
}

function pickOptionByKeywords(options, keywords) {
  if (!Array.isArray(options) || !options.length) return null;
  for (const kw of keywords || []) {
    const needle = String(kw).toLowerCase();
    const hit = options.find((opt) => String(opt.text).toLowerCase().includes(needle));
    if (hit) return hit;
  }
  return null;
}

module.exports = {
  OJ_META,
  OJ_ORDER,
  ojLabel,
  detectOjByUrl,
  parseProblemUrl,
  validateCrawledStatement,
  parseCrawlInput,
  isListPlan,
  planOj,
  LIST_TARGETS,
  describeCrawlPlan,
  submitPageUrl,
  problemToken,
  languageSpecFor,
  supportsAutoSubmit,
  supportsCphSubmit,
  parseSelectOptions,
  parseOptionsHtml,
  pickOptionByKeywords,
  LUOGU_LANG,
  HDU_LANG,
  NOWCODER_LANG,
  LANG_KEYWORDS,
};
