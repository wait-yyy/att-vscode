'use strict';

function series() {
  return { totalMs: 0, minMs: null, maxMs: null, timeouts: 0, errors: 0, missing: 0 };
}

function bucket(size) {
  return { size, completed: 0, samples: 0, roundMs: 0, wrong: 0, generatorTimeouts: 0, generatorErrors: 0,
    actual: series(), reference: series() };
}

function validTime(value) {
  return Number.isFinite(value) && value >= 0;
}

// 生成失败时两解均未执行。单方失败或计时缺失时仍检查另一方，但不把单边时间计入均值。
function measured(series, row) {
  if (row.verdict === 'TLE') series.timeouts++;
  else if (row.verdict !== 'OK' || row.invalidUtf8Base64) series.errors++;
  else if (!validTime(row.time)) series.missing++;
  else return true;
  return false;
}

function addTime(series, ms) {
  series.totalMs += ms;
  series.minMs = Math.min(series.minMs ?? ms, ms);
  series.maxMs = Math.max(series.maxMs ?? ms, ms);
}

function collect(group, round) {
  group.completed++;
  group.roundMs += round.timeMs;
  if (round.stage === 'generator') {
    if (round.verdict === 'TLE') group.generatorTimeouts++;
    else group.generatorErrors++;
    return;
  }
  if (round.verdict === 'WA') group.wrong++;
  const actual = measured(group.actual, round.actual);
  const reference = measured(group.reference, round.reference);
  if (round.verdict !== 'PASS' || !actual || !reference) return;
  group.samples++;
  addTime(group.actual, round.actual.time);
  addTime(group.reference, round.reference.time);
}

function summary(group) {
  const describe = row => ({ ...row, totalMs: group.samples ? row.totalMs : null,
    meanMs: group.samples ? row.totalMs / group.samples : null });
  return { ...group, actual: describe(group.actual), reference: describe(group.reference) };
}

// 只持有固定数量的数值桶。事件使用独立快照，不保留程序输入、输出或逐轮列表。
function createPerformance(sizes) {
  const all = bucket(null);
  const groups = new Map(sizes.map(size => [size, bucket(size)]));
  return {
    add(round) {
      collect(groups.get(round.params.size), round);
      collect(all, round);
    },
    snapshot() {
      return { all: summary(all), groups: Array.from(groups.values(), summary) };
    },
  };
}

module.exports = { createPerformance };
