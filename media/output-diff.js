/* 公共输出差异视图。调用方提供比较器的规范化文本与当前差异，负责导航、复制和 AI 动作。 */
(function () {
  'use strict';

  const esc = value => window.ATTUtil.escapeHtml(value);
  const compact = 56;
  const labels = { changed: '字符不同', missing: '实际缺少', extra: '实际多余' };

  function visible(text, spaces) {
    return esc(spaces ? text.replace(/ /g, '·').replace(/\t/g, '⇥').replace(/\n/g, '↵\n') : text);
  }

  function side(label, text, point, options) {
    const { offset, line, column, fragment, eof, truncated } = point;
    const radius = options.radius || compact;
    let start = Math.max(0, offset - radius);
    let end = Math.min(text.length, offset + radius);
    if (start && /[\uDC00-\uDFFF]/.test(text[start])) start--;
    if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end++;
    const char = fragment && String.fromCodePoint(fragment.codePointAt(0));
    const after = offset + char.length;
    // 只在可见窗口内强调字符所在的连续非空白串。差异类型、位置和缺口完全取自判题结果。
    let left = offset, right = after;
    if (char && !/\s/u.test(char)) {
      while (left > start && !/\s/u.test(text[left - 1])) left--;
      while (right < end && !/\s/u.test(text[right])) right++;
    }
    const slice = (a, b) => visible(text.slice(a, b), options.spaces);
    const gap = !text ? '∅ 空输出' : eof ? '⟂ 输出结束' : '∅ 缺口';
    const focus = char === '\n' ? '↵ 行尾' : char === '\t' ? '⇥' : char === ' ' ? '·' : char || gap;
    const clipped = start > 0 || end < text.length;
    const content = (start ? '<span class="od-cut">…</span>' : '') + slice(start, left) +
      '<span class="od-token">' + slice(left, offset) + '<mark>' + esc(focus) + '</mark>' +
      (char === '\n' ? '\n' : '') + slice(after, right) + '</span>' +
      slice(right, end) + (end < text.length ? '<span class="od-cut">…</span>' : '');
    const location = `第 ${line} 行第 ${column} 列`;
    return {
      clipped,
      html: `<div class="od-side"><div class="od-label"><b>${label}</b> ${esc(location)}${truncated ? ' · 差异片段截断' : ''}</div>
        <pre tabindex="0" dir="ltr" aria-label="${label} ${esc(location)}">\n${content}</pre></div>`,
    };
  }

  function button(action, label, attributes = '') {
    return `<button type="button" class="btn ghost tiny" data-diff="${action}" ${attributes}>${label}</button>`;
  }

  function render({ expected, actual, diff }, options = {}) {
    const { number, point } = diff;
    const a = side('期望', expected, point.expected, options);
    const b = side('实际', actual, point.actual, options);
    const clipped = a.clipped || b.clipped;
    const wrap = options.wrapped ? (options.wrapped === 1 ? '仅此一处' : '已回到首处') : '';
    return `<div class="od-bar">
        <strong role="status">第 ${esc(number)} 处 · ${esc(labels[point.kind])}${wrap ? ' · ' + wrap : ''}</strong>
        ${button('next', '下一处')}${button('copy', '复制差异')}
      </div>
      <div class="od-sides${options.columns ? ' od-columns' : ''}">${a.html}${b.html}</div>
      <div class="od-bar">
        ${button('spaces', '显示空白', `aria-pressed="${!!options.spaces}" title="空格 ·，制表符 ⇥，行尾 ↵"`)}
        ${button('layout', options.columns ? '上下' : '并排', 'title="切换并排或上下布局"')}
        ${clipped || options.radius ? button('expand', options.radius ? '折叠' : '展开', `aria-expanded="${!!options.radius}"`) : ''}
        ${clipped && options.radius ? button('more', '更多上下文') : ''}
        ${options.debug === false ? '' : button('debug', 'AI 找错', 'title="将当前题面、源码和本例输入及差异片段交给已配置的 AI"')}
        ${options.debug === false ? '' : button('hunt', 'AI 找反例', 'title="用这次失败作为线索，先核对将发送的内容"')}
      </div>`;
  }

  function change(options, action) {
    switch (action) {
      case 'spaces': options.spaces = !options.spaces; break;
      case 'layout': options.columns = !options.columns; break;
      case 'expand': options.radius = options.radius ? 0 : 4096; break;
      case 'more': options.radius *= 8; break;
      default: return false;
    }
    return true;
  }

  function center(container) {
    for (const pre of container.querySelectorAll('pre')) {
      const mark = pre.querySelector('mark');
      pre.scrollTop = mark.offsetTop - (pre.clientHeight - mark.offsetHeight) / 2;
    }
  }

  window.ATTOutputDiff = { render, change, center };
})();
