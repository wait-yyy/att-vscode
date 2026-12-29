'use strict';

// 题面 / 测试 / 结果 / AI 面板（Webview）。只负责生命周期与 HTML 骨架，业务由 Context 处理。

const vscode = require('vscode');
const config = require('./config');
const { buildThemeCss } = require('./ui-theme');

function makeNonce() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';
  for (let i = 0; i < 32; i++) text += chars.charAt(Math.floor(Math.random() * chars.length));
  return text;
}

class AttPanel {
  /** @param {import('./context').Context} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.panel = null;
  }

  get exists() {
    return !!this.panel;
  }

  /**
   * 确保面板存在；默认开在编辑区右侧并保留焦点（不打断写代码）。
   */
  ensure(preserveFocus = true, viewColumn = vscode.ViewColumn.Beside) {
    if (this.panel) {
      this.panel.reveal(undefined, preserveFocus);
      return;
    }
    const mediaRoot = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel(
      'att.panel',
      'ATT 题目面板',
      { viewColumn, preserveFocus },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [mediaRoot] },
    );
    panel.iconPath = vscode.Uri.joinPath(mediaRoot, 'icon.svg');
    panel.webview.options = { enableScripts: true, localResourceRoots: [mediaRoot] };
    panel.webview.html = this.buildHtml(panel.webview, mediaRoot);
    panel.webview.onDidReceiveMessage((message) => this.ctx.handleWebviewMessage(message));
    panel.onDidDispose(() => {
      if (this.panel === panel) this.panel = null;
    });
    this.panel = panel;
  }

  post(message) {
    if (!this.panel) return;
    this.panel.webview.postMessage(message).then(undefined, () => {});
  }

  showTab(tab) {
    this.ensure(true);
    this.post({ type: 'showTab', tab });
  }

  refreshTheme() {
    this.post({ type: 'theme', css: buildThemeCss(config.uiSettings()) });
  }

  buildHtml(webview, mediaRoot) {
    const uri = (name) => webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, name)).toString();
    const nonce = makeNonce();
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} https: data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${uri('vendor/katex/katex.min.css')}">
<link rel="stylesheet" href="${uri('webview.css')}">
<style>:root{${buildThemeCss(config.uiSettings())}}</style>
<title>ATT</title>
</head>
<body>
<div id="app">
  <div id="busy-bar" hidden><span class="spinner"></span><span id="busy-label"></span></div>
  <header id="header"></header>
  <nav id="tabs" class="tabs" hidden></nav>
  <main id="body">
    <section id="tab-statement" class="tab-panel markdown-body"></section>
    <section id="tab-result" class="tab-panel"></section>
    <section id="tab-ai" class="tab-panel"></section>
  </main>
  <section id="empty" hidden></section>
  <div id="toasts"></div>
</div>
<script nonce="${nonce}">
  window.ATTUtil = {
    escapeHtml: function (value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }
  };
</script>
<script nonce="${nonce}" src="${uri('vendor/markdown-it/markdown-it.min.js')}"></script>
<script nonce="${nonce}" src="${uri('vendor/katex/katex.min.js')}"></script>
<script nonce="${nonce}" src="${uri('rich-text.js')}"></script>
<script nonce="${nonce}" src="${uri('webview.js')}"></script>
</body>
</html>`;
  }
}

module.exports = { AttPanel };
