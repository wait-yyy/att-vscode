'use strict';

const path = require('node:path');
const { chat, MAX_CODE_CHARS } = require('../core/ai');
const { AnalysisError } = require('../core/code-analysis');
const { descriptionFor, ideaText, evaluationMessages, clarificationMessages, comparisonMessages, parseCoachReport } = require('../core/idea-coach');
const { detectLanguage } = require('../core/judge');
const { samePath } = require('../core/library');

const sides = ['A', 'B'];
const only = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => keys.includes(key));

// 页面没有指定路径或传入代码的权限。重试与首次请求都必须重新提供两侧来源。
function validCoachInput(action, payload) {
  if (payload?.statement !== undefined && typeof payload.statement !== 'string') return false;
  if (action === 'evaluateIdea') {
    return only(payload, ['statement', 'idea', 'level']) && [1, 2, 3].includes(payload.level) && typeof payload.idea === 'string';
  }
  return action === 'compareSolutions' && only(payload, ['statement', ...sides]) && sides.every(side => {
    const item = payload[side];
    return item?.kind === 'text' ? only(item, ['kind', 'text']) && typeof item.text === 'string'
      : only(item, ['kind']) && ['current', 'file'].includes(item.kind);
  });
}

function coachProblem(target, statement) {
  const existing = descriptionFor(target);
  if (existing && statement !== undefined) throw new AnalysisError('题面已变化，请核对当前题目。');
  return { ...target?.problem, description: existing || ideaText(statement, '题意和已知限制') };
}

function limitation(problem) {
  const missing = [];
  if (!problem.constraints?.trim()) missing.push('数据范围');
  if (!(problem.time_limit > 0)) missing.push('时限');
  if (!(problem.memory_limit > 0)) missing.push('内存');
  return missing.length ? '未单列' + missing.join('、') + '，请核对题面。限制不足时只能作条件判断。' : '';
}

// 独立于面板、文件和训练记录，口胡等调用方可直接复用。
async function evaluateIdea({ llm, active }, config, problem, idea, level, clarification) {
  const messages = clarification ? clarificationMessages(problem, idea, clarification.previous, clarification.evidence)
    : evaluationMessages(problem, idea, level);
  const text = await chat(llm, config, messages, level === 1 ? 1536 : level === 2 ? 3072 : 8192);
  if (active()) return { report: parseCoachReport(text, level, config.apiKey, !!clarification), warning: limitation(problem) };
}

function differentProblem(left, right) {
  if (!left || !right || left.kind === 'plain' || right.kind === 'plain') return false;
  const a = left.problem, b = right.problem;
  if (left.kind === 'work' && right.kind === 'work' && a.id !== b.id) return true;
  if (a.source_url && b.source_url) return a.source_url !== b.source_url;
  if (left.kind === 'work' && right.kind === 'work') return false;
  return !!a.title && !!b.title && a.title !== b.title;
}

async function compareSolutions({ llm, active, select, resolve, confirm, readSource }, config, problem, target, payload) {
  const inputs = {}, labels = {}, files = [];
  for (const side of sides) {
    const source = payload[side];
    if (source.kind === 'text') {
      inputs[side] = { kind: 'text', text: ideaText(source.text, side + ' 的思路') };
      labels[side] = '文字思路';
    } else if (source.kind === 'current' && !target?.filePath) {
      throw new AnalysisError('没有当前源文件，请改用文字或选择本地文件。');
    }
  }
  for (const side of sides) {
    const { kind } = payload[side];
    if (kind === 'text') continue;
    const file = kind === 'current' ? target.filePath : await select(side);
    if (!active() || !file) return;
    const language = detectLanguage(file);
    if (!language) throw new AnalysisError('请选择支持的源文件。');
    if (files.some(item => samePath(item.file, file))) throw new AnalysisError('A、B 选择了同一文件，请更换其中一份。');
    const owner = resolve(file);
    if (differentProblem(target, owner) || files.some(item => differentProblem(item.owner, owner))) {
      throw new AnalysisError(side + ' 的文件关联了不同题目，请重新选择同题代码。');
    }
    files.push({ side, file, owner });
    inputs[side] = { kind, file: path.basename(file), language };
    labels[side] = (kind === 'current' ? '当前代码 · ' : '所选文件 · ') + inputs[side].file;
  }
  if (files.some(({ side }) => payload[side].kind === 'file')) {
    if (!await confirm(labels, files) || !active()) return;
  }
  async function snapshot(check) {
    for (const { side, file, owner } of files) {
      if (resolve(file)?.key !== owner?.key) throw new AnalysisError('文件关联的题目已变化，请重新选择。');
      const code = await readSource(file);
      if (!active()) return false;
      if (!code?.trim()) throw new AnalysisError(side + ' 的源码为空或无法读取，请检查后重试。');
      if (code.length > MAX_CODE_CHARS) throw new AnalysisError(side + ' 的源码超过 3 万字符，请精简后重试。');
      if (check && inputs[side].code !== code) throw new AnalysisError(side + ' 的源码已变化，已忽略旧结果，请重试。');
      inputs[side].code = code;
    }
    return true;
  }
  if (!await snapshot(false) || !active()) return;
  if (files.length === 2 && inputs.A.code.trim() === inputs.B.code.trim()) {
    throw new AnalysisError('两份源码内容相同，请核对 A、B 来源。');
  }
  const text = await chat(llm, config, comparisonMessages(problem, inputs.A, inputs.B), 8192);
  if (!active() || !await snapshot(true) || !active()) return;
  return { report: parseCoachReport(text, undefined, config.apiKey), labels, warning: limitation(problem) };
}

module.exports = { validCoachInput, coachProblem, evaluateIdea, compareSolutions };
