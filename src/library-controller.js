'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { legacyRoot, migrationReport, migrateLibrary, samePath } = require('./core/library');

class LibraryController {
  constructor(ctx) {
    this.ctx = {
      storageRoot: ctx.storageRoot,
      globalStorage: ctx.ext.globalStorageUri,
      store: {
        ensureRoot: () => ctx.store.ensureRoot(),
        refreshIfChanged: () => ctx.store.refreshIfChanged(),
        invalidate: () => ctx.store.invalidate(),
      },
      refreshTree: () => ctx.refreshTree(),
      updateStatusBar: () => ctx.updateStatusBar(),
      pushState: () => ctx.pushState(),
      refreshActiveFile: () => ctx.refreshActiveFile(),
      workdirOptions: () => ctx.workdirOptions(),
      log: message => ctx.log(message),
    };
    this.offered = new Set();
  }

  start() {
    const { store, storageRoot } = this.ctx;
    try {
      store.ensureRoot();
      this.watcher = fs.watch(storageRoot, { persistent: false }, (event, file) => {
        if (file && !/^(problems|progress|folders|lists)\.json$/i.test(file)) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.refresh(), 150);
      });
      this.watcher.on('error', (error) => this.ctx.log('全局题库监听异常，切回窗口时会重试读取：' + error.message));
    } catch (error) {
      vscode.window.showErrorMessage(`无法监听 ATT 目录 ${storageRoot}：${error.message}。请检查 att.storage.path 和目录权限。`);
    }
    this.focus = vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) this.refresh(true);
    });
    this.offerMigration();
  }

  refresh(focused = false) {
    const changed = this.ctx.store.refreshIfChanged();
    if (changed) {
      this.ctx.refreshTree();
      this.ctx.updateStatusBar();
      this.ctx.pushState();
    }
    if (focused || changed) this.ctx.refreshActiveFile();
  }

  dispose() {
    clearTimeout(this.timer);
    this.watcher?.close();
    this.focus?.dispose();
  }

  // 仅提示当前打开的可信目录和旧版空窗口库，不扫描用户磁盘。
  offerMigration() {
    if (!vscode.workspace.isTrusted) return;
    const candidates = [
      path.join(this.ctx.globalStorage.fsPath, 'library'),
      ...(vscode.workspace.workspaceFolders || []).filter((f) => f.uri.scheme === 'file').map((f) => path.join(f.uri.fsPath, '.att')),
    ];
    const sources = candidates.filter((dir) => {
      if (this.offered.has(dir) || samePath(dir, this.ctx.storageRoot) || !fs.existsSync(path.join(dir, 'problems.json'))) return false;
      this.offered.add(dir);
      return !fs.existsSync(migrationReport(this.ctx.storageRoot, fs.realpathSync(dir)));
    });
    if (!sources.length) return;
    vscode.window.showInformationMessage(
      `发现 ${sources.length} 个旧 ATT 题库。复制到全局目录后，任意文件夹都能打开这些题目，原文件保留。`,
      '复制并合并', '稍后',
    ).then((pick) => {
      if (pick === '复制并合并') return this.import(sources);
    }).catch((error) => this.ctx.log('迁移失败：' + error.message));
  }

  async choose() {
    const selected = await vscode.window.showOpenDialog({
      title: '选择旧项目或题库目录（支持多选，原文件保留）',
      openLabel: '复制并合并到全局题库',
      canSelectFiles: false, canSelectFolders: true, canSelectMany: true,
    });
    if (selected?.length) await this.import(selected.map((uri) => uri.fsPath));
  }

  async import(sources) {
    const errors = [];
    let added = 0, merged = 0, repeated = 0;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '正在复制旧题库…' }, async (progress) => {
      for (const source of sources) {
        progress.report({ message: source });
        try {
          const folder = legacyRoot(source);
          if (!folder) throw new Error('未找到 problems.json');
          const result = migrateLibrary(this.ctx.storageRoot, folder, this.ctx.workdirOptions());
          if (result.repeated) repeated++;
          else {
            added += result.added;
            merged += result.merged;
          }
          this.ctx.log(`[迁移] ${source} · ${result.repeated ? '已导入，跳过' : '完成'} · ${migrationReport(this.ctx.storageRoot, result.source)}`);
        } catch (error) {
          errors.push(`${source}：${error.message}`);
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
    });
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
