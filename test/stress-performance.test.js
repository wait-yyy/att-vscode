'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const judge = require('../src/core/judge');
const { defaults, roundParameters } = require('../src/core/stress');
const { createPerformance } = require('../src/core/stress-performance');
const { StressSession } = require('../src/application/stress');
const { settingsFor, progressFor } = require('../src/application/stress-setup');

const ok = time => ({ time, verdict: 'OK', stdout: 'fixture-output' });
const pair = (actual, reference, verdict = 'PASS') => ({
  params: { size: 10 }, timeMs: 123, stage: 'compare', verdict, actual, reference,
});

test('面板校验多规模、限制总量，按升序轮转，旧单规模协议不变', () => {
  const sizes = [1000000000, 1, 40];
  const setup = sizes => settingsFor({ type: 'start', config: { ...defaults, rounds: 5, sizes } });
  const { config } = setup(sizes);
  sizes[2] = 5;
  assert.deepEqual(config.sizes, [1, 40, 1000000000]);
  assert.ok(Object.isFrozen(config.sizes));
  assert.deepEqual([1, 2, 3, 4, 5].map(n => roundParameters(config, n).size), [1, 40, 1000000000, 1, 40]);
  assert.equal(roundParameters(config, 5).roundSeed, roundParameters(defaults, 5).roundSeed);
  assert.equal(roundParameters(config, 1000000).size, 1);
  for (const invalid of [null, {}, '1,2', [], [1], [1, 1], [1, 0], [1, 2.1], [1, '2'], [2, 1e9 + 1],
    [1, NaN], [1, Infinity], [1, 2, 3, 4, 5, 6], Array.from({ length: 13 }, (_, i) => i + 1)]) {
    assert.throws(() => setup(invalid));
  }
  assert.deepEqual(setup(undefined).config, { ...defaults, rounds: 5 });
});

test('空样本、全失败和非法计时单列，既不补零也不采纳另一方单边耗时', () => {
  const metrics = createPerformance([10, 20]);
  const empty = metrics.snapshot();
  assert.equal(empty.all.completed, 0);
  assert.equal(empty.groups[0].actual.meanMs, null);
  metrics.add(pair({ verdict: 'RE' }, { verdict: 'TLE', time: 0 }, 'TLE'));
  metrics.add(pair({ verdict: 'TLE', time: 999 }, ok(2), 'TLE'));
  metrics.add(pair(ok(2), { verdict: 'OLE' }, 'OLE'));
  metrics.add(pair(ok(8), ok(5), 'WA'));
  for (const verdict of ['TLE', 'INVALID_INPUT']) {
    metrics.add({ params: { size: 10 }, stage: 'generator', verdict, timeMs: 5 });
  }
  for (const value of [NaN, -1, undefined, null, '4', Infinity]) metrics.add(pair(ok(value), ok(10)));
  metrics.add(pair(ok(1), ok(undefined)));
  const { all, groups } = metrics.snapshot();
  assert.equal(all.completed, 13);
  assert.equal(all.samples, 0);
  assert.equal(all.wrong, 1);
  assert.equal(all.generatorErrors, 1);
  assert.equal(all.generatorTimeouts, 1);
  for (const role of ['actual', 'reference']) {
    assert.deepEqual(all[role], { minMs: null, maxMs: null, totalMs: null, meanMs: null,
      timeouts: 1, errors: 1, missing: role === 'actual' ? 6 : 1 });
  }
  assert.equal(groups[1].completed, 0);
  metrics.add(pair(ok(0), ok(4)));
  assert.equal(metrics.snapshot().all.actual.meanMs, 0);
  assert.equal(metrics.snapshot().all.reference.totalMs, 4);
  assert.equal(empty.groups[0].samples, 0);
});

test('同轮同输入双方分别统计，编译、生成、失败和暂停均不进入配对时间', async t => {
  const session = new StressSession();
  let now = 0, index = 0;
  const prepared = [], inputs = [], events = [];
  t.mock.method(performance, 'now', () => now);
  t.mock.method(judge, 'withProgramTask', async (_, use) => use({
    signal: new AbortController().signal,
    async prepare(role) { now += 10; prepared.push(role); },
    async round(work) {
      const i = index++;
      return work(async (role, input) => {
        if (role === 'generator') {
          now += 11;
          return { ...ok(11), stdout: 'fixture-input ' + i };
        }
        inputs.push([role, input]);
        const time = role === 'actual' ? [2, 4, 6, 200][i] : [9, 3, 6, 8][i];
        now += time;
        return { ...ok(time), verdict: time === 200 ? 'TLE' : 'OK' };
      });
    },
  }));
  const programs = Object.fromEntries(['generator', 'reference', 'actual'].map(role =>
    [role, { sourceCode: 'print("' + role + '")', language: 'python', name: role + '.py' }]));
  const result = await session.start({
    trusted: true, problem: { id: 1, key: 'mock', memory_limit: 1234 }, programs,
    config: { rounds: 4, sizes: [10, 20] },
    onEvent(e) {
      events.push(progressFor(e));
      if (e.type === 'progress' && e.completed === 1) session.pause();
      if (e.type === 'paused') { now += 100; session.resume(); }
    },
  });
  assert.equal(result.state, 'stopped');
  assert.deepEqual(prepared, ['generator', 'reference', 'actual']);
  assert.deepEqual(inputs, [0, 1, 2, 3].flatMap(i => ['reference', 'actual'].map(role => [role, 'fixture-input ' + i])));
  const { all, groups, phases, wallMs } = result.performance;
  assert.equal(all.samples, 3);
  assert.deepEqual(all.actual, { meanMs: 4, minMs: 2, maxMs: 6, totalMs: 12, timeouts: 1, errors: 0, missing: 0 });
  assert.deepEqual(all.reference, { meanMs: 6, minMs: 3, maxMs: 9, totalMs: 18, timeouts: 0, errors: 0, missing: 0 });
  assert.deepEqual(groups.map(g => [g.size, g.samples, g.reference.meanMs]), [[10, 2, 7.5], [20, 1, 3]]);
  assert.equal(all.roundMs, 282);
  assert.deepEqual(phases, { prepare: 30, generator: 44, actual: 212, reference: 26, wait: 100, other: 0 });
  assert.equal(wallMs, 412);
  assert.deepEqual(events.at(-1).performance, result.performance);
  assert.equal(events[0].performance.all.samples, 0);
  assert.doesNotMatch(JSON.stringify(events), /fixture-|stdout|sourceCode|memory|1234/i);
});

test('百万轮流式汇总不增长历史、存储输出或丢失末轮', () => {
  const metrics = createPerformance([10, 20]);
  const round = pair(ok(7), ok(9));
  for (let i = 0; i < 1000000; i++) {
    round.params.size = i % 2 ? 20 : 10;
    metrics.add(round);
  }
  const result = metrics.snapshot();
  assert.deepEqual(result.groups.map(g => g.samples), [500000, 500000]);
  assert.equal(result.all.actual.totalMs, 7000000);
  assert.equal(result.all.reference.meanMs, 9);
  assert.ok(JSON.stringify(result).length < 2000);
  assert.doesNotMatch(JSON.stringify(result), /fixture-output/);
});
