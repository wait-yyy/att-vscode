'use strict';

// 「ATT 设置」独立面板：把分散在 settings.json 里的配置、AI Key、OJ 账号、界面文字颜色集中到一个页面。

const vscode = require('vscode');
const config = require('./config');
const { SETTINGS_SCHEMA } = require('./settings-schema');
const { buildThemeCss } = require('./ui-theme');

function makeNonce() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';
  for (let i = 0; i < 32; i++) text += chars.charAt(Math.floor(Math.random() * chars.length));
  return text;
}

class SettingsPanel {
  /** @param {import('./context').Context} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.panel = null;
  }

  get exists() {
    return !!this.panel;
  }

  ensure(preserveFocus = false, viewColumn = vscode.ViewColumn.Active) {
    if (this.panel) {
      this.panel.reveal(undefined, preserveFocus);
      this.sendState();
      return;
    }
    const mediaRoot = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('att.settings', 'ATT 设置', { viewColumn, preserveFocus }, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [mediaRoot] });
    panel.iconPath = vscode.Uri.joinPath(mediaRoot, 'icon.svg');
    panel.webview.html = this.buildHtml(panel.webview, mediaRoot);
    panel.webview.onDidReceiveMessage((message) => {
      this.handleMessage(message).catch((error) => this.ctx.log('设置面板消息处理失败：' + (error && error.message ? error.message : error)));
    });
    panel.onDidDispose(() => {
      if (this.panel === panel) this.panel = null;
    });
    this.panel = panel;
  }

  post(message) {
    if (!this.panel) return;
    this.panel.webview.postMessage(message).then(undefined, () => {});
  }

  async sendState() {
    if (!this.panel) return;
    this.post({ type: 'state', state: await this.ctx.buildSettingsState() });
  }

  async handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'ready':
        await this.sendState();
        break;
      case 'save': {
        const result = await this.ctx.saveSettings(message.values || {});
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
          setTimeout(() => this.sendState().catch(() => {}), 400);
        }
        break;
      case 'openSettingsJson':
        await vscode.commands.executeCommand('workbench.action.openSettingsJson');
        break;
      case 'reset':
        await this.ctx.resetSettings();
        await this.sendState();
        this.post({ type: 'toast', level: 'ok', message: '已恢复 ATT 设置默认值' });
        break;
      default:
        break;
    }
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
<link rel="stylesheet" href="${uri('settings.css')}">
<style>:root{${buildThemeCss(config.uiSettings())}}</style>
<title>ATT 设置</title>
</head>
<body class="st-body">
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
  window.ATTSettingsSchema = ${JSON.stringify(SETTINGS_SCHEMA)};
</script>
<script nonce="${nonce}" src="${uri('settings.js')}"></script>
</body>
</html>`;
  }
}

module.exports = { SettingsPanel };
