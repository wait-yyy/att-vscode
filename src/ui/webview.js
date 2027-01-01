'use strict';

const { randomBytes } = require('node:crypto');
const vscode = require('vscode');
const config = require('../config');
const { buildThemeCss } = require('../ui-theme');
const { siteIconRoot, siteIconCss } = require('./site-icons');

function siteResourceRoots(mediaRoot) {
  return [mediaRoot, siteIconRoot(mediaRoot)];
}

// 所有模板参数都来自扩展自身。题面、用户配置和历史只通过消息传递。
function page(webview, mediaRoot, { title, bodyClass = '', body, style, script, rich, schema, siteIcons }) {
  const uri = name => webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, name)).toString();
  const nonce = randomBytes(24).toString('hex');
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} https: data:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `font-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');
  const styles = [rich && 'vendor/katex/katex.min.css', 'webview.css', style].filter(Boolean);
  const scripts = [...(rich ? ['vendor/markdown-it/markdown-it.min.js', 'vendor/katex/katex.min.js', 'rich-text.js'] : []), ...[script].flat()];
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${csp}">
${styles.map(name => `<link rel="stylesheet" href="${uri(name)}">`).join('\n')}
<style>:root{${buildThemeCss(config.uiSettings())}}
${siteIcons ? siteIconCss(webview, mediaRoot) : ''}</style>
<title>${title}</title>
</head>
<body class="${bodyClass}">
${body || '<div id="app"></div><div id="toasts" class="toasts"></div>'}
<script nonce="${nonce}">
  window.ATTUtil = {
    escapeHtml: function (value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }
  };
  ${schema ? 'window.ATTSettingsSchema = ' + JSON.stringify(schema).replace(/</g, '\\u003c') + ';' : ''}
</script>
${scripts.map(name => `<script nonce="${nonce}" src="${uri(name)}"></script>`).join('\n')}
</body>
</html>`;
}

// 每次创建或重新解析页面时独立持有监听器。先订阅再设置 HTML，避免漏掉 ready。
class WebviewSession {
  constructor(surface, ctx, receive, onClose) {
    this.surface = surface;
    this.ctx = ctx;
    this.onClose = onClose;
    this.listeners = [
      surface.onDidDispose(() => this.dispose()),
      surface.webview.onDidReceiveMessage(async message => {
        if (!this.surface || typeof message?.type !== 'string') return;
        try {
          await receive(message);
        } catch (error) {
          if (!this.surface) return;
          ctx.log('页面消息处理失败：' + error.message);
          this.post({ type: 'toast', level: 'error', message: error.message });
        }
      }),
    ];
  }

  onVisibility(callback) {
    this.listeners.push(this.surface.onDidChangeVisibility(() => {
      if (this.surface) callback();
    }));
  }

  async post(message) {
    if (!this.surface) return;
    try {
      await this.surface.webview.postMessage(message);
    } catch (error) {
      if (this.surface) this.ctx.log('页面发送失败：' + error.message);
    }
  }

  dispose() {
    if (!this.surface) return;
    this.surface = null;
    for (const listener of this.listeners.splice(0)) listener?.dispose();
    this.onClose();
  }
}

module.exports = { page, WebviewSession, siteResourceRoots };
