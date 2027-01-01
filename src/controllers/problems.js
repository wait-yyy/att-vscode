'use strict';

const vscode = require('vscode');
const path = require('node:path');
const config = require('../config');
const statement = require('../core/statement');
const { ProblemQueryError } = require('../core/problem-search');
const { randomId } = require('../application/problem-search');
const { detectOjByUrl } = require('../core/oj');
const { siteIcons, siteByLabel } = require('../ui/site-icons');

/** 为题目准备工作目录（.att/work/...），按当前语言模板生成源文件与题面；不打开编辑器。 */
function prepareProblem(ctx, id, index, opened) {
  return ctx.prepareWorkdir(id, index, (workDir, problem) => {
    const existing = ctx.existingSourceLanguage(workDir);
    const language = existing || config.templateLanguage();
    const options = { ...ctx.workdirOptions(), language, problem };
    if (!existing) options.templateText = ctx.readTemplateText(language, options);
    return options;
  }, opened);
}

async function openUntitled(ctx, code, language) {
  const doc = await vscode.workspace.openTextDocument({ language: language || 'cpp', content: String(code || '') });
  await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
}

async function openProblem(ctx, id) {
  const scaffold = ctx.prepareProblem(id, undefined, true);
  if (!scaffold) {
    vscode.window.showWarningMessage(`没有找到题目 #${id}（可能已从「我的题目」移除）`);
    return;
  }
  await ctx.showSourceAndPanel(scaffold.sourcePath, { tab: 'statement', cursor: scaffold.cursor });
  ctx.syncActive();
  ctx.refreshTree();
}

function existingSourceLanguage(ctx, workDir) {
  return ctx.existingLanguage(workDir);
}

function search(ctx, query) {
  try {
    const result = ctx.searchProblems(query);
    if (result.unknownTests) {
      vscode.window.showWarningMessage(`有 ${result.unknownTests} 题无法核对工作目录或测试，已从测试条件的结果中排除。`);
    }
    if (result.total && !result.count) {
      vscode.window.showInformationMessage('没有符合检索条件的题目。');
      return;
    }
    return result;
  } catch (error) {
    if (!(error instanceof ProblemQueryError)) throw error;
    vscode.window.showWarningMessage(error.message);
  }
}

async function openProblemQuickPick(ctx, query) {
  const result = search(ctx, query);
  if (!result) return;
  if (!result.total) {
    const pick = await vscode.window.showInformationMessage('还没有题目。可以爬取一道题、导入 JSON，或在浏览器用 Competitive Companion 发送题目。', '爬取题目', '导入 JSON', 'Companion 状态');
    if (pick === '爬取题目') vscode.commands.executeCommand('att.crawl');
    else if (pick === '导入 JSON') vscode.commands.executeCommand('att.importProblems');
    else if (pick === 'Companion 状态') vscode.commands.executeCommand('att.companion');
    return;
  }
  const icons = siteIcons(ctx.resourceRoot);
  const items = result.items
    .sort((a, b) => a.group.localeCompare(b.group) || b.problem.id - a.problem.id)
    .map(({ problem, group, solved, token, listNames, testCount }) => {
      const site = siteByLabel.get(group) || detectOjByUrl(problem.source_url);
      const status = solved ? '$(pass-filled) 已通过 · ' : '';
      return {
        iconPath: icons.get(site) || new vscode.ThemeIcon('file-code'),
        label: problem.title,
        description: `${status}${problem.category ? problem.category + ' · ' : ''}${group} · ${statement.difficultyLabel(problem.difficulty)} · ${testCount ?? problem.tests.length} ${testCount == null ? '原题样例' : '用例'}`,
        detail: [`#${problem.id}`, token, ...listNames, ...problem.tags, problem.source_url].filter(Boolean).join(' · '),
        id: problem.id,
      };
    });
  const pick = await vscode.window.showQuickPick(items, {
    title: `ATT · 打开题目（${result.count} 题）`,
    placeHolder: '输入关键词过滤，回车打开（会在 .att/work 下准备源文件与题面面板）',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!pick || ctx._disposed) return;
  const original = result.items.find(item => item.problem.id === pick.id)?.problem;
  const current = ctx.store.getProblem(pick.id);
  if (!current || !original || current.source_url !== original.source_url ||
      (query && !ctx.searchProblems(query).ids.includes(pick.id))) {
    vscode.window.showWarningMessage('题目或检索结果已变化，请重新选择。');
    return;
  }
  await ctx.openProblem(pick.id);
}

async function randomProblem(ctx, query) {
  const result = search(ctx, query);
  if (!result) return;
  if (!result.total) {
    const pick = await vscode.window.showInformationMessage('「我的题目」还是空的：先爬取 / Companion / 导入一道题吧。', '爬取题目', '导入 JSON');
    if (pick === '爬取题目') vscode.commands.executeCommand('att.crawl');
    else if (pick === '导入 JSON') vscode.commands.executeCommand('att.importProblems');
    return;
  }
  await ctx.openProblem(randomId(result));
}

async function deleteProblem(ctx, arg) {
  const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
  const problem = ctx.store.getProblem(id);
  if (!problem) return;
  const pick = await vscode.window.showWarningMessage(`从「我的题目」中移除「${problem.title}」？`, { modal: true, detail: '只移除题目记录（problems.json）；.att/work 下的代码目录会保留。' }, '移除');
  if (pick !== '移除' || ctx._disposed) return;
  try {
    ctx.removeProblem(problem);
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

  if (ctx._disposed) return;
  let change;
  try {
    change = await ctx.renameRecord(problem, newTitle);
  } catch (error) {
    if (!ctx._disposed) vscode.window.showErrorMessage('重命名失败：' + error.message);
    return;
  }
  const { from: oldDir, to: newDir, updated } = change;
  const needsMove = oldDir && oldDir !== newDir;
  if (needsMove) ctx.cleanupEmptyParents(oldDir, newDir);
  if (oldDir) ctx.refreshWorkdirCaches(newDir, updated);
  if (ctx._disposed) return;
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
