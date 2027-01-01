'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { StressSession } = require('../src/application/stress');
const stressAi = require('../src/application/ai-stress');
const ai = require('../src/core/ai');

const problem = {
  title: '整数和', description: '给定两个整数 a、b，输出 a+b。',
  input_format: '一行两个整数', output_format: '一个整数', constraints: '-10 <= a,b <= 10',
};

test('AI 对拍提示包含题面、种子协议与补充要求，返回程序只在宿主生成快照', async () => {
  const messages = ai.stressProgramMessages(problem, {
    language: 'python', roles: ['reference', 'generator'], requirements: '优先覆盖负数',
  });
  assert.match(messages[0].content, /主种子 轮次 规模 本轮种子/);
  assert.match(messages[0].content, /优先覆盖负数/);
  let calls = 0;
  const programs = await stressAi.generateStressPrograms({
    llm: { llmChat: async (_config, prompt, budget) => {
      calls++;
      assert.equal(budget, 8192);
      assert.match(prompt[0].content, /整数和/);
      return { text: JSON.stringify({
        reference: { language: 'python', code: 'a, b = map(int, input().split())\nprint(a + b)' },
        generator: { language: 'python', code: 'seed, r, size, s = map(int, input().split())\nprint(r % 3, s % 3)' },
      }) };
    } }, readSource: async () => 'print(0)', active: () => true,
  }, { problem, language: 'python', filePath: 'actual.py' }, {
    llmConfig: { provider: 'custom' }, language: 'python', roles: ['reference', 'generator'], includeCode: true,
  });
  assert.equal(calls, 1);
  assert.equal(programs.reference.language, 'python');
  assert.equal(programs.generator.role, 'generator');
  assert.match(programs.reference.version, /^[a-f0-9]{64}$/);
  assert.equal(programs.reference.draft, true);
});

test('AI 程序响应拒绝非法围栏、缺失角色、NUL 与过大响应，保留完整源码', () => {
  const valid = JSON.stringify({ reference: { language: 'python', code: 'print(1)' }, generator: { language: 'python', code: 'print(1)' } });
  assert.equal(Object.keys(ai.parseStressPrograms(valid)).length, 2);
  for (const response of [
    '```python\nprint(1)\n```',
    JSON.stringify({ reference: { language: 'python', code: '```python\nprint(1)\n```' }, generator: { language: 'python', code: 'print(1)' } }),
    JSON.stringify({ reference: { language: 'python', code: 'print(1)' } }),
    JSON.stringify({ reference: { language: 'python', code: 'a\0b' }, generator: { language: 'python', code: 'print(1)' } }),
  ]) assert.throws(() => ai.parseStressPrograms(response), /未采纳|非法|为空/);
  assert.throws(() => ai.parseStressPrograms('x'.repeat(256 * 1024 + 1)), /256 KiB/);
});

test('按生成器协议运行已确认快照，首错可重现且不修改待测源码', async () => {
  const actual = stressAi.programSnapshot('actual', { language: 'python', code: 'a, b = map(int, input().split())\nprint(a + b + 1)' });
  const reference = stressAi.programSnapshot('reference', { language: 'python', code: 'a, b = map(int, input().split())\nprint(a + b)' });
  const generator = stressAi.programSnapshot('generator', { language: 'python', code: 'seed, r, size, s = map(int, input().split())\nprint(r % 2, s % 2)' });
  const events = [];
  const result = await new StressSession().replay({
    trusted: true, programs: { actual, reference, generator }, config: { seed: 42, size: 10, timeoutMs: 3000 },
    problem: { key: 'ai-stress', id: 0, memory_limit: 256 }, onEvent: event => events.push(event),
  }, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.firstFailure.stage, 'compare');
  assert.equal(result.firstFailure.input.trim(), '1 1');
  assert.equal(actual.sourceCode.includes('+ 1'), true);
  assert.ok(events.some(event => event.type === 'firstFailure'));
});

test('反例分析提示带入事实材料并结构化区分事实、推测和验证建议，失败不改记录', async () => {
  const record = {
    stage: 'compare', verdict: 'WA', error: '', input: '1 1\n',
    params: { seed: 42, round: 1, roundSeed: 1, size: 10 }, config: { mode: 'strict', timeoutMs: 1000 },
    reference: { stdout: '2\n', stderr: '' }, actual: { stdout: '3\n', stderr: '' },
  };
  const messages = ai.stressFailureAnalysisMessages({ ...problem, source_url: 'https://example.org/private',
    tests: [{ input: 'unrelated-fixture', output: '0' }] }, record, { actual: 'print(3)', reference: 'print(2)' });
  const prompt = messages.map(item => item.content).join('\n');
  assert.match(prompt, /1 1/);
  assert.match(prompt, /参考输出/);
  assert.match(prompt, /实际输出/);
  assert.match(prompt, /facts/);
  assert.doesNotMatch(prompt, /unrelated-fixture|example\.org/);
  const parsed = ai.parseStressFailureAnalysis(JSON.stringify({
    summary: '输出多 1', facts: ['参考输出为 2'], hypotheses: [{ reason: '边界偏移', location: '输出分支' }], verification: ['重跑该输入'],
  }));
  assert.deepEqual(parsed.facts, ['参考输出为 2']);
  assert.equal(parsed.hypotheses[0].location, '输出分支');
  assert.deepEqual(parsed.verification, ['重跑该输入']);
  assert.throws(() => ai.parseStressFailureAnalysis('x'.repeat(256 * 1024 + 1)), /256 KiB/);
});

