'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');

/** 把题目移动到某个自定义文件夹（folderId 为空 = 移出到未归档），同步移动 .att/work 下的工作目录。 */
async function moveProblemsToFolder(ctx, ids, folderId) {
  const targetId = folderId && ctx.store.getFolder(folderId) ? folderId : '';
  const targetLabel = targetId ? ctx.store.folderLabel(targetId) : '未归档';
  if (folderId && !targetId) throw new Error('目标文件夹已变动，请刷新后重试');
  const uniqueIds = [...new Set((Array.isArray(ids) ? ids : [ids]).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (!uniqueIds.length) return;
  const index = ctx.store.indexWorkDirs();
  const moved = [];
  const skipped = [];
  for (const id of uniqueIds) {
    const problem = ctx.store.getProblem(id);
    if (!problem) continue;
    if ((problem.folderId || '') === targetId) continue;
    const oldDir = ctx.store.findWorkDir(problem.id, { index, problem });
    const candidate = { ...problem, folderId: targetId };
    const newDir = ctx.store.workDirFor(candidate);
    const needsMove = !!oldDir && path.resolve(oldDir) !== path.resolve(newDir);
    if (needsMove && fs.existsSync(newDir)) {
      skipped.push(problem.title);
      continue;
    }
    if (needsMove) {
      try {
        await ctx.movePathOnDisk(oldDir, newDir);
      } catch (error) {
        skipped.push(problem.title);
        ctx.log(`移动工作目录失败（${problem.title}）：${error && error.message ? error.message : error}`);
        continue;
      }
    }
    let updated;
    try {
      updated = ctx.store.updateProblem(id, (latest) => {
        if (latest.source_url !== problem.source_url || latest.folderId !== problem.folderId || (targetId && !ctx.store.getFolder(targetId)) ||
            ctx.store.workDirFor({ ...latest, folderId: targetId }) !== newDir) {
          throw new Error('题目或目标文件夹已变动');
        }
        return { folderId: targetId };
      });
    } catch (error) {
      if (needsMove) {
        try { await ctx.movePathOnDisk(newDir, oldDir); }
        catch (restore) { ctx.log('移动回滚失败，请检查 ' + newDir + '：' + restore.message); }
      }
      skipped.push(problem.title);
      ctx.log('移动题目失败：' + error.message);
      continue;
    }
    if (needsMove) ctx.cleanupEmptyParents(oldDir, newDir);
    const workDir = newDir;
    if (needsMove) ctx.refreshWorkdirCaches(workDir, updated);
    moved.push(problem.title);
  }
  ctx.refreshTree();
  ctx.syncActive();
  ctx.pushState();
  if (moved.length) {
    vscode.window.setStatusBarMessage(`$(folder) 已把 ${moved.length} 道题移动到「${targetLabel}」`, 3000);
    ctx.log(`题目移动到「${targetLabel}」：${moved.length} 道${skipped.length ? `，跳过 ${skipped.length} 道` : ''}`);
  }
  if (skipped.length) {
    vscode.window.showWarningMessage(
      `有 ${skipped.length} 道题未能移动（目标文件夹里已有同名工作目录或移动失败）：${skipped.slice(0, 3).join('、')}${skipped.length > 3 ? ' 等' : ''}`,
    );
  }
}

/** 右键题目「移动到文件夹…」：选择目标文件夹（可现场新建，或移出到未归档），支持多选批量移动。 */
async function moveProblemToFolderInteractive(ctx, arg) {
  const ids = ctx.selectedProblemIds(arg);
  if (!ids.length) {
    vscode.window.showWarningMessage('请先在左侧「题库」中右键一道题目（可多选），再选择「移动到文件夹…」。');
    return;
  }
  const folders = ctx.store.folders();
  const items = [{ label: '$(new-folder) 新建文件夹并移入…', description: '输入新文件夹名称后把题目放进去', action: 'new' }];
  const walk = (parentId, depth) => {
    for (const folder of folders.filter((item) => (item.parentId || '') === parentId)) {
      items.push({
        label: `${'  '.repeat(depth)}$(folder) ${folder.name}`,
        description: ctx.store.folderLabel(folder.id),
        action: 'move',
        folderId: folder.id,
      });
      walk(folder.id, depth + 1);
    }
  };
  walk('', 0);
  items.push({ label: '$(archive) 未归档', description: '移出文件夹（工作目录回到题单文件夹或 .att/work 根目录）', action: 'move', folderId: '' });
  const pick = await vscode.window.showQuickPick(items, {
    title: `移动到文件夹 · ${ids.length > 1 ? `${ids.length} 道题` : '题目 #' + ids[0]}`,
    placeHolder: '选择目标文件夹（Esc 取消）',
  });
  if (!pick) return;
  if (pick.action === 'new') {
    const created = await ctx.createFolderInteractive('');
    if (!created) return;
    await ctx.moveProblemsToFolder(ids, created.id);
    return;
  }
  await ctx.moveProblemsToFolder(ids, pick.folderId || '');
}

/** 移动文件夹到另一个文件夹下（拖拽调整层级；targetParentId 为空 = 移到顶层）。 */
async function moveFoldersTo(ctx, folderIds, targetParentId) {
  const ids = [...new Set((Array.isArray(folderIds) ? folderIds : [folderIds]).map(String).filter(Boolean))];
  if (!ids.length) return;
  const targetId = targetParentId && ctx.store.getFolder(targetParentId) ? targetParentId : '';
  const movedIds = [];
  const failed = [];
  for (const id of ids) {
    const folder = ctx.store.getFolder(id);
    if (!folder) continue;
    if (folder.id === targetId || (folder.parentId || '') === targetId) continue;
    if (targetId && ctx.store.folderChain(targetId).some((item) => item.id === folder.id)) {
      failed.push(`${folder.name}（不能移动到它自己或子文件夹里）`);
      continue;
    }
    const oldDir = ctx.store.folderDiskDir(folder.id);
    const newDir = ctx.folderDiskDirFor(targetId, folder.name);
    if (fs.existsSync(newDir) && path.resolve(newDir) !== path.resolve(oldDir)) {
      failed.push(`${folder.name}（.att/work 下已存在同名文件夹）`);
      continue;
    }
    try {
      ctx.store.setFolderParent(folder.id, targetId);
    } catch (err) {
      failed.push(`${folder.name}（${err && err.message ? err.message : err}）`);
      continue;
    }
    if (oldDir && fs.existsSync(oldDir) && path.resolve(oldDir) !== path.resolve(newDir)) {
      try {
        await ctx.movePathOnDisk(oldDir, newDir);
        ctx.cleanupEmptyParents(oldDir, newDir);
      } catch (err) {
        try {
          ctx.store.setFolderParent(folder.id, folder.parentId || '');
        } catch (restore) {
          ctx.log('移动文件夹回滚失败：' + restore.message);
        }
        failed.push(`${folder.name}（移动目录失败）`);
        continue;
      }
    }
    movedIds.push(folder.id);
  }
  if (movedIds.length) ctx.refreshFolderWorkdirCaches(movedIds);
  ctx.refreshTree();
  ctx.syncActive();
  ctx.pushState();
  if (movedIds.length) {
    vscode.window.setStatusBarMessage(`$(folder) 已移动 ${movedIds.length} 个文件夹`, 3000);
    ctx.log(`拖拽移动文件夹：${movedIds.map((id) => ctx.store.folderLabel(id)).join('、')} → ${targetId ? ctx.store.folderLabel(targetId) : '顶层'}`);
  }
  if (failed.length) {
    vscode.window.showWarningMessage(`有 ${failed.length} 个文件夹未能移动：${failed.slice(0, 3).join('；')}${failed.length > 3 ? ' 等' : ''}`);
  }
}

module.exports = {
  moveProblemsToFolder,
  moveProblemToFolderInteractive,
  moveFoldersTo,
};
