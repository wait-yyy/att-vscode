'use strict';

const vscode = require('vscode');
const config = require('../config');
const { samePath } = require('../core/library');

/** 保存源文件后自动运行测试（att.tests.autoRunOnSave 开启时）。 */
async function handleDocumentSaved(ctx, doc) {
  if (!config.testsSettings().autoRunOnSave) return;
  const t = ctx.currentTarget;
  if (!t || !doc || doc.uri.scheme !== 'file') return;
  if (ctx._runBusy) return;
  if (!samePath(doc.uri.fsPath, t.filePath)) return;
  ctx.log(`保存后自动运行测试：${t.problem.title}`);
  await ctx.runTests({});
}

function handleWorkspaceFoldersChanged(ctx) {
  ctx.library.offerMigration();
  ctx.library.refresh(true);
}

async function handleConfigurationChanged(ctx, event) {
  if (event.affectsConfiguration('att.storage.path')) {
    vscode.window.showInformationMessage('全局数据目录设置已更改。请重载全部 VS Code 窗口后生效，旧题库可用「迁移旧题库到全局目录」复制。');
  }
  if (event.affectsConfiguration('att.companion.enabled')) ctx._receiverOverride = null;
  if (event.affectsConfiguration('att.companion.port') || event.affectsConfiguration('att.companion.enabled')) ctx.configureCompanion();
  if (event.affectsConfiguration('att.editor.codeLens') || event.affectsConfiguration('att.standalone') ||
      event.affectsConfiguration('cph.general.saveLocation')) {
    ctx.lensesChanged.fire();
    if (vscode.window.activeTextEditor) ctx.syncActive();
  }
  if (event.affectsConfiguration('att')) {
    ctx.panel.refreshTheme();
    ctx.testsView.refreshTheme();
    ctx.kouhuPanel.refreshTheme();
    if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch((error) => ctx.log('设置刷新失败：' + error.message));
  }
  if (event.affectsConfiguration('att.problems')) ctx.refreshTree();
  if (event.affectsConfiguration('att.ai') || event.affectsConfiguration('att.statusBar')) await ctx.refreshAiStatus();
  ctx.updateStatusBar();
  ctx.pushState();
}

function dispose(ctx) {
  if (ctx._disposed) return;
  ctx._disposed = true;
  ctx.tasks.dispose();
  if (ctx._loginBrowser) {
    const session = ctx._loginBrowser;
    ctx._loginBrowser = null;
    Promise.resolve(session.close()).catch((error) => console.warn('ATT 登录窗口关闭失败', error.name));
  }
  for (const view of [ctx.panel, ctx.settingsPanel, ctx.kouhuPanel, ctx.testsView, ctx.treeProvider]) {
    view?.dispose?.();
  }
  ctx.library.dispose();
  ctx.companion.stop();
  ctx.lensesChanged.dispose();
  ctx.statusBar.dispose();
  ctx.aiStatusBar.dispose();
  ctx.output.dispose();
  ctx.diagnostics.dispose();
}

module.exports = {
  handleDocumentSaved,
  handleWorkspaceFoldersChanged,
  handleConfigurationChanged,
  dispose,
};
