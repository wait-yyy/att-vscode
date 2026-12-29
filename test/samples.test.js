'use strict';

// 各 OJ 样例解析专项测试：覆盖「只解析到部分样例 / 多行样例被拼成一行 / 新排版拿不到样例」等回归。

const test = require('node:test');
const assert = require('node:assert/strict');

const crawlers = require('../src/engine/services/oj-crawlers');
const { parseCodeforcesProblemHtml, extractPreText } = require('../src/engine/utils/codeforces-html');
const { parseLuoguSamples } = require('../src/engine/services/luogu');

test('QOJ 新版排版（h2 分节 / h3 Input N、Output N）解析全部样例', () => {
  const html = `<html><body>
    <h1 class="page-header">#1000. Library Checker</h1>
    <div class="uoj-content">
      <div class="text-center">Time Limit: 5 s</div>
      <div class="text-center">Memory Limit: 512 MB</div>
      <article class="uoj-article top-buffer-md">
        <h2>Statement</h2>
        <p>Given a graph, decompose it.</p>
        <h2>Input</h2>
        <p>First line contains $N$ $M$.</p>
        <h2>Output</h2>
        <p>Print the answer.</p>
        <h2>Example</h2>
        <h3>Input 1</h3>
        <pre><code class="sh_plain">4 5
0 2
0 1</code></pre>
        <h3>Output 1</h3>
        <pre><code class="sh_plain">3
2 0 2</code></pre>
        <h3>Input 2</h3>
        <pre><code class="sh_plain">1 0</code></pre>
        <h3>Output 2</h3>
        <pre><code class="sh_plain">1
1</code></pre>
      </article>
    </div>
  </body></html>`;
  const parsed = crawlers.parseQojStatement(html);
  assert.equal(parsed.tests.length, 2);
  assert.deepEqual(parsed.tests[0], { input: '4 5\n0 2\n0 1', output: '3\n2 0 2' });
  assert.deepEqual(parsed.tests[1], { input: '1 0', output: '1\n1' });
  assert.match(parsed.inputFormat, /First line/);
  assert.match(parsed.outputFormat, /Print the answer/);
  assert.match(parsed.description, /decompose it/);
});

test('QOJ 旧版 h3 样例 + h4 input/output 与题干样例标记并存', () => {
  const html = `<html><body><article class="uoj-article">
    <h3>题目描述</h3><p>求网格简单回路。</p>
    <h3>输入格式</h3><p>第一行四个数。</p>
    <h3>输出格式</h3><p>输出 Q 行。</p>
    <h3>样例一</h3>
    <h4>input</h4><pre>1 2
3 4</pre>
    <h4>output</h4><pre>5
6</pre>
    <h3>样例二</h3>
    <h4>input</h4><pre>7 8</pre>
    <h4>output</h4><pre>9</pre>
  </article></body></html>`;
  const parsed = crawlers.parseQojStatement(html);
  assert.equal(parsed.tests.length, 2);
  assert.deepEqual(parsed.tests[0], { input: '1 2\n3 4', output: '5\n6' });
  assert.deepEqual(parsed.tests[1], { input: '7 8', output: '9' });
});

test('QOJ 中文时间/空间限制（含 LaTeX \\mathrm 包裹）', () => {
  const html = `<html><body><article class="uoj-article">
    <h2>样例 1</h2>
    <h3>input</h3><pre>1</pre>
    <h3>output</h3><pre>2</pre>
    <p>时间限制：$2\\,\\mathrm{s}$</p>
    <p>空间限制：$256\\,\\mathrm{MB}$</p>
  </article></body></html>`;
  const parsed = crawlers.parseQojStatement(html);
  assert.equal(parsed.timeLimit, 2000);
  assert.equal(parsed.memoryLimit, 256);
  assert.equal(parsed.tests.length, 1);
});

test('Codeforces 样例：逐行 div 展示时保留换行，多组样例全部提取', () => {
  const preHtml = `<pre><div class="test-example-line test-example-line-even">4 5</div><div class="test-example-line test-example-line-odd">1 2 3</div><div class="test-example-line test-example-line-even">4 5</div><div class="test-example-line test-example-line-odd">6 7</div></pre>`;
  assert.equal(extractPreText(preHtml), '4 5\n1 2 3\n4 5\n6 7');

  const page = `<div class="problem-statement">
    <div class="header"><div class="title">A. Test</div>
      <div class="time-limit"><div class="property-title">time limit per test</div>2 seconds</div>
      <div class="memory-limit"><div class="property-title">memory limit per test</div>256 megabytes</div>
    </div>
    <div><p>Add two numbers.</p></div>
    <div class="input-specification"><div class="section-title">Input</div><p>Two ints.</p></div>
    <div class="output-specification"><div class="section-title">Output</div><p>Sum.</p></div>
    <div class="sample-tests"><div class="section-title">Examples</div>
      <div class="sample-test">
        <div class="input"><div class="title">Input</div><pre><div class="test-example-line">1 2</div></pre></div>
        <div class="output"><div class="title">Output</div><pre><div class="test-example-line">3</div></pre></div>
        <div class="input"><div class="title">Input</div><pre>10 20</pre></div>
        <div class="output"><div class="title">Output</div><pre>30</pre></div>
      </div>
    </div>
    <div class="note"><div class="section-title">Note</div><p>None.</p></div>
  </div>`;
  const parsed = parseCodeforcesProblemHtml(page);
  assert.equal(parsed.timeLimit, 2000);
  assert.equal(parsed.memoryLimit, 256);
  assert.equal(parsed.tests.length, 2);
  assert.deepEqual(parsed.tests[0], { input: '1 2', output: '3' });
  assert.deepEqual(parsed.tests[1], { input: '10 20', output: '30' });
});

