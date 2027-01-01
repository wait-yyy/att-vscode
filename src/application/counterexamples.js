'use strict';

const path = require('node:path');
const { createHash } = require('node:crypto');
const { stressConfig, roundParameters, checkInput } = require('../core/stress');
const { shrinkConfig, parseArray } = require('../core/shrink');
const { compareOutputs } = require('../core/output-comparison');
const { CandidateError } = require('../core/test-candidates');
const { candidateReview, selectedTests } = require('./ai-tests');
const { selectionOf } = require('./output-diff');
const { roles, labels } = require('./stress-setup');
const { redact } = require('../infrastructure/logging');
const { loadHistory, saveRecord } = require('../infrastructure/storage/counterexamples');

const hash = text => createHash('sha256').update(text).digest('hex');
const limit = 2 * 1024 * 1024;

// 同一工作题的多语言解共享历史。独立源保留路径与外部题目来源，题库由存储根隔离。
function scopeFor(target, file) {
  if (target?.kind === 'work') return hash(JSON.stringify(['work', target.problem.id, target.problem.source_url || '']));
  const key = target?.key || 'file:' + path.resolve(file);
  return hash(process.platform === 'win32' ? key.toLowerCase() : key);
}

function diagnostic(value) {
  const text = redact(value || '');
  return text.length > 2048 ? text.slice(0, 2048) + '…（诊断已截断）' : text;
}

function complete(row) {
  return row.verdict === 'OK' && row.code === 0 && !row.signal && !row.timeOut && !row.truncated &&
    !row.outputExceeded && !row.invalidUtf8Base64 && typeof row.stdout === 'string' && Buffer.byteLength(row.stdout) <= limit;
}

function usableInput(record) {
  return typeof record.input === 'string' && !checkInput({ stdout: record.input }) &&
    (['input', 'shrink'].includes(record.kind) || complete({ ...record.generator, stdout: record.input }));
}

function isDraft(program, role) {
  // 旧记录只保留了内存草稿的固定名称。
  return program?.draft === true || program?.name === role + '.ai-source';
}

function trialReference(record) {
  return isDraft(record.programs?.reference, 'reference');
}

function reliable(record) {
  return !trialReference(record) && usableInput(record) && complete(record.reference);
}

function validate(record) {
  const config = stressConfig(record.config);
  const params = roundParameters(config, record.params.round);
  if (!['first', 'seed', 'input', 'shrink'].includes(record.kind) ||
      !Array.isArray(record.changes) || !record.changes.every(value => typeof value === 'string') ||
      Object.keys(params).some(key => params[key] !== record.params[key]) ||
      (record.input !== null && typeof record.input !== 'string') ||
      typeof record.verdict !== 'string' || typeof record.stage !== 'string') throw new Error('反例格式异常');
  if (record.kind === 'shrink') {
    const limits = shrinkConfig(record.reduction);
    const { summary, accepted, attemptsUsed } = record.reduction;
    if (typeof summary !== 'string' || summary.length > 1024 || !record.parentId || !record.originalId ||
        !Number.isInteger(attemptsUsed) || attemptsUsed > limits.attempts ||
        !Number.isInteger(accepted) || accepted < 1 || accepted >= attemptsUsed ||
        record.stage !== 'compare' || record.verdict !== 'WA' || !reliable(record) || !complete(record.actual) ||
        (limits.format === 'array' && !parseArray(record.input, limits))) throw new Error('缩减记录异常');
  }
  for (const role of roles) {
    const p = record.programs[role];
    const row = record[role];
    if (role === 'generator' && !p && record.inputOrigin === 'ai' &&
        ['input', 'shrink'].includes(record.kind) && row.verdict === 'SKIPPED') continue;
    if (!path.isAbsolute(p.file) || path.basename(p.file) !== p.name || typeof p.version !== 'string' || !/^[a-f0-9]{64}$/.test(p.version) ||
        typeof row.verdict !== 'string' || (row.stdout != null && typeof row.stdout !== 'string')) {
      throw new Error('反例程序信息异常');
    }
  }
}

function makeRecord(scope, result, programs, { parent, kind = 'first', changes = [], inputOrigin } = {}) {
  const row = result.firstFailure || result.lastRound || result;
  const record = {
    schema: 1, scope, id: result.id, savedAt: Date.now(), kind, parentId: parent?.id, changes,
    problemId: result.problem.id, config: result.config, params: row.params,
    stage: row.stage, verdict: row.verdict, error: diagnostic(row.error), timeMs: row.timeMs,
    input: row.input, programs: {},
  };
  if (kind === 'seed' && parent && usableInput(parent) && row.input != null) {
    record.inputMatch = row.input === parent.input;
  }
  if (inputOrigin === 'ai' || parent?.inputOrigin === 'ai') record.inputOrigin = 'ai';
  if (kind === 'shrink') record.reduction = result.reduction;
  if (kind === 'shrink' || parent?.originalId) record.originalId = parent.originalId || parent.id;
  for (const role of roles) {
    if (role === 'generator' && record.inputOrigin === 'ai') {
      record.generator = { verdict: 'SKIPPED' };
      continue;
    }
    const { name, version, language, file, draft } = programs[role] || parent.programs[role];
    record.programs[role] = { name, version, language, file };
    if (draft) record.programs[role].draft = true;
    const state = row[role];
    record[role] = { ...state, error: diagnostic(state.error), stderr: diagnostic(state.stderr) };
  }
  // 有效输入就是生成器原文。非法编码的原始字节另由执行层保留。
  delete record.generator.stdout;
  validate(record);
  return record;
}

