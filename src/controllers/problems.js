'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const config = require('../config');
const statement = require('../core/statement');
const workspaceCore = require('../core/workspace');
const { sourceGroupOf } = require('../core/problem-record');
const { removeProblem } = require('../application/problem-edits');

/** 为题目准备工作目录（.att/work/...），按当前语言模板生成源文件与题面；不打开编辑器。 */
function prepareProblem(ctx, id, index) {
  return ctx.store.transaction(() => {
    const problem = ctx.store.getProblem(id);
    if (!problem) return null;
    const workDir = ctx.store.findWorkDir(id, { index, problem }) || ctx.store.workDirFor(problem);
    const existing = ctx.existingSourceLanguage(workDir);
    const language = existing || config.templateLanguage();
    return workspaceCore.scaffoldWorkdir(workDir, problem, {
      ...ctx.workdirOptions(), language, templateText: existing ? undefined : ctx.readTemplateText(language),
    });
  });
}

async function openUntitled(ctx, code, language) {
  const doc = await vscode.workspace.openTextDocument({ language: language || 'cpp', content: String(code || '') });
  await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
}

async function openProblem(ctx, id) {
  const scaffold = ctx.prepareProblem(id);
  if (!scaffold) {
    vscode.window.showWarningMessage(`没有找到题目 #${id}（可能已从「我的题目」移除）`);
    return;
  }
  ctx.store.recordOpened(id);
  await ctx.showSourceAndPanel(scaffold.sourcePath, { tab: 'statement' });
  ctx.syncActive();
  ctx.refreshTree();
}

function existingSourceLanguage(ctx, workDir) {
  for (const [language, file] of Object.entries(workspaceCore.SOURCE_FILE_BY_LANGUAGE)) {
    if (fs.existsSync(path.join(workDir, file))) return language;
  }
  return null;
}

