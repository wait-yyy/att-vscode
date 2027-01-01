'use strict';

const vscode = require('vscode');
const path = require('node:path');
const config = require('../config');
const engine = require('../engine');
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

/** 口胡生成核心：结合当前题目与口述思路生成代码并独立审查（口胡通道面板 / 命令共用）。 */
async function generateKouhu(ctx, { narration, languageChoice, onProgress } = {}) {
  const t = ctx.currentTarget;
  if (!t) throw new Error('请先打开一道题的源文件（口胡生成会结合当前题面与语言）。');
  const text = String(narration || '').trim();
  if (!text) throw new Error('请先写下你的口述思路。');
  const active = ctx.tasks.capture();
  const cfg = await ctx.ensureAiReady();
  if (!active() || !cfg) return null;
  const allowed = ['cpp', 'c', 'python', 'java'];
  let language = languageChoice && languageChoice !== 'auto' ? String(languageChoice) : config.kouhuSettings().language;
  if (!language || language === 'auto' || !allowed.includes(language)) language = allowed.includes(t.language) ? t.language : 'cpp';
  const kouhu = engine.kouhu.createKouhuService({
    llmChat: engine.llm.llmChat,
    skillPath: path.join(ctx.resourceRoot, 'kouhu', 'SKILL.md'),
  });
  const problem = { ...t.problem, id: t.problem.id > 0 ? t.problem.id : 1 };
  const result = await kouhu.generate({
    config: cfg,
    problem,
    language,
    narration: text,
    onProgress: (progress) => {
      if (typeof onProgress === 'function') onProgress(progress || {});
    },
  });
  return {
    result,
    language,
    languageLabel: judge.languageLabel(language),
    markdown: ctx.renderKouhuSummary(result),
  };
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
    prompt: '用一段话口述你的完整思路（会在独立的口胡通道面板中生成代码并独立审查）',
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
async function overwriteCurrentSource(ctx, code, language) {
  const t = ctx.currentTarget;
  if (!t) {
    vscode.window.showWarningMessage('当前没有打开的题目源文件。');
    return false;
  }
  const targetLang = language && language !== 'auto' && ['cpp', 'c', 'python', 'java'].includes(language) ? language : t.language;
  if (targetLang !== t.language) {
    const label = judge.languageLabel(targetLang);
    await ctx.openUntitled(String(code || ''), targetLang);
    vscode.window.showInformationMessage(`生成代码是 ${label}，与当前题目源文件语言（${judge.languageLabel(t.language)}）不同，已在新文件中打开，未覆盖原文件。`);
    return true;
  }
  const active = ctx.tasks.capture();
  const pick = await vscode.window.showWarningMessage('用生成的代码覆盖当前源文件？', { modal: true, detail: `${t.filePath}\n原内容会被替换（可撤销），保存后可直接运行测试。` }, '覆盖');
  if (!active() || pick !== '覆盖') return false;
  try {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(t.filePath));
    if (!active()) return false;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), String(code || ''));
    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) throw new Error('编辑器拒绝了修改');
    if (!active()) return false;
    if (!await doc.save()) throw new Error('源文件未保存，请在编辑器中检查修改');
    if (!active()) return false;
    await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
    if (!active()) return false;
    ctx.lastResult = null;
    ctx.lastSubmit = null;
    ctx.pushState();
    return true;
  } catch (error) {
    vscode.window.showErrorMessage('写入源文件失败：' + (error && error.message ? error.message : error));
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
