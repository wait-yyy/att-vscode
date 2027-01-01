'use strict';

const vscode = require('vscode');
const config = require('../config');

function movePathOnDisk(ctx, oldPath, newPath) {
  return ctx.disk.move(oldPath, newPath, (from, to) => {
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(vscode.Uri.file(from), vscode.Uri.file(to));
    return vscode.workspace.applyEdit(edit);
  });
}

function cleanupEmptyParents(ctx, oldPath, newPath) {
  try { ctx.disk.cleanup(oldPath, newPath); }
  catch (error) { ctx.log('旧目录未清理：' + error.message); }
}

function workdirOptions(ctx) {
  return { writeCphCache: config.cphSettings().writeCphCache, onWarning: (message) => ctx.log(message) };
}

// 移动后仅按新路径重建 ATT 快照；旧 .prob 与用户文件保留在原目录中。
function refreshWorkdirCaches(ctx, workDir, problem) {
  if (!workDir || !ctx.disk.exists(workDir)) return;
  return ctx.refreshSnapshot(workDir, problem, ctx.workdirOptions());
}

module.exports = {
  movePathOnDisk,
  cleanupEmptyParents,
  workdirOptions,
  refreshWorkdirCaches,
};
