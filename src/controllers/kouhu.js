'use strict';

const vscode = require('vscode');
const path = require('node:path');
const config = require('../config');
const flow = require('../application/kouhu');
const { CandidateError } = require('../core/test-candidates');
const { stressConfig } = require('../core/stress');
const { labels } = require('../application/stress-setup');
const { snapshot } = require('../application/verification');
const { generateStressPrograms } = require('../application/ai-stress');
const statement = require('../core/statement');
const judge = require('../core/judge');

function renderKouhuSummary(ctx, result) {
  const lines = [];
  const passed = !!(result.audit && result.audit.passed);
  lines.push(`**审查结果**：${passed ? '✅ 通过（代码忠实实现了你的口述步骤）' : '⚠️ 未通过（代码做了口述里没有的算法决策，请检查）'}`);
  const steps = Array.isArray(result.explicitSteps) ? result.explicitSteps : [];
  if (steps.length) {
    lines.push('', '### 识别到的口述步骤');
    for (const step of steps) lines.push(`- **${step.id}** ${step.text}`);
  }
  const violations = result.audit && Array.isArray(result.audit.violations) ? result.audit.violations : [];
  if (violations.length) {
    lines.push('', '### 审查发现的问题');
    for (const item of violations) lines.push(`- \`${item.kind || 'violation'}\`：${item.reason || ''}${item.evidence ? `（\`${item.evidence}\`）` : ''}`);
  }
  const pending = Array.isArray(result.pendingDecisions) ? result.pendingDecisions : [];
  if (pending.length) {
    lines.push('', '### 口述里没定、需要你补充的决策');
    for (const item of pending) lines.push(`- **${item.topic || ''}**：${item.reason || ''}`);
  }
  const omissions = Array.isArray(result.omissions) ? result.omissions : [];
  if (omissions.length) {
    lines.push('', '### 口述中缺失的步骤');
    for (const item of omissions) lines.push(`- **${item.topic || ''}**：${item.problemReference || ''}`);
  }
  return lines.join('\n');
}

function renderKouhuMarkdown(ctx, result) {
  return [ctx.renderKouhuSummary(result), '', '### 生成的代码', '', statement.codeFence(result.code || '')].join('\n');
}

function currentProblem(ctx, target) {
  const latest = ctx.resolveTarget(vscode.Uri.file(target.filePath));
  if (latest?.key !== target.key || latest.language !== target.language) {
    throw new CandidateError('题目来源已变化，请重新打开源文件。');
  }
  return latest;
}

async function selectDraft(ctx, role, active) {
  const files = await vscode.window.showOpenDialog({
    title: '导入' + labels[role] + '副本', canSelectMany: false, canSelectFolders: false,
    filters: { '源码': ['c', 'cpp', 'cc', 'cxx', 'py', 'java'] },
  });
  if (!active() || !files?.length) return;
  if (files[0].scheme !== 'file') throw new CandidateError('请选择本地源码。');
  const item = await snapshot(files[0].fsPath, ctx.readSource);
  return { draft: { role, code: item.sourceCode, language: item.language, name: item.name } };
}

async function prepareAI(ctx) {
  const config = await ctx.ensureAiReady();
  if (!config) throw new CandidateError('请先配置 AI。');
  return config;
}

// 旧命令只启动检查。生成、运行和写回总是使用面板从本题历史取出的版本。
async function generateKouhu(ctx, options) {
  const target = ctx.currentTarget;
  const result = await handleAction(ctx, options);
  if (result && options.live()) {
    currentProblem(ctx, target);
    return result;
  }
}

async function handleAction(ctx, options) {
  const { action = 'check', parent, role, code, onProgress, live, languageChoice } = options;
  const t = ctx.currentTarget;
  const captured = ctx.tasks.capture();
  const active = () => captured() && !ctx.stressLibraryChanged && live();
  if (!t || !active()) return;
  const progress = message => active() && onProgress({ message });
  const target = currentProblem(ctx, t);
  const language = languageChoice === 'auto' ? target.language : languageChoice;
  if (!judge.isSupportedLanguage(language)) throw new CandidateError('请选择支持的语言。');
  if (action === 'select' || action === 'draft') {
    if (!['reference', 'generator'].includes(role)) throw new CandidateError('请选择对拍程序。');
    if (action === 'select') return selectDraft(ctx, role, active);
    progress('正在生成' + labels[role] + '草稿…');
    const llmConfig = await prepareAI(ctx);
    if (!active()) return;
    const drafts = await generateStressPrograms({ llm: ctx.llm, active }, target,
      { language, llmConfig, roles: [role], ...stressConfig(options.options) });
    if (drafts) return { draft: { role, language, code: drafts[role].sourceCode, name: 'AI 草稿', generated: true } };
    return;
  }
  if (action === 'check' || action === 'generate') {
    const config = await prepareAI(ctx);
    if (!active()) return;
    if (action === 'check') {
      progress('正在检查缺失步骤与必须确认的决定…');
      return flow.clarify({ ...options, llm: ctx.llm, target, config, active, language });
    }
    const baseline = flow.sourceVersion(t, await ctx.readText(t.filePath));
    if (!active()) return;
    const service = ctx.kouhu.createKouhuService({
      llmChat: ctx.llm.llmChat, skillPath: path.join(ctx.resourceRoot, 'kouhu', 'SKILL.md'),
    });
    return flow.generate({ ...options, service, target, config, active, language, baseline, summary: ctx.renderKouhuSummary });
  }

  const current = flow.candidate(parent, code);
  if (action === 'save') return flow.entry(target, { ...current, kind: 'edit' });
  if (action === 'diff') {
    const previous = options.side === 'previous';
    const before = previous ? (code === parent.code ? parent.previousCode : parent.code) : await ctx.readSource(t.filePath);
    if (typeof before !== 'string') throw new CandidateError('没有可比较的前一版。');
    if (active()) await ctx.kouhuPanel.preview(previous ? '前一版' : '当前源码', before, active, code);
    return { viewed: true };
  }
  if (action === 'write') {
    if (current.language !== t.language) throw new CandidateError('语言不一致，请在新文件中打开候选代码。');
    if (!current.baseline) throw new CandidateError('没有原稿版本，请重新生成。');
    const doc = await ctx.kouhuPanel.preview('写入候选', code, active);
    const livePreview = () => active() && doc && !doc.isClosed;
    if (!livePreview() || !await overwriteCurrentSource(ctx, code, current.language,
      { baseline: current.baseline, live: livePreview })) return;
    return flow.entry(target, { ...current, kind: 'write', written: true, baseline: flow.sourceVersion(t, await ctx.readText(t.filePath)) });
  }
  if (!['samples', 'stress', 'replay'].includes(action)) return;
  const previews = [];
  const confirm = async (role, program, valid) => {
    const name = labels[role] + ' · ' + judge.languageLabel(program.language) + ' · ' + program.version.slice(0, 10);
    progress('请审阅并确认' + name);
    const doc = await ctx.kouhuPanel.preview(name, program.sourceCode, valid);
    if (!doc || doc.isClosed || !valid()) return false;
    const accept = '仅运行此版本';
    previews.push(doc);
    const pick = await vscode.window.showQuickPick(['取消', accept], {
      title: '已完整审阅并允许临时运行' + name + '？',
      placeHolder: '程序可访问本机文件和网络。仅对当前版本有效，不会写入原稿。',
    });
    if (pick !== accept || previews.some(item => item.isClosed) || !valid()) return false;
    const latest = currentProblem(ctx, t);
    if (action === 'samples' && (ctx._failedTestSaves?.has(t.key) ||
        JSON.stringify(latest.tests) !== JSON.stringify(target.tests))) {
      throw new CandidateError('样例已变化或未保存，请核对后重试。');
    }
    return true;
  };
  return flow.verify({ action, current, target, drafts: options.drafts, options: options.options,
    active, keepReference: options.keepReference, trusted: () => vscode.workspace.isTrusted === true,
    confirm, progress, settings: config.compilerSettings() });
}

async function openKouhuInteractive(ctx) {
  const t = ctx.currentTarget;
  if (!t) {
    vscode.window.showWarningMessage('请先把光标放在一道题的源文件里，再打开口胡通道。');
    return;
  }
  const active = ctx.tasks.capture();
  const narration = await vscode.window.showInputBox({
    title: '口胡通道 · 口述思路生成代码',
    prompt: '用一段话口述你的完整思路（会先在独立面板检查，确认决定后生成并审查）',
    placeHolder: '例：读入 n 和一个长度为 n 的数组，排序后从 1 到 n 枚举，维护前缀最大值……',
    ignoreFocusOut: true,
  });
  if (!active() || narration === undefined) return;
  ctx.kouhuPanel.ensure(true);
  if (narration.trim()) await ctx.kouhuPanel.generate(narration, 'auto');
}

/** 兼容旧入口：在独立口胡通道面板中生成。 */
async function runKouhu(ctx, narration) {
  if (!ctx.currentTarget) {
    vscode.window.showWarningMessage('请先打开一道题的源文件。');
    return;
  }
  ctx.kouhuPanel.ensure(true);
  await ctx.kouhuPanel.generate(narration, 'auto');
}

/** 把口胡生成的代码写回当前题目的源文件（会二次确认）。 */
async function overwriteCurrentSource(ctx, code, language, { baseline, live = () => true } = {}) {
  const t = ctx.currentTarget;
  if (!t || language !== t.language || !code?.trim()) return false;
  const captured = ctx.tasks.capture();
  const active = () => captured() && live() && !ctx.stressLibraryChanged;
  const changed = () => {
    vscode.window.showWarningMessage('原稿有未保存内容、文件或题目已变化。请保留原稿，核对差异后重新生成。');
    return false;
  };
  try {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(t.filePath));
    if (!active()) return false;
    const version = doc.version;
    const before = await ctx.readText(t.filePath);
    const clean = () => !doc.isClosed && !doc.isDirty && doc.version === version &&
      ctx.resolveTarget(doc.uri)?.key === t.key;
    if (!active()) return false;
    if (!clean() || (baseline && (baseline !== flow.sourceVersion(t, before) ||
        doc.getText() !== before.replace(/^\uFEFF/, '')))) return changed();
    const pick = baseline ? await vscode.window.showQuickPick(['取消', '覆盖'], {
      title: '单独确认覆盖并保存（可撤销，不运行） · ' + t.filePath,
      placeHolder: '仅写入刚审阅的候选代码。取消将保持原稿。',
    }) : await vscode.window.showWarningMessage('用候选代码覆盖并保存当前源文件？',
      { modal: true, detail: t.filePath + '\n只写入刚审阅的版本（可撤销）。本次确认不运行任何程序。' }, '覆盖');
    if (!active() || pick !== '覆盖') return false;
    const disk = await ctx.readText(t.filePath);
    if (!active()) return false;
    if (!clean() || before !== disk) return changed();
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), code);
    if (!await vscode.workspace.applyEdit(edit)) throw new Error();
    if (!active()) return false;
    const normalize = text => text.replace(/\r\n/g, '\n');
    if (baseline && (doc.isClosed || normalize(doc.getText()) !== normalize(code))) return changed();
    ctx.kouhuSave = doc;
    try {
      if (!await doc.save()) throw new Error();
    } finally {
      if (ctx.kouhuSave === doc) ctx.kouhuSave = undefined;
    }
    if (!active()) return false;
    await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
    if (!active()) return false;
    ctx.lastResult = null;
    ctx.lastSubmit = null;
    ctx.pushState();
    return true;
  } catch {
    vscode.window.showErrorMessage('未能完成写入，请检查编辑器和文件状态。');
    return false;
  }
}

module.exports = {
  renderKouhuSummary,
  renderKouhuMarkdown,
  generateKouhu,
  openKouhuInteractive,
  runKouhu,
  overwriteCurrentSource,
};
