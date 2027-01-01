'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { searchOptions, annotateCheck, candidateRun, searchDifference } = require('../src/application/counterexample-search');
const { candidateReview, generateCandidates, generateOne, addSimilar, checkedReview,
  acceptReference, selectedTests } = require('../src/application/ai-tests');
const testCases = require('../src/engine/services/test-cases');
const { preparePrograms, verifyInputs } = require('../src/application/verification');
const { StressSession } = require('../src/application/stress');
const examples = require('../src/application/counterexamples');

const target = { key: 'sum', tests: [], problem: { id: 1, title: '求和', description: '输出两个非负整数之和', constraints: '0 ≤ a,b ≤ 10' } };
const read = file => fs.promises.readFile(file, 'utf8');
async function setup(t, actual, reference) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-hunt-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'actual.py');
  const other = path.join(root, 'independent.py');
  fs.writeFileSync(file, actual);
  fs.writeFileSync(other, reference);
  return { file, other, root, programs: await preparePrograms(read, file, other) };
}

async function check(programs, cases, options) {
  const result = await verifyInputs({ programs, cases, trustedReference: true, problem: { time_limit: 1500 }, ...options });
  for (const item of result.results) annotateCheck(item, programs);
  return result.results;
}

test('找反例 · 只发本题失败片段、当前代码和约束，坏输入跳过，同类保留原有依据与选择', async () => {
  const failure = { index: 2, pass: false, exitCode: 0, input: '0 4', actual: '0', expected: '4', stderr: '不发送' };
  const options = searchOptions(target, { key: target.key, cases: [failure] }, '怀疑零边界');
  assert.equal(searchOptions(target, { key: 'other', cases: [failure] }).observation, undefined);
  const prompts = [];
  const services = {
    readSource: async () => 'print(0)', testCases, active: () => true,
    llm: { llmChat: async (_, messages) => {
      prompts.push(messages[0].content);
      return { text: JSON.stringify(prompts.length === 1
        ? [{ input: ' ' }, { input: 'a\0' }, { input: '\ud800' }, { input: '0 8', output: '8', intent: '零边界分支' }]
        : [{ input: '0 9', reason: '同类' }]) };
    } },
  };
  const result = await generateCandidates(services, target, {}, options);
  for (const part of ['怀疑零边界', '0 4', 'print(0)', '0 ≤ a,b ≤ 10', '非负整数之和', '触发条件']) assert.ok(prompts[0].includes(part));
  assert.ok(!prompts[0].includes('不发送'));
  assert.equal(result.candidates.length, 1);
  assert.ok(result.issues.filter(issue => issue.includes('无效')).length >= 3);
  const first = result.candidates[0];
  first.check = { finding: 'wa' };
  const state = candidateReview(target, [first]);
  const similar = await generateOne(services, target, {}, options, first);
  assert.match(prompts[1], /0 8.*零边界分支.*wa/);
  const next = addSimilar(target, state, similar.candidates[0]);
  assert.equal(next.candidates[0], first);
  assert.deepEqual(next.selected, [0]);
  assert.deepEqual(next.extra, [1]);
  assert.throws(() => addSimilar(target, state, { input: '0 8\r\n' }), /重复/);
  assert.throws(() => addSimilar(target, state), /有效/);
  assert.throws(() => addSimilar({ ...target, tests: [{ input: '2', output: '3' }] }, state, first), /变化/);
});