function history(root, scope) {
  return loadHistory(root, scope, validate);
}

function replaySetup(record, direct) {
  if (direct && !usableInput(record)) throw new CandidateError('没有可重跑的完整输入。');
  const { actual, reference, generator } = record.programs;
  if (!direct && !generator) throw new CandidateError('AI 候选没有生成器，请用原始输入重跑。');
  return { actual: actual.file, reference: reference.file, generator: generator?.file,
    config: record.config, round: record.params.round, parent: record, direct };
}

function changedPrograms(parent, programs) {
  return parent ? roles.filter(role => programs[role] && parent.programs[role].version !== programs[role].version)
    .map(role => labels[role]) : [];
}

function reviewTest(record, target, drafts) {
  if (!target || record.scope !== scopeFor(target)) throw new CandidateError('请先打开这条反例所属的题目或独立源文件。');
  if (drafts.has(target.key)) throw new CandidateError('请先保存侧栏草稿或解决测试冲突。');
  if (!reliable(record)) throw new CandidateError('没有完整有效的输入与可靠参考输出，不能加入测试。');
  const state = candidateReview(target, [{
    input: record.input, output: record.reference.stdout, answerSource: 'reference',
    evidence: { ...record.programs.reference, status: 'verified' },
  }]);
  if (!state.selected.length) throw new CandidateError(state.review[0].reason);
  selectedTests(target, state);
  return state;
}

function difference(record) {
  if (record.verdict !== 'WA' || !usableInput(record) || !complete(record.reference) || !complete(record.actual)) return;
  const comparison = compareOutputs(record.reference.stdout, record.actual.stdout, { mode: record.config.mode });
  const item = { comparison, expected: comparison.expected, actual: comparison.actual, exitCode: 0, pass: false };
  if (selectionOf(item)) return item;
}

function detailFor(record, item) {
  const { params, config, changes, inputMatch, parentId } = record;
  const lines = [
    (record.inputOrigin === 'ai' ? 'AI 候选原文 · 无生成器' :
      '主种子 ' + params.seed + ' · 本轮种子 ' + params.roundSeed + ' · 规模 ' + params.size) +
      ' · ' + config.mode + ' · 限时 ' + config.timeoutMs + ' ms · 耗时 ' + record.timeMs + ' ms',
    '记录 ' + record.id + (parentId ? '\n来源 ' + parentId : ''),
    record.reduction?.summary,
    changes.length ? changes.join('、') + '版本已变化' : '',
    inputMatch === false ? '生成结果与原输入不一致' : inputMatch ? '生成结果与原输入一致' : '',
    record.error,
  ];
  const texts = { input: record.input, reference: record.reference.stdout, actual: record.actual.stdout };
  const warnings = [];
  if (trialReference(record)) warnings.push('AI 参考草稿仅供试跑，差异未经可靠参考验证，不能加入测试。');
  for (const role of ['generator', 'reference', 'actual']) {
    if (role === 'generator' && !record.programs.generator) continue;
    const { file, version, language } = record.programs[role];
    const row = record[role];
    const status = ['input', 'shrink'].includes(record.kind) && role === 'generator' ? '未执行' : row.verdict;
    if (row.truncated || row.outputExceeded || row.verdict === 'OLE') warnings.push(labels[role] + '输出超限，复制内容可能已截断。');
    if (row.invalidUtf8Base64) warnings.push(labels[role] + '输出含非法 UTF-8，显示和复制的是替换文本。');
    const source = isDraft(record.programs[role], role) ? 'AI 内存草稿' : file;
    lines.push(labels[role] + ' · ' + source + ' (' + language + ') · ' + status +
      (row.time != null ? ' ' + row.time + ' ms' : '') + '\nSHA-256 ' + version, row.error, row.stderr);
  }
  return {
    id: record.id, warning: warnings.join(' '), description: lines.filter(Boolean).join('\n'), usable: usableInput(record),
    reliable: reliable(record), trial: trialReference(record), texts, reduction: record.reduction?.summary, inputOrigin: record.inputOrigin,
    difference: item && { expected: item.expected, actual: item.actual, diff: selectionOf(item) },
  };
}

module.exports = { scopeFor, makeRecord, saveRecord, history, replaySetup, changedPrograms,
  reviewTest, selectedTests, difference, detailFor, usableInput, reliable, isDraft, trialReference, complete };
