'use strict';

const vscode = require('vscode');

class LibraryController {
  constructor(ctx) {
    this.ctx = ctx;
    this.closed = false;
    this.offered = new Set();
  }

  start() {
    const { store, storageRoot } = this.ctx;
    try {
      store.ensureRoot();
      this.watcher = this.ctx.watch(
        () => this.refresh(),
        error => this.ctx.log('全局题库监听异常，切回窗口时会重试读取：' + error.message),
      );
    } catch (error) {
      vscode.window.showErrorMessage(`无法监听 ATT 目录 ${storageRoot}：${error.message}。请检查 att.storage.path 和目录权限。`);
    }
    this.focus = vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) this.refresh(true);
    });
    this.offerMigration();
  }

  refresh(focused = false) {
    if (this.closed) return;
    const changed = this.ctx.store.refreshIfChanged();
    if (changed) {
      this.ctx.refreshTree();
      this.ctx.updateStatusBar();
      this.ctx.pushState();
    }
    if (focused || changed) this.ctx.refreshActiveFile();
  }

  dispose() {
    this.closed = true;
    this.watcher?.close();
    this.focus?.dispose();
  }

  // 仅提示当前打开的可信目录和旧版空窗口库，不扫描用户磁盘。
  offerMigration() {
    if (this.closed || !vscode.workspace.isTrusted) return;
    const folders = (vscode.workspace.workspaceFolders || []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath);
    const sources = this.ctx.migrationCandidates(folders, this.offered);
    if (!sources.length) return;
    vscode.window.showInformationMessage(
      `发现 ${sources.length} 个旧 ATT 题库。复制到全局目录后，任意文件夹都能打开这些题目，原文件保留。`,
      '复制并合并', '稍后',
    ).then((pick) => {
      if (!this.closed && pick === '复制并合并') return this.import(sources);
    }).catch((error) => this.ctx.log('迁移失败：' + error.message));
  }

  async choose() {
    if (this.closed) return;
    const selected = await vscode.window.showOpenDialog({
      title: '选择旧项目或题库目录（支持多选，原文件保留）',
      openLabel: '复制并合并到全局题库',
      canSelectFiles: false, canSelectFolders: true, canSelectMany: true,
    });
    if (!this.closed && selected?.length) await this.import(selected.map((uri) => uri.fsPath));
  }

  async import(sources) {
    if (this.closed) return;
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: '正在复制旧题库…' },
      progress => this.ctx.importLibraries(sources, () => !this.closed, source => progress.report({ message: source })),
    );
    if (this.closed) return;
    const { errors, added, merged, repeated } = result;
    this.ctx.store.invalidate();
    this.ctx.refreshTree();
    this.ctx.refreshActiveFile();
    this.ctx.pushState();
    const summary = `全局题库新增 ${added} 题，合并 ${merged} 题，跳过 ${repeated} 个已迁移目录。原文件保留，副本见 migrations/。`;
    if (errors.length) vscode.window.showWarningMessage(summary + ' 迁移失败：' + errors.join('；'));
    else vscode.window.showInformationMessage(summary);
  }
}

module.exports = { LibraryController };
