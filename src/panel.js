'use strict';

// 题面 / AI 面板（Webview）。只负责生命周期与 HTML 骨架，业务由 Context 处理。

const { page, WebviewSession, siteResourceRoots } = require('./ui/webview');
const vscode = require('vscode');
const config = require('./config');
const { buildThemeCss } = require('./ui-theme');

class AttPanel {
  /** @param {ReturnType<typeof import('./application/view-ports').viewPorts>['statement']} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.panel = null;
  }

  get exists() {
    return !!this.panel;
  }

  /**
   * 确保面板存在；默认按 att.panel.layout 决定所在列（右/左/同标签组），并保留焦点（不打断写代码）。
   */
  ensure(preserveFocus = true, viewColumn) {
    const column = viewColumn === undefined ? this.ctx.defaultPanelColumn() : viewColumn;
    if (this.panel) {
      const moveTo = typeof column === 'number' && column > 0 ? column : undefined;
      if (moveTo && this.panel.viewColumn && this.panel.viewColumn !== moveTo) this.panel.reveal(moveTo, preserveFocus);
      else this.panel.reveal(undefined, preserveFocus);
      return;
    }
    const mediaRoot = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel(
      'att.panel',
      'ATT 题目面板',
      { viewColumn: column, preserveFocus },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: siteResourceRoots(mediaRoot) },
    );
    panel.iconPath = vscode.Uri.joinPath(mediaRoot, 'icon.svg');
    this.panel = panel;
    this.session = new WebviewSession(panel, this.ctx, message => this.ctx.handleWebviewMessage(message), () => {
      this.panel = null;
      this.ctx.close?.();
    });
    panel.webview.html = this.buildHtml(panel.webview, mediaRoot);
    // 「题面在左、代码在右」直接点开面板时，把当前源文件挪到右侧，保证仍是左右并排。
    if (this.ctx.panelLayout() === 'left' && column === vscode.ViewColumn.One) {
      const editor = vscode.window.activeTextEditor;
      if (editor && editor.document && editor.document.uri.scheme === 'file' && editor.viewColumn === vscode.ViewColumn.One) {
        vscode.window.showTextDocument(editor.document, { preview: false, viewColumn: vscode.ViewColumn.Two, preserveFocus: true }).then(undefined, () => {});
      }
    }
  }

  post(message) {
    return this.session?.post(message);
  }

  dispose() {
    const panel = this.panel;
    this.session?.dispose();
    panel?.dispose();
  }

  showTab(tab) {
    if (!this.panel) this.ensure(true);
    this.post({ type: 'showTab', tab });
  }

  refreshTheme() {
    this.post({ type: 'theme', css: buildThemeCss(config.uiSettings()) });
  }

  buildHtml(webview, mediaRoot) {
    return page(webview, mediaRoot, {
      siteIcons: true,
      title: 'ATT', script: ['output-diff.js', 'idea-coach.js', 'conversation.js', 'webview.js'], rich: true,
      body: `<div id="app">
  <div id="busy-bar" hidden><span class="spinner"></span><span id="busy-label"></span></div>
  <header id="header"></header>
  <nav id="tabs" class="tabs" hidden></nav>
  <main id="body">
    <section id="tab-statement" class="tab-panel markdown-body"></section>
    <section id="tab-ai" class="tab-panel"></section>
  </main>
  <section id="empty" hidden></section>
  <div id="toasts"></div>
</div>`,
    });
  }
}

module.exports = { AttPanel };
