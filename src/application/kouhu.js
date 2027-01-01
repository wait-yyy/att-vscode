'use strict';

const { createHash, randomUUID } = require('node:crypto');
const judge = require('../core/judge');
const { stressConfig, checkInput } = require('../core/stress');
const { CandidateError } = require('../core/test-candidates');
const { descriptionFor } = require('../core/idea-coach');
const { redact } = require('../infrastructure/logging');
const { evaluateIdea } = require('./idea-coach');
const { programSnapshot } = require('./ai-stress');
const { testsRevision } = require('../core/workspace');
const { StressSession } = require('./stress');
const { independent } = require('./verification');
const { taskSignal } = require('./tasks');

const digest = value => createHash('sha256').update(value).digest('hex');
const clip = (value, limit = 4000) => {
  const text = redact(value ?? '');
  return text.length <= limit ? text : text.slice(0, limit) + '…（已截断）';
};
const available = report => !!report && !report.questions.length && !report.missingSteps.length;

function sourceVersion(target, text) {
  return digest(JSON.stringify([target.key, target.language, text]));
}

function entry(target, detail) {
  return { ...detail, id: randomUUID(), title: target.problem.title, ts: Date.now() };
}

function ideaText(narration, decisions) {
  if (typeof narration !== 'string' || !narration.trim()) throw new CandidateError('请先写下你的原意。');
  const idea = [narration.trim(), ...decisions.map((item, i) => '用户确认 ' + (i + 1) + ' · ' + item)].join('\n');
  if (idea.length > 12000) throw new CandidateError('原意与已确认决定合计请控制在 12000 字符内。');
  return idea;
}

// 只向模型提供用户主动选择的失败摘录。既不发送原稿，也不把 AI 建议折入决定。
function evidenceFor(parent) {
  const row = parent?.stress?.failure || parent?.samples?.failure;
  if (!row) throw new CandidateError('没有可以引用的失败结果。');
  return Object.fromEntries(['verdict', 'input', 'expected', 'actual', 'error'].map(key => [key, clip(row[key], 800)]));
}

function problemFor(target) {
  const { problem } = target;
  return { ...problem, id: problem.id > 0 ? problem.id : 1, description: descriptionFor(target) ||
    '缺少独立题面。请以用户口述的题意和限制为准，缺少必要信息时必须追问。' };
}

async function clarify({ llm, active, config, target, language, parent, narration, decision = '', withEvidence }) {
  if (typeof decision !== 'string') throw new CandidateError('请填写文字决定。');
  if (parent?.kind === 'check' && !parent.ready && parent.narration === narration?.trim() && !decision.trim()) {
    throw new CandidateError('仍有未决事项，请先补充决定或修订原意。');
  }
  const decisions = [...(parent?.decisions || [])];
  if (decision.trim()) decisions.push(decision.trim());
  const idea = ideaText(narration, decisions);
  const evidence = withEvidence ? evidenceFor(parent) : parent?.kind === 'check' ? parent.evidence : undefined;
  const previous = parent?.report && { questions: parent.report.questions, missingSteps: parent.report.missingSteps };
  const problem = problemFor(target);
  const result = await evaluateIdea({ llm, active }, config, problem, idea, 2, { previous, evidence });
  if (!result || !active()) return;
  return entry(target, {
    kind: 'check', language, languageLabel: judge.languageLabel(language), narration: narration.trim(),
    decisions, ...result, evidence, ready: available(result.report), problemVersion: digest(JSON.stringify(problem)),
    previousCode: parent?.code || parent?.previousCode, replay: parent?.replay,
  });
}

async function generate({ target, parent, language, narration, decision, config, service, active, onProgress, baseline, summary }) {
  const problem = problemFor(target);
  if (parent?.kind !== 'check' || !available(parent.report) || !parent.ready ||
      parent.language !== language || parent.narration !== narration?.trim() || decision ||
      parent.problemVersion !== digest(JSON.stringify(problem))) {
    throw new CandidateError('思路、题面或语言已改变，或仍有未决问题。请先补充并重新检查。');
  }
  const result = await service.generate({ config, problem, language, active, onProgress, evidence: parent.evidence,
    narration: ideaText(parent.narration, parent.decisions) });
  if (!result || !active()) return;
  if (result.blocked) {
    const questions = result.pendingDecisions.map(item => [item.topic, item.reason].filter(Boolean).join(' · '));
    const missingSteps = result.omissions.map(item => [item.topic, item.problemReference].filter(Boolean).join(' · '));
    if (!questions.length && !missingSteps.length) questions.push('独立审查未通过，请核对并补充对应步骤。');
    return entry(target, { ...parent, ready: false, report: { ...parent.report, questions, missingSteps },
      markdown: summary(result), auditPassed: false });
  }
  return entry(target, { ...parent, kind: 'generate', ready: false, code: result.code, baseline,
    auditPassed: result.audit.passed, markdown: summary(result) });
}

function candidate(parent, code) {
  if (!parent?.code || !judge.isSupportedLanguage(parent.language) || typeof code !== 'string' ||
      !code.trim() || code.includes('\0') || code.length > 100000) {
    throw new CandidateError('请检查候选代码，内容不得为空、含 NUL 或超过 100000 字符。');
  }
  if (code === parent.code) return parent;
  return { ...parent, kind: 'edit', previousCode: parent.code, code, samples: undefined, stress: undefined,
    auditPassed: undefined, markdown: '', written: false };
}

