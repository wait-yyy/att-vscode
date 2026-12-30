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

/** 把 $...$ / \(...\) / \[...\] 之外的裸 TeX 宏转成 Markdown。 */
function normalizeBareTex(text) {
  const spans = [];
  let out = '';
  let i = 0;
  const length = text.length;
  while (i < length) {
    const ch = text[i];
    if (ch === '\\' && (text[i + 1] === '(' || text[i + 1] === '[')) {
      const display = text[i + 1] === '[';
      const close = display ? '\\]' : '\\)';
      const end = text.indexOf(close, i + 2);
      if (end !== -1) {
        spans.push({ math: text.slice(i + 2, end), display });
        out += `\uE202${spans.length - 1}\uE203`;
        i = end + 2;
        continue;
      }
    }
    if (ch === '$') {
      if (text[i + 1] === '$') {
        const end = text.indexOf('$$', i + 2);
        if (end !== -1) {
          spans.push({ math: text.slice(i + 2, end), display: true });
          out += `\uE202${spans.length - 1}\uE203`;
          i = end + 2;
          continue;
        }
      } else {
        let end = -1;
        for (let j = i + 1; j < length; j++) {
          if (text[j] === '\n') break;
          if (text[j] === '\\') {
            j++;
            continue;
          }
          if (text[j] === '$' && text[j - 1] !== '\\' && !/\s/.test(text[j - 1])) {
            end = j;
            break;
          }
        }
        if (end !== -1) {
          spans.push({ math: text.slice(i + 1, end), display: false });
          out += `\uE202${spans.length - 1}\uE203`;
          i = end + 1;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }

  // 保护行内代码，宏替换只发生在正文
  const codes = [];
  out = out.replace(INLINE_CODE, (match) => {
    codes.push(match);
    return `\uE204${codes.length - 1}\uE205`;
  });

  out = out
    .replace(/\\texttt\s*\{([^{}]*)\}/g, (_, s) => '`' + String(s).trim() + '`')
    .replace(/\\textbf\s*\{([^{}]*)\}/g, (_, s) => '**' + String(s).trim() + '**')
    .replace(/\\textit\s*\{([^{}]*)\}/g, (_, s) => '*' + String(s).trim() + '*')
    .replace(/\\(?:operatorname|mathrm|mathsf|mathbb|mathcal|mathit|mathbf|boldsymbol|mathbb|rm|bf|it)\s*\{([^{}]*)\}/g, (_, s) => '$' + String(s).trim() + '$');

  out = out.replace(/\uE204(\d+)\uE205/g, (_, idx) => codes[Number(idx)] ?? '');
  out = out.replace(/\uE202(\d+)\uE203/g, (_, idx) => {
    const span = spans[Number(idx)];
    if (!span) return '';
    const tex = sanitizeMathTex(span.math).trim();
    if (!tex) return '';
    return span.display ? `$$${tex}$$` : `$${tex}$`;
  });
  return out;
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
    .replace(/^([ \t]*)(\d+)[.、)）](?=\S)/gm, '$1$2. ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
}

/** 逐块重排（围栏代码块与行内代码保持原样）。 */
function reformatMarkdown(markdown) {
  const text = stripNowcoderBanner(markdown);
  const lines = text.split('\n');
  const out = [];
  let fenceChar = '';
  let fenceLen = 0;
  let buffer = [];
  const flush = () => {
    if (!buffer.length) return;
    const chunk = normalizeBareTex(buffer.join('\n'));
    out.push(normalizeListsAndSpacing(upgradeDisplayMath(chunk)));
    buffer = [];
  };
  for (const line of lines) {
    const fence = FENCE_OPEN.exec(line);
    if (fenceChar) {
      if (fence && fence[1][0] === fenceChar && fence[1].length >= fenceLen && !(fence[2] || '').trim()) {
        if (buffer.length) out.push(buffer.join('\n'));
        buffer = [];
        out.push(line);
        fenceChar = '';
        fenceLen = 0;
      } else {
        out.push(line);
      }
      continue;
    }
    if (fence) {
      flush();
      fenceChar = fence[1][0];
      fenceLen = fence[1].length;
      out.push(line);
      continue;
    }
    buffer.push(line);
  }
  flush();
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 把题目描述末尾的「数据范围：...」抽出来放进提示 / 数据范围分区。 */
function extractDataRangeFromDescription(markdown) {
  const text = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n').trim();
  const lines = text.split('\n');
  const idx = lines.findIndex((line, i) => i > 0 && /^\s*(?:数据范围|数据约束|约束条件)\s*[：:]/.test(line));
  if (idx < 0) return { body: text, dataRange: '' };
  const body = lines.slice(0, idx).join('\n').trim();
  const dataRange = lines.slice(idx).join('\n').trim();
  if (!body || !dataRange) return { body: text, dataRange: '' };
  return { body, dataRange };
}

/** 重排牛客题面分区：清理横幅 / 裸 TeX / 列表 / 公式，并把数据范围移到提示区。 */
function reformatNowcoderSections(sections) {
  const src = sections || {};
  const { body, dataRange } = extractDataRangeFromDescription(reformatMarkdown(src.description));
  const hint = reformatMarkdown([dataRange, reformatMarkdown(src.hint)].filter(Boolean).join('\n\n'));
  return {
    description: body,
    input_format: reformatMarkdown(src.input_format),
    output_format: reformatMarkdown(src.output_format),
    hint,
  };
}

module.exports = {
  cleanNowcoderTitle,
  stripNowcoderBanner,
  sanitizeMathTex,
  normalizeBareTex,
  upgradeDisplayMath,
  reformatMarkdown,
  extractDataRangeFromDescription,
  reformatNowcoderSections,
};
