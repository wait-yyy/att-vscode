'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { AnalysisError, analysisMessages, parseAnalysis } = require('../src/core/code-analysis');
const { analyzeCode, analysisFailure } = require('../src/application/code-analysis');
const { problem, code, file, review, complexity } = require('./fixtures/code-analysis');
const source = { file, code, language: 'cpp' };
const target = { filePath: path.join('private-dir', file), problem, language: 'cpp' };
const config = { provider: 'custom' };

test('两种请求分别携带题面范围、限制、准确行号与未保存内容，不捎带路径或测试', async () => {
  for (const action of ['complexity', 'review']) {
    const llm = { async llmChat(cfg, [system, user], budget) {
      assert.equal(cfg, config);
      assert.equal(budget, 8192);
      if (action === 'review') {
        for (const check of ['数组越界', '整数溢出', '初始化', '边界遗漏', '死循环', '递归深度', '精度',
          '类型选择', '多组未清空', '时空复杂度', '未定义行为', '算法逻辑']) assert.ok(system.content.includes(check), check);
        assert.doesNotMatch(system.content, /timeRisk/);
      } else {
        assert.match(system.content, /最坏时间、空间复杂度/);
        assert.match(system.content, /超时、超内存风险/);
        assert.doesNotMatch(system.content, /severity/);
      }
      for (const value of [problem.constraints, '1200 ms', '64 MB', 'main.cpp', '8 |     for', '9 |       for', '13 | // 暂存'])
        assert.ok(user.content.includes(value), value);
      assert.doesNotMatch(user.content, /private-dir|local-only|example\.org/);
      return { text: JSON.stringify(action === 'review' ? review : complexity) };
    } };
    const fixture = { ...target, problem: { ...problem, description: '题'.repeat(14000),
      tests: [{ input: 'local-only' }], source_url: 'https://example.org/' } };
    const result = await analyzeCode({ active: () => true, llm, readSource: () => code + '\r\n// 暂存' }, fixture, config, action);
    assert.equal(result.stale, false);
    assert.equal(result.report.items[0].line, action === 'review' ? 7 : 8);
  }
});

test('缺失范围时保留独立文件题面并要求说明假设，源码变更仅保留说明', async () => {
  let current = code;
  const llm = { async llmChat(_, [system, user]) {
    assert.match(system.content, /缺失项、变量及假设/);
    assert.match(user.content, /数据范围与提示：未单列/);
    assert.match(user.content, /独立题面/);
    current = '改过的版本';
    return { text: JSON.stringify({ ...review, assumptions: '范围未知，假设 n 为正整数', items: [] }) };
  } };
  const result = await analyzeCode({ active: () => true, llm, readSource: () => current },
    { ...target, problem: {}, statementMarkdown: '独立题面' }, config, 'review');
  assert.ok(result.stale);
  assert.match(result.report.assumptions, /范围未知/);
  assert.deepEqual(result.report.items, []);
});

test('审查按风险稳定排序，过滤文件、行号、片段与意外操作字段', () => {
  const report = parseAnalysis('review', JSON.stringify(review), source);
  assert.deepEqual(report.items.map(item => item.line), [7, 9, 5, undefined]);
  for (const bad of [{ file: '../main.cpp' }, { file: 'another.cpp' }, { file: null }, { line: '7' },
    { line: 0 }, { line: 2.5 }, { line: -1 }, { line: 13 }, { quote: '伪造原文' }, { quote: {} }]) {
    const row = { ...review.items[1], ...bad, href: 'command:ignore', code: 'replace' };
    const parsed = parseAnalysis('review', JSON.stringify({ ...review, items: [row] }), source);
    assert.equal(parsed.items[0].line, undefined);
    assert.equal(parsed.items[0].evidence, row.evidence);
    assert.equal(parsed.items[0].href, undefined);
    assert.equal(parsed.items[0].code, undefined);
  }
  const fenced = '```json\n' + JSON.stringify(complexity) + '\n```';
  assert.equal(parseAnalysis('complexity', fenced, source).items[0].line, 8);
});

test('空文件、过长源码、格式损坏、缺字段和超限结果有安全的失败反馈', () => {
  for (const value of ['   \r\n', 'a'.repeat(30001)]) {
    assert.throws(() => analysisMessages('review', problem, { ...source, code: value }), AnalysisError);
  }
  assert.doesNotThrow(() => analysisMessages('complexity', problem, { ...source, code: 'a'.repeat(30000) }));
  for (const value of ['', 'hidden-body', 'null', 'x'.repeat(256 * 1024 + 1), { ...review, items: [null] },
    { ...review, assumptions: '' }, { ...review, items: Array(31).fill(review.items[0]) },
    { ...review, items: [{ ...review.items[0], severity: 'unknown' }] },
    { ...review, items: [{ ...review.items[0], trigger: 'a'.repeat(2001) }] }]) {
    assert.throws(() => parseAnalysis('review', typeof value === 'string' ? value : JSON.stringify(value), source),
      error => error instanceof AnalysisError && !error.message.includes('hidden-body'));
  }
  assert.throws(() => parseAnalysis('complexity', JSON.stringify(review), source), AnalysisError);
  assert.throws(() => parseAnalysis('complexity', JSON.stringify({ ...complexity, items: [] }), source), AnalysisError);
});

test('服务返回错误或在 JSON 文本中回显虚构凭据时不透传原文', async () => {
  const fake = 'fictional-only-18';
  const llm = { llmChat: async () => ({ text: JSON.stringify({ ...review, summary: fake }).replace('fictional', '\\u0066ictional') }) };
  await assert.rejects(analyzeCode({ active: () => true, llm, readSource: () => code }, target,
    { apiKey: fake }, 'review'), error => error instanceof AnalysisError && !analysisFailure(error).includes(fake));
  assert.match(analysisFailure(new Error('HTTP 401 · ' + fake)), /401/);
  assert.ok(!analysisFailure(new Error('HTTP 401 · ' + fake)).includes(fake));
});