test('只接受指定角色、语言和严格的分析字段，按原始字节数限流', () => {
  const request = { roles: ['generator'], language: 'cpp' };
  const generator = { language: 'cpp', code: 'int main(){}' };
  assert.equal(ai.parseStressPrograms(JSON.stringify({ generator }), request).generator.code, generator.code);
  for (const invalid of [{ generator, actual: generator }, { generator, reference: generator },
    { generator: { ...generator, language: 'c' } }, { generator: { ...generator, command: 'unused' } }]) {
    assert.throws(() => ai.parseStressPrograms(JSON.stringify(invalid), request), /未采纳/);
  }
  assert.throws(() => ai.parseStressPrograms(' '.repeat(262144) + JSON.stringify({ generator }), request), /256 KiB/);
  for (const invalid of [{}, { summary: '不完整' }, { summary: '失败', facts: [{}], hypotheses: [], verification: [] }]) {
    assert.throws(() => ai.parseStressFailureAnalysis(JSON.stringify(invalid)), /缺失|缺少/);
  }
});

test('历史重放只使用原版本和已选角色，按输入重跑可省生成器，分析跳过变动的磁盘代码', async () => {
  const reference = stressAi.programSnapshot('reference', { language: 'python', code: 'print(13)' });
  const generator = stressAi.programSnapshot('generator', { language: 'python', code: 'print(12)' });
  const actual = stressAi.programSnapshot('actual', { language: 'python', code: 'print(11)' });
  const draft = { programs: { generator, reference }, selected: ['reference', 'generator'] };
  const record = { config: { mode: 'strict' }, verdict: 'WA', params: { round: 1 }, input: '12\n',
    generator: { verdict: 'OK', code: 0 }, reference: { stdout: '13\n' }, actual: { stdout: '11\n' },
    programs: { reference, generator, actual: { file: 'test.py', version: actual.version } } };
  const before = JSON.stringify(record);
  assert.throws(() => stressAi.replayWithDrafts(record, false, null), /原版本/);
  const seed = stressAi.replayWithDrafts(record, false, draft);
  assert.equal(seed.reference, undefined);
  assert.equal(seed.generator, undefined);
  assert.deepEqual(seed.drafts, draft.programs);
  draft.selected.pop();
  assert.throws(() => stressAi.replayWithDrafts(record, false, draft), /勾选/);
  assert.deepEqual(stressAi.replayWithDrafts(record, true, draft).drafts, { reference });
  draft.programs.reference = { ...reference, language: 'cpp' };
  assert.throws(() => stressAi.replayWithDrafts(record, true, draft), /原版本/);
  const reads = [];
  const service = { active: () => true, readSource: async file => { reads.push(file); return 'print(111)'; },
    llm: { llmChat: async (_, messages) => {
      const prompt = messages[1].content;
      assert.ok(prompt.includes('print(12)'));
      assert.ok(!prompt.includes('print(13)') && !prompt.includes('print(111)'));
      throw Error('fixture');
    } } };
  await assert.rejects(stressAi.analyzeCounterexample(service, { problem }, record, {}, draft.programs), /fixture/);
  assert.deepEqual(reads, ['test.py']);
  assert.equal(JSON.stringify(record), before);
});

test('隔离的 AI 草稿编译失败、生成器超时均不运行待测程序，保留三份快照', async () => {
  for (const [code, verdict, stage] of [['print(', 'CE', 'compile'], ['import time\ntime.sleep(10)', 'TLE', 'generator']]) {
    const programs = Object.fromEntries(Object.entries({
      actual: 'print(3)', reference: 'print(2)', generator: code,
    }).map(([role, text]) => [role, stressAi.programSnapshot(role, { language: 'python', code: text })]));
    const before = JSON.stringify(programs);
    const result = await new StressSession().start({ trusted: true, programs, config: { timeoutMs: 300 },
      problem: { key: 'fixture', id: 1, memory_limit: 256 } });
    assert.equal(result.firstFailure.stage, stage);
    assert.equal(result.firstFailure.verdict, verdict);
    assert.equal(result.firstFailure.actual.verdict, 'SKIPPED');
    assert.equal(JSON.stringify(programs), before);
  }
});
