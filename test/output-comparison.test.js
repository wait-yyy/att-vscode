'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compareOutputs, normalizeOutput } = require('../src/core/output-comparison');
const { runTests } = require('../src/core/judge');
const evaluator = require('../src/engine/services/evaluator');

function at(side) {
  return [side.line, side.column, side.fragment, side.eof];
}

test('首差按原文定位，下一处按需计算，重复数字不影响首差', () => {
  const result = compareOutputs('1 2 3 4 5', '1 2 8 4 5');
  assert.equal(result.mode, 'cph');
  assert.equal(result.equal, false);
  const first = result.firstDifference;
  assert.equal(first.kind, 'changed');
  assert.deepEqual(at(first.expected), [1, 5, '3', false]);
  assert.deepEqual(at(first.actual), [1, 5, '8', false]);
  assert.equal(result.nextDifference(), null);

  const repeated = compareOutputs('1 2 3 4 5', '1 2 8 4 3');
  assert.equal(repeated.firstDifference.actual.fragment, '8');
  const next = repeated.nextDifference();
  assert.deepEqual(at(next.actual), [1, 9, '3', false]);
  assert.deepEqual(repeated.nextDifference(repeated.firstDifference), next);
  assert.equal(repeated.nextDifference(next), null);
});

test('CPH 与旧 normalizeOutput 一致，只去行末空格、Tab 和两端空行', () => {
  assert.equal(require('../src/core/statement').normalizeOutput, normalizeOutput);
  const result = compareOutputs(' \r\n\t\r  3 \t\r\r4\t \n', '  3\n\n4');
  assert.equal(result.expected, '  3\n\n4');
  assert.equal(result.equal, true);
  assert.equal(result.firstDifference, null);
  assert.equal(result.nextDifference(), null);
  for (const [a, b] of [[' 1', '1'], ['1  2', '1 2'], ['a\tb', 'a b'], ['a\n\nb', 'a\nb'],
    ['1', '1.0'], ['2', '2.000000001'], ['x\u00a0', 'x'], ['x \u2028y', 'x\u2028y'], ['é', 'e\u0301']]) {
    assert.equal(compareOutputs(a, b).equal, false);
  }
  assert.equal(compareOutputs(null, ' \n\r\t').equal, true);
  assert.equal(compareOutputs('', undefined).equal, true);
  assert.throws(() => compareOutputs('1', '1', { mode: 'float' }), RangeError);
});

test('严格模式只统一换行，行尾空白、前后空行和末次换行均参与判定', () => {
  const strict = (a, b) => compareOutputs(a, b, { mode: 'strict' });
  assert.equal(strict('a\r\nb\rc', 'a\nb\nc').equal, true);
  const result = strict('a \t\r\nb', 'a\nb');
  assert.equal(result.mode, 'strict');
  assert.equal(result.firstDifference.kind, 'missing');
  assert.deepEqual(at(result.firstDifference.expected), [1, 2, ' \t', false]);
  assert.deepEqual(at(result.firstDifference.actual), [1, 2, '', false]);
  assert.equal(result.nextDifference(), null);
  assert.equal(strict('x ', 'x').firstDifference.actual.eof, true);
  assert.equal(strict('\r\nx', 'x').firstDifference.expected.fragment, '\n');
  assert.deepEqual(at(strict('x', 'x\r\n').firstDifference.actual), [1, 2, '\n', false]);
});

test('两侧各自映射 CRLF、CR、前导空行和行尾空白，按 Unicode 码点计列', () => {
  const a = ' \r\n\t\r前 \t\r\n😀e\u0301\t猫 ok  \r尾';
  const b = '\n前\n😀e\u0301\t虎 ok\t\n末';
  const result = compareOutputs(a, b);
  const first = result.firstDifference;
  assert.deepEqual(at(first.expected), [4, 5, '猫', false]);
  assert.deepEqual(at(first.actual), [3, 5, '虎', false]);
  assert.equal(first.expected.rawOffset, a.indexOf('猫'));
  assert.equal(first.expected.offset, result.expected.indexOf('猫'));
  assert.equal(first.actual.rawOffset, b.indexOf('虎'));
  const next = result.nextDifference();
  assert.deepEqual(at(next.expected), [5, 1, '尾', false]);
  assert.deepEqual(at(next.actual), [4, 1, '末', false]);
  assert.equal(next.expected.rawOffset, a.indexOf('尾'));
  assert.equal(next.actual.rawOffset, b.indexOf('末'));
  assert.equal(result.nextDifference(next), null);
  const emoji = compareOutputs('a😄b', 'a😅b').firstDifference;
  assert.deepEqual(at(emoji.expected), [1, 2, '😄', false]);
  assert.equal(emoji.expected.end.column, 3);
  assert.equal(emoji.actual.end.rawOffset, 3);
});

