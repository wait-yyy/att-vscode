'use strict';

// 两种模式都把 CRLF、CR、LF 当作一次换行。CPH 只忽略行末的 ASCII 空格和 Tab。
function prepare(value, mode) {
  const raw = String(value ?? '');
  const lines = raw.replace(/\r\n?/g, '\n');
  if (mode === 'strict') return { raw, text: lines, line: 1, start: 0 };
  if (mode !== 'cph') throw new RangeError('未知的输出比较模式');

  // 从空白串的起点匹配一次，避免长行内部的连续空格导致反复回溯。
  const trimmed = lines.replace(/(?<![ \t])[ \t]+(?=\n|$)/g, '');
  let first = 0, end = trimmed.length;
  while (first < end && trimmed[first] === '\n') first++;
  while (end > first && trimmed[end - 1] === '\n') end--;
  let start = 0;
  for (let i = 0; i < first; i++) {
    while (raw[start] === ' ' || raw[start] === '\t') start++;
    start += raw.startsWith('\r\n', start) ? 2 : 1;
  }
  return { raw, text: trimmed.slice(first, end), line: first + 1, start };
}

function normalizeOutput(value, mode = 'cph') {
  return prepare(value, mode).text;
}

function width(text, index) {
  return text.codePointAt(index) > 0xffff ? 2 : 1;
}

// 仅在访问差异时向前映射。offset 和 rawOffset 是 0 基 UTF-16 下标，原文行、码点列从 1 开始。
function position(side, from, offset) {
  const { raw, text } = side;
  let { rawOffset, line, column } = from;
  for (let i = from.offset; i < offset;) {
    if (text[i] === '\n') {
      while (raw[rawOffset] === ' ' || raw[rawOffset] === '\t') rawOffset++;
      rawOffset += raw.startsWith('\r\n', rawOffset) ? 2 : 1;
      line++;
      column = 1;
      i++;
    } else {
      const size = width(text, i);
      i += size;
      rawOffset += size;
      column++;
    }
  }
  // 换行指向原文分隔符，EOF 指向原文末尾（包括被忽略的尾部空行）。
  if (offset === text.length || text[offset] === '\n') {
    while (rawOffset < raw.length) {
      if (raw[rawOffset] === ' ' || raw[rawOffset] === '\t') {
        column++;
        rawOffset++;
      } else if (offset === text.length) {
        rawOffset += raw.startsWith('\r\n', rawOffset) ? 2 : 1;
        line++;
        column = 1;
      } else break;
    }
  }
  return { offset, rawOffset, line, column };
}

const FRAGMENT_LIMIT = 64;
const LINE_LIMIT = 64;
const LOOKAHEAD = 4096;

function describe(side, from, start, end) {
  const at = position(side, from, start);
  let cut = start;
  for (let i = 0; i < FRAGMENT_LIMIT && cut < end; i++) cut += width(side.text, cut);
  return {
    ...at,
    eof: start === side.text.length,
    fragment: side.text.slice(start, cut),
    truncated: cut < end,
    end: position(side, at, end),
  };
}

// 在有界窗口内找最近的共同项。同距离优先原位对齐，避免后面重复的数字干扰首差。
function align(left, right) {
  const seenA = new Map(), seenB = new Map();
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const a = left[i], b = right[i];
    if (a === b) return [i, i];
    if (seenB.has(a) && !seenA.has(b)) return [i, seenB.get(a)];
    if (seenA.has(b) && !seenB.has(a)) return [seenA.get(b), i];
    if (a !== undefined) seenA.set(a, i);
    if (b !== undefined) seenB.set(b, i);
  }
  return null;
}

function completeLines(text, start) {
  const lines = text.slice(start, start + LOOKAHEAD).split('\n', LINE_LIMIT + 1);
  if (lines.length > LINE_LIMIT || start + LOOKAHEAD < text.length) lines.pop();
  return lines;
}

