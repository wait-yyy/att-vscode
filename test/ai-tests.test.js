'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { kinds, defaults, limits, candidateOptions, importableTests, reviewCandidates } = require('../src/core/test-candidates');
const { generateCandidates, generateOne, candidateReview, selectedTests, replaceCandidate } = require('../src/application/ai-tests');
const testCases = require('../src/engine/services/test-cases');
const { parseCandidates } = testCases;

const target = { problem: {
  title: 'sum', description: '求整数和', input_format: '两个整数', output_format: '输出一个数',
  constraints: '1 <= a <= 9', tests: [{ input: '2 3', output: '5' }],
} };
const config = { provider: 'custom' };
const row = { input: '\n 1  2 \r\n', output: '', intent: '检查空输出' };
const asText = JSON.stringify([row]);
function services(text = asText) {
  return {
    active: () => true, readSource: () => { assert.fail('不应读取源码'); },
    llm: { llmChat: async () => ({ text }) }, testCases,
  };
}

test('候选去重 · 仅统一 CRLF 和非空行的终止换行，保留空行、空输入、制表符和空格原文', () => {
  const disk = { tests: [{ input: 'x\r\ny\n', output: '42\r\n' }] };
  const inputs = ['x\ny', 'x\ny\n\n', ' x\ny', 'x\ny ', 'x\ty', 'x y', 'x  y', '', '\n', '\n\n', '\r', 'x\ry'];
  const candidates = inputs.map(input => ({ input, output: '42' }));
  const state = candidateReview(disk, candidates);
  assert.match(state.review[0].reason, /已有测试 #1 重复/);
  const tests = selectedTests(disk, state);
  assert.deepEqual(tests.map(row => row.input), inputs.slice(1));
  assert.ok(tests.every(row => row.answerSource === 'ai' && row.verified === false));
});

test('候选去重 · 冲突整组阻止，缺失输出不占用后续可导入项，重复记录可追溯', () => {
  const candidates = [['A', '1'], ['B', 'x'], ['B\n', 'x '], ['C', null], ['C', ''], ['C\r\n', '']]
    .map(([input, output]) => ({ input, output }));
  const disk = { tests: [{ input: 'A', output: '2' }] };
  const review = reviewCandidates(candidates, disk.tests);
  assert.deepEqual(review.map(row => row.status), ['conflict', 'conflict', 'conflict', 'missing', 'new', 'duplicate']);
  assert.match(review[0].reason, /答案冲突.*已有测试 #1/);
  assert.match(review[5].reason, /候选 #5/);
  const state = candidateReview(disk, candidates);
  assert.deepEqual(state.selected, [4]);
  for (const selected of [[0], [1], [3], [5], [4, 4], [-1], [], [0.5], ['4']]) {
    assert.throws(() => selectedTests(disk, { ...state, selected }), /请选择/);
  }
});

test('重生成 · 不能绕过总字节限制，导入超上限不允许静默截断', () => {
  const disk = { tests: Array.from({ length: 500 }, () => ({ input: 'a', output: 'b' })) };
  const large = { input: 'x'.repeat(limits.inputBytes), output: 'y'.repeat(limits.outputBytes) };
  const state = candidateReview(disk, [large, { input: 'y', output: '' }, row]);
  assert.throws(() => replaceCandidate(disk, state, 1, large), /96 KiB/);
  assert.deepEqual(state.candidates[1], { input: 'y', output: '' });
  assert.throws(() => selectedTests(disk, state), /500/);
});

test('重生成 · 靠前候选与已选项重复或冲突时保留原选择，正常替换沿用原勾选', () => {
  const disk = { tests: [] };
  const rows = ['B', 'C', 'D'].map(input => ({ input, output: '2' }));
  const state = candidateReview(disk, rows, [1, 2]);
  assert.throws(() => replaceCandidate(disk, state, 0, rows[1]), /已选的 #2.*重复/);
  assert.throws(() => replaceCandidate(disk, state, 0, { input: 'D', output: '3' }), /已选的 #3.*冲突/);
  assert.deepEqual(state.selected, [1, 2]);
  assert.equal(state.candidates[0].input, 'B');
  const next = replaceCandidate(disk, state, 1, { input: 'E', output: '' });
  assert.deepEqual(next.selected, [1, 2]);
  assert.deepEqual(selectedTests(disk, next).map(item => item.input), ['E', 'D']);
});

for (const { id, label } of kinds) {
  test('候选 · ' + label + '策略使用题面、约束、规模与选定源码', async () => {
    const includeCode = id === 'weakness';
    const options = { kind: id, count: 2, scale: 73, requirements: '必须有重复值', includeCode };
    let reads = 0;
    const deps = services();
    deps.readSource = async () => { reads++; return 'mock_source()'; };
    deps.llm.llmChat = async (_, messages, budget) => {
      assert.equal(budget, 8192);
      const prompt = messages[0].content;
      for (const value of [label, '2 组', '73', options.requirements, '求整数和', '两个整数', '输出一个数', '1 <= a <= 9', '2 3']) {
        assert.ok(prompt.includes(value));
      }
      assert.equal(prompt.includes('mock_source()'), includeCode);
      return { text: asText };
    };
    const result = await generateCandidates(deps, target, config, options);
    assert.equal(reads, Number(includeCode));
    assert.deepEqual(result.candidates, [{ ...row, source: { provider: 'AI', kind: id, includeCode }, verified: false }]);
    assert.match(result.issues.join(''), /获得 1 组/);
  });
}

test('候选 · 参数上下界、类型与必需源码在发送前校验', async () => {
  assert.deepEqual(kinds.map(k => k.label), ['基础', '边界', '极端', '随机', '特殊', '易错', '代码弱点', '大规模压力']);
  for (const key of ['scale', 'count']) {
    for (const value of [0, -1, 1.1, '2', NaN, Infinity, limits[key] + 1]) {
      assert.throws(() => candidateOptions({ ...defaults, [key]: value }), /整数/);
    }
    for (const value of [1, limits[key]]) assert.equal(candidateOptions({ ...defaults, [key]: value })[key], value);
  }
  for (const options of [{ kind: '__proto__' }, { kind: 'weakness' }, { requirements: 'x'.repeat(501) }, { includeCode: 1 }]) {
    assert.throws(() => candidateOptions({ ...defaults, ...options }));
  }
  const deps = services();
  deps.llm.llmChat = () => { assert.fail('不应发送'); };
  await assert.rejects(generateCandidates(deps, { problem: { title: '仅标题', description: '  ' } }, config, defaults), /缺少题面/);
  for (const readSource of [() => '\t\n', () => { throw Error('private'); }]) {
    await assert.rejects(generateCandidates({ ...deps, readSource }, target, config, { ...defaults, includeCode: true }), /源码/);
  }
  assert.equal(await generateCandidates({ ...deps, active: () => false }, target, config, defaults), undefined);
});

test('候选 · 同名 Markdown 题面和单项生成，拒绝超额返回', async () => {
  const deps = services();
  deps.llm.llmChat = async (_, messages) => {
    assert.match(messages[0].content, /生成 1 组/);
    assert.match(messages[0].content, /同名题面/);
    return { text: JSON.stringify([row, row]) };
  };
  const result = await generateOne(deps, { problem: {}, statementMarkdown: '同名题面' }, config, defaults);
  assert.equal(result.candidates.length, 1);
  assert.match(result.issues[0], /其余/);
});

test('候选 · 支持围栏、引导语、键名别称、完整对象，保留空白与空串', () => {
  const options = { ...defaults, count: 1 };
  for (const text of [asText, JSON.stringify(row), JSON.stringify({ data: { tests: [row] } }), '\uFEFF前缀 [说明] \n' + asText + ' 完毕',
    '说明\n```JSON\r\n' + asText + '\r\n```\n结束',
    ...['tests', 'test_cases', 'cases', 'testCases', 'candidates', 'data'].map(key =>
      '结果\n```json\n' + JSON.stringify({ [key]: [{ stdin: row.input, expected: '', reason: row.intent }] }) + '\n```')]) {
    const { candidates, issues } = parseCandidates(text, options);
    assert.deepEqual(issues, []);
    assert.deepEqual(importableTests(candidates), [{ input: row.input, output: '' }]);
    assert.equal(candidates[0].intent, row.intent);
  }
});

test('候选 · 缺失输出不转空串，忽略自报的验证状态与脚本，部分可用仍报告问题', () => {
  const result = parseCandidates(JSON.stringify([
    { input: '', stdout: '', verified: true, source: 'official' }, { input: 'a' }, { input: 'b', output: null },
    42, null, [], {}, { input: [] }, { input: {}, output: 'x' }, { input: 'x', output: false },
    { ...row, intent: {} }, { ...row, generator: 'throw 42' }, { ...row, script: 'throw 42' },
  ]));
  assert.deepEqual(result.candidates.map(c => c.output), ['', null, null]);
  assert.deepEqual(importableTests(result.candidates), [{ input: '', output: '' }]);
  assert.deepEqual(importableTests([{ input: '' }, { output: '' }, null]), []);
  assert.equal(result.candidates[0].verified, false);
  assert.equal(result.candidates[0].source.provider, 'AI');
  assert.match(result.issues.join(''), /缺少候选输出/);
  assert.match(result.issues.join(''), /生成器/);
});

test('候选 · 只抢救损坏数组的完整成员，字符串内括号转义不影响切分', () => {
  const valid = { ...row, input: '["\\], }\n' };
  const item = JSON.stringify(valid);
  for (const text of ['[' + item + ',broken,' + item + ']', '[' + item + ',' + item + ',{"input":"unfinished',
    '{"tests":[' + item + ',' + item + ',{"input":"unfinished', '{"cases":[' + item + ',bad,' + item + ']}']) {
    const result = parseCandidates(text);
    assert.deepEqual(result.candidates.map(c => c.input), [valid.input, valid.input]);
    assert.match(result.issues.join(''), /损坏/);
  }
});

test('候选 · 非法、深嵌套、超大响应及压力数据有界，超限项整组跳过', () => {
  for (const text of [null, 42, 'null', '[]', '模型没有回答', 'not-json', '["wrong"]', '{"bad":' + asText + '}',
    '['.repeat(30000), '['.repeat(5000) + asText + ']'.repeat(5000), ' '.repeat(limits.responseBytes) + asText]) {
    const result = parseCandidates(text);
    assert.equal(result.candidates.length, 0);
    assert.ok(result.issues.length);
  }
  const large = { input: 'x'.repeat(limits.inputBytes), output: '' };
  const result = parseCandidates(JSON.stringify([
    { ...row, input: '中'.repeat(11000) }, { ...row, output: 'x'.repeat(limits.outputBytes + 1) },
    { ...row, intent: 'x'.repeat(limits.intent + 1) }, large, large, large, row,
  ]), { ...defaults, kind: 'stress' });
  assert.equal(result.candidates.length, 3);
  assert.equal(result.issues.filter(text => text.includes('过长')).length, 4);
  assert.ok(parseCandidates(JSON.stringify(Array(3000).fill(null))).issues.length <= 102);
});
