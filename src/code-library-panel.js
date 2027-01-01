'use strict';

const vscode = require('vscode');
const { WebviewSession, page } = require('./ui/webview');

function openPanel(ctx, receive, close) {
  const media = vscode.Uri.joinPath(ctx.extensionUri, 'media');
  const panel = vscode.window.createWebviewPanel('att.codeLibrary', '模板与算法库', vscode.ViewColumn.Beside,
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
  panel.iconPath = vscode.Uri.joinPath(media, 'icon.svg');
  const session = new WebviewSession(panel, ctx, receive, close);
  panel.webview.html = page(panel.webview, media, {
    title: '模板与算法库', bodyClass: 'library', script: 'code-library.js', style: 'code-library.css',
    body: '<main id="library" aria-label="模板与算法库">正在加载代码库…</main>',
  });
  return session;
}

module.exports = { openPanel };
