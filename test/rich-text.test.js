'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// 在 Node 中加载浏览器端的 markdown-it / KaTeX 供 rich-text.js 使用
globalThis.markdownit = require('../media/vendor/markdown-it/markdown-it.min.js');
globalThis.katex = require('../media/vendor/katex/katex.min.js');
globalThis.ATTUtil = {
  escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  },
};
require('../media/rich-text.js');
const rich = globalThis.ATTRichText;

test('牛客题面从 HTML 到 Webview 保留图文顺序、表格、代码和与占位符相似的原文', () => {
  const { parseNowcoderProblem } = require('../src/platforms/nowcoder/crawler');
  const { problemToMarkdown } = require('../src/core/statement');
  const markers = '\uE0000\uE001\uE0000\uE0010\uE002';
  const parsed = parseNowcoderProblem('<div class="subject-question"><div>' + markers +
    '<img src="/equation?tex=x%20%3C%20y">中间的文字<img src="/equation?tex=y%20%3E%20z"></div>' +
    '<pre>图前<img src="/img/$a$.png" alt="图 $b$">图后</pre><div>\\[a^2+b^2\\]</div>' +
    '<table><tr><th>表头</th></tr><tr><td>$|x|$</td></tr></table>' +
    '<pre><code>echo "$x$"\n\n\nend</code></pre></div><h2>样例说明</h2><pre>解释 $n$</pre>');
  const html = rich.render(problemToMarkdown({ ...parsed, source: 'nowcoder', constraints: parsed.hint }, { preview: true }));
  assert.ok(html.includes(markers));
  assert.match(html, /x &lt; y<\/annotation>[\s\S]*中间的文字[\s\S]*y &gt; z<\/annotation>/);
  assert.match(html, /图前<img src="https:\/\/ac.nowcoder.com\/img\/\$a\$\.png" alt="图 \$b\$">图后/);
  assert.match(html, /katex-display/);
  assert.match(html, /<table>[\s\S]*\|x\|<\/annotation>[\s\S]*<\/table>/);
  assert.match(html, /echo &quot;\$x\$&quot;\n\n\nend/);
  assert.match(html, /样例说明[\s\S]*解释[\s\S]*>n<\/annotation>/);
});

test('rich-text: Markdown 标题、列表、代码块、表格与链接正常渲染', () => {
  const html = rich.render(
    ['# 标题', '', '## 题目描述', '', '- 第一项', '- 第二项', '', '```cpp', 'int main() { return 0; }', '```', '', '| a | b |', '| - | - |', '| 1 | 2 |', '', '[链接](https://example.com)', ''].join('\n'),
  );
  assert.match(html, /<h1>标题<\/h1>/);
  assert.match(html, /<h2>题目描述<\/h2>/);
  assert.match(html, /<li>第一项<\/li>/);
  assert.match(html, /<code class="language-cpp">/);
  assert.match(html, /<table>/);
  assert.match(html, /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">链接<\/a>/);
});

test('rich-text: 行内与块级 LaTeX 公式经 KaTeX 渲染', () => {
  const html = rich.render('给定字符串 $p$ 与 $q$，满足 $1 \\le n \\le 10^9$。\n\n$$\\sum_{i=1}^{n} a_i = S$$\n');
  assert.match(html, /class="katex"/);
  assert.match(html, /katex-display/);
  assert.doesNotMatch(html, /\$1 \\le n/);
  assert.doesNotMatch(html, /\$\$\\sum/);
  assert.match(html, /application\/x-tex">\\sum_\{i=1\}\^\{n\} a_i = S</);
  assert.match(html, /给定字符串/);
});

test('rich-text: 代码块内的 $ 与反斜杠保持原样，不会被当成公式', () => {
  const html = rich.render('```bash\necho $HOME $(date) $x$\n```\n');
  assert.match(html, /echo \$HOME \$\(date\) \$x\$/);
  assert.doesNotMatch(html, /class="katex"/);
});

test('rich-text: 原始 HTML 被转义，避免注入', () => {
  const html = rich.render('<script>alert(1)</script>\n\n**加粗**');
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<strong>加粗<\/strong>/);
});

test('rich-text: 金额等普通美元符号不会被误判为公式', () => {
  const html = rich.render('价格 $5 和 $10 都保留原样。');
  assert.match(html, /\$5/);
  assert.match(html, /\$10/);
  assert.doesNotMatch(html, /class="katex"/);
});

test('rich-text: 题面 Markdown（含样例代码围栏与公式）渲染后不残留原始标记', () => {
  const statement = require('../src/core/statement');
  const md = statement.problemToMarkdown(
    {
      title: '2278A. 分数与 Six',
      difficulty: 'easy',
      time_limit: 1000,
      memory_limit: 256,
      tags: ['Codeforces'],
      description: '给定两个字符串 $p$ 和 $q$，满足 $1 \\le |p| \\le 100$。',
      input_format: '第一行一个整数 $t$。',
      output_format: '输出 `YES` 或 `NO`。',
      constraints: '时间限制: 1000ms',
      tests: [{ input: '1 1', output: '2' }],
    },
    { preview: true },
  );
  const html = rich.render(md);
  assert.match(html, /<h1>2278A\. 分数与 Six<\/h1>/);
  assert.match(html, /class="katex"/);
  assert.match(html, /<code>YES<\/code>/);
  assert.match(html, /<pre><code>1 1\n<\/code><\/pre>/);
  assert.doesNotMatch(html, /难度：简单/);
  assert.doesNotMatch(html, /原题链接/);
  assert.ok(!md.includes('难度：简单'));
});