test('独立参考实测漏零 WA，模型错猜与实际正确分开，保留高亮导航与无生成器重跑记录', async t => {
  const { programs, file, other, root } = await setup(t, 'a,b=map(int,input().split())\nprint(a+b if a else 0)',
    'print(sum(map(int,input().split())))');
  const cases = [{ input: '0 8\n', output: '0' }, { input: '2 3', output: '4' }, { input: '1 1', output: '2' }];
  const results = await check(programs, cases);
  assert.deepEqual(results.map(row => row.finding), ['wa', 'notReproduced', 'notReproduced']);
  assert.deepEqual(results.map(row => row.status), ['conflict', 'conflict', 'verified']);
  const state = checkedReview(target, candidateReview(target, cases), [0, 1, 2], results);
  const accepted = acceptReference(target, state, 0);
  const row = accepted.candidates[0];
  assert.equal(row.check.finding, 'wa');
  assert.deepEqual(row.check.compared, { expected: '8', actual: '0' });
  const cursor = row.check.diff.cursor;
  assert.match(searchDifference(row.check, cursor, true), /期望.*8/);
  assert.notEqual(searchDifference(row.check, cursor).cursor, cursor);
  assert.equal(searchDifference(row.check, cursor), undefined);
  assert.equal(selectedTests(target, { ...accepted, selected: [0] })[0].verified, true);
  const run = candidateRun({ ...target, filePath: file }, row);
  assert.equal(run.reference, other);
  const session = new StressSession();
  const request = { programs, config: run.config, problem: target.problem, trusted: true };
  const result = await session.reproduce(request, run.round, run.candidateInput);
  const scope = examples.scopeFor(target);
  const record = examples.makeRecord(scope, result, programs, { kind: 'input', inputOrigin: 'ai' });
  const trial = examples.makeRecord(scope, result, {
    ...programs, reference: { ...programs.reference, draft: true },
  }, { kind: 'input', inputOrigin: 'ai' });
  assert.equal(examples.reliable(trial), false);
  assert.throws(() => examples.reviewTest(trial, target, new Map()), /可靠参考/);
  const trialDetail = examples.detailFor(trial, examples.difference(trial));
  assert.equal(trialDetail.reliable, false);
  assert.match(trialDetail.warning, /未经可靠参考验证/);
  assert.equal(examples.trialReference({ programs: { reference: { name: 'reference.ai-source' } } }), true);
  examples.saveRecord(root, record);
  const saved = examples.history(root, scope).records[0];
  assert.equal(saved.verdict, 'WA');
  assert.equal(saved.input, cases[0].input);
  assert.equal(saved.programs.generator, undefined);
  assert.ok(examples.detailFor(saved, examples.difference(saved)).difference.diff);
  assert.throws(() => examples.replaySetup(saved, false), /没有生成器/);
  const replay = examples.replaySetup(saved, true);
  const repeated = await session.reproduce(request, replay.round, replay.parent.input);
  assert.equal(examples.makeRecord(scope, repeated, programs, { parent: saved, kind: 'input' }).inputOrigin, 'ai');
  const tests = examples.selectedTests(target, examples.reviewTest(saved, target, new Map()));
  assert.equal(tests[0].verified, true);
  assert.throws(() => examples.reviewTest(saved, { ...target, tests }, new Map()), /重复/);
});

test('实测退出、参考失败与超时各自归因。无参考、未认可、同源和取消不能生成 WA', async t => {
  const { programs, file } = await setup(t,
    'import sys,time\nx=input()\nif x=="crash": sys.exit(9)\nif x=="late": time.sleep(8)\nprint(0)',
    'import sys,time\nx=input()\nif x=="fail": sys.exit(2)\nif x=="slow": time.sleep(8)\nprint(1)');
  const cases = ['fail', 'slow', 'crash', 'late'].map(input => ({ input, output: '1' }));
  const results = await check(programs, cases);
  assert.deepEqual(results.map(row => row.finding), ['referenceFailed', 'referenceTimeout', 'actualFailed', 'actualTimeout']);
  assert.match(results[1].actual.output, /^0\r?\n$/);
  assert.ok(results.every(row => !row.diff));
  const noRef = await check({ actual: programs.actual }, cases.slice(1, 3));
  assert.deepEqual(noRef.map(row => row.finding), ['unverified', 'actualFailed']);
  assert.match(noRef[0].actual.output, /^0\r?\n$/);
  const [untrusted] = await check(programs, [{ input: 'ok', output: '1' }], { trustedReference: false });
  assert.equal(untrusted.finding, 'unverified');
  assert.equal(untrusted.diff, undefined);
  const [draft] = await check({ ...programs, reference: { ...programs.reference, draft: true } }, [{ input: 'ok', output: '1' }]);
  assert.equal(draft.finding, 'unverified');
  await assert.rejects(preparePrograms(read, file, file), /同一文件/);
  const cancelled = await check(programs, cases, { signal: AbortSignal.abort() });
  assert.ok(cancelled.every(row => row.finding === 'cancelled' && !row.diff));
});

test('分析失败只发送当时版本的源码，切题后的读取不会继续请求', async () => {
  const { analyzeCounterexample } = require('../src/application/ai-stress');
  const { createHash } = require('node:crypto');
  const local = (file, code) => ({ file, version: createHash('sha256').update(code).digest('hex') });
  const record = { input: '0 8', verdict: 'WA', config: { mode: 'cph' }, programs: {
    actual: local('actual.py', 'print(0)'),
    reference: local('reference.py', 'print(8)'),
  } };
  let prompt;
  const services = {
    active: () => true,
    readSource: async file => file === record.programs.actual.file ? 'print(0)' : 'print(999)',
    llm: { llmChat: async (_, messages) => {
      prompt = messages.map(row => row.content).join('\n');
      return { text: JSON.stringify({ summary: '零边界', facts: ['参考为 8'],
        hypotheses: [{ reason: '常量输出', location: '第 1 行' }], verification: ['复测 0 9'] }) };
    } },
  };
  const result = await analyzeCounterexample(services, target, record, {});
  assert.equal(result.summary, '零边界');
  assert.ok(prompt.includes('print(0)') && !prompt.includes('print(999)'));
  prompt = null;
  const stale = await analyzeCounterexample({ ...services, active: () => false }, target, record, {});
  assert.equal(stale, undefined);
  assert.equal(prompt, null);
});
