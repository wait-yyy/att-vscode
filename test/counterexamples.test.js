'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const examples = require('../src/application/counterexamples');
const { StressSession } = require('../src/application/stress');
const judge = require('../src/core/judge');
const { stressConfig, roundParameters } = require('../src/core/stress');
const { selectionOf, nextSelection } = require('../src/application/output-diff');

function library(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-counterexamples-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

const problem = { id: 12, source_url: 'https://example.org/a' };
const target = { kind: 'work', key: 'work:a', problem, tests: [] };
const scope = examples.scopeFor(target);
const config = stressConfig({ rounds: 2, stopOnFailure: false, seed: 0, mode: 'strict' });
const input = '  5 \t\r\n\r\n中  \n\n';
const programs = Object.fromEntries(['generator', 'reference', 'actual'].map((role, i) => [role, {
  name: role + '.py', language: 'python', version: String(i).repeat(64),
  file: path.resolve(role + '.py'), sourceCode: 'print("not stored ' + i + '")',
}]));
const ok = stdout => ({ stdout, code: 0, verdict: 'OK', time: 2 });
const result = {
  problem, config, params: roundParameters(config, 1), input, timeMs: 7,
  stage: 'compare', verdict: 'WA', generator: ok(input), reference: ok('1 2 3 \r\n'), actual: ok('1 4 5 \n'),
};
const record = (data = {}) => examples.makeRecord(scope, { id: randomUUID(), ...result, ...data }, programs);

test('多规模反例按全局轮号恢复实际规模与种子，旧单规模记录仍可读取', t => {
  const root = library(t);
  const multi = stressConfig({ ...config, sizes: [256, 8], rounds: 6 });
  const sixth = record({ config: multi, params: roundParameters(multi, 6) });
  const legacy = record();
  for (const row of [legacy, sixth]) examples.saveRecord(root, row);
  const { records } = examples.history(root, scope);
  assert.equal(records.length, 2);
  for (const row of [legacy, sixth]) {
    const replay = examples.replaySetup(records.find(saved => saved.id === row.id), false);
    assert.deepEqual(roundParameters(replay.config, replay.round), row.params);
  }
  assert.equal(sixth.params.size, 256);
  assert.equal(legacy.params.size, config.size);
});

test('首错事件当轮立即可读，继续第二轮不覆盖，原文重跑无需生成器且通过记录关联原件', async t => {
  const root = library(t);
  const prepared = [], calls = [];
  let round = 0, during;
  t.mock.method(judge, 'withProgramTask', async (_, use) => use({
    signal: new AbortController().signal,
    async prepare(role) { prepared.push(role); },
    async round(work) {
      if (++round === 2) during = examples.history(root, scope).records;
      return work(async (role, text) => {
        calls.push({ role, text });
        if (role === 'generator') return ok(round === 1 ? input : 'later\n');
        return ok((round <= 2 ? role : '') + text);
      });
    },
  }));
  const session = new StressSession();
  const options = { programs, config, problem, trusted: true };
  const run = await session.start({ ...options, onEvent(e) {
    if (e.type === 'firstFailure') examples.saveRecord(root, examples.makeRecord(scope, e.firstFailure, programs));
  } });
  assert.equal(run.failed, 2);
  assert.equal(run.lastRound.input, 'later\n');
  assert.equal(during.length, 1);
  assert.deepEqual(examples.history(root, scope).records, during);
  const first = during[0];
  assert.equal(first.input, input);
  assert.equal(first.reference.stdout, 'reference' + input);
  assert.equal(first.actual.stdout, 'actual' + input);
  assert.equal(first.config.seed, 0);
  assert.equal(first.programs.generator.version, programs.generator.version);
  assert.ok(!JSON.stringify(first).includes('not stored'));
  const two = { actual: programs.actual, reference: programs.reference };
  const replay = await new StressSession().reproduce({ ...options, programs: two }, 1, first.input);
  assert.deepEqual(prepared, ['generator', 'reference', 'actual', 'reference', 'actual']);
  assert.deepEqual(calls.slice(-2), [{ role: 'reference', text: input }, { role: 'actual', text: input }]);
  const child = examples.makeRecord(scope, replay, two, { kind: 'input', parent: first });
  examples.saveRecord(root, child);
  assert.equal(child.verdict, 'PASS');
  assert.equal(child.parentId, first.id);
  assert.equal(child.input, input);
  assert.equal(examples.history(root, scope).records.length, 2);
});

test('原始输入重跑拒绝无效输入、未信任和已取消的请求', async () => {
  const session = new StressSession();
  for (const text of [undefined, null, ' ', 'a\0', 'x'.repeat(2 * 1024 * 1024 + 1)]) {
    assert.throws(() => session.reproduce({}, 1, text), /完整输入/);
  }
  await assert.rejects(session.reproduce({ programs }, 1, input), /受信任/);
  await assert.rejects(session.reproduce({ programs, trusted: true, signal: AbortSignal.abort() }, 1, input), /abort/i);
});

test('同题多语言共享，独立源和变更来源、不同题目与不同题库完全隔离', t => {
  const root = library(t), other = library(t);
  const row = record();
  examples.saveRecord(root, row);
  assert.equal(examples.scopeFor({ ...target, key: 'work:b' }), scope);
  for (const otherTarget of [{ ...target, problem: { ...problem, id: 13 } },
    { ...target, problem: { ...problem, source_url: 'https://example.org/b' } },
    { ...target, kind: 'standalone', key: 'file:x#a' }]) {
    assert.equal(examples.history(root, examples.scopeFor(otherTarget)).records.length, 0);
    assert.throws(() => examples.reviewTest(row, otherTarget, new Map()), /所属/);
  }
  assert.notEqual(examples.scopeFor(null, 'a.py'), examples.scopeFor(null, 'b.py'));
  assert.notEqual(examples.scopeFor({ key: 'file:x#a' }), examples.scopeFor({ key: 'file:x#b' }));
  assert.equal(examples.history(other, scope).records.length, 0);
  assert.deepEqual(examples.history(root, scope).records, [JSON.parse(JSON.stringify(row))]);
});

test('历史逐条校验，损坏与摘要不符的记录保留且不阻塞，写入失败不动已有记录', t => {
  const root = library(t);
  const dir = path.join(root, 'counterexamples');
  const first = record();
  examples.saveRecord(root, first);
  assert.throws(() => examples.saveRecord(root, { ...first, input: 'different' }), /重复/);
  const file = path.join(dir, fs.readdirSync(dir)[0]);
  const raw = JSON.parse(fs.readFileSync(file));
  raw.record.reference.stdout = 'wrong';
  fs.writeFileSync(file, JSON.stringify(raw));
  assert.equal(examples.history(root, scope).damaged, 1);
  fs.writeFileSync(file, '{');
  const item = record();
  examples.saveRecord(root, item);
  assert.equal(examples.history(root, scope).records[0].id, item.id);
  assert.equal(examples.history(root, scope).damaged, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
  const rename = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error(), { code: 'ENOSPC' }); });
  assert.throws(() => examples.saveRecord(root, record()), { code: 'ENOSPC' });
  rename.mock.restore();
  assert.equal(fs.readdirSync(dir).length, 2);
  assert.equal(examples.history(root, scope).records[0].id, item.id);
});

