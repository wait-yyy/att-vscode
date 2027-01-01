'use strict';

const { compareOutputs } = require('./output-comparison');

const defaults = Object.freeze({
  rounds: 10, seed: 1, size: 100, timeoutMs: 2000, mode: 'cph', stopOnFailure: true,
});

function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(label + '应为 ' + min + '～' + max + ' 的整数。');
  }
  return value;
}

function stressConfig(options = {}) {
  const { rounds, seed, size, timeoutMs, mode, stopOnFailure } = { ...defaults, ...options };
  integer(rounds, '轮数', 1, 1000000);
  integer(seed, '主种子', 0, 0xffffffff);
  integer(size, '规模', 1, 1000000000);
  integer(timeoutMs, '单次限时（毫秒）', 200, 15000);
  if (!['cph', 'strict'].includes(mode)) throw new RangeError('请选择 cph 或 strict。');
  if (typeof stopOnFailure !== 'boolean') throw new TypeError('请指定是否遇错即停。');
  const config = { rounds, seed, size, timeoutMs, mode, stopOnFailure };
  if (options.sizes !== undefined) {
    const { sizes } = options;
    if (!Array.isArray(sizes) || sizes.length < 2 || sizes.length > 12) {
      throw new RangeError('请填写 2～12 个规模。');
    }
    for (const value of sizes) integer(value, '规模', 1, 1000000000);
    if (new Set(sizes).size !== sizes.length) throw new RangeError('规模不能重复。');
    if (rounds < sizes.length) throw new RangeError('总轮数不能少于规模数。');
    config.sizes = Object.freeze([...sizes].sort((a, b) => a - b));
    config.size = config.sizes[0];
  }
  return Object.freeze(config);
}

// v1 协议只用无符号 32 位运算，跳到任意一轮都不依赖此前的随机数或进程状态。
function roundParameters({ seed, size, sizes }, round) {
  integer(round, '轮次', 1, 1000000);
  // 规模轮转使用全局轮号，直接重放无需先跑前面的轮次。
  if (sizes) size = sizes[(round - 1) % sizes.length];
  const roundSeed = (seed + Math.imul(round, 0x9e3779b9)) >>> 0;
  return Object.freeze({ seed, round, size, roundSeed, stdin: [seed, round, size, roundSeed].join(' ') + '\n' });
}

function checkInput({ stdout: text, invalidUtf8Base64 }) {
  if (invalidUtf8Base64) return '生成的输入不是有效的 UTF-8 文本。';
  if (!text.trim()) return '生成器输出为空或只有空白。';
  if (text.includes('\0')) return '生成的输入包含 NUL。';
  if (Buffer.byteLength(text) > 2 * 1024 * 1024) return '生成的输入超过 2 MiB。';
}

// 两解均正常退出才能比较。即使两者都异常，也不能把参考错误归给待测程序。
function compareRound(reference, actual, mode) {
  for (const [stage, row] of [['reference', reference], ['actual', actual]]) {
    if (row.verdict !== 'OK') return { stage, verdict: row.verdict };
    if (row.invalidUtf8Base64) return { stage, verdict: 'INVALID_OUTPUT', error: '输出不是有效的 UTF-8 文本。' };
  }
  const { equal, firstDifference } = compareOutputs(reference.stdout, actual.stdout, { mode });
  return { stage: 'compare', verdict: equal ? 'PASS' : 'WA', firstDifference };
}

module.exports = { defaults, stressConfig, roundParameters, checkInput, compareRound };
