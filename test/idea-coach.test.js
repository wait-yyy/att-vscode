'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluationMessages, parseCoachReport } = require('../src/core/idea-coach');
const { validCoachInput, coachProblem, evaluateIdea, compareSolutions } = require('../src/application/idea-coach');
const { problem, idea, slow, fast, first, second, third, comparison } = require('./fixtures/idea-coach');

const config = { provider: 'custom' };
const active = () => true;
const file = { kind: 'file' };
const current = { kind: 'current' };
const pair = { A: file, B: file };
const text = value => ({ kind: 'text', text: value });
const target = { key: 'one', kind: 'work', filePath: 'main.py', problem: { ...problem, id: 1 } };

test('文字评估三档逐级提供自查、修正方向与证明，不带源码、原题链接、标签或测试', async () => {
  const budgets = [];
  for (const [index, result] of [first, second, third].entries()) {
    const level = index + 1;
    const llm = { async llmChat(_, messages, maxTokens) {
      const [system, user] = messages;
      assert.ok(system.content.includes(['仅提示问题', '提供修改方向', '完整分析'][index]));
      assert.ok(user.content.includes(problem.constraints) && user.content.includes('1000 ms') && user.content.includes('128 MB'));
      assert.equal(JSON.parse(user.content).idea, idea);
      assert.doesNotMatch(user.content, /omitted|source_url|code/);
      budgets.push(maxTokens);
      return { text: JSON.stringify({ ...result, solution: 'omitted', ...(index ? {} : { suggestions: ['omitted'], counterexample: 'omitted' }) }) };
    } };
    const { report } = await evaluateIdea({ llm, active }, config, {
      ...problem, tags: ['omitted'], source_url: 'omitted', tests: [{ input: 'omitted' }],
    }, idea, level);
    assert.equal(report.checks.proof, result.proof);
    assert.deepEqual(report.questions, first.questions);
    assert.deepEqual(report.suggestions, result.suggestions);
    assert.equal(report.counterexample, result.counterexample);
    assert.doesNotMatch(JSON.stringify(report), /omitted/);
  }
  assert.deepEqual(budgets, [1536, 3072, 8192]);
});

test('低档拒绝非问题、代码与过长文本，JSON 严格筛选，转义回显也不展示', () => {
  const parse = (data, level) => parseCoachReport(JSON.stringify(data), level, 'mock-value');
  for (const value of ['直接给出答案', '第一步。第二步？', 'int main()？', '长'.repeat(141) + '？']) {
    assert.throws(() => parse({ ...first, proof: value }, 1), /等级/);
  }
  for (const data of [{ ...second, direction: '伪代码：循环' }, { ...second, suggestions: Array(7).fill('x') },
    { ...second, questions: [null] }, { ...second, cost: '长'.repeat(361) }]) assert.throws(() => parse(data, 2), /等级/);
  for (const data of [{ ...comparison, B: {} }, { ...comparison, sameProblem: 'yes' },
    { ...comparison, A: { ...comparison.A, evidence: '长'.repeat(2001) } }]) assert.throws(() => parse(data), /格式/);
  assert.throws(() => parse({ sameProblem: false }), /同一题/);
  for (const body of ['', '[]', '{', 'x'.repeat(262145), JSON.stringify(comparison).replace('两层循环', 'mock-\\u0076alue')]) {
    assert.throws(() => parseCoachReport(body, undefined, 'mock-value'), /格式/);
  }
});

test('面板拒绝自带路径、隐藏代码、错误级别和缺失的 B，手写题意不能覆盖当前题面', () => {
  for (const payload of [{ A: file }, { A: current, B: null }, { A: file, B: { ...file, path: 'x.py' } },
    { ...pair, key: 'other' }, { ...pair, B: { ...current, code: slow } }]) {
    assert.ok(!validCoachInput('compareSolutions', payload));
  }
  assert.ok(!validCoachInput('evaluateIdea', { idea, level: '2' }));
  assert.throws(() => coachProblem(target, '另一题'), /变化/);
  assert.throws(() => coachProblem(null, ' '), /题意/);
  assert.equal(coachProblem(null, '求和').description, '求和');
  assert.equal(coachProblem({ statementMarkdown: '求和' }).description, '求和');
  assert.throws(() => evaluationMessages(problem, ' ', 1), /思路/);
  assert.throws(() => evaluationMessages(problem, 'x'.repeat(8001), 1), /8000/);
  assert.throws(() => evaluationMessages(problem, idea, 0), /等级/);
});

