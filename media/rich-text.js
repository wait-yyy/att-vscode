'use strict';

// 题面富文本渲染：Markdown（markdown-it）+ LaTeX 数学公式（KaTeX）。
// 两个库都来自 public/vendor，离线可用；缺少任一库时自动降级为纯文本。
(function (root) {
  const IMAGE = /!\[(?:\\.|[^\]\\\n])*\]\((?:\\.|[^()\n\\]|\([^()\n]*\))*\)/y;

  let markdownInstance;
  let markdownChecked = false;

  // 复用 core.js 的唯一转义实现（index.html 保证 core.js 先于本文件加载）
  const { escapeHtml } = root.ATTUtil;

  function getMarkdown() {
    if (markdownChecked) return markdownInstance;
    markdownChecked = true;
    if (typeof root.markdownit !== 'function') return null;
    const md = root.markdownit({
      html: false, // 题面里的原始 HTML 一律转义，避免注入；爬虫侧只保留 Markdown/LaTeX
      linkify: true,
      breaks: true,
      typographer: false,
    });
    const renderLinkOpen =
      md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
    md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
      tokens[idx].attrSet('target', '_blank');
      tokens[idx].attrSet('rel', 'noopener noreferrer');
      return renderLinkOpen(tokens, idx, options, env, self);
    };
    markdownInstance = md;
    return md;
  }

  function renderMath(tex, displayMode) {
    const source = String(tex ?? '').trim();
    if (!source) return null;
    if (!root.katex || typeof root.katex.renderToString !== 'function') return null;
    try {
      const html = root.katex.renderToString(source, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
      // 解析失败时 KaTeX 会输出 katex-error，交回原文显示更便于排查
      return html.includes('katex-error') ? null : html;
    } catch {
      return null;
    }
  }

  function countBackslashesBefore(text, index) {
    let count = 0;
    for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) count++;
    return count;
  }

  function findUnescaped(text, sequence, from) {
    let index = from;
    while (index < text.length) {
      const found = text.indexOf(sequence, index);
      if (found === -1) return -1;
      if (countBackslashesBefore(text, found) % 2 === 0) return found;
      index = found + 1;
    }
    return -1;
  }

  function findBacktickClose(text, from, runLength) {
    let index = from;
    while (index < text.length) {
      const found = text.indexOf('`', index);
      if (found === -1) return -1;
      let end = found;
      while (end < text.length && text[end] === '`') end++;
      if (end - found === runLength) return found;
      index = end;
    }
    return -1;
  }

  // 行内 $...$：同一行内闭合，首尾不能是空白，避免把 "$5 和 $10" 当成公式
  function findInlineMathClose(text, from) {
    const first = text[from];
    if (!first || /\s/.test(first) || first === '$') return -1;
    let index = from;
    while (index < text.length) {
      const ch = text[index];
      if (ch === '\n') return -1;
      if (ch === '\\') {
        index += 2;
        continue;
      }
      if (ch === '$') {
        const prev = text[index - 1];
        if (prev && !/\s/.test(prev) && prev !== '$' && text[index - 1] !== '\\') return index;
      }
      index++;
    }
    return -1;
  }

  function findFenceEnd(text, openStart, marker, runLength) {
    const lineEndIndex = text.indexOf('\n', openStart);
    if (lineEndIndex === -1) return -1;
    let lineStart = lineEndIndex + 1;
    while (lineStart <= text.length) {
      const nextBreak = text.indexOf('\n', lineStart);
      const lineEnd = nextBreak === -1 ? text.length : nextBreak;
      const line = text.slice(lineStart, lineEnd);
      const match = line.match(/^\s*(`+|~+)\s*$/);
      if (match && match[1][0] === marker && match[1].length >= runLength) {
        return nextBreak === -1 ? text.length : nextBreak + 1;
      }
      if (nextBreak === -1) return -1;
      lineStart = nextBreak + 1;
    }
    return -1;
  }

  // 旧题面可能把每个列表标记单独存成一行。Markdown 会把后面的 "-" 当作
  // Setext 标题下划线，再复制为 Markdown 时就变成了带转义反引号的 ## 标题。
  // 在面板切分分区前恢复连续的列表项，不改变 AI 消息或普通 Markdown 的解析规则。
  function prepareStatement(source) {
    const text = String(source ?? '').replace(/\r\n?/g, '\n');
    if (!/^-[ \t]*$/m.test(text)) return text;
    const lines = text.split('\n');
    const out = [];
    const bullet = /^-[ \t]*$/;
    const copiedHeading = /^##[ \t]+.*\\`[^`\n]+\\`/;
    const next = i => {
      while (i < lines.length && !lines[i].trim()) i++;
      return i;
    };
    let fence = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const mark = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
      if (mark || fence) {
        if (!fence) fence = mark[1];
        else if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
        out.push(line);
        continue;
      }
      if (!bullet.test(line) || (i && lines[i - 1].trim() && !/[：:]\s*$/.test(lines[i - 1]))) {
        out.push(line);
        continue;
      }
      const items = [];
      let cursor = next(i + 1);
      const copied = copiedHeading.test(lines[cursor]);
      if (copied) {
        while (copiedHeading.test(lines[cursor])) {
          items.push(lines[cursor].slice(2).trim());
          cursor = next(cursor + 1);
        }
      }
      // 最后一项没有后继短横线，因此复制后仍是普通段落。
      let last = i;
      while (cursor < lines.length) {
        const body = lines[cursor].trim();
        if (/^(?:#|>|\||`{3}|~{3}|---|[-*+](?:\s|$)|\d+\.\s)/.test(body)) break;
        items.push(body);
        last = cursor;
        const marker = next(cursor + 1);
        if (copied || !bullet.test(lines[marker])) break;
        cursor = next(marker + 1);
      }
      if (last === i || items.length < (copied ? 3 : 2)) {
        out.push(line);
        continue;
      }
      for (const item of items) out.push('- ' + item.replace(/\\`([^`\n]+)\\`/g, '`$1`'));
      i = last;
    }
    return out.join('\n');
  }

  // 把数学公式替换成占位符，避免 markdown-it 改写公式里的下划线、星号与反斜杠。
  // 代码块和行内代码里的 $...$ 保持原样。
  function extractMath(source) {
    const text = String(source ?? '').replace(/\r\n?/g, '\n');
    const formulas = [];
    let id = 0;
    let prefix;
    do { prefix = '\uE000' + id++ + '\uE001'; } while (text.includes(prefix));
    const pattern = new RegExp(prefix + '(\\d+)\\uE002', 'g');
    let output = '';
    let index = 0;
    const length = text.length;

    const pushFormula = (html) => {
      formulas.push(html);
      output += prefix + (formulas.length - 1) + '\uE002';
    };

    while (index < length) {
      const ch = text[index];
      const atLineStart = index === 0 || text[index - 1] === '\n';

      // 图片地址和替代文字中的 $ 不是公式，不能将 KaTeX HTML 插到属性里。
      if (ch === '!' && text[index + 1] === '[') {
        IMAGE.lastIndex = index;
        const image = IMAGE.exec(text);
        if (image) {
          output += image[0];
          index = IMAGE.lastIndex;
          continue;
        }
      }

      if ((ch === '`' || ch === '~') && atLineStart) {
        let runEnd = index;
        while (runEnd < length && text[runEnd] === ch) runEnd++;
        const runLength = runEnd - index;
        if (runLength >= 3) {
          const fenceEnd = findFenceEnd(text, runEnd, ch, runLength);
          if (fenceEnd !== -1) {
            output += text.slice(index, fenceEnd);
            index = fenceEnd;
            continue;
          }
        }
      }

      if (ch === '`') {
        let runEnd = index;
        while (runEnd < length && text[runEnd] === '`') runEnd++;
        const runLength = runEnd - index;
        const close = findBacktickClose(text, runEnd, runLength);
        if (close !== -1) {
          const end = close + runLength;
          output += text.slice(index, end);
          index = end;
          continue;
        }
      }

      if (ch === '\\') {
        const next = text[index + 1];
        if (next === '(' || next === '[') {
          const closeSeq = next === '(' ? '\\)' : '\\]';
          const close = findUnescaped(text, closeSeq, index + 2);
          if (close !== -1) {
            const html = renderMath(text.slice(index + 2, close), next === '[');
            if (html) {
              pushFormula(html);
              index = close + 2;
              continue;
            }
          }
        }
        output += text.slice(index, Math.min(length, index + 2));
        index += 2;
        continue;
      }

      if (ch === '$') {
        if (text[index + 1] === '$') {
          const close = findUnescaped(text, '$$', index + 2);
          if (close !== -1) {
            const html = renderMath(text.slice(index + 2, close), true);
            if (html) {
              pushFormula(html);
              index = close + 2;
              continue;
            }
          }
        } else {
          const close = findInlineMathClose(text, index + 1);
          if (close !== -1) {
            const html = renderMath(text.slice(index + 1, close), false);
            if (html) {
              pushFormula(html);
              index = close + 1;
              continue;
            }
          }
        }
        output += ch;
        index++;
        continue;
      }

      output += ch;
      index++;
    }

    return { markdownText: output, formulas, pattern };
  }

  function render(source) {
    const input = String(source ?? '').replace(/\r\n?/g, '\n');
    if (!input.trim()) return '';
    const { markdownText, formulas, pattern } = extractMath(input);
    const md = getMarkdown();
    let html;
    if (md) {
      html = md.render(markdownText);
    } else {
      html = '<p>' + escapeHtml(markdownText).replace(/\n/g, '<br>') + '</p>';
    }
    return html.replace(pattern, (match, index) => formulas[Number(index)] ?? match);
  }

  root.ATTRichText = Object.freeze({ render, prepareStatement });
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof window !== 'undefined' ? window : globalThis).ATTRichText;
}
