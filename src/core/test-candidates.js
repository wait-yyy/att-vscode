'use strict';

const TYPES = {
  basic: ['基础', '覆盖典型合法输入和常规路径'],
  boundary: ['边界', '覆盖允许范围的上下界及其相邻值'],
  extreme: ['极端', '构造极端数值、分布或退化形态'],
  random: ['随机', '在约束内随机组合不同分布的值'],
  special: ['特殊', '考虑相等、重复、对称或题意中的特殊情形'],
  pitfalls: ['易错', '针对下标、舍入、溢出和容易误解的条件构造反例'],
  weakness: ['代码弱点', '分析所附源码中的具体分支与潜在错误，尽量给出能触发它的输入'],
  stress: ['大规模压力', '在体积预算内尽量接近目标规模，构造较高时间或空间开销的完整输入'],
};
const limits = {
  count: 20, scale: 10000, requirements: 500, responseBytes: 256 * 1024,
  inputBytes: 32 * 1024, outputBytes: 16 * 1024, totalBytes: 96 * 1024, intent: 512,
};
const defaults = { kind: 'basic', count: 5, scale: 10, requirements: '', includeCode: false };
const kinds = Object.entries(TYPES).map(([id, [label]]) => ({ id, label }));

class CandidateError extends Error {}

function candidateOptions(raw = defaults) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CandidateError('生成参数格式无效。');
  const { kind, count, scale, requirements = '', includeCode = false } = raw;
  if (typeof kind !== 'string' || !Object.hasOwn(TYPES, kind)) throw new CandidateError('请选择测试类型。');
  if (!Number.isInteger(count) || count < 1 || count > limits.count) throw new CandidateError(`数量应为 1～${limits.count} 的整数。`);
  if (!Number.isInteger(scale) || scale < 1 || scale > limits.scale) throw new CandidateError(`目标规模应为 1～${limits.scale} 的整数。`);
  if (typeof requirements !== 'string' || requirements.length > limits.requirements) throw new CandidateError(`补充要求最多 ${limits.requirements} 字符。`);
  if (typeof includeCode !== 'boolean' || (kind === 'weakness' && !includeCode)) throw new CandidateError('分析代码弱点需要勾选发送当前源码。');
  return { kind, count, scale, requirements, includeCode };
}

function candidateProblem(target) {
  const p = target.problem;
  const description = [p?.description, target.statementMarkdown].find(value => typeof value === 'string' && value.trim());
  if (!description) throw new CandidateError('缺少题面。请先补全题目描述或关联同名 Markdown 题面。');
  return { ...p, description };
}

// 仅比较时统一 CRLF 与 LF，非空行末的单个终止换行可省略。
// 空输入和空行不同。保留多余空行、孤立 CR、行内和行首尾的空白。
function comparisonText(text) {
  return text.replace(/\r\n/g, '\n').replace(/([^\n])\n$/, '$1');
}

function reviewCandidates(candidates, tests) {
  const groups = new Map();
  function groupOf({ input, output }) {
    const key = comparisonText(input);
    if (!groups.has(key)) groups.set(key, { answers: new Set() });
    const group = groups.get(key);
    if (output !== null) group.answers.add(comparisonText(output));
    return group;
  }
  tests.forEach((test, index) => { groupOf(test).original ??= index; });
  const groupsByIndex = candidates.map((item, index) => {
    const group = groupOf(item);
    if (item.output !== null) group.first ??= index;
    return group;
  });
  return groupsByIndex.map(({ original, first, answers }, index) => {
    if (candidates[index].evidence?.status === 'conflict') {
      return { status: 'conflict', reason: '与可靠参考冲突或缺少答案，确认采用参考值后再导入' };
    }
    if (candidates[index].output === null) return { status: 'missing', reason: '缺少候选输出，仅预览' };
    const origin = original !== undefined ? '已有测试 #' + (original + 1) : '候选 #' + (first + 1);
    if (answers.size > 1) {
      return { status: 'conflict', reason: '答案冲突 · ' + origin + ' 所在组有相同输入、不同输出，暂不导入' };
    }
    if (original !== undefined || index !== first) return { status: 'duplicate', reason: '与' + origin + ' 重复' };
    return { status: 'new', reason: '新测试' };
  });
}

function importableTests(candidates) {
  return candidates
    .filter(item => typeof item?.input === 'string' && typeof item.output === 'string')
    .map(({ input, output }) => ({ input, output }));
}

module.exports = {
  TYPES, kinds, defaults, limits, CandidateError, candidateOptions, candidateProblem, comparisonText, importableTests, reviewCandidates,
};
