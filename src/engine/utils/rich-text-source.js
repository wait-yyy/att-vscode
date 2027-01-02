'use strict';

// ===== 爬取题面规范化 =====
// 把题站返回的 HTML 片段转成前端富文本渲染器（media/rich-text.js）可处理的文本：
// 保留 Markdown 语法与 $...$ / \(...\) / $$...$$ / \[...\] 数学定界符，
// 转换常见块级标签、图片和换行，其余内联标签直接去掉。

const ATTRS_WITH_VALUES = '(?:\\s+[a-zA-Z_:][-a-zA-Z0-9_:.]*\\s*=\\s*(?:"[^"]*"|\'[^\']*\'|[^\\s"\'=<>`]+))*';

function buildTagPattern(names) {
  const close = new RegExp(`<\\/(?:${names})\\s*>`, 'gi');
  const open = new RegExp(`<(?:${names})${ATTRS_WITH_VALUES}\\s*\\/?>`, 'gi');
  return { close, open };
}

const BLOCK_TAGS = buildTagPattern(
  'p|div|ul|ol|li|section|article|h[1-6]|blockquote|pre|table|thead|tbody|tfoot|tr|center|details|summary',
);
const INLINE_TAGS = buildTagPattern(
  'span|font|a|b|strong|i|em|u|s|sub|sup|code|small|big|mark|del|ins|abbr|time|var|kbd|samp|q|cite|td|th|caption',
);
const LIST_ITEM_OPEN = new RegExp(`<li${ATTRS_WITH_VALUES}\\s*\\/?>`, 'gi');
const IMAGE_TAG = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi;
const LINE_BREAK_TAG = /<br\s*\/?>/gi;
const HORIZONTAL_RULE_TAG = /<hr\b[^>]*\/?>/gi;

function decodeHtmlEntities(text) {
  return String(text ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d+);/g, (match, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\u00a0/g, ' ');
}

