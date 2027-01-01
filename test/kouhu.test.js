'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const flow = require('../src/application/kouhu');
const judge = require('../src/core/judge');
const { TaskScope } = require('../src/application/tasks');
const { createKouhuService } = require('../src/engine/services/kouhu');
const { handleDocumentSaved } = require('../src/application/lifecycle');

const target = {
  key: 'local-1', language: 'python', problem: { id: 1, title: '求和', description: '两个整数求和' },
  tests: [{ input: '1 1', output: '2' }],
};
const report = {
  direction: '方向', logic: '逻辑', proof: '证明', cost: '常数', boundary: '边界',
  questions: [], missingSteps: [], suggestions: ['ONLY_SUGGESTION'],
};
const idea = { narration: '读入并求和', language: 'python', config: { provider: 'custom' }, target, active: () => true };
const good = 'print(sum(map(int,input().split())))';
const generated = { code: good, omissions: [], explicitSteps: ['求和'], pendingDecisions: [] };
const audit = { passed: true, violations: [], reviewedOmissions: [] };
function fixture(...responses) {
  const requests = [];
  const llm = { async llmChat(_, messages) {
    assert.equal(messages.length, 2);
    requests.push(JSON.parse(messages[1].content));
    return { text: JSON.stringify(responses.shift()) };
  } };
  return { ...idea, llm, service: createKouhuService(llm), requests, baseline: 'fixture', summary: () => '独立审查' };
}

test('口胡 · 两轮补充前禁止生成，检查和生成只采用用户决定，语言、题面和文字必须与检查一致', async () => {
  const f = fixture({ ...report, missingSteps: ['步骤'] }, { ...report, questions: ['边界？'] }, report, generated, audit);
  const one = await flow.clarify(f);
  assert.ok(!one.ready);
  await assert.rejects(flow.generate({ ...f, parent: one }), /未决/);
  await assert.rejects(flow.clarify({ ...f, parent: one }), /补充决定/);
  const two = await flow.clarify({ ...f, parent: one, decision: '读两个数' });
  assert.ok(!two.ready);
  await assert.rejects(flow.generate({ ...f, parent: two }), /未决/);
  const parent = await flow.clarify({ ...f, parent: two, decision: '零同样相加' });
  assert.ok(parent.ready);
  assert.deepEqual(parent.decisions, ['读两个数', '零同样相加']);
  for (const change of [{ language: 'cpp' }, { decision: '改主意' }, { narration: '新想法' },
    { target: { ...target, problem: { ...target.problem, title: '变动' } } }]) {
    await assert.rejects(flow.generate({ ...f, parent, ...change }), /重新检查/);
  }
  assert.equal(f.requests.length, 3);
  const built = await flow.generate({ ...f, parent });
  assert.ok(built.auditPassed && built.code === good);
  assert.deepEqual(f.requests.map(row => row.task || 'check'), ['check','check','check','generate','audit']);
  assert.ok(f.requests[3].narration.includes('零同样相加'));
  assert.ok(!JSON.stringify(f.requests).includes('ONLY_SUGGESTION'));
  assert.equal(built.narration, idea.narration);
});

test('口胡 · 畸形检查和不完整审查拒绝放行，生成时再次发现关键缺口或擅自补全则退回', async () => {
  for (const malformed of [{ ...report, missingSteps: undefined }, { ...report, questions: 'none' }]) {
    await assert.rejects(flow.clarify(fixture(malformed)), /格式/);
  }
  await assert.rejects(flow.clarify({ ...fixture(report), narration: 'x'.repeat(12001) }), /12000/);
  for (const [candidate, review] of [
    [{ ...generated, pendingDecisions: ['算法？'], code: '' }],
    [{ ...generated, ambiguities: ['边界'] }],
    [generated, { ...audit, violations: ['擅自优化'] }],
    [generated, { ...audit, reviewedOmissions: ['缺少分支'] }],
  ]) {
    const f = fixture(report, candidate, review);
    const row = await flow.generate({ ...f, parent: await flow.clarify(f) });
    assert.equal(row.ready, false);
    assert.ok(!row.code && !row.auditPassed);
    assert.ok(row.report.questions.length || row.report.missingSteps.length);
  }
  const f = fixture(report, generated, { passed: true });
  await assert.rejects(flow.generate({ ...f, parent: await flow.clarify(f) }), /审查格式/);
});

test('口胡 · 用户选择失败摘录后才提供给模型，裁剪、脱敏，保留用户代码与重放输入', async () => {
  const parent = { code: 'PRIVATE_CANDIDATE', decisions: ['已决定'], replay: { input: '0 8' },
    stress: { failure: { verdict: 'WA', input: '0 8', actual: '0', expected: '8', error: 'cookie=FICTIONAL\n' + 'x'.repeat(900) } } };
  const f = fixture(report, report, generated, audit);
  await flow.clarify({ ...f, parent });
  const check = await flow.clarify({ ...f, parent, withEvidence: true, decision: '修复零边界' });
  const out = await flow.generate({ ...f, parent: check });
  assert.equal(out.previousCode, parent.code);
  assert.equal(out.replay.input, '0 8');
  assert.equal(f.requests[0].evidence, undefined);
  assert.equal(f.requests[2].evidence.expected, '8');
  assert.ok(f.requests[1].evidence.error.includes('截断'));
  assert.doesNotMatch(JSON.stringify(f.requests), /FICTIONAL|PRIVATE_CANDIDATE/);
});

