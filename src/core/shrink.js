'use strict';

const { checkInput } = require('./stress');
const { CandidateError } = require('./test-candidates');

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new CandidateError(label + '须为 ' + min + ' 到 ' + max + ' 的整数。');
  }
  return value;
}

// 只接受明确声明的格式和预算。文件选择、执行权限、历史数据均不来自页面。
function shrinkConfig(options) {
  const { format, attempts, timeMs, minN, maxN, min, max } = options || {};
  if (!['array', 'custom'].includes(format)) throw new CandidateError('请先声明输入格式和约束。');
  integer(attempts, 1, 256, '尝试次数');
  integer(timeMs, 1, 60000, '总限时（毫秒）');
  if (format === 'custom') return Object.freeze({ format, attempts, timeMs });
  integer(minN, 1, 100000, '最小长度');
  integer(maxN, minN, 100000, '最大长度');
  integer(min, -2147483648, 2147483647, '元素下界');
  integer(max, min, 2147483647, '元素上界');
  return Object.freeze({ format, attempts, timeMs, minN, maxN, min, max });
}

function parseArray(text, { minN, maxN, min, max }) {
  if (typeof text !== 'string' || checkInput({ stdout: text })) return;
  const header = /^[ \t]*(\d+)[ \t]*\r?\n/.exec(text);
  const n = Number(header?.[1]);
  if (!Number.isInteger(n) || n < minN || n > maxN) return;
  const values = [];
  for (const token of text.slice(header[0].length).matchAll(/[^ \t\r\n]+/g)) {
    if (values.length >= n || !/^[+-]?\d+$/.test(token[0])) return;
    const value = Number(token[0]);
    if (!Number.isInteger(value) || value < min || value > max) return;
    values.push(value);
  }
  if (values.length === n) return values;
}

const serialize = values => values.length + '\n' + values.join(' ') + '\n';

// 每次只从已接受的状态出发。先删连续块，细化到单元素，再向范围内最接近零的值试探。
async function reduceArray(values, { minN, min, max }, attempt) {
  let width = Math.min(values.length - minN, Math.ceil(values.length / 2));
  while (width > 0) {
    let removed = false;
    for (let start = 0; start + width <= values.length; start += width) {
      const next = values.slice(0, start).concat(values.slice(start + width));
      if (await attempt(serialize(next))) {
        values = next;
        removed = true;
        break;
      }
    }
    width = removed ? Math.min(values.length - minN, Math.ceil(values.length / 2)) : Math.floor(width / 2);
  }
  const target = Math.max(min, Math.min(0, max));
  for (let i = 0; i < values.length; i++) {
    const initial = values[i];
    if (initial === target) continue;
    let near = target, far = initial, candidate = target;
    for (;;) {
      const next = values.slice();
      next[i] = candidate;
      if (await attempt(serialize(next))) {
        values = next;
        far = next[i];
      } else {
        near = next[i];
      }
      if (Math.abs(far - near) <= 1) break;
      candidate = near + Math.trunc((far - near) / 2);
    }
  }
}

module.exports = { shrinkConfig, parseArray, reduceArray };
