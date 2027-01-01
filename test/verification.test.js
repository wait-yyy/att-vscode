'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { preparePrograms, checkPrograms, verifyInputs } = require('../src/application/verification');
const { candidateReview, checkedReview, acceptReference, selectedTests } = require('../src/application/ai-tests');
const { cleanTests } = require('../src/core/problem-record');

const read = file => fs.promises.readFile(file, 'utf8');
function fixture(t, actual = 'print(input())', reference = 'print(int(input()))') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-verify-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'test.py'), other = path.join(dir, 'brute.py');
  fs.writeFileSync(file, actual);
  fs.writeFileSync(other, reference);
  return { file, other, dir, prepare: () => preparePrograms(read, file, other) };
}
const row = (input, output = input) => ({ input, output, verified: false });
const run = (programs, cases, options) => verifyInputs({ programs, cases, trustedReference: true, ...options });

test('拒绝本文件、路径别名、硬链接、BOM/换行副本及相同的未保存内容，确认后重新读取版本', async t => {
  const { file, other, dir, prepare } = fixture(t, 'print(1)\nprint(2)\n');
  for (const name of [file, path.join(dir, '..', path.basename(dir), 'test.py')]) {
    await assert.rejects(preparePrograms(read, file, name), /同一文件/);
  }
  const alias = path.join(dir, 'alias.py');
  fs.linkSync(file, alias);
  await assert.rejects(preparePrograms(f => f === file ? 'changed' : read(f), file, alias), /同一文件/);
  const junction = path.join(dir, 'other-dir');
  fs.mkdirSync(junction);
  const linked = path.join(dir, 'linked');
  fs.symlinkSync(junction, linked, 'junction');
  const via = path.join(junction, 'main.py');
  fs.writeFileSync(via, 'print(42)');
  await assert.rejects(preparePrograms(read, via, path.join(linked, 'main.py')), /同一文件/);
  const programs = await prepare();
  await checkPrograms(read, file, programs);
  await assert.rejects(checkPrograms(f => f === other ? 'print(3)' : read(f), file, programs), /版本/);
  await assert.rejects(preparePrograms(() => read(file), file, other), /源码相同/);
  fs.writeFileSync(other, '\uFEFFprint(1)\r\nprint(2)');
  await assert.rejects(prepare(), /源码相同/);
});

test('拒绝相对路径、逐行仅末尾空白不同的副本和预览后同内容换文件', async t => {
  const { file, other, dir, prepare } = fixture(t, 'a = 2\nprint(a)\n');
  await assert.rejects(preparePrograms(read, file, path.relative(process.cwd(), file)), /同一文件/);
  await assert.rejects(preparePrograms(read, file, path.join(dir, 'unsupported.txt')), /仅支持/);
  const programs = await prepare();
  fs.renameSync(other, path.join(dir, 'before.py'));
  fs.writeFileSync(other, programs.reference.sourceCode);
  await assert.rejects(checkPrograms(read, file, programs), /文件已变化/);
  fs.writeFileSync(other, '\uFEFFa = 2 \t\r\nprint(a)  \r\n');
  await assert.rejects(prepare(), /源码相同/);
  fs.writeFileSync(other, await read(file));
  await assert.rejects(prepare(), /源码相同/);
});

test('真实批跑，可靠参考核验 AI 值，待测错误仍展示首差，试跑匹配和未认可对照均不记可靠', async t => {
  const { file, prepare } = fixture(t, 'print(int(input()) + 1)', 'print(int(input()) * 2)');
  const programs = await prepare();
  const cases = [row('1', '2'), row('4', '8'), row('5', '6')];
  const progress = [];
  const result = await run(programs, cases, { onProgress: value => progress.push(value.completed) });
  assert.deepEqual(result.results.map(check => check.status), ['verified', 'verified', 'conflict']);
  assert.equal(result.results[0].actualDiff.equal, true);
  assert.equal(result.results[1].actualDiff.firstDifference.actual.column, 1);
  assert.equal(result.results[2].candidateDiff.firstDifference.expected.fragment, '6');
  assert.equal(result.results[2].actual.output.trim(), '6');
  assert.equal(result.results[2].reference.output.trim(), '10');
  assert.equal(progress.at(-1), 6);
  assert.deepEqual(progress, progress.slice().sort((a, b) => a - b));
  for (const pair of [programs, await preparePrograms(read, file)]) {
    const trial = await verifyInputs({ programs: pair, cases: cases.slice(0, 1) });
    assert.equal(trial.results[0].actualDiff.equal, true);
    assert.equal(trial.results[0].status, 'unverified');
    assert.equal(trial.results[0].reliable, false);
  }
});

