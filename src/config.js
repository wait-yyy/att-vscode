'use strict';

// VS Code 配置读取。只依赖 vscode，不包含业务逻辑。

const vscode = require('vscode');
const path = require('node:path');

const SECRET_KEY = 'att.ai.apiKey';

function cfg() {
  return vscode.workspace.getConfiguration('att');
}

function compilerSettings() {
  const c = cfg();
  return {
    cppStandard: c.get('compiler.cppStandard', 'gnu++23'),
    cStandard: c.get('compiler.cStandard', 'c11'),
    stackSizeMb: c.get('compiler.stackSizeMb', 256),
    extraArgs: c.get('compiler.extraArgs', []),
  };
}

function templateLanguage() {
  const value = cfg().get('template.language', 'cpp');
  return ['cpp', 'c', 'python', 'java'].includes(value) ? value : 'cpp';
}

/**
 * 解析模板文件路径（绝对路径或相对工作区）。未配置或文件不存在时返回 null（使用内置模板）。
 */
function templateText() {
  const value = String(cfg().get('template.path', '') || '').trim();
  if (!value) return null;
  let resolved = value;
  if (!path.isAbsolute(value)) {
    const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
    if (!folder) return null;
    resolved = path.join(folder.uri.fsPath, value);
  }
  try {
    return require('node:fs').readFileSync(resolved, 'utf8');
  } catch {
    return null;
  }
}

function companionSettings() {
  const c = cfg();
  const port = Number(c.get('companion.port', 27121));
  return {
    enabled: c.get('companion.enabled', true) !== false,
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 27121,
    autoOpen: c.get('companion.autoOpen', true) !== false,
  };
}

function autoOpenPanel() {
  return cfg().get('panel.autoOpen', true) !== false;
}

function cphSubmitLanguageId() {
  const value = Number(cfg().get('cphSubmit.languageId', 54));
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 54;
}

/**
 * 读取 AI 配置：API Key 优先取 SecretStorage（命令设置），其次设置项 att.ai.apiKey / 环境变量。
 * @param {vscode.ExtensionContext} extContext
 */
async function getLLMConfig(extContext) {
  const llm = require('./engine/services/llm');
  const c = cfg();
  const secret = await extContext.secrets.get(SECRET_KEY);
  const apiKey = String(secret || c.get('ai.apiKey', '') || process.env.LLM_API_KEY || '').trim();
  return llm.normalizeLLMConfig({
    provider: c.get('ai.provider', 'openai'),
    apiKey,
    baseUrl: c.get('ai.baseUrl', 'https://api.deepseek.com'),
    model: c.get('ai.model', 'deepseek-flash'),
    temperature: c.get('ai.temperature', 0.3),
  });
}

module.exports = {
  SECRET_KEY,
  cfg,
  compilerSettings,
  templateLanguage,
  templateText,
  companionSettings,
  autoOpenPanel,
  cphSubmitLanguageId,
  getLLMConfig,
};
