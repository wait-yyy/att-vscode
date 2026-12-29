'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const translatorLib = require('../src/engine/services/translator');

const { createTranslator, crawledFieldNeedsChinese, parseTranslationObject } = translatorLib;

function makeProblem(overrides = {}) {
  return {
    title: 'Fraction and Six',
    description: 'You are given two strings $p$ and $q$, with $1 \\le |p|,|q| \\le 100$.\n\n**Note** the constraints.',
    input_format: 'The first line contains an integer $t$ ($1 \\le t \\le 100$).',
    output_format: 'Print `YES` or `NO`.',
    constraints: 'Time limit: 1000 ms\nMemory limit: 256 MB',
    time_limit: 1000,
    memory_limit: 256,
    source_url: 'https://codeforces.com/contest/2278/problem/A',
    source: 'codeforces',
    tests: [{ input: '1 1\n1 1', output: '1' }],
    ...overrides,
  };
}

const zhTranslation = {
  title: '分数与六',
  description: '给定两个字符串 $p$ 和 $q$，满足 $1 \\le |p|,|q| \\le 100$。\n\n**注意** 约束条件。',
  input_format: '第一行包含一个整数 $t$（$1 \\le t \\le 100$）。',
  output_format: '输出 `YES` 或 `NO`。',
  constraints: '时间限制: 1000 ms\n内存限制: 256 MB',
};

test('翻译：crawledFieldNeedsChinese 判断英文/中文/混合文本', () => {
  assert.equal(crawledFieldNeedsChinese('Fraction and Six'), true);
  assert.equal(crawledFieldNeedsChinese('Given two strings p and q'), true);
  assert.equal(crawledFieldNeedsChinese('超级玛丽游戏'), false);
  assert.equal(crawledFieldNeedsChinese('给定两个字符串 p 和 q，求最大值。'), false);
  assert.equal(crawledFieldNeedsChinese('，'), false);
  assert.equal(crawledFieldNeedsChinese(''), false);
  assert.equal(crawledFieldNeedsChinese('A + B'), false);
});

test('翻译：已配置 AI 时优先用 LLM 翻译，保留 Markdown/LaTeX 与样例', async () => {
  const calls = [];
  const llmChat = async (config, messages, maxTokens) => {
    calls.push({ config, messages, maxTokens });
    return { text: JSON.stringify(zhTranslation), stopReason: 'stop' };
  };
  const translator = createTranslator({ llmChat });
  const llmConfig = { provider: 'openai', apiKey: 'sk-test', baseUrl: 'https://example.invalid', model: 'test-model' };
  const problem = makeProblem();

  const out = await translator.translateCrawledProblemToChinese(problem, { llmConfig });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].config.model, 'test-model');
  const prompt = calls[0].messages[0].content;
  assert.match(prompt, /Simplified Chinese/);
  assert.match(prompt, /\$1 \\\\le \|p\|,\|q\| \\\\le 100\$/);
  assert.match(prompt, /\*\*Note\*\*/);
  assert.equal(out.title, '分数与六');
  assert.match(out.description, /给定两个字符串/);
  assert.equal(out.output_format, '输出 `YES` 或 `NO`。');
  assert.deepEqual(out.tests, problem.tests);
  assert.equal(out.source_url, problem.source_url);
  assert.equal(out.time_limit, 1000);
});

test('翻译：LLM 失败时自动回退免费翻译，且只提交需要翻译的字段', async () => {
  let freeSource = null;
  let llmCalls = 0;
  const translator = createTranslator({
    llmChat: async () => {
      llmCalls += 1;
      throw new Error('LLM HTTP 500');
    },
  });
  const out = await translator.translateCrawledProblemToChinese(makeProblem(), {
    llmConfig: { provider: 'openai', apiKey: 'sk-test', baseUrl: 'https://example.invalid', model: 'm' },
    translateFree: async (source) => {
      freeSource = source;
      return { translation: zhTranslation, model: 'mock-free' };
    },
  });
  assert.equal(llmCalls, 1);
  assert.deepEqual(Object.keys(freeSource).sort(), ['constraints', 'description', 'input_format', 'output_format', 'title']);
  assert.equal(freeSource.tests, undefined);
  assert.equal(out.title, '分数与六');
  assert.match(out.description, /给定两个字符串/);
  assert.equal(out.constraints, zhTranslation.constraints);
});

