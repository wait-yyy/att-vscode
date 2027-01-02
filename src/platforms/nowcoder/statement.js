'use strict';

const { parse, parseFragment } = require('parse5');
const { UA_HOSTS, normalizeSampleText } = require('../crawler-common');
const { decodeHtmlEntities, equationTexFromUrl, preformattedMarkdown } = require('../../engine/utils/rich-text-source');
const { MATH, placeholders, reformatNowcoderSections } = require('../../engine/utils/nowcoder-format');

function attr(node, name) {
  return node.attrs?.find(a => a.name === name)?.value || '';
}

function hasClass(node, name) {
  return attr(node, 'class').split(/\s+/).includes(name);
}

function *elements(node) {
  for (const child of node.childNodes || []) {
    if (!child.tagName) continue;
    yield child;
    yield* elements(child);
  }
}

function find(node, predicate) {
  for (const child of elements(node)) if (predicate(child)) return child;
}

function textContent(node) {
  if (node.nodeName === '#text') return node.value;
  if (node.tagName === 'br') return '\n';
  if (node.tagName === 'script' || node.tagName === 'style') return '';
  return (node.childNodes || []).map(textContent).join('') + (/^(div|li|p|tr)$/.test(node.tagName) ? '\n' : '');
}

function heading(node) {
  return /^h[1-6]$/.test(node.tagName) ? textContent(node).trim().replace(/\s*[:：]$/, '') : '';
}