// 整行插入/删除时把相同前缀归还给该行，例如「第 2 行」「第 3 行」。
function lineGap(a, startA, b, startB) {
  const left = completeLines(a, startA), right = completeLines(b, startB);
  const match = align(left, right);
  if (!match) return null;
  const [x, y] = match;
  if (x > 0 && y === 0) {
    return { startA, startB, endA: startA + left.slice(0, x).join('\n').length + 1, endB: startB };
  }
  if (y > 0 && x === 0) {
    return { startA, startB, endA: startA, endB: startB + right.slice(0, y).join('\n').length + 1 };
  }
  return null;
}

function characters(text, start) {
  const chars = [];
  for (let i = start; i < text.length && chars.length < FRAGMENT_LIMIT; i += width(text, i)) {
    chars.push(text.slice(i, i + width(text, i)));
    if (text[i] === '\n' && i > start) break;
  }
  return chars;
}

function characterGap(a, startA, b, startB) {
  if (startA === a.length || startB === b.length) {
    return { startA, startB, endA: a.length, endB: b.length };
  }
  const left = characters(a, startA), right = characters(b, startB);
  const [x, y] = align(left, right) ?? [left.length, right.length];
  return {
    startA, startB,
    endA: startA + left.slice(0, x).join('').length,
    endB: startB + right.slice(0, y).join('').length,
  };
}

function findDifference(left, right, previous) {
  const a = left.text, b = right.text;
  const start = side => ({ offset: 0, rawOffset: side.start, line: side.line, column: 1 });
  const fromA = previous ? previous.expected.end : start(left);
  const fromB = previous ? previous.actual.end : start(right);
  let i = fromA.offset, j = fromB.offset;
  let prefix = (!i || a[i - 1] === '\n') && (!j || b[j - 1] === '\n') ? 0 : -1;
  while (i < a.length && j < b.length && a.codePointAt(i) === b.codePointAt(j)) {
    const size = width(a, i);
    if (a[i] === '\n') prefix = 0;
    else if (prefix >= 0) prefix += size;
    i += size;
    j += size;
  }
  if (i === a.length && j === b.length) return null;
  const gap = prefix >= 0 && prefix < LOOKAHEAD && lineGap(a, i - prefix, b, j - prefix);
  const { startA, startB, endA, endB } = gap || characterGap(a, i, b, j);
  return {
    kind: startA === endA ? 'extra' : startB === endB ? 'missing' : 'changed',
    expected: describe(left, fromA, startA, endA),
    actual: describe(right, fromB, startB, endB),
  };
}

// 宿主保留映射以供按需导航。JSON / Webview 只收到模式、判定与首差，不重复传输大文本。
class OutputComparison {
  #left;
  #right;

  constructor(expected, actual, mode) {
    this.#left = prepare(expected, mode);
    this.#right = prepare(actual, mode);
    this.mode = mode;
    this.equal = this.expected === this.actual;
    this.firstDifference = this.equal ? null : findDifference(this.#left, this.#right, null);
  }

  get expected() { return this.#left.text; }
  get actual() { return this.#right.text; }

  nextDifference(after = this.firstDifference) {
    return after ? findDifference(this.#left, this.#right, after) : null;
  }
}

function compareOutputs(expected, actual, { mode = 'cph' } = {}) {
  return new OutputComparison(expected, actual, mode);
}

// 运行失败时只保留旧的展示字段，截断或异常退出的前缀不能产生 AC 或 WA。
function judgeOutput(expected, result, mode = 'cph') {
  if (result.timeOut || result.outputExceeded || result.code !== 0 || result.invalidUtf8Base64) {
    return {
      expected: normalizeOutput(expected, mode),
      actual: normalizeOutput(result.stdout, mode),
      pass: false,
      comparison: null,
    };
  }
  const comparison = compareOutputs(expected, result.stdout, { mode });
  return { expected: comparison.expected, actual: comparison.actual, pass: comparison.equal, comparison };
}

module.exports = { normalizeOutput, compareOutputs, judgeOutput };
