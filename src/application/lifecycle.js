'use strict';

const { samePath } = require('../core/library');

/** 保存源文件后自动运行测试（att.tests.autoRunOnSave 开启时）。 */
async function handleDocumentSaved(ctx, doc, autoRunOnSave) {
  if (!autoRunOnSave || (doc && ctx.kouhuSave === doc)) return;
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

async function handleConfigurationChanged(ctx, event, { notify, hasEditor }) {
  if (event.affectsConfiguration('att.storage.path')) {
    ctx.conversations?.invalidate();
    ctx.tasks.cancel('chat');
    ctx.tasks.cancel('kouhu');
    ctx.stressLibraryChanged = true;
    ctx.closeCodes?.();
    ctx.tasks.cancel('calibration');
    ctx.tasks.cancel('stress');
    ctx.tasks.cancel('stressAi');
    ctx.tasks.cancel('stressAnalysis');
    ctx.stressResult = null;
    ctx.stressPanel.reset(true);
    ctx.clearTrainingPreviews();
    ctx.tasks.cancel('diffDebug');
    ctx.tasks.cancel('ai');
    if (ctx.aiState) ctx.pushAi(null);
    notify('全局数据目录设置已更改。请重载全部 VS Code 窗口后生效，旧题库可用「迁移旧题库到全局目录」复制。');
  }
  if (event.affectsConfiguration('att.companion.enabled')) ctx._receiverOverride = null;
  if (event.affectsConfiguration('att.companion.port') || event.affectsConfiguration('att.companion.enabled')) ctx.configureCompanion();
  if (event.affectsConfiguration('att.editor.codeLens') || event.affectsConfiguration('att.standalone') ||
      event.affectsConfiguration('cph.general.saveLocation')) {
    ctx.lensesChanged.fire();
    if (hasEditor) ctx.syncActive();
  }
  if (event.affectsConfiguration('att')) {
    ctx.panel.refreshTheme();
    ctx.testsView.refreshTheme();
    ctx.kouhuPanel.refreshTheme();
    if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch((error) => ctx.log('设置刷新失败：' + error.message));
  }
  if (event.affectsConfiguration('att.problems')) ctx.refreshTree();
  if (event.affectsConfiguration('att.ai') || event.affectsConfiguration('att.statusBar')) await ctx.refreshAiStatus();
  if (ctx._disposed) return;
  ctx.updateStatusBar();
  ctx.pushState();
}

function dispose(ctx) {
  if (ctx._disposed) return;
  ctx._disposed = true;
  ctx.conversations?.dispose();
  ctx.stressResult = null;
  const session = ctx._loginBrowser;
  ctx._loginBrowser = null;
  const failed = error => console.warn('ATT 释放窗口资源失败', error?.name);
  // 某个页面抛错也不能阻止余下资源关闭。同步释放宿主资源，异步关闭登录窗口。
  const steps = [
    () => ctx.closeCodes?.(), () => session?.close(), ctx.panel.dispose, ctx.settingsPanel.dispose, ctx.training.dispose, ctx.stressPanel.dispose,
    ctx.kouhuPanel.dispose, ctx.testsView.dispose, ctx.treeProvider.dispose,
    ctx.library.dispose, ctx.companion.stop, ctx.lensesChanged.dispose,
    ctx.statusBar.dispose, ctx.aiStatusBar.dispose, ctx.output.dispose, ctx.diagnostics.dispose,
  ];
  let drained;
  try { drained = Promise.resolve(ctx.tasks.dispose()).catch(failed); }
  catch (error) { failed(error); }
  for (const close of steps) {
    try { Promise.resolve(close()).catch(failed); }
    catch (error) { failed(error); }
  }
  return drained;
}

module.exports = {
  handleDocumentSaved,
  handleWorkspaceFoldersChanged,
  handleConfigurationChanged,
  dispose,
};