// 不让 HTML 分词器把 $x<y$ 的 <y 当成标签。属性、脚本和样例原文不参与公式扫描。
const HTML_OR_MATH = new RegExp([
  /<!--[\s\S]*?-->|<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/.source,
  /<\/?[a-z][^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/.source,
  /\\[\\$]/.source,
  // 原文中的单个金额符号不能跨越段落或图片去匹配下一条公式。
  /(?!\$[^$\n]*<(?:\/[a-z]|(?:img|br|div|p|span|pre|li|td|h[1-6])\b[^$<>]*>))/.source + '(?:' + MATH.source + ')',
].join('|'), 'gi');

function protectMath(source, saved) {
  return source.replace(HTML_OR_MATH, match => {
    if (match.startsWith('<') || match === '\\$' || match === '\\\\') return match;
    const tex = match.includes('&') ? textContent(parseFragment(match.replace(/</g, '&lt;'))) : match;
    return saved.put(tex);
  });
}

function image(node) {
  const src = attr(node, 'data-src') || attr(node, 'src');
  const alt = attr(node, 'alt').replace(/\s+/g, ' ').replace(/[\\[\]]/g, '\\$&');
  if (!src) return alt;
  let url;
  try { url = new URL(src, UA_HOSTS.nowcoder); } catch { return alt; }
  if (!/^https?:$/.test(url.protocol)) return alt;
  const tex = equationTexFromUrl(url.href);
  if (tex) return '$' + decodeHtmlEntities(tex) + '$';
  // URL 中的括号、竖线不能提前闭合 Markdown 图片或切开表格单元格。
  const href = url.href.replace(/[()|]/g, ch => '%' + ch.charCodeAt(0).toString(16));
  return '![' + alt + '](' + href + ')';
}

function samplesOf(root, saved) {
  const groups = new Map();
  const visible = [];
  let sample;
  let kind;
  for (const node of elements(root)) {
    const match = /^(input|output)(\d+)$/i.exec(attr(node, 'data-clipboard-text-id'));
    if (node.tagName === 'textarea' && match) {
      const index = Number(match[2]);
      const item = groups.get(index) || {};
      item[match[1].toLowerCase()] = normalizeSampleText(textContent(node));
      groups.set(index, item);
    }
    const title = heading(node);
    if (hasClass(node, 'question-oi') || hasClass(node, 'js-sample-io') || SAMPLE.test(title)) {
      sample = {};
      visible.push(sample);
      kind = '';
    } else if (sample && title) {
      kind = title === '输入' ? 'input' : title === '输出' ? 'output' : '';
      if (!kind) sample = null;
    } else if (sample && kind && node.tagName === 'pre') {
      sample[kind] = normalizeSampleText(saved.restore(textContent(node)));
      kind = '';
    }
  }
  // 隐藏的复制内容优先，旧版只有可见 pre。
  const rows = groups.size ? [...groups].sort(([a], [b]) => a - b).map(([, item]) => item) : visible;
  return rows.map(({ input = '', output = '' }) => ({ input, output })).filter(t => t.input || t.output);
}

function extractNowcoderSamples(html) {
  const source = String(html || '');
  const saved = placeholders(decodeHtmlEntities(source));
  return samplesOf(parse(protectMath(source, saved)), saved);
}

const INPUT = /^输入(?:描述|格式|说明|要求)?$/;
const OUTPUT = /^输出(?:描述|格式|说明|要求)?$/;
const HINT = /^(?:提示|说明|备注|数据范围(?:与提示)?|数据约束|约束条件|注意(?:事项)?|(?:样例|示例)\s*\d*\s*(?:说明|解释|解析)|hint|note)$/i;
const SAMPLE = /^(?:示例|样例)\s*#?\s*\d*$/;
const BLOCK = /^(p|div|section|article|ul|ol|blockquote|center|details|summary|dl|dt|dd|figure|figcaption)$/;

function renderSections(root, question, saved, blocks) {
  const sections = { description: '', input_format: '', output_format: '', hint: '' };
  let section = '';
  let sampleIndex = 0;
  let sampleHeading = false;

  function write(value) {
    if (section) sections[section] += value;
  }

  function inlineCode(node) {
    const value = inline(node);
    if (!value.trim()) return '';
    const ticks = '`'.repeat(1 + Math.max(0, ...(value.match(/`+/g) || []).map(run => run.length)));
    return ticks + value + ticks;
  }

  // 列表中的 HTML 源码换行是空白，只有 br 和块元素产生换行。pre 内仍保留原文。
  function inline(node, inList = false) {
    if (node.nodeName === '#text') return inList ? node.value.replace(/[ \t\r\n\f]+/g, ' ') : node.value;
    const tag = node.tagName;
    if (inList && tag === 'code') return inlineCode(node);
    if (tag === 'img') return saved.put(image(node));
    if (tag === 'br') return '\n';
    if (tag === 'script' && /^math\/tex/i.test(attr(node, 'type'))) {
      const delimiter = /display/i.test(attr(node, 'type')) ? '$$' : '$';
      return saved.put(delimiter + (node.childNodes[0]?.value || '') + delimiter);
    }
    if (/^(style|script|textarea|button)$/.test(tag)) return '';
    let value = '';
    for (const child of node.childNodes || []) {
      if (/^(div|li|p|tr)$/.test(child.tagName) && value && !value.endsWith('\n')) value += '\n';
      value += inline(child, inList);
    }
    return value + (/^(div|li|p|tr)$/.test(tag) && !value.endsWith('\n') ? '\n' : '');
  }

  function list(node) {
    const ordered = node.tagName === 'ol';
    let number = Number(attr(node, 'start')) || 1;
    const lines = [];
    for (const item of node.childNodes) {
      if (item.tagName !== 'li') continue;
      const parts = [];
      let text = '';
      function flush() {
        const content = text.trim().replace(/[ \t]*\n[ \t]*/g, '\n');
        if (content) parts.push(content);
        text = '';
      }
      for (const child of item.childNodes) {
        if (child.tagName === 'ul' || child.tagName === 'ol') {
          flush();
          const nested = list(child);
          if (nested) parts.push(nested);
        } else {
          if (child.tagName === 'p' || child.tagName === 'div') flush();
          text += inline(child, true);
        }
      }
      flush();
      if (!parts.length) continue;
      // 先去掉首尾空白再加标记，避免孤立的 "-" 被 Markdown 当作上一行的标题下划线。
      const marker = ordered ? number++ + '. ' : '- ';
      lines.push(marker + parts.join('\n').replace(/\n/g, '\n' + ' '.repeat(marker.length)));
    }
    return lines.join('\n');
  }

  function table(node) {
    const rows = [];
    for (const row of elements(node)) {
      if (row.tagName !== 'tr') continue;
      const cells = row.childNodes.filter(cell => /^(th|td)$/.test(cell.tagName))
        .map(cell => inline(cell).trim().replace(/\s+/g, ' ').replace(/\|/g, '\\|'));
      if (cells.length) rows.push(cells);
    }
    if (!rows.length) return;
    const width = Math.max(...rows.map(row => row.length));
    rows.splice(1, 0, Array(width).fill('---'));
    for (const row of rows) while (row.length < width) row.push('');
    write('\n\n' + rows.map(row => '| ' + row.join(' | ') + ' |').join('\n') + '\n\n');
  }

  function visit(node, sample = false) {
    const tag = node.tagName;
    if (node === question) section = 'description';
    if (node.nodeName === '#text') return write(node.value.replace(/\s+/g, ' '));
    if (/^(style|textarea|button|nav|footer|aside)$/.test(tag) || hasClass(node, 'question-oi-hd') ||
        hasClass(node, 'terminal-topic-wrap')) return;
    if (hasClass(node, 'question-oi') || hasClass(node, 'js-sample-io')) {
      if (!sample && !sampleHeading) sampleIndex++;
      sampleHeading = false;
      section = '';
      for (const child of node.childNodes) visit(child, true);
      section = 'hint';
      return;
    }
    const title = heading(node);
    if (title) {
      if (SAMPLE.test(title)) {
        if (!sample) sampleIndex++;
        sampleHeading = true;
        section = '';
      } else if (title === '题目描述') section = 'description';
      else if (INPUT.test(title)) section = sample || sampleHeading ? '' : 'input_format';
      else if (OUTPUT.test(title)) section = sample || sampleHeading ? '' : 'output_format';
      else if (HINT.test(title)) {
        section = 'hint';
        const label = (sample || sampleHeading) && title === '说明' ? '样例 ' + sampleIndex + ' 说明' : title;
        sampleHeading = false;
        if (label !== '提示') write('\n\n**' + label + '**\n\n');
      } else write('\n\n**' + inline(node).trim() + '**\n\n');
      return;
    }
    if (tag === 'pre') {
      const code = find(node, child => child.tagName === 'code');
      const raw = inline(node).replace(/^[ \t]*\n+|\n+[ \t]*$/g, '');
      // 牛客也会给图文说明挂 prettyprint，围栏会让其中的图片退化为字面量。
      const illustrated = !code && find(node, child => child.tagName === 'img');
      const block = illustrated ? raw.trim() : preformattedMarkdown(raw, code ? 'code' : attr(node, 'class'));
      if (block) write('\n\n' + blocks.put(block) + '\n\n');
      return;
    }
    if (tag === 'code') return write(blocks.put(inlineCode(node)));
    if (tag === 'table') return table(node);
    if (/^(img|script|br)$/.test(tag)) return write(inline(node));
    if (tag === 'hr') return write('\n\n---\n\n');
    if (tag === 'ol' || tag === 'ul') return write('\n\n' + blocks.put(list(node)) + '\n\n');
    const block = BLOCK.test(tag);
    if (block) write('\n\n');
    for (const child of node.childNodes || []) visit(child, sample);
    if (block) write('\n\n');
    if (node === question && section === 'description' && !hasClass(root, 'subject-describe')) section = '';
  }

  visit(root);
  for (const [key, value] of Object.entries(sections)) {
    const markdown = value.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    sections[key] = saved.restore(blocks.restore(markdown));
  }
  return reformatNowcoderSections(sections);
}

function parseStatement(source) {
  const original = decodeHtmlEntities(source);
  const saved = placeholders(original);
  const document = parse(protectMath(source, saved));
  const wrapper = find(document, node => hasClass(node, 'subject-describe'));
  const question = find(wrapper || document, node => hasClass(node, 'subject-question'));
  const start = question || find(wrapper || document, node => heading(node) === '题目描述');
  const root = wrapper || start?.parentNode;
  const sections = root ? renderSections(root, question, saved, placeholders(original, 'block')) : reformatNowcoderSections({});
  return { ...sections, tests: samplesOf(root || document, saved) };
}

module.exports = { parseStatement, extractNowcoderSamples };
