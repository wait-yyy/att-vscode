'use strict';

// 侧边栏「测试」视图：在侧边栏独立管理 / 运行当前题目的测试用例（WebviewView）。

const { page, WebviewSession, siteResourceRoots } = require('./ui/webview');
const vscode = require('vscode');
const config = require('./config');
const { buildThemeCss } = require('./ui-theme');

class TestsSidebarProvider {
  /** @param {ReturnType<typeof import('./application/view-ports').viewPorts>['tests']} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.view = null;
    this.visible = false;
  }

  resolveWebviewView(webviewView) {
    this.session?.dispose();
    this.view = webviewView;
    this.visible = !!webviewView.visible;
    const mediaRoot = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const { webview } = webviewView;
    // VS Code 更改 options 时可能立即重载现有 HTML。先放一个禁用所有资源的页面。
    webview.html = `<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src 'none'">`;
    webview.options = { enableScripts: true, localResourceRoots: siteResourceRoots(mediaRoot) };
    this.session = new WebviewSession(webviewView, this.ctx, message => this.ctx.handleTestsViewMessage(message), () => {
      this.view = null;
      this.visible = false;
      this.ctx.close?.();
    });
    this.session.onVisibility(() => {
      this.visible = !!webviewView.visible;
      if (this.visible) this.refresh();
    });
    webview.html = this.buildHtml(webview, mediaRoot);
  }

  /** 推送最新状态（view 未打开时静默跳过，打开时会主动拉取）。 */
  update(state) {
    this.post({ type: 'state', state });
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
    return this.session?.post(message);
  }

  dispose() {
    this.session?.dispose();
  }

  refreshTheme() {
    this.post({ type: 'theme', css: buildThemeCss(config.uiSettings()) });
  }

  buildHtml(webview, mediaRoot) {
    return page(webview, mediaRoot, {
      siteIcons: true,
      title: 'ATT 测试', bodyClass: 'sidebar-body', script: ['output-diff.js', 'tests-view.js'],
    });
  }
}

module.exports = { TestsSidebarProvider };
