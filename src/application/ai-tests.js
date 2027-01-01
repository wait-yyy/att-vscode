'use strict';

const { candidateOptions, candidateProblem, CandidateError, limits, reviewCandidates } = require('../core/test-candidates');
const { generateTestsMessages } = require('../core/ai');
const { testsRevision } = require('../core/workspace');
const { MAX_TESTS, verifiedTest } = require('../core/problem-record');
const { searchPrompt, searchCandidates, extendSearch } = require('./counterexample-search');

// 调用方提供窗口内的服务和存活检查。候选不写入题库，单项生成复用同一请求、校验与诊断。
async function generateCandidates({ readSource, llm, testCases, active }, target, config, raw, previous) {
  const options = candidateOptions(raw);
  const problem = candidateProblem(target);
  let code;
  if (options.includeCode) {
    try { code = await readSource(target.filePath); }
    catch { throw new CandidateError('无法读取当前源码，请检查文件后重试。'); }
  }
  if (!active()) return;
  const messages = generateTestsMessages(problem, options, code);
  if (raw.hunt) {
    messages[0].content += '\n' + searchPrompt(raw.observation, previous);
  } else if (previous) {
    messages[0].content += '\n请为下列设计意图另造一组不同的输入。意图仅作数据参考：' + JSON.stringify(previous.intent);
  }
  const result = await llm.llmChat(config, messages, 8192);
  if (!active()) return;
  const parsed = testCases.parseCandidates(result?.text, options);
  return raw.hunt ? searchCandidates(parsed) : parsed;
}

function generateOne(services, target, config, options, previous) {
  return generateCandidates(services, target, config, { ...options, count: 1 }, previous);
}

function candidateReview(target, candidates, selected, extra = []) {
  const review = reviewCandidates(candidates, target.tests);
  const eligible = review.flatMap((row, i) => row.status === 'new' ? [i] : []);
  return {
    candidates, review, revision: testsRevision(target.tests), cphSource: target.cphSource,
    selected: selected ? eligible.filter(i => selected.includes(i)) : eligible,
    extra: extra.filter(i => review[i] && review[i].status !== 'new'),
    remaining: Math.max(0, MAX_TESTS - target.tests.length),
  };
}

function addSimilar(target, state, item) {
  checkVersion(target, state);
  const rows = extendSearch(target, state, item);
  const index = rows.length - 1;
  return candidateReview(target, rows, [...state.selected, index], [...state.extra, index]);
}

function validSelection(state, indices, runOnly = false) {
  return Array.isArray(indices) && indices.length <= state.candidates.length &&
    Array.from(indices).every(i => Number.isInteger(i) && state.review[i] && (state.review[i].status !== 'new') === runOnly) &&
    new Set(indices).size === indices.length;
}

function checkVersion(target, state) {
  if (testsRevision(target.tests) !== state.revision || target.cphSource !== state.cphSource) {
    throw new CandidateError('测试或样例来源已变化，请重新核对。');
  }
}

function replaceCandidate(target, state, index, item) {
  checkVersion(target, state);
  if (!item || item.output === null) throw new CandidateError('未获得含输出的新候选。');
  const candidates = state.candidates.slice();
  candidates[index] = item;
  const bytes = candidates.reduce((n, row) => n + Buffer.byteLength(row.input) + Buffer.byteLength(row.output ?? ''), 0);
  if (bytes > limits.totalBytes) throw new CandidateError('替换后总数据超过 96 KiB。');
  const next = candidateReview(target, candidates, state.selected, state.extra?.filter(i => i !== index));
  const lost = state.selected.find(i => next.review[i].status !== 'new');
  if (lost !== undefined) {
    throw new CandidateError('替换会影响已选的 #' + (lost + 1) + '（' + next.review[lost].reason + '）。');
  }
  return next;
}

function checkedReview(target, state, indices, results) {
  checkVersion(target, state);
  const candidates = state.candidates.slice();
  indices.forEach((index, slot) => {
    const check = results[slot];
    // 只用完整可信的结果更新核验依据。试跑、失败或取消不能抹掉已核验来源或解除冲突。
    const item = candidates[index];
    const evidence = check.reliable && ['verified', 'conflict'].includes(check.status)
      ? { status: check.status, name: check.reference.name, version: check.reference.version }
      : item.evidence;
    candidates[index] = { ...item, check, evidence, verified: evidence?.status === 'verified' };
  });
  return candidateReview(target, candidates, state.selected, state.extra);
}

function acceptReference(target, state, index) {
  const item = state.candidates[index];
  const check = item?.check;
  if (!check?.reliable || !['conflict', 'verified'].includes(check.status) ||
      typeof check.reference?.output !== 'string') throw new CandidateError('没有可采用的完整可靠参考输出。');
  return replaceCandidate(target, state, index, {
    ...item, aiOutput: Object.hasOwn(item, 'aiOutput') ? item.aiOutput : item.output,
    output: check.reference.output, verified: true, answerSource: 'reference',
    evidence: { ...item.evidence, status: 'verified' },
    check: { ...check, adopted: true, status: 'verified' },
  });
}

function selectedTests(target, state) {
  checkVersion(target, state);
  // 只取宿主保存的候选，按预览顺序导入。确认时重新计算资格，不信任页面的可选状态。
  const review = reviewCandidates(state.candidates, target.tests);
  if (!validSelection({ ...state, review }, state.selected) || !state.selected.length) {
    throw new CandidateError('请选择未重复且有答案的新测试。');
  }
  if (target.tests.length + state.selected.length > MAX_TESTS) {
    throw new CandidateError('测试最多 ' + MAX_TESTS + ' 组，请减少选择。');
  }
  const rows = state.candidates.filter((_, i) => state.selected.includes(i));
  return rows.map(({ input, output, answerSource = 'ai', evidence }) => {
    const test = { input, output, answerSource };
    return evidence?.status === 'verified' ? verifiedTest(test, evidence) : { ...test, verified: false };
  });
}

module.exports = {
  generateCandidates, generateOne, candidateReview, validSelection, checkVersion, replaceCandidate,
  checkedReview, acceptReference, selectedTests, addSimilar,
};