function fixture(overrides = {}) {
  const requests = [], reads = [];
  const services = {
    active, readSource: async file => { reads.push(file); return file.endsWith('B.py') ? fast : slow; },
    resolve: () => target, confirm: async () => true, select: async side => 'folder/' + side + '.py',
    llm: { async llmChat(_, messages) {
      requests.push(JSON.parse(messages[1].content));
      return { text: JSON.stringify(comparison) };
    } },
    ...overrides,
  };
  const run = (payload = pair, owner = target) => compareSolutions(services, config, problem, owner, payload);
  return { run, requests, reads };
}

test('双文字、当前源码搭配文字、两份显式文件保持 A/B 对齐，页面和请求均不携带完整路径', async () => {
  const { run, requests, reads } = fixture();
  const both = await run({ A: text('枚举'), B: text('递推') }, null);
  assert.equal(reads.length, 0);
  assert.equal(requests[0].B.text, '递推');
  assert.equal(both.report.A.time, comparison.A.time);
  assert.equal(both.report.B.risk, comparison.B.risk);
  const mixed = await run({ A: text('递推'), B: current });
  assert.equal(mixed.labels.B, '当前代码 · main.py');
  assert.equal(requests[1].B.code, slow);
  const selected = await run();
  assert.equal(selected.labels.B, '所选文件 · B.py');
  assert.equal(requests[2].A.code, slow);
  assert.equal(requests[2].B.code, fast);
  assert.doesNotMatch(JSON.stringify(requests), /folder/);
  assert.doesNotMatch(JSON.stringify(selected), /folder|print\(/);
});

test('选文件取消、拒绝确认、无当前源、空白、同一文件或关联不同题均不发请求', async () => {
  for (const overrides of [{ select: () => undefined }, { select: side => side === 'A' ? 'A.py' : undefined },
    { confirm: () => false }, { active: () => false }]) {
    const { run, requests, reads } = fixture(overrides);
    assert.equal(await run(), undefined);
    assert.deepEqual([requests.length, reads.length], [0, 0]);
  }
  const { run, requests } = fixture();
  await assert.rejects(run({ A: current, B: file }, null), /当前源文件/);
  await assert.rejects(run({ A: file, B: text(' ') }), /B 的思路/);
  await assert.rejects(run({ A: current, B: current }), /同一文件/);
  assert.equal(requests.length, 0);
  const other = { ...target, key: 'two', problem: { id: 2 } };
  const different = fixture({ resolve: path => path.endsWith('B.py') ? other : target });
  await assert.rejects(different.run(), /不同题目/);
  await assert.rejects(different.run(pair, null), /不同题目/);
  assert.equal(different.requests.length, 0);
});

test('源码完整发送上限为每侧三万字符，编辑变化、换题和重复内容均拒绝', async () => {
  for (const [value, reason] of [['', /为空/], ['x'.repeat(30001), /3 万/], [fast, /相同/]]) {
    const { run, requests } = fixture({ readSource: () => value });
    await assert.rejects(run(), reason);
    assert.equal(requests.length, 0);
  }
  const long = 'x'.repeat(30000);
  const { run, requests } = fixture({ readSource: file => file.endsWith('A.py') ? long : fast });
  await run();
  assert.equal(requests[0].A.code, long);
  let n = 0;
  await assert.rejects(fixture({ readSource: () => String(++n) }).run(), /源码已变化/);
  await assert.rejects(fixture({ resolve: () => ({ ...target, key: String(++n) }) }).run(), /题目已变化/);
});