test('翻译：中文题面（如牛客/洛谷）不调用 AI 翻译', async () => {
  let called = 0;
  const translator = createTranslator({
    llmChat: async () => {
      called += 1;
      return { text: JSON.stringify(zhTranslation) };
    },
  });
  const problem = makeProblem({
    title: 'A+B(1)',
    description: '计算多组整数 a 与 b 的和。本题输入直到文件结束。',
    input_format: '多组输入，每行两个整数 a 和 b。',
    output_format: '输出它们的和。',
    constraints: '时间限制: 1000 ms',
  });
  const out = await translator.translateCrawledProblemToChinese(problem, {
    llmConfig: { provider: 'openai', apiKey: 'sk-test', baseUrl: 'https://example.invalid', model: 'm' },
  });
  assert.equal(called, 0);
  assert.equal(out, problem);
});

test('翻译：AI 只返回部分字段时保留其余原文而不报错', async () => {
  const translator = createTranslator({
    llmChat: async () => ({ text: JSON.stringify({ title: '分数与六', description: '给定字符串 p 和 q。' }) }),
  });
  const out = await translator.translateCrawledProblemToChinese(makeProblem(), {
    llmConfig: { provider: 'openai', apiKey: 'sk-test', baseUrl: 'https://example.invalid', model: 'm' },
    translateFree: async () => {
      throw new Error('网络不可用');
    },
  });
  assert.equal(out.title, '分数与六');
  assert.equal(out.description, '给定字符串 p 和 q。');
  assert.equal(out.input_format, 'The first line contains an integer $t$ ($1 \\le t \\le 100$).');
  assert.equal(out.output_format, 'Print `YES` or `NO`.');
});

test('翻译：批量爬取结果逐题翻译并回调进度', async () => {
  let calls = 0;
  const translator = createTranslator({
    llmChat: async () => {
      calls += 1;
      return { text: JSON.stringify(zhTranslation) };
    },
  });
  const progress = [];
  const result = await translator.translateCrawledResultToChinese(
    { contestName: 'Contest', problems: [makeProblem(), makeProblem({ title: 'Watermelon' })] },
    (done, total, item) => progress.push([done, total, item.title]),
    { llmConfig: { provider: 'openai', apiKey: 'sk-test', baseUrl: 'https://example.invalid', model: 'm' } },
  );
  assert.equal(calls, 2);
  assert.equal(result.problems.length, 2);
  assert.equal(result.problems[0].title, '分数与六');
  assert.equal(result.problems[1].title, '分数与六');
  assert.equal(progress.length, 2);
  assert.equal(progress[0][0] + progress[1][0], 3);
  assert.equal(progress[0][1], 2);
});

test('翻译：LLM 返回非 JSON 时给出明确错误', async () => {
  const translator = createTranslator({ llmChat: async () => ({ text: '抱歉，我无法翻译。', stopReason: 'stop' }) });
  await assert.rejects(
    () => translator.translateProblemWithLLM({ provider: 'openai', apiKey: 'x', model: 'm' }, makeProblem(), 'zh-CN'),
    /模型未返回可用的翻译 JSON/,
  );
});

test('翻译：parseTranslationObject 支持代码围栏包裹的 JSON', () => {
  const parsed = parseTranslationObject('```json\n{"title":"标题","description":"描述"}\n```');
  assert.deepEqual(parsed, { title: '标题', description: '描述' });
});
