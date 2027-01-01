'use strict';

const vscode = require('vscode');
const config = require('../config');
const { samePath } = require('../core/library');

function openSettingsPanel(ctx) {
  ctx.settingsPanel.ensure(false);
}

async function readSource(ctx, filePath) {
  const open = vscode.workspace.textDocuments.find((doc) => doc.uri.scheme === 'file' && samePath(doc.uri.fsPath, filePath));
  if (open) return open.getText();
  return ctx.readText(filePath);
}

const { renderTemplate } = require('../core/template-variables');
const { detectOjByUrl } = require('../core/oj');
const { SOURCE_FILE_BY_LANGUAGE } = require('../core/workspace');

function readTemplateText(ctx, language, options = {}) {
  const warn = message => vscode.window.showWarningMessage(message);
  try {
    const item = ctx.codes?.selected(language);
    if (item) {
      const problem = options.problem || {};
      const rendered = renderTemplate(item, { ...problem, oj: problem.oj || detectOjByUrl(problem.source_url) || '' },
        SOURCE_FILE_BY_LANGUAGE[language]);
      if (!rendered.text.trim()) throw new Error('模板展开后为空');
      options.cursor = rendered.cursor;
      options.used = () => {
        try { ctx.codes.used(item.id, config.snippetOptions().recent); }
        catch { warn('源码已生成，未能记录模板使用次数。'); }
      };
      return rendered.text;
    }
  } catch { warn('代码库或默认模板不可用，将使用文件或内置模板。请检查 code-library/index.json。'); }
  return config.legacyTemplate(language, warn)?.text ?? null;
}

/** 当前题面布局（供面板与设置面板使用）。 */
function panelLayout(ctx) {
  return config.panelSettings().layout;
}

/** 默认把题面面板放在哪一列（新建面板时用）。 */
function defaultPanelColumn(ctx) {
  const layout = config.panelSettings().layout;
  if (layout === 'same') return vscode.ViewColumn.Active;
  if (layout === 'left') return vscode.ViewColumn.One;
  return vscode.ViewColumn.Beside;
}

/** 根据布局返回当前源文件应在的列。 */
function sourceViewColumn(ctx) {
  return config.panelSettings().layout === 'left' ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
}

/** 打开源文件并按 att.panel.layout 排列题面与代码（right：代码左/题面右；left：题面左/代码右；same：同一标签组）。 */
async function showSourceAndPanel(ctx, filePath, { tab = 'statement', cursor } = {}) {
  const layout = config.panelSettings().layout;
  const autoOpen = config.autoOpenPanel();
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
  const selection = cursor && new vscode.Selection(cursor.line, cursor.character, cursor.line, cursor.character);
  if (layout === 'left' && autoOpen) {
    ctx.panel.ensure(true, vscode.ViewColumn.One);
    await vscode.window.showTextDocument(doc, { selection, preview: false, viewColumn: vscode.ViewColumn.Two, preserveFocus: false });
  } else if (layout === 'same' && autoOpen) {
    await vscode.window.showTextDocument(doc, { selection, preview: false, viewColumn: vscode.ViewColumn.One });
    ctx.panel.ensure(true, vscode.ViewColumn.One);
  } else {
    await vscode.window.showTextDocument(doc, { selection, preview: false, viewColumn: vscode.ViewColumn.One });
    if (autoOpen) ctx.panel.ensure(true, vscode.ViewColumn.Two);
  }
  if (autoOpen) ctx.panel.showTab(tab);
}

/** 循环切换题面与代码的左右排列（右侧 → 左侧 → 同标签组）。 */
async function cyclePanelLayout(ctx) {
  const order = ['right', 'left', 'same'];
  const current = config.panelSettings().layout;
  const next = order[(order.indexOf(current) + 1) % order.length];
  await config.cfg().update('panel.layout', next, vscode.ConfigurationTarget.Global);
  const labels = { right: '代码在左、题面在右', left: '题面在左、代码在右', same: '题面与代码同一标签组' };
  ctx.log(`题面布局切换为：${labels[next]}`);
  if (ctx.currentTarget) {
    try {
      await ctx.showSourceAndPanel(ctx.currentTarget.filePath, { tab: 'statement' });
    } catch (error) {
      ctx.log('应用题面布局失败：' + (error && error.message ? error.message : error));
    }
    ctx.syncActive();
  } else {
    ctx.panel.ensure(true);
  }
  ctx.pushState();
  vscode.window.setStatusBarMessage(`$(layout) 题面布局：${labels[next]}`, 3000);
}

module.exports = {
  openSettingsPanel,
  readSource,
  readTemplateText,
  panelLayout,
  defaultPanelColumn,
  sourceViewColumn,
  showSourceAndPanel,
  cyclePanelLayout,
};
