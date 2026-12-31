'use strict';

// 侧边栏「测试」视图：在侧边栏独立管理 / 运行当前题目的测试用例（WebviewView）。

const vscode = require('vscode');
const config = require('./config');
const { buildThemeCss } = require('./ui-theme');

function makeNonce() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';
  for (let i = 0; i < 32; i++) text += chars.charAt(Math.floor(Math.random() * chars.length));
  return text;
}

class TestsSidebarProvider {
  /** @param {import('./context').Context} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.view = null;
    this.visible = false;
  }

  resolveWebviewView(webviewView) {
    this.view = webviewView;
    this.visible = !!webviewView.visible;
    const mediaRoot = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const { webview } = webviewView;
    // VS Code 更改 options 时可能立即重载现有 HTML。先放一个禁用所有资源的页面。
    webview.html = `<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src 'none'">`;
    webview.options = { enableScripts: true, localResourceRoots: [mediaRoot] };
    webview.onDidReceiveMessage((message) => {
      this.ctx.handleTestsViewMessage(message).catch((error) => this.ctx.log('测试侧边栏消息处理失败：' + (error && error.message ? error.message : error)));
    });
    webview.html = this.buildHtml(webview, mediaRoot);
    webviewView.onDidChangeVisibility(() => {
      this.visible = !!webviewView.visible;
      if (this.visible) this.refresh();
    });
    webviewView.onDidDispose(() => {
      if (this.view === webviewView) {
        this.view = null;
        this.visible = false;
      }
    });
  }

  /** 推送最新状态（view 未打开时静默跳过，打开时会主动拉取）。 */
  update(state) {
    if (!this.view) return;
    this.view.webview.postMessage({ type: 'state', state }).then(undefined, () => {});
  }

  refresh() {
    if (this.view) this.update(this.ctx.buildTestsViewState());
  }

  /** 展开侧边栏「测试」视图显示最新结果（preserveFocus 时不抢编辑器焦点）。 */
  reveal(preserveFocus = true) {
    if (!this.view || typeof this.view.show !== 'function') return;
    try {
      this.view.show(preserveFocus);
    } catch (_) {}
  }

  post(message) {
    if (!this.view) return;
    this.view.webview.postMessage(message).then(undefined, () => {});
  }

  refreshTheme() {
    this.post({ type: 'theme', css: buildThemeCss(config.uiSettings()) });
  }

  buildHtml(webview, mediaRoot) {
    const uri = (name) => webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, name)).toString();
    const nonce = makeNonce();
    const csp = ["default-src 'none'", `img-src ${webview.cspSource} https: data:`, `style-src ${webview.cspSource} 'unsafe-inline'`, `font-src ${webview.cspSource}`, `script-src 'nonce-${nonce}'`].join('; ');
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${uri('webview.css')}">
<style>:root{${buildThemeCss(config.uiSettings())}}</style>
<title>ATT 测试</title>
</head>
<body class="sidebar-body">
<div id="app"></div>
<div id="toasts" class="toasts"></div>
<script nonce="${nonce}">
  window.ATTUtil = {
    escapeHtml: function (value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }
  };
</script>
<script nonce="${nonce}" src="${uri('tests-view.js')}"></script>
</body>
</html>`;
  }
}

module.exports = { TestsSidebarProvider };