test('HDU 多行样例：div 换行不丢失，多个样例面板全部提取', () => {
  const html = `<html><body><h1>A + B</h1>
    <font color=red>Time Limit: 1000/1000 MS (Java/Others) Memory Limit: 32768/32768 K (Java/Others)</font>
    <div class=panel_title>Problem Description</div><div class=panel_content>Calculate A + B.</div>
    <div class=panel_title>Input</div><div class=panel_content>Each line has two integers.</div>
    <div class=panel_title>Output</div><div class=panel_content>Print sum.</div>
    <div class=panel_title>Sample Input</div><div class=panel_content><pre><div style="font-family:Courier New,Courier,monospace;">1 5
10 20
</div></pre></div>
    <div class=panel_title>Sample Output</div><div class=panel_content><pre><div style="font-family:Courier New,Courier,monospace;">6
30
</div></pre></div>
    <div class=panel_title>Sample Input</div><div class=panel_content><pre><div>100</div><div>200</div></pre></div>
    <div class=panel_title>Sample Output</div><div class=panel_content><pre><div>300</div><div>400</div></pre></div>
    <div class=panel_title>Author</div><div class=panel_content>HDOJ</div>
  </body></html>`;
  const parsed = crawlers.parseHduProblem(html);
  assert.equal(parsed.tests.length, 2);
  assert.deepEqual(parsed.tests[0], { input: '1 5\n10 20', output: '6\n30' });
  assert.deepEqual(parsed.tests[1], { input: '100\n200', output: '300\n400' });
});

test('牛客样例：多个 textarea 全部提取，且兼容旧 DOM 块', () => {
  const html = `<html><body>
    <div class="question-oi">
      <div class="question-oi-bd">
        <div class="question-oi-mod"><h2>输入</h2><textarea data-clipboard-text-id="input1">1 2</textarea></div>
        <div class="question-oi-mod"><h2>输出</h2><textarea data-clipboard-text-id="output1">3</textarea></div>
      </div>
    </div>
    <div class="question-oi">
      <div class="question-oi-bd">
        <div class="question-oi-mod"><h2>输入</h2><textarea data-clipboard-text-id="input2">4 5
6 7</textarea></div>
        <div class="question-oi-mod"><h2>输出</h2><textarea data-clipboard-text-id="output2">9
13</textarea></div>
      </div>
    </div>
  </body></html>`;
  const tests = crawlers.extractNowcoderSamples(html);
  assert.equal(tests.length, 2);
  assert.deepEqual(tests[0], { input: '1 2', output: '3' });
  assert.deepEqual(tests[1], { input: '4 5\n6 7', output: '9\n13' });

  // 没有 textarea 时走 DOM 块解析，且不应被嵌套 div 截断
  const dom = `<html><body>
    <div class="question-oi"><div class="question-oi-bd">
      <div class="question-oi-mod"><h2>输入</h2><div class="question-oi-cont"><pre>a
b</pre></div></div>
      <div class="question-oi-mod"><h2>输出</h2><div class="question-oi-cont"><pre>c
d</pre></div></div>
    </div></div>
    <div class="question-oi"><div class="question-oi-bd">
      <div class="question-oi-mod"><h2>输入</h2><div class="question-oi-cont"><pre>e</pre></div></div>
      <div class="question-oi-mod"><h2>输出</h2><div class="question-oi-cont"><pre>f</pre></div></div>
    </div></div>
  </body></html>`;
  const domTests = crawlers.extractNowcoderSamples(dom);
  assert.deepEqual(domTests, [
    { input: 'a\nb', output: 'c\nd' },
    { input: 'e', output: 'f' },
  ]);
});

test('Luogu 样例：数组与对象结构都支持，保留缩进', () => {
  const fromArrays = parseLuoguSamples({ samples: [['1 2\n3 4', '5\n6'], ['  x', '  y']] });
  assert.deepEqual(fromArrays, [
    { input: '1 2\n3 4', output: '5\n6' },
    { input: '  x', output: '  y' },
  ]);
  const fromObjects = parseLuoguSamples({ samples: [{ input: 'a\\nb', output: 'c\\n' }, { in: '1', out: '2' }] });
  assert.deepEqual(fromObjects, [
    { input: 'a\nb', output: 'c' },
    { input: '1', output: '2' },
  ]);
});

test('AtCoder 样例：按出现顺序配对，无编号标题也能集成完整样例', () => {
  const html = `<html><body><span class="lang-en">
    <span class="lang-en">
      <h3>Problem Statement</h3><p>Do something.</p>
      <h3>Constraints</h3><p>All good.</p>
      <h3>Input</h3><p>Input format.</p>
      <h3>Output</h3><p>Output format.</p>
      <h3>Sample Input</h3><pre>1 2
3 4</pre>
      <h3>Sample Output</h3><pre>5
6</pre>
      <h3>Sample Input</h3><pre>7 8</pre>
      <h3>Sample Output</h3><pre>9
10</pre>
      <h3>Sample Input 0</h3><pre>0</pre>
      <h3>Sample Output 0</h3><pre>0</pre>
    </span>
  </span></body></html>`;
  const parsed = crawlers.parseAtCoderStatement(html);
  assert.equal(parsed.tests.length, 3);
  assert.deepEqual(parsed.tests[0], { input: '1 2\n3 4', output: '5\n6' });
  assert.deepEqual(parsed.tests[1], { input: '7 8', output: '9\n10' });
  assert.deepEqual(parsed.tests[2], { input: '0', output: '0' });
});