async function openProblemQuickPick(ctx) {
  const problems = ctx.store.problems();
  if (!problems.length) {
    const pick = await vscode.window.showInformationMessage('还没有题目。可以爬取一道题、导入 JSON，或在浏览器用 Competitive Companion 发送题目。', '爬取题目', '导入 JSON', 'Companion 状态');
    if (pick === '爬取题目') vscode.commands.executeCommand('att.crawl');
    else if (pick === '导入 JSON') vscode.commands.executeCommand('att.importProblems');
    else if (pick === 'Companion 状态') vscode.commands.executeCommand('att.companion');
    return;
  }
  const items = problems
    .slice()
    .sort((a, b) => sourceGroupOf(a).localeCompare(sourceGroupOf(b)) || b.id - a.id)
    .map((problem) => ({
      label: `${ctx.store.isSolved(problem.id) ? '$(pass-filled) ' : '$(file-code) '}${problem.title}`,
      description: `${problem.category ? problem.category + ' · ' : ''}${sourceGroupOf(problem)} · ${statement.difficultyLabel(problem.difficulty)} · ${problem.tests.length} 例`,
      detail: problem.source_url || `#${problem.id}`,
      id: problem.id,
    }));
  const pick = await vscode.window.showQuickPick(items, {
    title: 'ATT · 打开题目',
    placeHolder: '输入关键词过滤，回车打开（会在 .att/work 下准备源文件与题面面板）',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (pick) await ctx.openProblem(pick.id);
}

async function randomProblem(ctx) {
  const problems = ctx.store.problems();
  if (!problems.length) {
    const pick = await vscode.window.showInformationMessage('「我的题目」还是空的：先爬取 / Companion / 导入一道题吧。', '爬取题目', '导入 JSON');
    if (pick === '爬取题目') vscode.commands.executeCommand('att.crawl');
    else if (pick === '导入 JSON') vscode.commands.executeCommand('att.importProblems');
    return;
  }
  let candidates = problems.filter((p) => !ctx.store.isSolved(p.id));
  if (!candidates.length) candidates = problems;
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  await ctx.openProblem(chosen.id);
}

async function deleteProblem(ctx, arg) {
  const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
  const problem = ctx.store.getProblem(id);
  if (!problem) return;
  const pick = await vscode.window.showWarningMessage(`从「我的题目」中移除「${problem.title}」？`, { modal: true, detail: '只移除题目记录（problems.json）；.att/work 下的代码目录会保留。' }, '移除');
  if (pick !== '移除' || ctx._disposed) return;
  try {
    removeProblem(ctx.store, problem);
  } catch (error) {
    vscode.window.showWarningMessage(error.message);
    return;
  }
  ctx.refreshTree();
  ctx.pushState();
  vscode.window.showInformationMessage(`已移除：${problem.title}`);
}

/** 重命名题目：改标题，并同步重命名 .att/work 下的 <编号>_<标题> 工作目录。 */
async function renameProblem(ctx, arg) {
  const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
  const problem = ctx.store.getProblem(id);
  if (!problem) {
    vscode.window.showWarningMessage('没有找到该题目（可能已被移除）');
    return;
  }
  const title = await vscode.window.showInputBox({
    title: '重命名题目',
    prompt: '新的题目标题（同步更新工作目录 <编号>_<标题> 的目录名与题目面板）',
    value: problem.title,
    validateInput: (value) => (String(value || '').trim() ? '' : '标题不能为空'),
    ignoreFocusOut: true,
  });
  if (title === undefined) return;
  const newTitle = title.trim();
  if (!newTitle || newTitle === problem.title) return;

  ctx.store.refreshIfChanged();
  const latest = ctx.store.getProblem(id);
  if (ctx._disposed || !latest || latest.title !== problem.title || latest.source_url !== problem.source_url) {
    vscode.window.showWarningMessage('题目已经被移除或改名，请刷新后重试。');
    return;
  }
  const oldDir = ctx.store.findWorkDir(id);
  const newDir = ctx.store.workDirFor({ ...latest, title: newTitle });
  const needsMove = !!oldDir && path.resolve(oldDir) !== path.resolve(newDir);
  if (needsMove && fs.existsSync(newDir)) {
    vscode.window.showErrorMessage(`无法重命名：目标工作目录已存在（${newDir}）`);
    return;
  }
  ctx.store.updateProblem(id, current => {
    if (current.source_url !== latest.source_url || current.title !== latest.title ||
        ctx.store.workDirFor({ ...current, title: newTitle }) !== newDir) {
      throw new Error('原题或工作目录已变动，请刷新后重试。');
    }
    return { title: newTitle, customTitle: true };
  });
  if (needsMove && fs.existsSync(oldDir)) {
    try {
      await ctx.movePathOnDisk(oldDir, newDir);
      ctx.cleanupEmptyParents(oldDir, newDir);
    } catch (error) {
      ctx.store.transaction(() => {
        const current = ctx.store.getProblem(id);
        if (current?.title === newTitle && current.source_url === latest.source_url) {
          ctx.store.updateProblem(id, { title: latest.title, customTitle: latest.customTitle });
        }
      });
      vscode.window.showErrorMessage('重命名失败：' + (error && error.message ? error.message : error));
      return;
    }
  }
  ctx.store.refreshIfChanged();
  const updated = ctx.store.getProblem(id);
  if (updated) ctx.refreshWorkdirCaches(ctx.store.findWorkDir(id) || newDir, updated);
  ctx.refreshTree();
  ctx.syncActive();
  ctx.pushState();
  vscode.window.setStatusBarMessage(`$(edit) 已重命名为「${newTitle}」`, 3000);
  ctx.log(`重命名题目：${problem.title} → ${newTitle}${needsMove ? `（${path.basename(oldDir)} → ${path.basename(newDir)}）` : ''}`);
}

module.exports = {
  prepareProblem,
  openUntitled,
  openProblem,
  existingSourceLanguage,
  openProblemQuickPick,
  randomProblem,
  deleteProblem,
  renameProblem,
};
