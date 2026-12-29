'use strict';

// 扩展入口：激活、侧边栏、CodeLens、事件监听。

const vscode = require('vscode');
const config = require('./config');
const { Context } = require('./context');
const { registerCommands } = require('./commands');

let ctx = null;

class AttCodeLensProvider {
  constructor(context) {
    this.ctx = context;
  }

  provideCodeLenses(document) {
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
      new vscode.CodeLens(top, {
        title: '$(lightbulb) AI 提示',
        tooltip: '按级别给出提示（Ctrl+Alt+H）',
        command: 'att.ai.hint',
        arguments: [],
      }),
      new vscode.CodeLens(top, {
        title: '$(book) 题面与测试',
        tooltip: '打开 / 聚焦侧边题目面板',
        command: 'att.openPanel',
        arguments: [],
      }),
    ];
    if (target.problem.source_url) {
      const isCph = /codeforces\.(?:com|ru)\/(?:contest|gym)\/\d+\/problem\//i.test(target.problem.source_url);
      lenses.push(
        new vscode.CodeLens(top, {
          title: isCph ? '$(send) CPH 提交' : '$(link-external) 浏览器提交',
          tooltip: isCph ? '通过 cph-submit 浏览器扩展提交到 Codeforces' : '复制代码并打开提交页',
          command: isCph ? 'att.cphSubmit' : 'att.submitBrowser',
          arguments: [uri],
        }),
      );
    }
    return lenses;
  }
}

function activate(extContext) {
  ctx = new Context(extContext);
  extContext.subscriptions.push(ctx);

  const treeView = vscode.window.createTreeView('att.problems', {
    treeDataProvider: ctx.treeProvider,
    showCollapseAll: true,
  });
  ctx.treeView = treeView;
  extContext.subscriptions.push(treeView);

  registerCommands(ctx);

  extContext.subscriptions.push(
    vscode.languages.registerCodeLensProvider([{ language: 'cpp' }, { language: 'c' }, { language: 'python' }, { language: 'java' }], new AttCodeLensProvider(ctx)),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) ctx.syncActive();
    }),
    vscode.workspace.onDidChangeTextDocument((event) => ctx.clearDiagnosticsIfMatch(event.document)),
    vscode.workspace.onDidChangeWorkspaceFolders(() => ctx.handleWorkspaceFoldersChanged()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      ctx.handleConfigurationChanged(event).catch((error) => ctx.log('配置更新失败：' + (error && error.message ? error.message : error)));
    }),
  );

  ctx.refreshTree();
  ctx.syncActive();
  ctx.updateStatusBar();
  ctx.refreshAiStatus().catch(() => {});

  if (config.companionSettings().enabled) ctx.startCompanion();
  ctx.log(`ATT 算法训练助手已激活；数据目录：${ctx.storageRoot}`);
}

function deactivate() {
  if (ctx) {
    ctx.dispose();
    ctx = null;
  }
}

module.exports = { activate, deactivate };
