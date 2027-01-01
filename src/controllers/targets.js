'use strict';

const vscode = require('vscode');
const config = require('../config');
const { samePath } = require('../core/library');
const { resolveFile } = require('../core/target');
const { detectLanguage } = require('../core/judge');

function refreshActiveFile(ctx) {
  const current = ctx.currentTarget;
  if (!current) return;
  const target = ctx.resolveTarget(vscode.Uri.file(current.filePath));
  if (!target || current.key !== target.key || current.cphSource !== target.cphSource || current.dataPath !== target.dataPath ||
      JSON.stringify([current.problem, current.statementMarkdown]) !== JSON.stringify([target.problem, target.statementMarkdown])) {
    ctx.currentTarget = target;
    ctx.lastResult = null;
    vscode.commands.executeCommand('setContext', 'att.activeProblem', !!target);
    ctx.pushState();
    ctx.lensesChanged.fire();
    ctx.updateStatusBar();
  }
}

/**
 * @param {vscode.Uri|undefined|null} uri
 * @returns {null | object} 工作目录题目或独立文件题目
 */
function resolveTarget(ctx, uri) {
  if (!uri || uri.scheme !== 'file') return null;
  return resolveFile(uri.fsPath, ctx.storageRoot, config.cphSettings, config.standaloneSettings);
}

// CodeLens 传入的是 document.uri；确保运行 / 提交作用在点击的那个文件上。
function ensureTargetFor(ctx, uri) {
  if (!uri || !uri.fsPath) return ctx.currentTarget;
  const current = ctx.currentTarget;
  if (current && samePath(current.filePath, uri.fsPath)) return current;
  const target = ctx.resolveTarget(uri);
  if (!target) return null;
  ctx.currentTarget = target;
  vscode.commands.executeCommand('setContext', 'att.activeProblem', true);
  ctx.pushState();
  ctx.updateStatusBar();
  return target;
}

// 登录、确认或读取文件期间，外部工具可直接替换快照，不一定会产生编辑器事件。
function checkSubmitTarget(ctx, target) {
  if (ctx._disposed || ctx.currentTarget?.key !== target.key) return false;
  const current = ctx.resolveTarget(vscode.Uri.file(target.filePath));
  if (current?.key === target.key) return true;
  ctx.refreshActiveFile();
  vscode.window.showWarningMessage('题目来源已变动，请核对当前文件后重新提交。');
  return false;
}

function syncActive(ctx) {
  const editor = vscode.window.activeTextEditor;
  const uri = editor && editor.document ? editor.document.uri : null;
  // 只读对拍预览与报告仍属于发起题目。
  if (uri?.scheme === 'att-stress' || uri?.scheme === 'att-kouhu') return;
  const target = ctx.resolveTarget(uri);
  // 独立文件模式关闭时也允许取当前源，不为此创建题目或持久化测试。
  const previousSource = ctx.stressSource;
  ctx.stressSource = !target && uri?.scheme === 'file' && detectLanguage(uri.fsPath) ? uri.fsPath : undefined;
  if (!target && !ctx.currentTarget && previousSource !== ctx.stressSource) {
    ctx.tasks.cancel('stress');
    ctx.stressResult = null;
    ctx.stressPanel.reset();
  }
  ctx.currentTarget = target;
  vscode.commands.executeCommand('setContext', 'att.activeProblem', !!target);
  ctx.pushState();
  ctx.updateStatusBar();
}

module.exports = {
  refreshActiveFile,
  resolveTarget,
  ensureTargetFor,
  checkSubmitTarget,
  syncActive,
};