test('真实混合批跑，超时、非零退出和输出超限不污染后项，合法空输出可核验和采用', async t => {
  const { prepare } = fixture(t, 'import sys\nsys.stdout.write(input())', [
    'import sys,time', 's=input()', 'if s=="slow": time.sleep(8)',
    'if s=="exit": sys.exit(7)', 'if s=="long": print("x"*2200000)',
    'if s!="empty": print(s)',
  ].join('\n'));
  const cases = [row('slow'), row('exit'), row('long'), row('empty', ''), row('ok'), row('empty', 'bad')];
  const { results } = await run(await prepare(), cases, { problem: { time_limit: 1200 } });
  assert.deepEqual(results.map(r => r.status), ['failed', 'failed', 'failed', 'verified', 'verified', 'conflict']);
  assert.match(results[0].reference.error, /超时/);
  assert.match(results[1].reference.error, /7/);
  assert.match(results[2].reference.error, /超限/);
  for (const result of results.slice(0, 3)) {
    assert.equal(result.actualDiff, null);
    assert.equal(result.candidateDiff, null);
    assert.equal(result.reference.output, undefined);
  }
  assert.equal(results[3].reference.output, '');
  const target = { tests: [] };
  const state = checkedReview(target, candidateReview(target, cases), [0, 1, 2, 3, 4, 5], results);
  assert.throws(() => acceptReference(target, state, 1), /没有可采用/);
  const accepted = acceptReference(target, state, 5);
  assert.equal(accepted.candidates[5].output, '');
  assert.equal(accepted.candidates[5].aiOutput, 'bad');
  assert.deepEqual(state.candidates.map(item => item.output), cases.map(item => item.output));
});

test('长输出先按全文比较，展示片段不得采用，截断的相同前缀不参与判定', async t => {
  const programs = await fixture(t).prepare();
  const prefix = 'a'.repeat(30000);
  const { results } = await run(programs, [row('1'), row('2')], {
    run: async program => ({ results: [
      { slotIndex: 1, code: 0, stdout: '2', truncated: true },
      { slotIndex: 0, code: 0, stdout: prefix + (program === programs.actual ? 'x' : 'y') },
    ] }),
  });
  assert.equal(results[0].actualDiff.firstDifference.expected.column, 30001);
  assert.equal(results[0].reference.output, undefined);
  assert.equal(results[0].reference.preview.length, 4096);
  assert.equal(results[1].status, 'failed');
  assert.equal(results[1].actualDiff, null);
  const target = { tests: [] };
  const state = checkedReview(target, candidateReview(target, [row('1')]), [0], results);
  assert.throws(() => acceptReference(target, state, 0), /完整/);
});

test('核验拒绝非法 UTF-8 的参考和待测输出，不能采纳为可靠答案', async t => {
  const { file, other, prepare } = fixture(t,
    'print("old")',
    'import sys\nsys.stdout.buffer.write(bytes([255]))\n');
  const target = { tests: [] };
  const cases = [row('1', 'old')];
  const referenceBad = await run(await prepare(), cases);
  assert.equal(referenceBad.results[0].status, 'failed');
  assert.match(referenceBad.results[0].reference.error, /UTF-8/);
  assert.equal(referenceBad.results[0].reference.output, undefined);
  assert.equal(referenceBad.results[0].candidateDiff, null);
  let state = checkedReview(target, candidateReview(target, cases), [0], referenceBad.results);
  assert.throws(() => acceptReference(target, state, 0), /可靠/);

  fs.writeFileSync(file, 'import sys\nsys.stdout.buffer.write(bytes([254]))\n');
  fs.writeFileSync(other, 'print("old")');
  const actualBad = await run(await prepare(), cases);
  assert.equal(actualBad.results[0].status, 'failed');
  assert.match(actualBad.results[0].actual.error, /UTF-8/);
  assert.equal(actualBad.results[0].actual.output, undefined);
  assert.equal(actualBad.results[0].actualDiff, null);
  state = checkedReview(target, candidateReview(target, cases), [0], actualBad.results);
  assert.throws(() => acceptReference(target, state, 0), /可靠/);
});

