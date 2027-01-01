'use strict';

const { sliceBalancedArray } = require('../utils/balanced-json');
const { limits, candidateOptions, TYPES } = require('../../core/test-candidates');

// ===== LLM 输出 → 测试用例 =====
function normalizeOneTest(test) {
  if (!test || typeof test !== 'object') return null;
  const asText = (value) => {
    if (value == null) return null;
    if (Array.isArray(value)) return value.map((part) => String(part ?? '')).join('\n');
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  };
  const input = asText(test.input ?? test.stdin);
  const output = asText(test.output ?? test.expected ?? test.stdout);
  return input === null || output === null ? null : { input, output };
}

function parseTestCases(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed) ? parsed : (parsed?.tests ?? parsed?.test_cases ?? parsed?.cases);
  return Array.isArray(list) ? list.map(normalizeOneTest).filter(Boolean) : [];
}

function extractTestCaseArray(text) {
  const direct = parseTestCases(text);
  if (direct.length) return direct;
  for (const fence of text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)) {
    const tests = parseTestCases(fence[1]);
    if (tests.length) return tests;
  }
  let start = text.indexOf('[');
  while (start >= 0) {
    const candidate = sliceBalancedArray(text, start);
    if (candidate) {
      const tests = parseTestCases(candidate);
      if (tests.length) return tests;
    }
    start = text.indexOf('[', start + (candidate?.length || 1));
  }
  return [];
}

// 候选使用独立的严格解析路径，旧入口仍兼容数组和数值字段。
const parse = text => {
  try { return JSON.parse(text); } catch { return undefined; }
};

const WRAPPERS = ['tests', 'cases', 'test_cases', 'testCases', 'candidates', 'data'];

function candidateList(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return null;
  for (const key of WRAPPERS) {
    if (Array.isArray(value[key])) return value[key];
    if (Array.isArray(value.data?.[key])) return value.data[key];
  }
  return Object.hasOwn(value, 'input') || Object.hasOwn(value, 'stdin') ? [value] : null;
}

const MAX_ROWS = 100;

// 只切分外层数组或已知包装的数组，跳过字符串中的括号、逗号和转义。
// 对损坏或截断的响应，仅抢救完整成员，不将任意嵌套 JSON 当成测试列表。
function readRows(text, issues) {
  const direct = parse(text);
  if (direct !== undefined) return candidateList(direct);
  const fence = /^`{3}(?:json)?[ \t]*\r?$/im.exec(text);
  if (fence) text = text.slice(fence.index + fence[0].length);
  let start = -1, depth = 0, quoted = false, member = -1, arrayDepth = 0;
  let rows = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (!depth && c !== '[' && c !== '{') continue;
    if (quoted && c === '\\') { i++; continue; }
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === '[' || c === '{') {
      if (!depth) {
        start = i;
        arrayDepth = 0;
        member = -1;
        rows = [];
      }
      if (c === '[' && !arrayDepth && depth <= 1) {
        const key = /"(\w+)"\s*:\s*$/.exec(text.slice(Math.max(start, i - 64), i))?.[1];
        if (!depth || WRAPPERS.includes(key)) {
          arrayDepth = depth + 1;
          member = i + 1;
        }
      }
      if (++depth > 12) return null;
    } else if (c === ']' || c === '}' || c === ',') {
      if (depth === arrayDepth && member >= 0 && rows.length <= MAX_ROWS) {
        rows.push(parse(text.slice(member, i)));
        member = c === ',' ? i + 1 : -1;
      }
      if (c === ',' || --depth) continue;
      const value = parse(text.slice(start, i + 1));
      const list = candidateList(value);
      if (list) return list;
      if (value === undefined && rows.some(Boolean)) break;
    }
  }
  if (depth && member >= 0 && rows.length <= MAX_ROWS) rows.push(parse(text.slice(member)));
  if (!rows.some(Boolean)) return null;
  issues.push('JSON 损坏或截断，只保留可解析的完整项。');
  return rows;
}

function parseCandidates(text, options) {
  const { count, kind, includeCode } = candidateOptions(options);
  const candidates = [], issues = [];
  const fail = message => ({ candidates, issues: [message] });
  if (typeof text !== 'string' || Buffer.byteLength(text) > limits.responseBytes) {
    return fail('响应类型无效或超过 256 KiB，请减小数量或规模。');
  }
  const rows = readRows(text, issues);
  if (!rows?.length) return fail('未找到有效的测试 JSON，请重试。');
  if (rows.length > MAX_ROWS) issues.push(`响应条目过多，只检查前 ${MAX_ROWS} 项。`);
  let used = 0;
  for (const [i, row] of rows.slice(0, MAX_ROWS).entries()) {
    if (candidates.length >= count) {
      issues.push(`已达到请求数量 ${count}，其余条目已忽略。`);
      break;
    }
    const issue = reason => issues.push(`第 ${i + 1} 项：${reason}`);
    if (!row || typeof row !== 'object' || Array.isArray(row) || 'generator' in row || 'script' in row) {
      issue('无效结构或包含生成器，已跳过。');
      continue;
    }
    const input = Object.hasOwn(row, 'input') ? row.input : row.stdin;
    const outputKey = ['output', 'expected', 'stdout'].find(key => Object.hasOwn(row, key));
    const output = outputKey ? row[outputKey] : null;
    const intent = row.intent ?? row.reason ?? row.purpose ?? '';
    if (typeof input !== 'string' || (output !== null && typeof output !== 'string') || typeof intent !== 'string') {
      issue('缺少输入或字段类型错误，已跳过。');
      continue;
    }
    const bytes = Buffer.byteLength(input), answer = Buffer.byteLength(output ?? '');
    if (bytes > limits.inputBytes || answer > limits.outputBytes || intent.length > limits.intent ||
        used + bytes + answer > limits.totalBytes) {
      issue('数据或意图过长，已跳过。');
      continue;
    }
    used += bytes + answer;
    if (output === null) issue('缺少候选输出，仅预览。');
    candidates.push({
      input, output, intent: intent.trim() || `${TYPES[kind][0]}（模型未说明意图）`,
      source: { provider: 'AI', kind, includeCode }, verified: false,
    });
  }
  if (candidates.length < count) issues.push(`共请求 ${count} 组，获得 ${candidates.length} 组候选。`);
  return { candidates, issues };
}

module.exports = {
  parseCandidates,
  normalizeOneTest,
  parseTestCases,
  extractTestCaseArray,
};
