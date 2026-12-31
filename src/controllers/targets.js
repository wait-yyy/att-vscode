'use strict';

const vscode = require('vscode');
const config = require('../config');
const workspaceCore = require('../core/workspace');
const { samePath } = require('../core/library');
const { resolveFile } = require('../core/target');

function refreshActiveFile(ctx) {
  const current = ctx.currentTarget;
  if (!current) return;
  const target = ctx.resolveTarget(vscode.Uri.file(current.filePath));
  if (!target || current.cphSource !== target.cphSource || current.dataPath !== target.dataPath ||
      JSON.stringify([current.problem, current.statementMarkdown]) !== JSON.stringify([target.problem, target.statementMarkdown])) {
    ctx.currentTarget = target;
    ctx.lastResult = null;
    if (!target || current.problem.source_url !== target.problem.source_url) {
      ctx.lastSubmit = null;
      ctx.aiState = null;
    }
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
  ctx.lastResult = null;
  ctx.lastSubmit = null;
  ctx.aiState = null;
  vscode.commands.executeCommand('setContext', 'att.activeProblem', true);
  ctx.pushState();
  ctx.updateStatusBar();
  return target;
}

function syncActive(ctx) {
  const editor = vscode.window.activeTextEditor;
  const uri = editor && editor.document ? editor.document.uri : null;
  const target = ctx.resolveTarget(uri);
  const newKey = target ? target.key : null;
  const oldKey = ctx.currentTarget ? ctx.currentTarget.key : null;
  if (newKey !== oldKey || target?.problem.source_url !== ctx.currentTarget?.problem.source_url) {
    ctx.lastResult = null;
    ctx.lastSubmit = null;
    ctx.aiState = null;
  } else if (target && workspaceCore.testsRevision(target.tests) !== workspaceCore.testsRevision(ctx.currentTarget.tests)) {
    ctx.lastResult = null;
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
  syncActive,
};
