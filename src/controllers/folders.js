'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const problemOrigin = require('../core/problem-origin');

function dirHasEntries(dir) {
  try {
    return fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

/** 自底向上删除空目录（含空子目录）；只要目录里有任何文件就保留，不碰用户代码。 */
function removeEmptyDirTree(dir) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) removeEmptyDirTree(path.join(dir, entry.name));
  }
  try {
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {
    /* 忽略：目录可能已不存在或无权限 */
  }
}

/** 某个父文件夹下（或某个网站来源 / 顶层下）、使用指定名称时对应的磁盘目录（不保证存在）。 */
function folderDiskDirFor(ctx, parentId, name, scope = '') {
  const parent = String(parentId || '').trim();
  const parts = parent ? ctx.store.folderSegments(parent) : scope ? [problemOrigin.siteScopeDirName(scope)] : [];
  return path.join(ctx.store.workRoot, ...parts, problemOrigin.safeDirName(name, 'folder'));
}

function folderAndDescendantIds(ctx, folderId) {
  const ids = new Set([folderId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of ctx.store.folders()) {
      if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return [...ids];
}

/** 文件夹重命名 / 移动后，刷新归属其中题目的 .cph 缓存（路径变了）。 */
function refreshFolderWorkdirCaches(ctx, folderIds) {
  const ids = new Set(Array.isArray(folderIds) ? folderIds : [folderIds]);
  if (!ids.size) return;
  for (const problem of ctx.store.problems()) {
    if (!problem.folderId) continue;
    if (!ctx.store.folderChain(problem.folderId).some((folder) => ids.has(folder.id))) continue;
    const saved = ctx.store.getProblem(problem.id);
    if (!saved) continue;
    const workDir = ctx.store.findWorkDir(saved.id) || ctx.store.workDirFor(saved);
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
      if (fs.existsSync(diskDir) && dirHasEntries(diskDir)) return '.att/work 下已存在同名非空文件夹';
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
  if (fs.existsSync(diskDir) && dirHasEntries(diskDir)) {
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
      fs.mkdirSync(dir, { recursive: true });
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
      if (diskDir && path.resolve(diskDir) !== path.resolve(oldDir) && fs.existsSync(diskDir) && dirHasEntries(diskDir)) {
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
  if (diskChanged && fs.existsSync(newDir)) {
    if (dirHasEntries(newDir)) {
      vscode.window.showErrorMessage(`.att/work 下已存在非空文件夹，无法重命名：${path.relative(ctx.store.workRoot, newDir)}`);
      return;
    }
    try {
      fs.rmdirSync(newDir);
    } catch {
      /* 忽略 */
    }
  }
  try {
    ctx.store.renameFolder(folder.id, clean);
  } catch (err) {
    vscode.window.showErrorMessage(err.message || String(err));
    return;
  }
  if (diskChanged && fs.existsSync(oldDir)) {
    try {
      await ctx.movePathOnDisk(oldDir, newDir);
    } catch (err) {
      try {
        ctx.store.renameFolder(folder.id, folder.name);
      } catch {
        /* 忽略回滚失败 */
      }
      vscode.window.showErrorMessage('重命名文件夹目录失败：' + (err && err.message ? err.message : err));
      return;
    }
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
  const allIds = ctx.folderAndDescendantIds(folder.id);
  const problemCount = ctx.store.problems().filter((problem) => problem.folderId && allIds.includes(problem.folderId)).length;
  const diskDir = ctx.store.folderDiskDir(folder.id);
  const pick = await vscode.window.showWarningMessage(
    `删除文件夹「${label}」？`,
    {
      modal: true,
      detail: `将移除该文件夹及其中 ${allIds.length - 1} 个子文件夹的整理结构${problemCount ? `，${problemCount} 道题回到「未归档」` : ''}；.att/work 下的代码文件不会删除${diskDir ? '（空目录会一并清理）' : ''}。`,
    },
    '删除',
  );
  if (pick !== '删除') return;
  const result = ctx.store.removeFolder(folder.id);
  if (!result) return;
  if (diskDir) removeEmptyDirTree(diskDir);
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
  fs.mkdirSync(dir, { recursive: true });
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
