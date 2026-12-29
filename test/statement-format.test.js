'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const crawlers = require('../src/engine/services/oj-crawlers');
const { normalizeMarkdown, htmlToCleanMarkdown, equationTexFromUrl } = require('../src/engine/utils/rich-text-source');
const statement = require('../src/core/statement');

test('equationTexFromUrl 解析牛客公式图片并修复截断的末尾反斜杠', () => {
  assert.equal(
    equationTexFromUrl('https://www.nowcoder.com/equation?tex=1%20%5Cle%20t%20%5Cle%20100%20%5C'),
    '1 \\le t \\le 100',
  );
  assert.equal(equationTexFromUrl('https://hr.nowcoder.com/equation?tex=n%20(1%20%5Cleq%20n%20%5Cleq%201000)'), 'n (1 \\leq n \\leq 1000)');
  assert.equal(equationTexFromUrl('https://example.com/pic.png'), null);
});

test('normalizeMarkdown：公式图片转 $tex$、修复被转义的闭合 $、保留代码块缩进', () => {
  const input = [
    '计算 ![](https://www.nowcoder.com/equation?tex=1%20%5Cle%20t%20%5Cle%20100%20%5C) 组数据。',
    '',
    '数据范围：$1 \\le n \\le 10^9 \\$',
    '',
    '```cpp',
    '    int main() { return 0; }',
    '```',
    '',
    '\t\t缩进残留的说明文字',
  ].join('\n');
  const out = normalizeMarkdown(input);
  assert.match(out, /计算 \$1 \\le t \\le 100\$ 组数据。/);
  assert.doesNotMatch(out, /equation\?/);
  assert.match(out, /数据范围：\$1 \\le n \\le 10\^9\$/);
  assert.match(out, /```cpp\n    int main\(\) \{ return 0; \}\n```/);
  assert.match(out, /^缩进残留的说明文字$/m);
});

test('htmlToCleanMarkdown：折叠源码空白、保留 <br> 换行、代码 pre 转围栏、列表与图片', () => {
  const html = `
    <div>
      第一段  文字
      <br>第二行
    </div>
    <ul><li>要点一</li><li>要点二</li></ul>
    <pre class="prettyprint">#include &lt;bits/stdc++.h&gt;
int main() { return 0; }</pre>
    <pre>输入第一行整数 n<br>接下来 n 行每行一个数</pre>
    <p><img src="https://example.com/a.png"></p>
  `;
  const md = htmlToCleanMarkdown(html);
  assert.match(md, /^第一段 文字\n第二行/m);
  assert.doesNotMatch(md, /^[ \t]+第一段/m);
  assert.match(md, /- 要点一/);
  assert.match(md, /- 要点二/);
  assert.match(md, /```\n#include <bits\/stdc\+\+\.h>\nint main\(\) \{ return 0; \}\n```/);
  assert.match(md, /输入第一行整数 n\n接下来 n 行每行一个数/);
  assert.match(md, /!\[\]\(https:\/\/example\.com\/a\.png\)/);
});

test('牛客题面解析：输入输出/提示分区、公式转 $tex$、样例完整', () => {
  const html = `<!DOCTYPE html><html><head><title>多组求和_牛客网</title></head><body>
    <div class="subject-item-wrap">时间限制：1秒 空间限制：256M</div>
    <div class="subject-question">
      <div>计算 <img src="https://www.nowcoder.com/equation?tex=1%20%5Cle%20t%20%5Cle%20100%20%5C"> 组数据的和。</div>
      <h2 style="font-size:14px;color:#34495e;">输入描述:</h2>
      <pre>第一行一个整数 <img src='https://hr.nowcoder.com/equation?tex=n%20(1%20%5Cleq%20n%20%5Cleq%201000)'>。<br>接下来 n 行，每行一个整数。</pre>
      <h2 style="font-size:14px;color:#34495e;">输出描述:</h2>
      <pre>输出每组数据的和。</pre>
      <h2>提示</h2>
      <div>注意多组数据，读到文件结束。</div>
    </div>
    <div class="question-oi">
      <div class="question-oi-mod"><h2>输入</h2>
        <textarea data-clipboard-text-id="input1" style="display:none;">2
1 2</textarea><pre>2
1 2</pre></div>
      <div class="question-oi-mod"><h2>输出</h2>
        <textarea data-clipboard-text-id="output1" style="display:none;">3</textarea><pre>3</pre></div>
    </div>
  </body></html>`;

  const parsed = crawlers.parseNowcoderProblem(html);
  assert.equal(parsed.title, '多组求和');
  assert.equal(parsed.time_limit, 1000);
  assert.equal(parsed.memory_limit, 256);
  assert.equal(parsed.description, '计算 $1 \\le t \\le 100$ 组数据的和。');
  assert.match(parsed.input_format, /第一行一个整数 \$n \(1 \\leq n \\leq 1000\)\$。/);
  assert.match(parsed.input_format, /\n接下来 n 行，每行一个整数。/);
  assert.doesNotMatch(parsed.input_format, /equation\?|!\[/);
  assert.equal(parsed.output_format, '输出每组数据的和。');
  assert.equal(parsed.hint, '注意多组数据，读到文件结束。');
  assert.deepEqual(parsed.tests, [{ input: '2\n1 2', output: '3' }]);
});

test('牛客旧布局夹具：常规 h2 + pre、描述不残留缩进与公式图片', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'nowcoder_5657_A.html'), 'utf8');
  const parsed = crawlers.parseNowcoderProblem(html);
  assert.equal(parsed.tests.length, 1);
  assert.match(parsed.description, /^计算多组整数/);
  assert.doesNotMatch(parsed.description, /^\s+/);
  assert.ok(parsed.input_format.length > 0);
  assert.ok(parsed.output_format.length > 0);
});

test('statement：旧题面中的牛客公式图片在渲染前转换为 KaTeX 公式', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const loaded = statement.problemToMarkdown(
    {
      title: 'B-A+B(2)',
      difficulty: 'easy',
      time_limit: 1000,
      memory_limit: 256,
      tags: ['牛客'],
      description: '计算 a+b\n\n\t\t数据范围满足 ![](https://www.nowcoder.com/equation?tex=1%20%5Cle%20t%20%5Cle%20100%20%5C)',
      input_format: '输入第一行一个数 ![](https://hr.nowcoder.com/equation?tex=n)\n接下来每行两个数',
      output_format: '输出 a+b 的结果',
      tests: [{ input: '2\n1 5\n10 20', output: '6\n30' }],
    },
    { preview: true },
  );
  assert.doesNotMatch(loaded, /equation\?/);
  assert.match(loaded, /\$1 \\le t \\le 100\$/);
  assert.match(loaded, /\$n\$/);
  assert.match(loaded, /## 输入格式/);
  assert.match(loaded, /## 输出格式/);
  assert.match(loaded, /## 样例/);

  globalThis.markdownit = require('../media/vendor/markdown-it/markdown-it.min.js');
  globalThis.katex = require('../media/vendor/katex/katex.min.js');
  globalThis.ATTUtil = {
    escapeHtml(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    },
  };
  require('../media/rich-text.js');
  const rendered = globalThis.ATTRichText.render(loaded);
  assert.match(rendered, /class="katex"/);
  assert.doesNotMatch(rendered, /equation\?/);
});
