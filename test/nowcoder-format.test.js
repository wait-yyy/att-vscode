'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const fmt = require('../src/engine/utils/nowcoder-format');
const crawlers = require('../src/engine/services/oj-crawlers');
const statement = require('../src/core/statement');

test('牛客标题重排：去掉 _牛客网 与比赛名后缀', () => {
  assert.equal(fmt.cleanNowcoderTitle('A-年轮广场_牛客网'), 'A-年轮广场');
  assert.equal(fmt.cleanNowcoderTitle('A-收集纸片_牛客算法周周练7（重现赛）@0123_牛客网'), 'A-收集纸片');
  assert.equal(fmt.cleanNowcoderTitle('E-Tree Transform_第 45 届国际大学生程序设计竞赛（ICPC）亚洲区域赛（济南）（重现赛）@RRRR_牛客网'), 'E-Tree Transform');
  assert.equal(fmt.cleanNowcoderTitle('Matrix Equation - 牛客网'), 'Matrix Equation');
  assert.equal(fmt.cleanNowcoderTitle('D-A+B(4)'), 'D-A+B(4)');
});

test('牛客横幅清理：移除「查看正确代码」与参考代码 URL 行', () => {
  const md = [
    '计算一系列数的和',
    '',
    '打开以下链接可以查看正确的代码',
    '',
    '```',
    'https://ac.nowcoder.com/acm/contest/5657#question',
    '```',
    '',
    '参考代码可见原课程题目列表：https://ac.nowcoder.com/acm/contest/5657#question',
    '',
    '数据范围：$1 \\le t \\le 1000$',
  ].join('\n');
  const out = fmt.stripNowcoderBanner(md);
  assert.doesNotMatch(out, /打开以下链接|参考代码可见|#question/);
  assert.match(out, /计算一系列数的和/);
  assert.match(out, /数据范围：\$1 \\le t \\le 1000\$/);
});

test('牛客公式重排：中文标点修正、裸 TeX 转换、行内代码不误伤', () => {
  assert.equal(fmt.sanitizeMathTex('0 \\leq a,b,p \\leq 10^9 ，p>0\\'), '0 \\leq a,b,p \\leq 10^9 , p>0');
  assert.equal(fmt.sanitizeMathTex('n \\in \\mathbb{N} ，且 n>0'), 'n \\in \\mathbb{N} , \\text{且} n>0');
  const out = fmt.normalizeBareTex('one of \\texttt{w, b, s, z}, \\textbf{important} and `\\texttt{keep}` with $0 \\leq a \\leq 9 ，a>0$');
  assert.match(out, /one of `w, b, s, z`/);
  assert.match(out, /\*\*important\*\*/);
  assert.match(out, /`\\texttt\{keep\}`/);
  assert.match(out, /\$0 \\leq a \\leq 9 , a>0\$/);
});

test('牛客公式升级：单独成行的长公式转 $$ 块级公式，短公式保持行内', () => {
  const md = [
    '$Z_{i,j}=(\\sum_{k=1}^{N}X_{i,k}Y_{k,j})~mod~2$',
    '',
    '$D_{i,j}=X_{i,j}Y_{i,j}$',
    '',
    '$n$',
  ].join('\n');
  const out = fmt.upgradeDisplayMath(md);
  assert.match(out, /^\$\$Z_\{i,j\}/m);
  assert.match(out, /^\$D_\{i,j\}=X_\{i,j\}Y_\{i,j\}\$$/m);
  assert.match(out, /^\$n\$$/m);
});

test('牛客列表与代码块重排：补齐有序列表空格，围栏代码块保持原样', () => {
  const md = ['1.第一段', '2.第二段', '', '```text', '1.不改动', '```', '', '3.第三段'].join('\n');
  const out = fmt.reformatMarkdown(md);
  assert.match(out, /^1\. 第一段$/m);
  assert.match(out, /^2\. 第二段$/m);
  assert.match(out, /^3\. 第三段$/m);
  assert.match(out, /```text\n1\.不改动\n```/);
});

test('牛客分区重排：数据范围从题目描述移入提示，横幅与裸 TeX 清理', () => {
  const out = fmt.reformatNowcoderSections({
    description: [
      '计算一系列数的和',
      '',
      '打开以下链接可以查看正确的代码',
      '',
      '```',
      'https://ac.nowcoder.com/acm/contest/5657#question',
      '```',
      '',
      '数据范围：数据组数满足 $1 \\le t \\le 1000$',
    ].join('\n'),
    input_format: '输入 \n1.第一行 t\n2.接下来 t 行，包含 \\texttt{a,b}',
    output_format: '输出答案',
    hint: '注意读到文件结束',
  });
  assert.equal(out.description, '计算一系列数的和');
  assert.match(out.input_format, /^1\. 第一行 t$/m);
  assert.match(out.input_format, /`a,b`/);
  assert.match(out.hint, /数据范围：数据组数满足 \$1 \\le t \\le 1000\$/);
  assert.match(out.hint, /注意读到文件结束/);
  assert.doesNotMatch(out.description, /#question|数据范围/);
});

test('牛客整题解析集成：标题 / 描述 / 数据范围 / 样例均按重排输出', () => {
  const html = `<!DOCTYPE html><html><head><title>E-Tree Transform_第 45 届 ICPC 亚洲区域赛（重现赛）@RRRR_牛客网</title></head><body>
    <div class="subject-item-wrap">时间限制：1秒 空间限制：256M</div>
    <div class="subject-question">
      <div>给出两棵树。</div>
      <div>打开以下链接可以查看正确的代码</div>
      <div><pre class="prettyprint ">https://ac.nowcoder.com/acm/contest/16692#question</pre></div>
      <div>数据范围： <img src="https://www.nowcoder.com/equation?tex=1%20%5Cle%20n%20%5Cle%20100%20%5C"></div>
    </div>
    <h2>输入描述:</h2><pre>第一行一个整数 n</pre>
    <h2>输出描述:</h2><pre>输出 \\texttt{YES} 或 \\texttt{NO}</pre>
    <div class="question-oi">
      <div class="question-oi-mod"><h2>输入</h2><textarea data-clipboard-text-id="input1" style="display:none;">3</textarea></div>
      <div class="question-oi-mod"><h2>输出</h2><textarea data-clipboard-text-id="output1" style="display:none;">YES</textarea></div>
    </div>
  </body></html>`;
  const parsed = crawlers.parseNowcoderProblem(html);
  assert.equal(parsed.title, 'E-Tree Transform');
  assert.equal(parsed.description, '给出两棵树。');
  assert.match(parsed.hint, /数据范围： \$1 \\le n \\le 100\$/);
  assert.match(parsed.output_format, /`YES`/);
  assert.deepEqual(parsed.tests, [{ input: '3', output: 'YES' }]);
});

test('已保存的旧牛客题目：生成题面 Markdown 时同样重排且幂等', () => {
  const legacy = {
    title: 'D-A+B(4)',
    source: 'nowcoder',
    description: [
      '计算一系列数的和',
      '',
      '打开以下链接可以查看正确的代码',
      '',
      '```',
      'https://ac.nowcoder.com/acm/contest/5657#question',
      '```',
      '',
      '数据范围：数据组数满足 $1 \\le t \\le 1000$',
    ].join('\n'),
    input_format: '第一行一个整数 \\texttt{t}',
    output_format: '输出答案',
    constraints: '来源: 牛客 18207（比赛 5657）\n时间限制: 1000 ms\n内存限制: 256 MB',
    tests: [{ input: '1\n1 2', output: '3' }],
  };
  const md = statement.problemToMarkdown(legacy, { preview: true });
  const descBlock = /## 题目描述\n\n([\s\S]*?)\n\n## 输入格式/.exec(md)[1];
  assert.equal(descBlock, '计算一系列数的和');
  assert.doesNotMatch(md, /打开以下链接|#question/);
  assert.match(md, /第一行一个整数 `t`/);
  assert.match(md, /## 数据范围与提示\n\n[\s\S]*数据范围：数据组数满足 \$1 \\le t \\le 1000\$/);
  assert.equal(statement.problemToMarkdown({ ...legacy, description: '计算一系列数的和', constraints: legacy.constraints + '\n\n数据范围：数据组数满足 $1 \\le t \\le 1000$' }, { preview: true }).includes('数据范围：'), true);
});