function programsFor(action, current, drafts) {
  const programs = { actual: programSnapshot('actual', { code: current.code, language: current.language }) };
  if (action === 'samples') return programs;
  for (const role of action === 'replay' ? ['reference'] : ['reference', 'generator']) {
    const item = drafts?.[role];
    if (!judge.isSupportedLanguage(item?.language) || typeof item.code !== 'string' || !item.code.trim() ||
        item.code.includes('\0') || Buffer.byteLength(item.code) > 2097152) {
      throw new CandidateError('请先选择或生成' + (role === 'reference' ? '参考解' : '生成器') + '，检查语言及内容（最多 2 MiB）。');
    }
    programs[role] = programSnapshot(role, item);
  }
  independent(programs.actual, programs.reference, programs.generator);
  return programs;
}

async function runSamples(program, target, settings, signal) {
  const compileOptions = { ...judge.buildCompileOptions(program.language, settings), signal };
  if (!target.tests.length) {
    const result = await judge.compileOnly({ ...program, compileOptions });
    return { verdict: result.compiled ? 'SKIPPED' : 'CE', passed: 0, total: 0, version: program.version,
      note: result.compiled ? '编译通过，本题没有可运行的样例。' : '',
      failure: result.compiled ? undefined : { verdict: 'CE', error: clip(result.error, 8000) } };
  }
  const result = await judge.runTests({
    ...program, tests: target.tests, timeLimitMs: target.problem.time_limit, memoryLimitMB: target.problem.memory_limit,
    compileOptions,
  });
  const failed = result.cases.find(row => !row.pass);
  const { verdict, passed, total } = result;
  const failure = verdict === 'AC' ? undefined : {
    verdict, index: failed?.index, input: clip(failed?.input), expected: clip(failed?.expected),
    actual: clip(failed?.actual), error: clip(result.compileError || result.error || failed?.stderr, 8000),
    difference: failed?.comparison?.firstDifference,
  };
  return { verdict, passed, total, failure, version: program.version, testsRevision: testsRevision(target.tests) };
}

function stressSummary(result) {
  // 只保留失败的首差和诊断摘录，完整重放输入留在宿主。
  const { config, programs, completed, passed, firstFailure: row } = result;
  const verdict = row?.verdict || (completed === result.total ? 'PASS' : 'INCOMPLETE');
  const failure = row && {
    verdict, params: row.params, stage: row.role || row.stage, difference: row.firstDifference,
    input: clip(row.input), expected: clip(row.reference?.stdout), actual: clip(row.actual?.stdout),
    error: clip(row.error || row[row.stage]?.stderr, 8000),
  };
  const replay = row && typeof row.input === 'string' && row.stage !== 'generator' &&
    !checkInput({ stdout: row.input }) ? { input: row.input, round: row.params.round, config, reference: programs.reference.version, language: programs.reference.language } : undefined;
  return { stress: { config, programs, verdict, completed, passed, failure, replayed: result.replay }, replay };
}

// 确认只在这一调用内有效。所有角色固定为不可变快照，拒绝任意一份时没有编译副作用。
async function verify({ action, current, target, drafts, options, active, trusted, confirm, progress, settings, keepReference }) {
  if (!trusted()) throw new CandidateError('仅可在受信任的工作区运行程序。');
  const programs = programsFor(action, current, drafts);
  const replay = action === 'replay' && current.replay;
  if (action === 'replay' && !replay) throw new CandidateError('本版没有可重放的反例。');
  const config = action === 'samples' ? null : replay ? replay.config :
    stressConfig({ rounds: options?.rounds, seed: options?.seed, size: options?.size });
  if (replay?.reference && (replay.reference !== programs.reference.version || replay.language !== programs.reference.language)) {
    throw new CandidateError('参考解与反例记录的版本不符，请恢复原参考解，或重新对拍。');
  }
  const signal = taskSignal();
  const valid = () => active() && trusted() && !signal?.aborted;
  for (const [role, program] of Object.entries(programs)) {
    if (!valid() || !await confirm(role, program, valid) || !valid()) return;
  }
  if (action === 'samples') {
    progress('临时编译并运行本题 ' + target.tests.length + ' 组测试…');
    const samples = await runSamples(programs.actual, target, settings, signal);
    if (valid()) return entry(target, { ...current, kind: action, samples });
    return;
  }
  const session = new StressSession();
  const request = {
    trusted: true, programs, settings, signal, config,
    problem: { key: target.key, id: target.problem.id, memory_limit: target.problem.memory_limit },
    onEvent: event => {
      if (!valid()) { if (session.state !== 'stopping') session.stop(); }
      else if (event.type === 'round' || event.type === 'progress') progress('自动对拍 · 第 ' + event.round + ' / ' + event.total + ' 轮');
    },
  };
  progress(replay ? '正在重放原始输入…' : '正在准备三份对拍程序…');
  const result = replay ? await session.reproduce(request, replay.round, replay.input) : await session.start(request);
  if (!valid() || result.state === 'cancelled') return;
  const { stress, replay: next } = stressSummary(result);
  if (next && keepReference) {
    const { language, sourceCode } = programs.reference;
    next.savedReference = { role: 'reference', name: '反例参考副本', language, code: sourceCode };
  }
  return entry(target, { ...current, kind: action, stress, replay: next || current.replay });
}

module.exports = { sourceVersion, entry, clarify, generate, candidate, verify, programsFor };
