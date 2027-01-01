'use strict';

const path = require('node:path');
const vscode = require('vscode');
const { sites } = require('../platforms/catalog');

// 资源名只来自平台注册表。题目、网址和自定义题单名均不能指定本地路径。
const icons = sites.map(({ id, meta, icon }) => ({ id, label: meta.label, file: icon || id + '.png' }));
const siteByLabel = new Map(icons.map(({ id, label }) => [label, id]));

function siteIcons(resourceRoot) {
  if (!resourceRoot) return new Map();
  return new Map(icons.map(({ id, file }) => [
    id, vscode.Uri.file(path.join(resourceRoot, 'icons', 'sites', file)),
  ]));
}

function siteIconRoot(mediaRoot) {
  return vscode.Uri.joinPath(mediaRoot, '..', 'resources', 'icons', 'sites');
}

// 仅已知平台生成伪元素，未知来源保留纯文本，不占用图标位置。
function siteIconCss(webview, mediaRoot) {
  const root = siteIconRoot(mediaRoot);
  return icons.map(({ label, file }) => {
    const uri = webview.asWebviewUri(vscode.Uri.joinPath(root, file)).toString();
    return `[data-oj="${label}"]::before{content:"";background-image:url(${JSON.stringify(uri)})}`;
  }).join('\n');
}

module.exports = { siteIcons, siteByLabel, siteIconRoot, siteIconCss };