test('滚动回收仅触及本模块旧记录，单题上限 20，诊断脱敏并限长', t => {
  const root = library(t);
  const first = record();
  examples.saveRecord(root, first);
  const nearby = path.join(root, 'counterexamples', 'user.json');
  fs.writeFileSync(nearby, 'keep');
  for (let i = 1; i <= 21; i++) {
    const row = record({ actual: { ...result.actual, stderr: 'password=fake_sensitive_marker\n' + 'x'.repeat(5000) } });
    examples.saveRecord(root, { ...row, savedAt: first.savedAt + i });
  }
  const { records } = examples.history(root, scope);
  assert.equal(records.length, 20);
  assert.equal(records[0].savedAt, first.savedAt + 21);
  assert.equal(records.at(-1).savedAt, first.savedAt + 2);
  assert.equal(fs.readdirSync(path.dirname(nearby)).length, 21);
  assert.equal(fs.readFileSync(nearby, 'utf8'), 'keep');
  assert.doesNotMatch(records[0].actual.stderr, /fake_sensitive_marker/);
  assert.match(records[0].actual.stderr, /诊断已截断/);
});

test('参考失败、超限、非法编码和生成器残片都不能作为答案，空输出允许，实际错误不污染参考', () => {
  for (const change of [{ verdict: 'RE' }, { verdict: 'SKIPPED' }, { code: 1 }, { timeOut: true }, { signal: 'SIGKILL' },
    { truncated: true }, { outputExceeded: true }, { invalidUtf8Base64: '/w==' }, { stdout: 'z'.repeat(2097153) }]) {
    const row = record({ reference: { ...result.reference, ...change } });
    assert.equal(examples.reliable(row), false);
    assert.equal(examples.difference(row), undefined);
    assert.throws(() => examples.reviewTest(row, target, new Map()), /可靠/);
  }
  const clipped = record({ generator: { ...ok('some'), truncated: true } });
  assert.match(examples.detailFor(clipped).warning, /截断/);
  assert.throws(() => examples.replaySetup(clipped, true), /完整/);
  assert.equal(examples.replaySetup(clipped, false).round, 1);
  const empty = record({ reference: ok(''), actual: { ...ok('partial'), verdict: 'OLE', truncated: true } });
  assert.equal(examples.reliable(empty), true);
  assert.equal(examples.difference(empty), undefined);
  assert.equal(examples.selectedTests(target, examples.reviewTest(empty, target, new Map()))[0].output, '');
});

test('反例复用差异游标、批量判重、冲突、容量、草稿、版本与参考来源绑定', () => {
  const row = record();
  const diff = examples.difference(row);
  assert.equal(selectionOf(diff).number, 1);
  assert.equal(nextSelection(diff).number, 2);
  assert.equal(nextSelection(diff).number, 1);
  const review = (tests, drafts = new Map()) => examples.reviewTest(row, { ...target, tests }, drafts);
  const state = review([]);
  const [answer] = examples.selectedTests(target, state);
  assert.equal(answer.input, input);
  assert.equal(answer.output, result.reference.stdout);
  assert.equal(answer.answerSource, 'reference');
  assert.equal(answer.verified, true);
  assert.equal(answer.reference.version, programs.reference.version);
  assert.throws(() => review([{ ...answer, input: input.replaceAll('\r\n', '\n') }]), /重复/);
  assert.throws(() => review([{ input, output: 'different' }]), /冲突/);
  assert.throws(() => review(Array(500).fill({ input: 'a', output: 'b' })), /500/);
  assert.throws(() => review([], new Set([target.key])), /草稿/);
  assert.throws(() => examples.selectedTests({ ...target, cphSource: 'linked' }, state), /来源/);
  assert.throws(() => examples.selectedTests({ ...target, tests: [answer] }, state), /变化/);
});
