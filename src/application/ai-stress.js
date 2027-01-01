'use strict';

const { createHash } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const ai = require('../core/ai');
const { candidateProblem, CandidateError } = require('../core/test-candidates');
const { isDraft, replaySetup } = require('./counterexamples');

const digest = value => createHash('sha256').update(value).digest('hex');

function programSnapshot(role, item) {
  return Object.freeze({
    role,
    name: `${role}.ai-source`,
    file: path.join(os.tmpdir(), 'att-ai-draft', `${role}.ai-source`),
    language: item.language,
    sourceCode: item.code,
    version: digest(item.code),
    draft: true,
  });
}

// 历史只保存版本。内存角色没有真实文件，绝不按其占位路径读盘。
function matchingDraft(programs, role, saved) {
  const program = programs?.[role];
  return program && program.version === saved.version && program.language === saved.language ? program : undefined;
}

function replayWithDrafts(record, direct, draft) {
  const setup = replaySetup(record, direct);
  const drafts = {};
  for (const role of direct ? ['reference'] : ['reference', 'generator']) {
    const saved = record.programs[role];
    if (!isDraft(saved, role)) continue;
    const program = matchingDraft(draft?.programs, role, saved);
    if (!program || !draft.selected.includes(role)) {
      throw new CandidateError('本次重放需要原版本的 AI 草稿。请恢复并勾选对应角色，或使用原始输入另行核验。');
    }
    drafts[role] = program;
    delete setup[role];
  }
  return { ...setup, drafts };
}

async function generateStressPrograms({ llm, readSource, active }, target, config = {}) {
  const language = config.language || target?.language || 'python';
  let actualCode = '';
  if (config.includeCode && target?.filePath && readSource) {
    try { actualCode = await readSource(target.filePath); } catch { /* 当前源码仅为可选提示材料 */ }
  }
  if (!active()) return;
  const messages = ai.stressProgramMessages(candidateProblem(target), {
    language, roles: config.roles, requirements: config.requirements, actualCode,
    rounds: config.rounds, seed: config.seed, size: config.size, sizes: config.sizes,
  });
  const result = await llm.llmChat(config.llmConfig, messages, 8192);
  if (!active()) return;
  const parsed = ai.parseStressPrograms(result?.text, { language, roles: config.roles });
  return Object.fromEntries(Object.entries(parsed).map(([role, item]) => [role, programSnapshot(role, item)]));
}

async function analyzeCounterexample({ llm, readSource, active }, target, record, llmConfig, programs) {
  if (!record || typeof record !== 'object') throw new TypeError('缺少反例记录。');
  const sources = {};
  for (const role of ['actual', 'reference', 'generator']) {
    const saved = record.programs?.[role];
    if (isDraft(saved, role)) {
      const draft = matchingDraft(programs, role, saved);
      if (draft) sources[role] = draft.sourceCode;
      continue;
    }
    const file = saved?.file;
    if (!file || !readSource) continue;
    if (!active()) return;
    try {
      const code = await readSource(file);
      // 回看历史时不能用已经改过的源码解释当时的运行结果。
      if (digest(code) === record.programs[role].version) sources[role] = code;
    } catch { /* 记录可能来自已移动的程序 */ }
  }
  if (!active()) return;
  const messages = ai.stressFailureAnalysisMessages({
    ...target.problem, description: target.problem?.description || target.statementMarkdown,
  }, record, sources);
  const result = await llm.llmChat(llmConfig, messages, 4096);
  if (!active()) return;
  return ai.parseStressFailureAnalysis(result?.text);
}

module.exports = { generateStressPrograms, analyzeCounterexample, programSnapshot, replayWithDrafts };