test('编译错误、整组上限和缺失结果按槽归因，不回显编译器原文', async t => {
  const programs = await fixture(t).prepare();
  for (const stopped of ['TLE', 'OLE']) {
    const { results } = await run(programs, [row('1'), row('2'), row('3')], {
      run: async program => program === programs.reference
        ? { results: [{ slotIndex: 1, code: 0, stdout: '2' }], stopped }
        : { error: 'mock-private-compiler-text' },
    });
    assert.equal(results[1].reference.output, '2');
    assert.equal(results[1].status, 'failed');
    assert.equal(results[0].reference.error, stopped === 'TLE' ? '整组超时' : '整组输出超限');
    assert.match(results[0].actual.error, /编译失败/);
    assert.doesNotMatch(JSON.stringify(results), /mock-private/);
  }
});

test('真实 Python 编译失败、合法空输出和第 30001 列差异分别处理，执行目录已清理', async t => {
  const { file, other, dir, prepare } = fixture(t, 'print(1)', 'print(');
  const evaluator = require('../src/engine/services/evaluator');
  const root = path.join(dir, 'execution');
  evaluator.setTmpDirectory(root);
  t.after(() => evaluator.setTmpDirectory(path.join(os.tmpdir(), 'att-eval')));
  const failed = await run(await prepare(), [row('1'), row('2')]);
  for (const result of failed.results) {
    assert.equal(result.status, 'failed');
    assert.match(result.reference.error, /编译失败/);
    assert.equal(result.actual.output.trim(), '1');
    assert.equal(result.reference.output, undefined);
  }
  assert.deepEqual(fs.readdirSync(root), []);
  const long = "if input() == 'long': print('a'*30000 + ";
  fs.writeFileSync(file, long + "'X')");
  fs.writeFileSync(other, long + "'Y')");
  const cases = [row('empty', ''), row('long', 'wrong')];
  const { results } = await run(await prepare(), cases);
  assert.equal(results[0].status, 'verified');
  assert.equal(results[0].actual.output, '');
  assert.equal(results[0].reference.output, '');
  assert.equal(results[1].actualDiff.firstDifference.actual.column, 30001);
  assert.equal(results[1].reference.output, undefined);
  assert.equal(results[1].reference.preview.length, 4096);
  const target = { tests: [] };
  const state = checkedReview(target, candidateReview(target, cases), [0, 1], results);
  assert.throws(() => acceptReference(target, state, 1), /完整/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('真实暴力解和故意错误对照使用未保存快照，单侧完成取消不把缺测当空串', async t => {
  const { file, other } = fixture(t, 'print(-1)', 'print(-2)');
  const brute = 'a,b=map(int,input().split())\nfor _ in range(b): a+=1\nprint(a)';
  const editor = f => f === file ? 'print(sum(map(int,input().split())))' : brute;
  const programs = await preparePrograms(editor, file, other);
  await checkPrograms(editor, file, programs);
  const cases = [row('2 3', '0'), row('1 2', '3')];
  const { results } = await run(programs, cases);
  assert.deepEqual(results.map(item => item.status), ['conflict', 'verified']);
  assert.equal(results[0].actualDiff.equal, true);
  assert.equal(results[0].reference.output.trim(), '5');
  assert.equal(await read(file), 'print(-1)');
  const wrong = await preparePrograms(f => f === other ? read(f) : editor(f), file, other);
  const trial = await verifyInputs({ programs: wrong, cases: cases.slice(1) });
  assert.equal(trial.results[0].reference.output.trim(), '-2');
  assert.equal(trial.results[0].status, 'unverified');
  assert.equal(trial.results[0].actualDiff.equal, false);
  const controller = new AbortController();
  const partial = await run(programs, cases, { signal: controller.signal,
    onProgress: p => { if (p.completed === cases.length) controller.abort(); } });
  assert.equal(partial.completed, 2);
  assert.equal(partial.cancelled, true);
  assert.ok(partial.results.every(item => item.status === 'cancelled' && item.actual.output === undefined &&
    item.reference.output && !item.actualDiff));
});

test('取消时保留已完成行、已完成的单侧结果及进度，后项不能冒充空输出', async t => {
  const programs = await fixture(t).prepare();
  const controller = new AbortController();
  const result = await run(programs, [row('1'), row('2'), row('3')], {
    signal: controller.signal, onProgress: ({ completed }) => { if (completed === 4) controller.abort(); },
  });
  assert.equal(result.cancelled, true);
  assert.equal(result.completed, 4);
  assert.equal(result.total, 6);
  assert.deepEqual(result.results.map(item => item.status), ['verified', 'cancelled', 'cancelled']);
  assert.equal(result.results[2].reference.output.trim(), '3');
  assert.equal(result.results[2].actual.output, undefined);
});

test('运行中取消真实慢程序，未启动的后项没有输出，已完成的结果仍可用', async t => {
  const { file } = fixture(t, 'import time\ns = input()\nif s == "slow": time.sleep(15)\nprint(s)');
  const programs = await preparePrograms(read, file);
  const controller = new AbortController();
  let timer;
  t.after(() => clearTimeout(timer));
  const result = await verifyInputs({
    programs, cases: [row('ok'), row('slow'), row('end')], signal: controller.signal,
    problem: { time_limit: 8000 },
    onProgress: ({ completed }) => {
      if (completed === 1 && !timer) timer = setTimeout(() => controller.abort(), 200);
    },
  });
  assert.equal(result.cancelled, true);
  assert.equal(result.completed, 1);
  assert.deepEqual(result.results.map(item => item.status), ['unverified', 'cancelled', 'cancelled']);
  assert.equal(result.results[0].actualDiff.equal, true);
  assert.equal(result.results[2].actual.output, undefined);
});

test('失败、取消和无参考重跑保留上次可靠来源及冲突，不能采用失败的值', async t => {
  const programs = await fixture(t).prepare();
  const cases = [row('1'), row('2', 'wrong')];
  const target = { tests: [] };
  const { results } = await run(programs, cases);
  let state = checkedReview(target, candidateReview(target, cases), [0, 1], results);
  const before = selectedTests(target, state);
  for (const status of ['failed', 'cancelled', 'unverified']) {
    state = checkedReview(target, state, [0, 1], cases.map(() => ({ status })));
    assert.deepEqual(selectedTests(target, state), before);
    assert.equal(state.review[1].status, 'conflict');
    assert.equal(state.candidates[1].output, 'wrong');
    assert.throws(() => acceptReference(target, state, 1), /可靠/);
  }
});

test('缺失答案核验后仍需采纳与勾选，来源绑定输入、答案、文件名和版本，保留旧格式', async t => {
  const programs = await fixture(t).prepare();
  const cases = [row('1', null), row('2'), row('3')];
  const { results } = await run(programs, cases.slice(0, 2));
  const target = { tests: [] };
  const state = checkedReview(target, candidateReview(target, cases), [0, 1], results);
  assert.equal(state.candidates[0].output, null);
  const accepted = acceptReference(target, state, 0);
  assert.deepEqual(accepted.selected, [1, 2]);
  const tests = selectedTests(target, { ...accepted, selected: [0, 1, 2] });
  assert.deepEqual(tests.map(item => [item.answerSource, item.verified]), [['reference', true], ['ai', true], ['ai', false]]);
  assert.deepEqual(cleanTests(tests), tests);
  const [verified] = tests;
  assert.equal(verified.reference.name, 'brute.py');
  assert.ok(!JSON.stringify(tests).includes(programs.reference.file));
  for (const changes of [{ input: '1 ' }, { output: '1!' }, { answerSource: 'ai' },
    { reference: { ...verified.reference, name: 'other.py' } }, { reference: { ...verified.reference, version: '1'.repeat(64) } }]) {
    assert.equal(cleanTests([{ ...verified, ...changes }])[0].verified, false);
  }
  assert.deepEqual(cleanTests([{ input: '', output: '' }]), [{ input: '', output: '' }]);
});
