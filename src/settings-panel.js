'use strict';

// 「ATT 设置」独立面板：把分散在 settings.json 里的配置、AI Key、OJ 账号、界面文字颜色集中到一个页面。

const { page, WebviewSession, siteResourceRoots } = require('./ui/webview');
const vscode = require('vscode');
const { SETTINGS_SCHEMA } = require('./settings-schema');

class SettingsPanel {
  /** @param {ReturnType<typeof import('./application/view-ports').viewPorts>['settings']} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.panel = null;
    this.refreshId = 0;
  }

  get exists() {
    return !!this.panel;
  }

  ensure(preserveFocus = false, viewColumn = vscode.ViewColumn.Active) {
    if (this.panel) {
      this.panel.reveal(undefined, preserveFocus);
      this.refresh();
      return;
    }
    const mediaRoot = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('att.settings', 'ATT 设置', { viewColumn, preserveFocus }, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: siteResourceRoots(mediaRoot) });
    panel.iconPath = vscode.Uri.joinPath(mediaRoot, 'icon.svg');
    this.panel = panel;
    this.session = new WebviewSession(panel, this.ctx, message => this.handleMessage(message), () => {
      this.panel = null;
      clearTimeout(this.refreshTimer);
    });
    panel.webview.html = this.buildHtml(panel.webview, mediaRoot);
  }

  post(message) {
    return this.session?.post(message);
  }

  dispose() {
    const panel = this.panel;
    this.session?.dispose();
    panel?.dispose();
  }

  async sendState() {
    if (!this.panel) return;
    const session = this.session;
    const id = ++this.refreshId;
    const state = await this.ctx.buildSettingsState();
    if (id === this.refreshId) await session.post({ type: 'state', state });
  }

  refresh() {
    this.sendState().catch(error => this.ctx.log('设置刷新失败：' + error.message));
  }

  async handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    const session = this.session;
    switch (message.type) {
      case 'ready':
        await this.sendState();
        break;
      case 'save': {
        const result = await this.ctx.saveSettings(message.values || {});
        if (session !== this.session || !this.panel) return;
        this.post({ type: 'saved', result });
        if (result.errors && result.errors.length) {
          this.post({ type: 'toast', level: 'error', message: result.errors[0] });
        } else if (result.saved && result.saved.length) {
          this.post({ type: 'toast', level: 'ok', message: `已保存 ${result.saved.length} 项设置` });
        }
        await this.sendState();
        break;
      }
      case 'command':
        if (SETTINGS_SCHEMA.some((section) => section.fields.some((field) => field.action && field.action === message.name))) {
          await vscode.commands.executeCommand(message.name);
          if (session !== this.session || !this.panel) return;
          clearTimeout(this.refreshTimer);
          this.refreshTimer = setTimeout(() => this.refresh(), 400);
        }
        break;
      case 'openSettingsJson':
        await vscode.commands.executeCommand('workbench.action.openSettingsJson');
        break;
      case 'reset':
        await this.ctx.resetSettings();
        if (session !== this.session || !this.panel) return;
        await this.sendState();
        session.post({ type: 'toast', level: 'ok', message: '已恢复 ATT 设置默认值' });
        break;
      default:
        break;
    }
  }

  buildHtml(webview, mediaRoot) {
    return page(webview, mediaRoot, {
      siteIcons: true,
      title: 'ATT 设置', bodyClass: 'st-body', style: 'settings.css', script: 'settings.js', schema: SETTINGS_SCHEMA,
    });
  }
}

module.exports = { SettingsPanel };
