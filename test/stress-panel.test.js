'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { StressSession } = require('../src/application/stress');
const { preparePrograms } = require('../src/application/verification');
const { defaults } = require('../src/core/stress');
const {
  roles, settingsFor, chooseSource, describeFiles, templateFor, createTemplate, progressFor,
} = require('../src/application/stress-setup');

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-panel-'));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true, maxRetries: 3 }));
  return directory;
}

test('面板仅采纳数值和枚举配置，按主种子直接跳轮，不能注入文件或信任标记', () => {
  const config = { ...defaults, seed: 0, rounds: 1, stopOnFailure: false };
  const data = settingsFor({ type: 'replay', round: 1000000, config: { ...config, trusted: true, file: 'bad' } });
  assert.deepEqual(data, { config, round: 1000000 });
  for (const partial of [{ mode: 'anything' }, { seed: -1 }, { size: 0 }, { timeoutMs: 15001 },
    { rounds: '5' }, { rounds: 1.5 }, { stopOnFailure: 1 }, { seed: NaN }, { seed: 2 ** 32 }]) {
    assert.throws(() => settingsFor({ type: 'start', config: { ...config, ...partial } }));
  }
  assert.throws(() => settingsFor({ type: 'start' }));
  assert.throws(() => settingsFor({ type: 'replay', config, round: 0 }));
  assert.throws(() => settingsFor({ type: 'replay', config }));
});

test('取消、无效角色、缺失文件、同名、硬链接和复制生成器均不替换原文件', async t => {
  const dir = temporary(t);
  const file = name => path.join(dir, name);
  const actual = file('a.py');
  const ref = file('r.py');
  const generator = file('g.py');
  createTemplate(actual, 'print(1)');
  createTemplate(ref, 'print(2)');
  assert.throws(() => createTemplate(actual, 'changed'), /未覆盖/);
  assert.equal(fs.readFileSync(actual, 'utf8'), 'print(1)');
  assert.throws(() => templateFor('__proto__', 'python'));
  assert.throws(() => templateFor('actual', 'toString'));
  await assert.rejects(chooseSource({}, 'constructor', actual), /本地/);
  await assert.rejects(chooseSource({}, 'actual', file('a.txt')), /本地/);
  await assert.rejects(chooseSource({}, 'generator', generator), /不存在/);
  const valid = await chooseSource({}, 'actual', actual);
  await assert.rejects(chooseSource(valid, 'generator', actual), /不同/);
  assert.deepEqual(describeFiles(valid).actual, { file: actual, language: 'Python' });
  fs.linkSync(actual, generator);
  const read = file => fs.readFileSync(file, 'utf8');
  await assert.rejects(preparePrograms(read, actual, ref, generator), /生成器/);
  fs.unlinkSync(generator);
  createTemplate(generator, '\uFEFFprint(2) \r\n');
  await assert.rejects(preparePrograms(read, actual, ref, generator), /生成器/);
  assert.equal(read(actual), 'print(1)');
});

test('编译错误摘要脱敏限长，不向面板发送完整快照或程序输出', () => {
  const stats = progressFor({ type: 'finish', state: 'error', round: 1, roundSeed: 0,
    terminal: { stage: 'compile', role: 'actual', verdict: 'CE', error: 'password=fixture-value\n' + 'x'.repeat(9000) },
    firstFailure: { params: { round: 1 }, input: 'private-input' }, lastRound: { actual: { stdout: 'private-output' } } });
  assert.equal(stats.latest, '待测解编译 CE');
  assert.ok(stats.error.length < 2100 && stats.error.endsWith('（已截断）'));
  assert.doesNotMatch(JSON.stringify(stats), /private-|fixture-value/);
});

for (const [language, extension, command] of [
  ['python', 'py', process.platform === 'win32' ? 'python' : 'python3'],
  ['cpp', 'cpp', 'g++'], ['c', 'c', 'gcc'], ['java', 'java', 'javac'],
]) {
  const skip = spawnSync(command, [language === 'java' ? '-version' : '--version'], { stdio: 'ignore' }).status === 0 ?
    false : '缺少 ' + command;
  test(language + ' 三个模板按协议编译执行，事件只传最近结果摘要', { skip }, async t => {
    const dir = temporary(t);
    const files = roles.map(role => {
      const file = path.join(dir, role + '.' + extension);
      const source = templateFor(role, language);
      assert.match(source, /主种子 轮次 规模 本轮种子/);
      createTemplate(file, source);
      return file;
    });
    const programs = await preparePrograms(file => fs.readFileSync(file, 'utf8'), ...files);
    const events = [];
    const result = await new StressSession().replay({
      trusted: true, programs, config: { seed: 42, size: 100, timeoutMs: 5000 },
      problem: { key: 'template', id: 0, memory_limit: 1024 }, onEvent: e => events.push(e),
    }, 3);
    assert.equal(result.passed, 1, result.terminal?.error || result.firstFailure?.verdict);
    assert.equal(result.lastRound.input.trim(), '3 53');
    assert.equal(result.lastRound.actual.stdout.trim(), '56');
    const running = events.find(e => e.type === 'round');
    assert.equal(running.roundSeed, 3668340053);
    const event = events.find(e => e.type === 'progress');
    assert.doesNotMatch(JSON.stringify(event), /stdout|stderr|sourceCode|3 53/);
    const summary = progressFor(event);
    assert.ok(summary.actualMs >= 0 && summary.referenceMs >= 0);
    assert.equal(summary.round, 3);
    assert.match(summary.latest, /PASS/);
  });
}
