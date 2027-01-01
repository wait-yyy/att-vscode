'use strict';

const { descendantIds } = require('../core/folders');
const vscode = require('vscode');
const path = require('node:path');
const problemOrigin = require('../core/problem-origin');

/** 某个父文件夹下（或某个网站来源 / 顶层下）、使用指定名称时对应的磁盘目录（不保证存在）。 */
function folderDiskDirFor(ctx, parentId, name, scope = '') {
  const parent = String(parentId || '').trim();
  const parts = parent ? ctx.store.folderSegments(parent) : scope ? [problemOrigin.siteScopeDirName(scope)] : [];
  return path.join(ctx.store.workRoot, ...parts, problemOrigin.safeDirName(name, 'folder'));
}

function folderAndDescendantIds(ctx, folderId) {
  return [...descendantIds(ctx.store.folders(), folderId)];
}

/** 文件夹重命名 / 移动后，刷新归属其中题目的 .cph 缓存（路径变了）。 */
function refreshFolderWorkdirCaches(ctx, folderIds) {
  const ids = new Set(Array.isArray(folderIds) ? folderIds : [folderIds]);
  if (!ids.size) return;
  const index = ctx.store.indexWorkDirs();
  for (const problem of ctx.store.problems()) {
    if (!problem.folderId) continue;
    if (!ctx.store.folderChain(problem.folderId).some((folder) => ids.has(folder.id))) continue;
    const saved = ctx.store.getProblem(problem.id);
    if (!saved) continue;
    const workDir = ctx.store.findWorkDir(saved.id, { index, problem: saved }) || ctx.store.workDirFor(saved);
    ctx.refreshWorkdirCaches(workDir, saved);
  }
}

/**
 * 新建文件夹。
 * arg 为文件夹节点 / folderId 字符串时在其下建子文件夹；
 * arg 为网站来源节点（如「牛客」）时在该来源下建专属文件夹；
 * 不传（或 options.topLevel）则在最外层建顶层文件夹。
 * 新建不会改变当前的分类方式（默认仍按网站来源分类）。
 */
async function createFolderInteractive(ctx, arg, options = {}) {
  let parentId = '';
  let scope = '';
  let siteLabel = '';
  if (!options.topLevel) {
    if (typeof arg === 'string') parentId = arg;
    else if (arg && typeof arg === 'object') {
      if (arg.folderId) parentId = arg.folderId;
      else if (arg.mode === 'origin' && arg.site && !arg.contestKey) {
        scope = String(arg.site);
        siteLabel = arg.group || problemOrigin.siteLabelOf(scope);
      }
    }
  }
  const parent = parentId ? ctx.store.getFolder(parentId) : null;
  if (parentId && !parent) {
    vscode.window.showWarningMessage('父文件夹不存在（可能已被删除）');
    return null;
  }
  if (parent) scope = String(parent.scope || '');
  const scopeLabel = scope ? siteLabel || problemOrigin.siteLabelOf(scope) : '';
  const title = parent ? `新建子文件夹 · ${ctx.store.folderLabel(parent.id)}` : scope ? `新建文件夹 · ${scopeLabel}` : '新建文件夹';
  const prompt = parent
    ? '子文件夹名称（同步在 .att/work 下创建同名目录，可随时重命名）'
    : scope
      ? `文件夹名称（显示在「${scopeLabel}」下来存题目，同步在 .att/work/${problemOrigin.siteScopeDirName(scope)}/ 下创建目录）`
      : '文件夹名称（显示在题库最外层，同步在 .att/work 下创建同名目录，可随时重命名）';
  const name = await vscode.window.showInputBox({
    title,
    prompt,
    placeHolder: scope ? '例如：面试高频 / 补题' : '例如：DP 专项 / 图论 / 补题',
    validateInput: (value) => {
      const base = ctx.store.validateFolderName(value, { parentId, scope });
      if (base) return base;
      const diskDir = ctx.folderDiskDirFor(parentId, value, scope);
      if (ctx.disk.occupied(diskDir)) return '.att/work 下已存在同名非空文件夹';
      return '';
    },
    ignoreFocusOut: true,
  });
  if (name === undefined) return null;
  const clean = name.trim();
  const error = ctx.store.validateFolderName(clean, { parentId, scope });
  if (error) {
    vscode.window.showWarningMessage(error);
    return null;
  }
  const diskDir = ctx.folderDiskDirFor(parentId, clean, scope);
  if (ctx.disk.occupied(diskDir)) {
    vscode.window.showErrorMessage(`.att/work 下已存在非空文件夹「${path.relative(ctx.store.workRoot, diskDir)}」，请换一个名称。`);
    return null;
  }
  let created;
  try {
    created = ctx.store.createFolder(clean, parentId, scope);
  } catch (err) {
    vscode.window.showErrorMessage(err.message || String(err));
    return null;
  }
  const dir = ctx.store.folderDiskDir(created.id);
  if (dir) {
    try {
      ctx.disk.create(dir);
    } catch (err) {
      ctx.log(`创建文件夹目录失败（${dir}）：${err && err.message ? err.message : err}`);
    }
  }
  ctx.refreshTree();
  ctx.pushState();
  vscode.window.setStatusBarMessage(`$(new-folder) 已新建文件夹「${ctx.store.folderLabel(created.id)}」`, 3000);
  ctx.log(`新建文件夹：${ctx.store.folderLabel(created.id)}（${dir || ''}）`);
  return created;
}

