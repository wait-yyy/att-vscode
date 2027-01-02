'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNowcoderProblem, crawlNowcoderSingle, crawlNowcoderContest } = require('../src/platforms/nowcoder/crawler');
const { reformatNowcoderSections } = require('../src/engine/utils/nowcoder-format');
const { problemToMarkdown } = require('../src/core/statement');
const { saveCrawl, mergeStatement } = require('../src/application/crawl');

const url = 'https://ac.nowcoder.com/acm/contest/123/B';
const page = (body, rest = '') => '<title>测试_牛客网</title><div class="subject-describe"><div class="subject-question">' +
  body + '</div>' + rest + '</div>';
const equation = tex => '<img alt="公式" src="//www.nowcoder.com/equation?x=1&amp;tex=' + encodeURIComponent(tex) + '">';
const blocked = page('报名后才能查看题目');
const good = page('左' + equation('x < y') + '中间的正文' + equation('y > z') + '右');

test('牛客公式图片、未转义小于号与普通图片按原顺序跨段落保留', () => {
  const markers = '\uE1000\uE101\uE2020\uE203\uE2041\uE205\uE2100\uE2110\uE212';
  const html = page('<div>首段 &amp; &#x394;<div>左' + equation('x < y') + '中间的正文' + equation('y > z') +
    '右<br>下一行</div></div><div>$a<b$ 仍在 $b>c$，\\(x &lt; y\\)，\\[a &gt; b\\]</div>' +
    '<p>图前<img alt="图[1] > 0" src="/images/a(1).png?v=1&amp;n=2">图后</p>' +
    '<div>' + equation('1 &lt; n') + ' 与 ' + equation('a+b') + '</div><p>' + markers + '</p>');
  const parsed = parseNowcoderProblem(html);
  assert.equal(parsed.description, [
    '首段 & Δ', '左$x < y$中间的正文$y > z$右\n下一行', '$a<b$ 仍在 $b>c$，$x < y$，$$a > b$$',
    '图前![图\\[1\\] > 0](https://ac.nowcoder.com/images/a%281%29.png?v=1&n=2)图后',
    '$1 < n$ 与 $a+b$', markers,
  ].join('\n\n'));
});

test('牛客公式允许定界符内空格，金额、小数及 pre 嵌套 div 的换行保留', () => {
  const p = parseNowcoderProblem(page('<p>1.25 元，$5 和 $10</p><p>$ x<y $ 中间 $ y>z $</p>' +
    '<pre>第一行<div>第二行</div>第三行</pre>'));
  assert.equal(p.description, '1.25 元，$5 和 $10\n\n$x<y$ 中间 $y>z$\n\n第一行\n第二行\n第三行');
});

test('牛客内外分区、pre 图文、两个样例说明及其后备注和范围同时保留', () => {
  const html = page('正文<h2>输入描述：</h2><pre>首行' + equation('n') + '<br>第二行<img src="//img.example/a.png">尾</pre>',
    '<h2>输出描述:</h2><pre>输出<img src="/out.png">和' + equation('m > 1') + '</pre>' +
    [1, 2].map(i => '<div class="question-oi"><div class="question-oi-hd">示例' + i + '</div>' +
      '<div class="question-oi-mod"><h2>输入</h2><a>复制</a><textarea data-clipboard-text-id="input' + i + '">&lt;' + i + '</textarea><pre>重复</pre></div>' +
      '<div class="question-oi-mod"><h2>输出</h2><textarea data-clipboard-text-id="output' + i + '">' + i + '</textarea></div>' +
      '<div class="question-oi-mod"><h2>说明</h2><div><pre>解释' + i + equation('x<' + i) + '<img src="/ex' + i + '.png"></pre></div></div></div>').join('') +
    '<h2>备注:</h2><div><div>第一条</div>第二条</div><h2>数据范围</h2><pre>1 &lt; n &lt; 9</pre><h2>提示</h2>末尾') +
    '<div class="terminal-topic-wrap">无关讨论</div>';
  const parsed = parseNowcoderProblem(html);
  assert.equal(parsed.description, '正文');
  assert.equal(parsed.input_format, '首行$n$\n第二行![](https://img.example/a.png)尾');
  assert.equal(parsed.output_format, '输出![](https://ac.nowcoder.com/out.png)和$m > 1$');
  assert.deepEqual(parsed.tests, [{ input: '<1', output: '1' }, { input: '<2', output: '2' }]);
  assert.match(parsed.hint, /样例 1 说明[\s\S]*解释1\$x<1\$.*ex1\.png[\s\S]*样例 2 说明[\s\S]*解释2\$x<2\$.*ex2\.png/);
  assert.match(parsed.hint, /第一条\s+第二条[\s\S]*数据范围[\s\S]*1 < n < 9\s+末尾$/);
  assert.doesNotMatch(parsed.hint, /复制|重复|无关讨论/);
});