const current = { ...idea, kind: 'generate', code: good, samples: { verdict: 'AC' }, auditPassed: true };
const run = {
  target, current, action: 'stress', options: { rounds: 2, seed: 0, size: 1 },
  drafts: { generator: { language: 'python', code: 'print(0,8)' },
    reference: { language: 'python', code: 'a,b=map(int,input().split());print(a+b)' } },
  trusted: () => true, active: () => true, confirm: async () => true, progress() {},
};

test('口胡 · 缺参考、缺生成器或内容重复保留样例，拒绝任一角色、撤销信任都不能开始执行', async t => {
  const start = t.mock.method(judge, 'withProgramTask', () => assert.fail('不得执行'));
  await assert.rejects(flow.verify({ ...run, trusted: () => false }), /信任/);
  await assert.rejects(flow.verify({ ...run, drafts: {} }), /参考解/);
  await assert.rejects(flow.verify({ ...run, drafts: { reference: run.drafts.reference } }), /生成器/);
  await assert.rejects(flow.verify({ ...run, drafts: { ...run.drafts, reference: current } }), /相同/);
  await assert.rejects(flow.verify({ ...run, options: { rounds: 0 } }), /轮数/);
  await assert.rejects(flow.verify({ ...run, action: 'replay' }), /反例/);
  const roles = ['actual','reference','generator'];
  for (const reject of roles) {
    const seen = [];
    const result = await flow.verify({ ...run, confirm: async (role, program) => {
      seen.push(role);
      assert.ok(program.sourceCode && Object.isFrozen(program));
      return role !== reject;
    } });
    assert.equal(result, undefined);
    assert.deepEqual(seen, roles.slice(0, roles.indexOf(reject) + 1));
  }
  let trust = true;
  await flow.verify({ ...run, trusted: () => trust, confirm: async () => { trust = false; return true; } });
  assert.equal(start.mock.callCount(), 0);
  assert.equal(current.samples.verdict, 'AC');
});

test('口胡 · 编辑后旧结果失效，每次执行须对确切版本重新确认，取消不落历史', async t => {
  const execute = t.mock.method(judge, 'runTests', async ({ sourceCode }) => {
    assert.equal(sourceCode, good);
    return { verdict: 'AC', cases: [], passed: 1, total: 1 };
  });
  const fresh = flow.candidate(current, good + '\n# edit');
  assert.ok(!fresh.samples && !fresh.stress && !fresh.auditPassed);
  assert.throws(() => flow.candidate(current, 'x'.repeat(100001)), /100000/);
  assert.throws(() => flow.candidate(current, '\0'), /NUL/);
  const versions = [];
  const confirm = async (_, p) => { versions.push(p.version); return versions.length === 1; };
  const samples = { ...run, action: 'samples', confirm };
  const result = await flow.verify(samples);
  assert.equal(result.samples.version, versions[0]);
  assert.equal(await flow.verify({ ...samples, current: fresh }), undefined);
  assert.notEqual(versions[0], versions[1]);
  const tasks = new TaskScope();
  await tasks.run('kouhu', () => flow.verify({ ...samples, confirm: async () => {
    tasks.cancel('kouhu');
    return true;
  } }));
  assert.equal(execute.mock.callCount(), 1);
});

test('口胡 · 写入的保存事件跳过自动运行，随后用户手工保存仍运行', async () => {
  const doc = { uri: { scheme: 'file', fsPath: __filename } };
  let count = 0;
  const ctx = { currentTarget: { filePath: __filename, problem: {} }, log() {}, runTests() { count++; }, kouhuSave: doc };
  await handleDocumentSaved(ctx, doc, true);
  assert.equal(count, 0);
  ctx.kouhuSave = undefined;
  await handleDocumentSaved(ctx, doc, true);
  assert.equal(count, 1);
});

const python = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['--version']).status === 0;
test('口胡 · 实际编译失败、样例首差、对拍失败、仅用原输入重放修正版本', { skip: !python }, async () => {
  const samples = { ...run, action: 'samples' };
  const empty = await flow.verify({ ...samples, target: { ...target, tests: [] } });
  assert.equal(empty.samples.verdict, 'SKIPPED');
  assert.match(empty.samples.note, /编译通过/);
  const ce = await flow.verify({ ...samples, current: flow.candidate(current, 'if (') });
  assert.equal(ce.samples.verdict, 'CE');
  assert.match(ce.samples.failure.error, /SyntaxError/);
  const wa = await flow.verify({ ...samples, current: flow.candidate(current, 'print(3)') });
  assert.equal(wa.samples.verdict, 'WA');
  assert.equal(wa.samples.failure.difference.actual.line, 1);
  const first = await flow.verify({ ...samples, current: flow.candidate(current, 'print(2)') });
  assert.equal(first.samples.verdict, 'AC');
  const failed = await flow.verify({ ...run, current: first, keepReference: true });
  assert.equal(failed.samples.verdict, 'AC');
  assert.equal(failed.stress.verdict, 'WA');
  assert.equal(failed.stress.failure.params.round, 1);
  assert.equal(failed.replay.input.trim(), '0 8');
  const fixed = flow.candidate(failed, good);
  assert.equal(failed.replay.savedReference.code, run.drafts.reference.code);
  await assert.rejects(flow.verify({ ...run, action: 'replay', current: fixed, drafts: {
    reference: { language: 'python', code: 'print(0)' },
  } }), /参考解与反例/);
  const replayed = await flow.verify({ ...run, action: 'replay', current: fixed, drafts: { reference: failed.replay.savedReference } });
  assert.equal(replayed.stress.verdict, 'PASS');
  assert.ok(replayed.stress.replayed);
});
