'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const config = require('../config');
const workspaceCore = require('../core/workspace');
const { checkedLibraryPath } = require('../infrastructure/storage/files');

/** 把路径移动到新位置：优先用 WorkspaceEdit（VS Code 会同步更新已打开的编辑器标签），失败回退到 fs.renameSync。 */
async function movePathOnDisk(ctx, oldPath, newPath) {
  if (!oldPath || !newPath || path.resolve(oldPath) === path.resolve(newPath)) return;
  checkedLibraryPath(ctx.store.root, oldPath);
  checkedLibraryPath(ctx.store.root, newPath);
  if (fs.existsSync(newPath)) throw new Error('目标路径已存在：' + newPath);
  fs.mkdirSync(path.dirname(newPath), { recursive: true });
  try {
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(vscode.Uri.file(oldPath), vscode.Uri.file(newPath));
    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) throw new Error('applyEdit 返回 false');
  } catch (error) {
    if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) fs.renameSync(oldPath, newPath);
    else throw error;
  }
}

/** 工作目录移走后，向上清理 .att/work 内变空的旧父目录（只删空目录，不碰任何文件与 workRoot 本身）。 */
function cleanupEmptyParents(ctx, oldPath, newPath) {
  if (!oldPath || !newPath) return;
  const workRoot = path.resolve(ctx.store.workRoot);
  const newParent = path.resolve(path.dirname(newPath));
  let dir = path.resolve(path.dirname(oldPath));
  while (dir !== workRoot && dir.startsWith(workRoot + path.sep) && dir !== newParent) {
    try {
      if (fs.readdirSync(dir).length > 0) break;
      fs.rmdirSync(dir);
    } catch {
      break;
    }
    dir = path.dirname(dir);
  }
}

function workdirOptions(ctx) {
  return { writeCphCache: config.cphSettings().writeCphCache, onWarning: (message) => ctx.log(message) };
}

// 移动后仅按新路径重建 ATT 快照；旧 .prob 与用户文件保留在原目录中。
function refreshWorkdirCaches(ctx, workDir, problem) {
  if (!workDir || !fs.existsSync(workDir)) return;
  ctx.store.transaction(() => {
    const current = ctx.store.getProblem(problem.id);
    if (current) workspaceCore.updateWorkdir(checkedLibraryPath(ctx.storageRoot, workDir), current, ctx.workdirOptions());
  });
}

module.exports = {
  movePathOnDisk,
  cleanupEmptyParents,
  workdirOptions,
  refreshWorkdirCaches,
};
