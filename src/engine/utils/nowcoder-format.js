'use strict';

// 牛客题面爬后重排（纯 Node，可单测）。
//
// 牛客页面题面由段落 / <pre> / 公式图片 / 广告横幅混合而成，直接 HTML→Markdown 会留下：
//   1. 标题尾部拼接的比赛名（_第 45 届 ICPC..._牛客网）；
//   2. 「打开以下链接可以查看正确的代码」+ 一段 URL 代码块、「参考代码可见原课程题目列表：...」；
//   3. 混在题目描述末尾的「数据范围：...」与「数据范围与提示」卡片重复；
//   4. 正文里漏包 $ 的裸 TeX（\texttt{...} / \textbf{...} / \mathrm{...}）；
//   5. 公式内的中文标点（$，...，p>0$）、单独成行的长公式被挤在行内；
//   6. 「1.第一段」「2.第二段」缺少空格导致 Markdown 不识别有序列表。
//
// 这里在爬取阶段统一重排，面板只负责按既有分区卡片渲染。

const { normalizeMarkdown, equationTexFromUrl } = require('./rich-text-source');

const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const INLINE_CODE = /(`+)([^`\n]*?)\1/g;
const DISPLAY_MATH_HINT = /\\(?:sum|prod|lim|int|frac|dfrac|tfrac|begin|left|right|binom|overline|sqrt|cases)|_[^{]|\^\{?[^}\s]{2,}/;

function cleanNowcoderTitle(raw) {
  let title = String(raw == null ? '' : raw).trim();
  title = title.replace(/\s*[-_]\s*牛客网\s*$/i, '').replace(/\s*-\s*牛客.*$/i, '').trim();
  const parts = title.split('_');
  const suffix = parts.slice(1).join('_');
  // 牛客比赛页 <title> 为「A-题目名_比赛名_牛客网」；比赛名含赛 / 牛客 / 届 / @ 等特征
  if (parts.length > 1 && /^[A-Za-z]?\d?\s*[-.、:：]/.test(parts[0]) && /牛客|比赛|赛|ICPC|CCPC|重现|练习|周周练|@|训练|挑战|真题|模拟/i.test(suffix)) {
    title = parts[0];
  } else if (parts.length > 1) {
    title = title.replace(/_[^_]*$/, '');
  }
  return title.trim();
}

/** 去掉牛客页面混入的「查看正确代码」横幅与参考代码链接。 */
function stripNowcoderBanner(markdown) {
  let text = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n');
  // 「打开以下链接可以查看正确的代码」+ 可选的 URL 代码块
  text = text.replace(
    /[ \t]*打开以下链接可以查看正确的代码[^\n]*\n+(?:`{3,}[^\n]*\n[ \t]*https?:\/\/[^\n]*\n`{3,}[ \t]*\n?)?/gi,
    '',
  );
  text = text.replace(/[ \t]*(?:参考代码可见原课程题目列表|打开以下链接查看正确代码)[^\n]*\n?/gi, '');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

// 每次转换选择原文里不存在的前缀。只替换本次生成的标记，不递归解释恢复出的内容。
function placeholders(source, kind = '') {
  let index = 0;
  let prefix;
  do { prefix = '\uE210' + kind + index++ + '\uE211'; } while (source.includes(prefix));
  const pattern = new RegExp(prefix + '(\\d+)\\uE212', 'g');
  const values = [];
  return {
    put(value) {
      return prefix + (values.push(value) - 1) + '\uE212';
    },
    restore(text) {
      return text.replace(pattern, (match, i) => values[i] ?? match);
    },
  };
}

// 首尾都有空格的 $ x < y $ 可以规范化，避免把「$5 和 $10」当成公式。
const INLINE_MATH = /\$(?!\$)(?:[ \t](?:\\[^\n]|[^\\$\n])+[ \t]|(?:\\[^\n]|[^\\$\n])+(?<!\s))\$/;
const MATH = new RegExp([
  /\$\$(?:\\[\s\S]|(?!\$\$)[^\\])*?\$\$/.source,
  INLINE_MATH.source,
  /\\\((?:\\(?!\))|[^\\])*?\\\)|\\\[(?:\\(?!\])|[^\\])*?\\\]/.source,
].join('|'));
const IMAGE = /!\[(?:\\.|[^\]\\\n])*\]\(\s*<?(https?:\/\/(?:[^()\s>]|\([^()\n]*\))+)>?(?:\s+["'][^)]*["'])?\s*\)/;
const INLINE = new RegExp([INLINE_CODE.source, IMAGE.source, MATH.source, /\\[\\$]/.source].join('|'), 'g');

function normalizeBareTex(text) {
  const saved = placeholders(text);
  const out = text.replace(INLINE, (match, ticks, code, url) => {
    if (ticks) return saved.put(match);
    if (url) {
      const tex = equationTexFromUrl(url);
      if (!tex) return saved.put(match);
      match = '$' + tex + '$';
    }
    if (match === '\\$' || match === '\\\\') return saved.put(match);
    const display = match.startsWith('$$') || match.startsWith('\\[');
    const width = display || match.startsWith('\\') ? 2 : 1;
    const tex = sanitizeMathTex(match.slice(width, -width)).trim();
    const delimiter = display ? '$$' : '$';
    return saved.put(tex ? delimiter + tex + delimiter : match);
  });

  return saved.restore(normalizeMarkdown(out)
    .replace(/\\texttt\s*\{([^{}]*)\}/g, (_, s) => '`' + s.trim() + '`')
    .replace(/\\textbf\s*\{([^{}]*)\}/g, (_, s) => '**' + s.trim() + '**')
    .replace(/\\textit\s*\{([^{}]*)\}/g, (_, s) => '*' + s.trim() + '*')
    .replace(/\\(?:operatorname|mathrm|mathsf|mathbb|mathcal|mathit|mathbf|boldsymbol|rm|bf|it)\s*\{([^{}]*)\}/g, (_, s) => '$' + s.trim() + '$'));
}

/** 修正牛客公式图片里混入的中文标点与中文文字，保证 KaTeX 能正常排版。 */
function sanitizeMathTex(tex) {
  let body = String(tex == null ? '' : tex).replace(/\\+\s*$/, '').trim();
  if (!body) return '';
  return body
    .split(/(\\text\{[^}]*\}|\\mathrm\{[^}]*\})/g)
    .map((part) => {
      if (/^\\(?:text|mathrm)\{/.test(part)) return part;
      return part
        .replace(/，/g, ', ')
        .replace(/；/g, '; ')
        .replace(/。/g, '. ')
        .replace(/：/g, ': ')
        .replace(/（/g, '(')
        .replace(/）/g, ')')
        .replace(/[！!]/g, '!')
        .replace(/[？?]/g, '?')
        .replace(/[\u4e00-\u9fff]+/g, (word) => `\\text{${word}}`)
        .replace(/\s+/g, ' ');
    })
    .join('');
}

/** 单独成行的复杂公式升级为 $$ 块级公式，避免长公式挤在正文行内。 */
function upgradeDisplayMath(text) {
  return String(text || '')
    .split('\n')
    .map((line) => {
      const m = /^[ \t]*\$([^$\n]+)\$[ \t]*$/.exec(line);
      if (!m) return line;
      const tex = m[1].trim();
      if (tex.length >= 46 || DISPLAY_MATH_HINT.test(tex)) return `$$${tex}$$`;
      return line;
    })
    .join('\n');
}

function normalizeListsAndSpacing(text) {
  return String(text || '')
    .replace(/^([ \t]*)([•·▪])\s+/gm, '$1- ')
    .replace(/^([ \t]*)(\d+)(?:\.(?!\d)|[、)）])(?=\S)/gm, '$1$2. ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
}

// 围栏内的空行、数据范围字样和 TeX 都是代码。只让横幅清理器看到紧邻横幅的链接围栏。
function protectFences(text, saved) {
  const lines = text.split('\n');
  const result = [];
  for (let i = 0; i < lines.length; i++) {
    const start = FENCE_OPEN.exec(lines[i]);
    if (!start) {
      result.push(lines[i]);
      continue;
    }
    const first = i;
    while (++i < lines.length) {
      const end = FENCE_OPEN.exec(lines[i]);
      if (end && end[1][0] === start[1][0] && end[1].length >= start[1].length && !end[2].trim()) break;
    }
    const block = lines.slice(first, i + 1).join('\n');
    const banner = i === first + 2 && /^\s*https?:\/\//.test(lines[first + 1]) &&
      result.slice(-2).some(line => /打开以下链接可以查看正确的代码/.test(line));
    result.push(banner ? block : saved.put(block));
  }
  return result.join('\n');
}

function reformatMarkdown(markdown) {
  const text = String(markdown ?? '').replace(/\r\n?/g, '\n');
  const saved = placeholders(text);
  const prose = stripNowcoderBanner(protectFences(text, saved));
  return saved.restore(normalizeListsAndSpacing(upgradeDisplayMath(normalizeBareTex(prose))).trim());
}

/** 把题目描述末尾的「数据范围：...」抽出来放进提示 / 数据范围分区。 */
function extractDataRangeFromDescription(markdown) {
  const text = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n').trim();
  const saved = placeholders(text);
  const lines = protectFences(text, saved).split('\n');
  const idx = lines.findIndex((line, i) => i > 0 && /^\s*(?:数据范围|数据约束|约束条件)\s*[：:]/.test(line));
  if (idx < 0) return { body: text, dataRange: '' };
  const body = lines.slice(0, idx).join('\n').trim();
  const dataRange = lines.slice(idx).join('\n').trim();
  if (!body || !dataRange) return { body: text, dataRange: '' };
  return { body: saved.restore(body), dataRange: saved.restore(dataRange) };
}

/** 重排牛客题面分区：清理横幅 / 裸 TeX / 列表 / 公式，并把数据范围移到提示区。 */
function reformatNowcoderSections(sections) {
  const src = sections || {};
  const { body, dataRange } = extractDataRangeFromDescription(reformatMarkdown(src.description));
  const hint = [dataRange, reformatMarkdown(src.hint)].filter(Boolean).join('\n\n');
  return {
    description: body,
    input_format: reformatMarkdown(src.input_format),
    output_format: reformatMarkdown(src.output_format),
    hint,
  };
}

module.exports = {
  MATH,
  placeholders,
  cleanNowcoderTitle,
  stripNowcoderBanner,
  sanitizeMathTex,
  normalizeBareTex,
  upgradeDisplayMath,
  reformatMarkdown,
  extractDataRangeFromDescription,
  reformatNowcoderSections,
};