test('缺行、连续插行和行内缺字后重新对齐，下一处保留独立行列', () => {
  const missing = compareOutputs('第1行\n第2行\n第3行', '第1行\n第3行');
  assert.equal(missing.firstDifference.kind, 'missing');
  assert.deepEqual(at(missing.firstDifference.expected), [2, 1, '第2行\n', false]);
  assert.deepEqual(at(missing.firstDifference.actual), [2, 1, '', false]);
  assert.equal(missing.nextDifference(), null);

  const inserted = compareOutputs('A\nB\nC1', '\r\nA \r\nX  \rY\rB\nC2');
  const first = inserted.firstDifference;
  assert.equal(first.kind, 'extra');
  assert.deepEqual(at(first.actual), [3, 1, 'X\nY\n', false]);
  assert.deepEqual(at(first.expected), [2, 1, '', false]);
  const next = inserted.nextDifference();
  assert.deepEqual(at(next.expected), [3, 2, '1', false]);
  assert.deepEqual(at(next.actual), [6, 2, '2', false]);
  assert.equal(inserted.nextDifference(next), null);

  const inline = compareOutputs('a b\tc', 'ab\tc');
  assert.equal(inline.firstDifference.kind, 'missing');
  assert.equal(inline.firstDifference.expected.fragment, ' ');
  assert.equal(inline.nextDifference(), null);
  const changed = compareOutputs('aX\nZ', 'aBB\nZ');
  assert.equal(changed.firstDifference.actual.fragment, 'BB');
  assert.equal(changed.nextDifference(), null);
});

test('空输出、缺少后缀与多余后缀显式标记原文 EOF，换行定位到分隔符', () => {
  const missing = compareOutputs('x', '').firstDifference;
  assert.equal(missing.kind, 'missing');
  assert.deepEqual(at(missing.actual), [1, 1, '', true]);
  const extra = compareOutputs('x \r\n\t', 'xy').firstDifference;
  assert.equal(extra.kind, 'extra');
  assert.deepEqual(at(extra.expected), [2, 2, '', true]);
  assert.equal(extra.expected.rawOffset, 5);
  assert.deepEqual(at(extra.actual), [1, 2, 'y', false]);
  const newline = compareOutputs('a \t\r\nb', 'a').firstDifference;
  assert.deepEqual(at(newline.expected), [1, 4, '\nb', false]);
  assert.deepEqual(at(newline.actual), [1, 2, '', true]);
});

test('接近 2 MiB 的长行、多行与长空白只返回有界片段，能跳到末端差异', () => {
  const size = evaluator.MAX_OUTPUT_BYTES;
  const prefix = ' '.repeat(size - 8);
  const long = compareOutputs('1' + prefix + '2 x', '1' + prefix + '3 y');
  assert.equal(long.firstDifference.expected.column, size - 6);
  assert.equal(long.nextDifference().actual.column, size - 4);
  const repeated = 'a \r\n'.repeat(size / 4 - 2);
  const rows = compareOutputs('X\n' + repeated + 'z', 'Y\n' + repeated + 'w');
  assert.equal(rows.firstDifference.expected.fragment, 'X');
  assert.equal(rows.nextDifference().actual.line, size / 4);
  const tail = compareOutputs('', '😀'.repeat(size / 4));
  assert.equal(tail.firstDifference.actual.fragment, '😀'.repeat(64));
  assert.equal(tail.firstDifference.actual.truncated, true);
  assert.equal(tail.firstDifference.actual.end.column, size / 4 + 1);
  assert.ok(JSON.stringify(tail).length < 1500);
  assert.equal(tail.nextDifference(), null);
});

test('runTests 选择严格模式，保留旧字段和异常、整组停止的优先级', async t => {
  const input = { language: 'python', sourceCode: 'print(1)', tests: [{ input: 'a', output: '1' }] };
  const row = { stdout: '1 \r\n', code: 0, time: 2 };
  let batch = { results: [row] };
  t.mock.method(evaluator, 'handleRunBatch', async () => batch);
  const ac = await runTests(input);
  assert.equal(ac.verdict, 'AC');
  assert.equal(ac.cases[0].actual, '1');
  assert.equal(ac.cases[0].comparison.equal, true);
  const wa = await runTests({ ...input, comparisonMode: 'strict' });
  assert.equal(wa.verdict, 'WA');
  assert.equal(wa.cases[0].actual, '1 \n');
  assert.equal(wa.cases[0].comparison.mode, 'strict');
  assert.equal(wa.cases[0].comparison.firstDifference.kind, 'extra');
  for (const [verdict, flags] of [['RE', { code: 1 }], ['RE', { code: null }],
    ['OLE', { outputExceeded: true, code: -1 }], ['TLE', { timeOut: true, outputExceeded: true, code: -1 }]]) {
    batch = { results: [{ ...row, ...flags }] };
    const result = await runTests(input);
    assert.equal(result.verdict, verdict);
    assert.equal(result.cases[0].pass, false);
    assert.equal(result.cases[0].comparison, null);
  }
  for (const stopped of ['TLE', 'OLE']) {
    batch = { results: [row], stopped };
    assert.equal((await runTests(input)).verdict, stopped);
  }
  batch = { error: 'compile error', stage: 'compile' };
  const ce = await runTests(input);
  assert.equal(ce.verdict, 'CE');
  assert.deepEqual(ce.cases, []);
});