function htmlToMarkdown(html) {
  let text = String(html ?? '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return '';

  text = text.replace(LINE_BREAK_TAG, '\n');
  text = text.replace(HORIZONTAL_RULE_TAG, '\n');
  text = text.replace(IMAGE_TAG, (match, doubleQuoted, singleQuoted, bare) => {
    const src = doubleQuoted || singleQuoted || bare || '';
    return src ? `\n![](${src})\n` : '\n';
  });
  text = text.replace(LIST_ITEM_OPEN, '\n- ');
  text = text.replace(BLOCK_TAGS.close, '\n').replace(BLOCK_TAGS.open, '\n');
  text = text.replace(INLINE_TAGS.close, '').replace(INLINE_TAGS.open, '');
  text = decodeHtmlEntities(text);

  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ===== 爬虫专用转换：HTML → 干净、可直接阅读的 Markdown =====

function attrValue(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(String(tag || ''));
  return m ? decodeHtmlEntities(m[1] || m[2] || m[3] || '') : '';
}

function longestBacktickRun(text) {
  let longest = 2;
  for (const run of String(text || '').match(/`+/g) || []) longest = Math.max(longest, run.length);
  return longest;
}

/**
 * 从牛客 equation 公式图片 URL 中取出 TeX。
 * 不是公式图片返回 null；是公式图片但取不出内容返回 ''。
 */
function equationTexFromUrl(url) {
  const value = decodeHtmlEntities(String(url || ''));
  if (!/\/equation\?/i.test(value) || !/[?&](?:amp;)?tex=/i.test(value)) return null;
  const m = /[?&](?:amp;)?tex=([^&#]*)/i.exec(value);
  if (!m) return '';
  let tex = m[1].replace(/\+/g, ' ');
  try {
    tex = decodeURIComponent(tex);
  } catch (_) {
    // 保留未解码内容
  }
  // 牛客偶尔截断 TeX，末尾残留的反斜杠会让闭合 $ 被转义，导致公式整段以原文显示
  tex = tex.replace(/\\+\s*$/, '').trim();
  if (!tex) return '';
  // 已经转义的美元符号不能再多加一层反斜杠，否则会被当作结束定界符。
  return tex.replace(/\\[\s\S]|\$/g, part => part === '$' ? '\\$' : part).replace(/\s*\n\s*/g, ' ');
}

/** 规范化题面 Markdown：转换公式图片、修正被转义的闭合 $、清理 HTML 残留缩进。 */
function normalizeMarkdown(input) {
  let text = String(input == null ? '' : input)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '');

  // 已保存题面里的公式图片：![](https://www.nowcoder.com/equation?tex=...)
  text = text.replace(/!\[[^\]]*\]\(\s*<?(https?:\/\/[^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/g, (match, url) => {
    const tex = equationTexFromUrl(url);
    if (tex === null) return match;
    return tex ? `$${tex}$` : '';
  });

  // 闭合 $ 被末尾反斜杠转义：$1 \le t \le 100 \$ → $1 \le t \le 100$
  text = text.replace(/\$([^$\n]+?)\\\$/g, (match, body) => `$${body.replace(/\\+\s*$/, '').trim()}$`);

  // 清理 HTML 源码残留的行首缩进（围栏代码块内保持原样），避免被 Markdown 当成代码块
  const lines = text.split('\n');
  const out = [];
  let fenceChar = '';
  let fenceLen = 0;
  for (const line of lines) {
    const fence = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fenceChar) {
      if (fence && fence[1][0] === fenceChar && fence[1].length >= fenceLen && !fence[2].trim()) {
        fenceChar = '';
        fenceLen = 0;
      }
      out.push(line);
      continue;
    }
    if (fence) {
      fenceChar = fence[1][0];
      fenceLen = fence[1].length;
      out.push(line);
      continue;
    }
    if (/^[ \t]+/.test(line) && !/^[ \t]*(?:[-*+]\s|\d+\.\s|>|\|)/.test(line)) out.push(line.replace(/^[ \t]+/, ''));
    else out.push(line);
  }
  text = out.join('\n');

  return text.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n+$/, '');
}

function preToMarkdownBlock(inner, attrs) {
  const raw = String(inner == null ? '' : inner);
  const text = decodeHtmlEntities(
    raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:div|p|li|tr)\s*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/^[ \t]*\n+/, '')
    .replace(/\n+[ \t]*$/, '');
  return preformattedMarkdown(text, attrs);
}

// 已经由 HTML 解析器解码的文本不再走一次标签清理。
function preformattedMarkdown(text, attrs) {
  if (!text.trim()) return '';
  const attrsText = String(attrs || '');
  const hasCodeHint = /\b(?:prettyprint|hljs|prism|brush:|language-|lang-|sourceCode|code)\b/i.test(attrsText);
  const looksLikeCode =
    hasCodeHint ||
    /(?:^|\n)[ \t]*(?:#include|using\s+namespace|int\s+main|def\s+\w+\s*\(|class\s+\w+|public\s+static|for\s*\(|while\s*\(|if\s*\(|return\b|print\s*\(|cout\s*<<|printf\s*\()/m.test(
      text,
    ) ||
    (/[{}]\s*(?:\n|$)/.test(text) && text.split('\n').length >= 2);
  if (looksLikeCode) {
    const fence = '`'.repeat(Math.max(3, longestBacktickRun(text) + 1));
    return `${fence}\n${text}\n${fence}`;
  }
  // 纯文本 <pre>（牛客输入/输出描述、AtCoder 说明等）：保留换行但不放进代码块
  return text
    .split('\n')
    .map((line) => line.replace(/\t/g, ' ').replace(/^[ \t]+|[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

/**
 * HTML → 干净 Markdown：
 * - <pre> 保留换行/缩进，代码块转围栏代码，说明文字按行保留；
 * - 普通文本折叠 HTML 源码里的换行与缩进，只保留 <br> / 块级标签产生的段落边界；
 * - 标题转粗体行，列表转 "- "；
 * - 图片保留为 Markdown 图片。
 */
function htmlToCleanMarkdown(html) {
  let text = String(html == null ? '' : html).replace(/\r\n?/g, '\n');
  if (!text.trim()) return '';

  const pres = [];
  text = text.replace(/<pre\b([^>]*)>([\s\S]*?)<\/pre>/gi, (match, attrs, inner) => {
    const index = pres.length;
    pres.push(preToMarkdownBlock(inner, attrs));
    return `\uE100${index}\uE101`;
  });

  // 按 HTML 规则先把源码里的换行 / 缩进折叠成单个空格（<pre> 已提前取出）
  text = text.replace(/[ \t\r\n\f\v]+/g, ' ');

  text = text.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (match, level, inner) => {
    const title = decodeHtmlEntities(String(inner).replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    return title ? `\n\n**${title}**\n\n` : '\n\n';
  });

  text = text.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attrValue(tag, 'src');
    const alt = attrValue(tag, 'alt');
    return src ? `\n\n![${alt}](${src})\n\n` : '';
  });

  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<hr\b[^>]*\/?>/gi, '\n\n---\n\n');
  text = text.replace(/<li\b[^>]*>/gi, '\n- ');
  text = text.replace(
    /<\/?(?:p|div|section|article|ul|ol|table|thead|tbody|tfoot|tr|blockquote|center|details|summary|dl|dt|dd|figure|figcaption)\b[^>]*>/gi,
    '\n\n',
  );
  text = text.replace(/<\/?(?:td|th)\b[^>]*>/gi, ' ');
  text = text.replace(/<[^>]+>/g, '');
  text = decodeHtmlEntities(text);

  // 清理行首行尾空格并折叠多余空行，只保留 <br>（单换行）与块标签（\n\n）产生的边界
  text = text.replace(/[ \t]*\n[ \t]*/g, '\n');
  text = text.replace(/\n{3,}/g, '\n\n');

  text = text.replace(/\uE100(\d+)\uE101/g, (match, index) => {
    const block = pres[Number(index)];
    return block ? `\n\n${block}\n\n` : '\n\n';
  });

  return text.replace(/\n{3,}/g, '\n\n').trim();
}

module.exports = {
  decodeHtmlEntities,
  htmlToMarkdown,
  htmlToCleanMarkdown,
  preformattedMarkdown,
  normalizeMarkdown,
  equationTexFromUrl,
};
