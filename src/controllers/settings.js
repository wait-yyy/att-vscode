'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const config = require('../config');
const ojCore = require('../core/oj');
const workspaceCore = require('../core/workspace');
const { FIELDS_BY_KEY, SETTING_DEFAULTS, validateSettingsPayload } = require('../settings-schema');

async function buildSettingsState(ctx) {
  const c = config.cfg();
  const values = {};
  for (const [key] of FIELDS_BY_KEY) {
    const fallback = SETTING_DEFAULTS[key] !== undefined ? SETTING_DEFAULTS[key] : '';
    values[key] = c.get(key, fallback);
  }
  const accounts = await config.getAccounts(ctx.ext);
  const accountList = [];
  for (const id of ojCore.OJ_ORDER) {
    const list = accounts[id] || [];
    if (!list.length) continue;
    const active = await config.getActiveAccount(ctx.ext, id);
    for (const item of list) {
      accountList.push({
        oj: id,
        label: ojCore.ojLabel(id),
        username: item.username || '',
        active: !!(active && active.id === item.id),
        hasCookie: !!item.cookie,
        hasPassword: !!item.password,
      });
    }
  }
  let aiModel = '';
  try {
    aiModel = (await config.getLLMConfig(ctx.ext)).model || '';
  } catch {
    aiModel = '';
  }
  return {
    values,
    meta: {
      version: ctx.version,
      aiConfigured: !!ctx.aiConfigured,
      aiModel,
      accounts: accountList,
      hduUsername: config.submitSettings().hduUsername,
      dataDir: ctx.storageRoot,
      templates: config.templateInfo(),
      layout: config.panelSettings().layout,
      companion: ctx.companionState(),
    },
  };
}

async function saveSettings(ctx, values) {
  const { updates, errors } = validateSettingsPayload(values);
  if (errors.length) return { saved: [], errors };
  const c = config.cfg();
  const saved = [];
  for (const [key, value] of Object.entries(updates)) {
    const current = c.get(key);
    if (JSON.stringify(current) === JSON.stringify(value)) continue;
    await c.update(key, value, vscode.ConfigurationTarget.Global);
    saved.push(key);
  }
  ctx.log(`保存设置：${saved.length ? saved.join(', ') : '无变化'}`);
  return { saved, errors: [] };
}

async function resetSettings(ctx) {
  const c = config.cfg();
  for (const key of FIELDS_BY_KEY.keys()) {
    try {
      await c.update(key, undefined, vscode.ConfigurationTarget.Global);
    } catch (error) {
      ctx.log(`重置设置项失败 ${key}：${error.message}`);
    }
  }
  ctx.log('已恢复 ATT 默认设置');
}

/** 创建 / 打开指定语言的自定义模板文件并启用（设置面板与命令共用）。 */
async function manageTemplates(ctx) {
  const items = [
    { label: 'C++ 模板', description: config.templateInfo().find((x) => x.language === 'cpp').path || '内置模板', language: 'cpp' },
    { label: 'C 模板', description: config.templateInfo().find((x) => x.language === 'c').path || '内置模板', language: 'c' },
    { label: 'Python 模板', description: config.templateInfo().find((x) => x.language === 'python').path || '内置模板', language: 'python' },
    { label: 'Java 模板', description: config.templateInfo().find((x) => x.language === 'java').path || '内置模板', language: 'java' },
  ];
  const pick = await vscode.window.showQuickPick(items, {
    title: 'ATT · 自定义代码模板',
    placeHolder: '选择要创建 / 编辑的模板文件（会自动启用；新建题目或未指定语言的独立模板时使用）',
  });
  if (!pick) return;
  const lang = pick.language;
  const fileNames = { cpp: 'main.cpp', c: 'main.c', python: 'main.py', java: 'Main.java' };
  const key = config.TEMPLATE_PATH_KEYS[lang];
  const configured = String(config.cfg().get(key, '') || '').trim();
  let target = configured ? config.resolveTemplatePath(configured) : null;
  if (!target) {
    const dir = path.join(ctx.storageRoot, 'templates');
    target = path.join(dir, fileNames[lang]);
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!fs.existsSync(target)) fs.writeFileSync(target, workspaceCore.DEFAULT_TEMPLATES[lang], { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    vscode.window.showErrorMessage('创建模板文件失败：' + (error && error.message ? error.message : error));
    return;
  }
  const stored = target;
  await config.cfg().update(key, stored, vscode.ConfigurationTarget.Global);
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(target));
  await vscode.window.showTextDocument(doc, { preview: false, viewColumn: ctx.sourceViewColumn() });
  ctx.log(`已启用 ${config.TEMPLATE_LABELS[lang]} 模板：${stored}`);
  vscode.window.showInformationMessage(`已启用 ${config.TEMPLATE_LABELS[lang]} 模板：${stored}（编辑保存后，新建题目会直接使用该模板）`);
  if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
}

/** 清除所有按语言的自定义模板，恢复内置模板。 */
async function resetTemplates(ctx) {
  const keys = [...Object.values(config.TEMPLATE_PATH_KEYS), 'template.path'];
  for (const key of keys) {
    try {
      await config.cfg().update(key, undefined, vscode.ConfigurationTarget.Global);
    } catch (error) {
      ctx.log(`重置模板设置失败 ${key}：${error.message}`);
    }
  }
  vscode.window.showInformationMessage('已恢复全部内置代码模板（自定义模板文件仍保留在磁盘上，可再次启用）。');
  if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
}

module.exports = {
  buildSettingsState,
  saveSettings,
  resetSettings,
  manageTemplates,
  resetTemplates,
};
