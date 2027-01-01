'use strict';

// 扩展入口：激活、侧边栏、CodeLens、事件监听。

const vscode = require('vscode');
const config = require('./config');
const { Context } = require('./context');
const { registerCommands } = require('./commands');

let ctx = null;

class AttCodeLensProvider {
  constructor(context) {
    this.ctx = {
      resolveTarget: uri => context.resolveTarget(uri),
      canCphSubmit: () => context.canCphSubmit(),
    };
    this.onDidChangeCodeLenses = context.lensesChanged.event;
  }

  provideCodeLenses(document) {
    if (!config.cfg().get('editor.codeLens', true)) return [];
    const target = this.ctx.resolveTarget(document.uri);
    if (!target) return [];
    const top = new vscode.Range(0, 0, 0, 0);
    const uri = document.uri;
    const lenses = [
      new vscode.CodeLens(top, {
        title: `$(play) 运行测试 (${target.tests.length})`,
        tooltip: '编译并运行全部测试（Ctrl+Alt+R）',
        command: 'att.runSamples',
        arguments: [uri],
      }),
      new vscode.CodeLens(top, {
        title: '$(check) 仅编译',
        tooltip: '只做编译检查，错误显示到「问题」面板与编辑器波浪线',
        command: 'att.compile',
        arguments: [uri],
      }),
    ];
    if (target.kind === 'plain') {
      // 独立文件模式：不要求题面，直接在侧边栏管理测试与运行。
      lenses.push(
        new vscode.CodeLens(top, {
          title: `$(beaker) 管理测试 (${target.tests.length})`,
          tooltip: '在侧边栏「测试」视图添加用例（独立文件模式，无需题面）',
          command: 'att.tests.open',
          arguments: [uri],
        }),
      );
      return lenses;
    }
    lenses.push(
      new vscode.CodeLens(top, {
        title: '$(lightbulb) AI 提示',
        tooltip: '按级别给出提示（Ctrl+Alt+H）',
        command: 'att.ai.hint',
        arguments: [uri],
      }),
      new vscode.CodeLens(top, {
        title: '$(book) 题面与测试',
        tooltip: '打开 / 聚焦侧边题目面板',
        command: 'att.openPanel',
        arguments: [uri],
      }),
    );
    if (target.problem.source_url) {
      const ojCore = require('./core/oj');
      const ref = ojCore.parseProblemUrl(target.problem.source_url);
      const auto = !!(ref && ojCore.supportsAutoSubmit(ref.oj));
      const isCph = ojCore.supportsCphSubmit(ref?.oj) && this.ctx.canCphSubmit();
      if (auto) {
        lenses.push(
          new vscode.CodeLens(top, {
            title: '$(send) 提交判题',
            tooltip: `Cookie 自动提交到 ${ojCore.ojLabel(ref.oj)} 并轮询判题结果（Ctrl+Alt+Enter）`,
            command: 'att.submit',
            arguments: [uri],
          }),
        );
      } else {
        lenses.push(
          new vscode.CodeLens(top, {
            title: '$(link-external) 浏览器提交',
            tooltip: '复制代码并打开提交页（该平台暂不支持 Cookie 自动提交）',
            command: 'att.submitBrowser',
            arguments: [uri],
          }),
        );
      }
      if (isCph) {
        lenses.push(
          new vscode.CodeLens(top, {
            title: '$(link-external) CPH 提交',
            tooltip: '通过 cph-submit 浏览器扩展提交到 Codeforces',
            command: 'att.cphSubmit',
            arguments: [uri],
          }),
        );
      }
    }
    return lenses;
  }
}

function activate(extContext) {
  if (ctx && !ctx._disposed) return;
  ctx = new Context(extContext);
  extContext.subscriptions.push(ctx);

  const treeView = vscode.window.createTreeView('att.problems', {
    treeDataProvider: ctx.treeProvider,
    showCollapseAll: true,
    canSelectMany: true,
    dragAndDropController: ctx.treeProvider,
  });
  ctx.treeView = treeView;
  extContext.subscriptions.push(treeView);

  extContext.subscriptions.push(
    vscode.window.registerWebviewViewProvider('att.tests', ctx.testsView, { webviewOptions: { retainContextWhenHidden: true } }),
  );

  registerCommands(ctx);
  // onStartupFinished 也会激活扩展，只在用户首次查看空题库时邀请体验。
  const current = ctx;
  const offerWelcome = async () => {
    if (!treeView.visible || current._disposed || extContext.globalState.get('att.welcomeOffered')) return;
    await extContext.globalState.update('att.welcomeOffered', true);
    if (current._disposed || current.store.problems().length) return;
    const pick = await vscode.window.showInformationMessage('欢迎使用 ATT。可先检测编程环境，再用离线例题跑通第一次测试。', '打开使用向导', '稍后');
    if (pick === '打开使用向导' && !current._disposed) current.training.ensure('guide');
  };
  const onVisible = () => offerWelcome().catch(() => current.log('首次使用提示未能保存。'));
  extContext.subscriptions.push(treeView.onDidChangeVisibility(onVisible));
  onVisible();

  extContext.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
      ['cpp', 'c', 'python', 'java'].map((language) => ({ language, scheme: 'file' })),
      new AttCodeLensProvider(ctx),
    ),
    vscode.extensions.onDidChange(() => ctx.handleExtensionChange()),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) ctx.syncActive();
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      ctx.clearDiagnosticsIfMatch(event.document);
      if (event.contentChanges.length) ctx.markAnalysisStale(event.document);
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      ctx.handleDocumentSaved(document).catch((error) => ctx.log('保存后自动运行测试失败：' + (error && error.message ? error.message : error)));
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => ctx.handleWorkspaceFoldersChanged()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      ctx.handleConfigurationChanged(event).catch((error) => ctx.log('配置更新失败：' + (error && error.message ? error.message : error)));
    }),
  );

  ctx.library.start();
  ctx.refreshTree();
  ctx.syncActive();
  ctx.updateStatusBar();
  ctx.refreshAiStatus().catch((error) => ctx?.log('AI 状态读取失败：' + error.message));

  ctx.configureCompanion();
  ctx.log(`ATT 算法训练助手已激活；数据目录：${ctx.storageRoot}`);
}

function deactivate() {
  if (ctx) {
    const drained = ctx.dispose();
    ctx = null;
    return drained;
  }
}

module.exports = { activate, deactivate };