/** 重命名自定义文件夹（任意层级）：同步改名 .att/work 下的目录与其中题目的工作路径。 */
async function renameFolder(ctx, arg) {
  const folderId = typeof arg === 'string' ? arg : arg && arg.folderId;
  const folder = folderId ? ctx.store.getFolder(folderId) : null;
  if (!folder) {
    vscode.window.showWarningMessage('没有找到该文件夹（可能已被删除）');
    return;
  }
  const oldLabel = ctx.store.folderLabel(folder.id);
  const oldDir = ctx.store.folderDiskDir(folder.id);
  const name = await vscode.window.showInputBox({
    title: `重命名文件夹 · ${oldLabel}`,
    prompt: '新的文件夹名称（同步重命名 .att/work 下的目录与其中题目的工作目录）',
    value: folder.name,
    validateInput: (value) => {
      const base = ctx.store.validateFolderName(value, { parentId: folder.parentId, excludeId: folder.id, scope: folder.scope });
      if (base) return base;
      if (String(value || '').trim() === folder.name) return '';
      const diskDir = ctx.folderDiskDirFor(folder.parentId, value, folder.scope);
      if (diskDir && path.resolve(diskDir) !== path.resolve(oldDir) && ctx.disk.occupied(diskDir)) {
        return '.att/work 下已存在同名非空文件夹';
      }
      return '';
    },
    ignoreFocusOut: true,
  });
  if (name === undefined) return;
  const clean = name.trim();
  const error = ctx.store.validateFolderName(clean, { parentId: folder.parentId, excludeId: folder.id, scope: folder.scope });
  if (error) {
    vscode.window.showWarningMessage(error);
    return;
  }
  if (clean === folder.name) return;

  const newDir = ctx.folderDiskDirFor(folder.parentId, clean, folder.scope);
  const diskChanged = path.resolve(oldDir) !== path.resolve(newDir);
  if (ctx._disposed) return;
  try {
    if (diskChanged && ctx.disk.exists(newDir)) {
      if (ctx.disk.occupied(newDir)) throw new Error('目标目录非空，无法重命名。');
      ctx.disk.prune(newDir);
    }
    await ctx.changeFolder(folder, oldDir, newDir, { name: clean });
  } catch (err) {
    vscode.window.showErrorMessage('重命名文件夹失败：' + err.message);
    return;
  }
  ctx.refreshFolderWorkdirCaches(ctx.folderAndDescendantIds(folder.id));
  ctx.refreshTree();
  ctx.syncActive();
  ctx.pushState();
  vscode.window.setStatusBarMessage(`$(edit) 已重命名文件夹为「${ctx.store.folderLabel(folder.id)}」`, 3000);
  ctx.log(`重命名文件夹：${oldLabel} → ${ctx.store.folderLabel(folder.id)}（${oldDir} → ${newDir}）`);
}

/** 删除自定义文件夹（及子文件夹）：题目回到未归档；磁盘上的代码保留，仅清理空目录。 */
async function deleteFolder(ctx, arg) {
  const folderId = typeof arg === 'string' ? arg : arg && arg.folderId;
  const folder = folderId ? ctx.store.getFolder(folderId) : null;
  if (!folder) {
    vscode.window.showWarningMessage('没有找到该文件夹（可能已被删除）');
    return;
  }
  const label = ctx.store.folderLabel(folder.id);
  const plan = ctx.deletionPlan(folder.id);
  const { dir: diskDir, count: problemCount } = plan;
  const pick = await vscode.window.showWarningMessage(
    `删除文件夹「${label}」？`,
    {
      modal: true,
      detail: `将移除该文件夹及其中 ${plan.children} 个子文件夹的整理结构${problemCount ? `，${problemCount} 道题回到「未归档」` : ''}；.att/work 下的代码文件不会删除${diskDir ? '（空目录会一并清理）' : ''}。`,
    },
    '删除',
  );
  if (pick !== '删除' || ctx._disposed) return;
  let result;
  try {
    result = ctx.confirmDeletion(plan);
  } catch (error) {
    vscode.window.showWarningMessage(error.message);
    return;
  }
  if (!result) return;
  try { if (diskDir) ctx.disk.prune(diskDir); }
  catch (error) { ctx.log('已移除文件夹，空目录未清理：' + error.message); }
  ctx.refreshTree();
  ctx.pushState();
  vscode.window.setStatusBarMessage(`$(trash) 已删除文件夹「${label}」${result.cleared ? `（${result.cleared} 道题回到未归档）` : ''}`, 3000);
  ctx.log(`删除文件夹：${label}（子文件夹 ${result.removed.length - 1} 个，题目回到未归档 ${result.cleared} 道）`);
}

/** 在文件管理器中打开某个自定义文件夹对应的 .att/work 目录（不存在时创建）。 */
async function openFolderDisk(ctx, arg) {
  const folderId = typeof arg === 'string' ? arg : arg && arg.folderId;
  const folder = folderId ? ctx.store.getFolder(folderId) : null;
  if (!folder) {
    vscode.window.showInformationMessage('没有找到该文件夹（可能已被删除）');
    return;
  }
  const dir = ctx.store.folderDiskDir(folder.id);
  if (!dir) return;
  ctx.disk.create(dir);
  await vscode.env.openExternal(vscode.Uri.file(dir));
}

module.exports = {
  folderDiskDirFor,
  folderAndDescendantIds,
  refreshFolderWorkdirCaches,
  createFolderInteractive,
  renameFolder,
  deleteFolder,
  openFolderDisk,
};