test('牛客列表、表格、独立公式及代码经过多次格式化和预览保持稳定', () => {
  const code = 'if (x < y && y > z) {\n    print("$x$");\n\n\n数据范围：代码原文\n1.不重排\n参考代码可见原课程题目列表\n}';
  const html = page('<ol><li>第一项' + equation('a<b') + '</li><li>第二项</li></ol>' +
    '<table><tr><th>列一</th><th>列二</th></tr><tr><td>甲|乙</td><td>' + equation('|x|') + '</td></tr></table>' +
    '<div>$$\\sum_{i=1}^n i$$</div><p><code>\\textbf{字面值} $k$</code>，价格 $\\text{\\$}5$</p>' +
    '<pre><code>' + code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</code></pre>' +
    '<div>数据范围：$n &lt; 9$</div>');
  const p = parseNowcoderProblem(html);
  assert.match(p.description, /1\. 第一项\$a<b\$\n2\. 第二项/);
  assert.ok(p.description.includes('| 列一 | 列二 |\n| --- | --- |\n| 甲\\|乙 | $|x|$ |'));
  assert.ok(p.description.includes('$$\\sum_{i=1}^n i$$'));
  assert.ok(p.description.includes('`\\textbf{字面值} $k$`，价格 $\\text{\\$}5$'));
  assert.ok(p.description.includes('```\n' + code + '\n```'));
  assert.equal(p.hint, '数据范围：$n < 9$');
  let sections = { description: p.description, input_format: '', output_format: '', hint: p.hint };
  for (let i = 0; i < 4; i++) {
    const next = reformatNowcoderSections(sections);
    assert.deepEqual(next, sections);
    sections = next;
  }
  for (const source of ['nowcoder', 'companion']) {
    const preview = problemToMarkdown({ ...p, source, source_url: url, constraints: p.hint }, { preview: true });
    assert.ok(preview.includes(p.description));
    assert.ok(preview.includes(p.hint));
  }
});

test('牛客 prettyprint 图文、嵌套列表和无外框的样例标题不会变成代码或输入输出格式', () => {
  const html = page('<pre class="prettyprint">图<img src="/pic.png"><br>' + equation('\\text{\\$}') + '</pre>' +
    '<ol><li><p>第一项</p></li><li>第二项<ul><li>子项</li></ul></li></ol>',
    '<h2>样例1</h2><h3>输入</h3><pre>1</pre><h3>输出</h3><pre>2</pre><h3>说明</h3><p>加一</p>' +
    '<div class="js-sample-io"><h2>输入</h2><pre>3</pre><h2>输出</h2><pre>4</pre></div><h2>备注</h2>结束');
  const p = parseNowcoderProblem(html);
  assert.equal(p.description, '图![](https://ac.nowcoder.com/pic.png)\n$\\text{\\$}$\n\n1. 第一项\n2. 第二项\n   - 子项');
  assert.equal(p.input_format + p.output_format, '');
  assert.deepEqual(p.tests, [{ input: '1', output: '2' }, { input: '3', output: '4' }]);
  assert.match(p.hint, /样例 1 说明[\s\S]+加一[\s\S]+结束/);
});

test('牛客 HTTP 200 的登录、报名、权限、空壳及占位页均在返回题目前拒绝', async () => {
  for (const data of [
    '<title>正常题名_牛客网</title><div>报名后才能查看题目</div>',
    '<title>登录_牛客网</title><form>登录</form>', page('请先登录后查看题目'), blocked, page('您没有权限查看此题'),
    page('暂无权限'), page('无权访问'), page('请参考原题页面'), page('&nbsp;<br>&#8203;', '<h2>输入描述</h2>输入'),
    page('您还没有报名该场比赛'), page('您暂无该题的查看权限'), '<div class="subject-question"></div><div>评论</div>',
  ]) {
    assert.throws(() => parseNowcoderProblem(data), /登录|报名|权限|题面为空/);
    await assert.rejects(crawlNowcoderSingle(url, { requestImpl: async () => ({ status: 200, data }) }), /牛客题面/);
  }
  const real = '<nav>请先登录</nav>' + page('给出一张无权图，统计未报名人数。') + '<script>报名后才能查看题目</script>';
  assert.equal(parseNowcoderProblem(real).description, '给出一张无权图，统计未报名人数。');
});

test('牛客整场仅接收有效题目，全部失败时报错，单题与批量结果一致', async () => {
  let allow = true;
  const requestImpl = async address => {
    const path = new URL(address).pathname;
    if (path.endsWith('/problem-list')) return { status: 200, data: { data: [{ index: 'A' }, { index: 'B' }] } };
    return { status: 200, data: allow && path.endsWith('/B') ? good : blocked };
  };
  const single = await crawlNowcoderSingle(url, { requestImpl });
  const all = await crawlNowcoderContest('123', { requestImpl });
  assert.equal(all.total, 2);
  assert.deepEqual(all.problems, [single]);
  assert.equal(single.description, '左$x < y$中间的正文$y > z$右');
  allow = false;
  await assert.rejects(crawlNowcoderContest('123', { requestImpl }), /全部获取失败/);
});

test('牛客保存和刷新拒绝翻译后产生的占位正文，不进入题库写事务', () => {
  const store = { transaction() { assert.fail('不应写入'); } };
  const old = { id: 1, source_url: url, description: '有效正文' };
  for (const description of ['请参考原题页面', '报名后才能查看题目', '']) {
    const result = { title: '错误页', description, source_url: url };
    assert.throws(() => mergeStatement(store, old, result), /牛客题面/);
    assert.throws(() => saveCrawl(store, { target: 'nc-single', url }, result), /牛客题面/);
    assert.throws(() => saveCrawl(store, { target: 'nc-contest', contestId: '123' }, { problems: [result] }), /牛客题面/);
  }
});
