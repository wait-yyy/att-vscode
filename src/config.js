'use strict';

// VS Code 配置读取。只依赖 vscode，不包含业务逻辑。

const vscode = require('vscode');
const path = require('node:path');

const SECRET_KEY = 'att.ai.apiKey';
const COOKIES_SECRET_KEY = 'att.submit.cookies';
const ACCOUNTS_SECRET_KEY = 'att.submit.accounts';
const ACTIVE_ACCOUNTS_SECRET_KEY = 'att.submit.activeAccounts';

// 路径只在激活时读取一次，避免切换配置时把正在编辑的旧题写进新库。
let activeRoot;
function storageRoot() {
  if (!activeRoot) {
    const { libraryRoot } = require('./core/library');
    try {
      activeRoot = libraryRoot(cfg().inspect('storage.path')?.globalValue);
    } catch (error) {
      vscode.window.showErrorMessage(error.message + ' 当前窗口使用默认目录。');
      activeRoot = libraryRoot();
    }
  }
  return activeRoot;
}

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

const TEMPLATE_PATH_KEYS = {
  cpp: 'template.cppPath',
  c: 'template.cPath',
  python: 'template.pythonPath',
  java: 'template.javaPath',
};
const TEMPLATE_LABELS = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };

/** 把模板文件路径解析为绝对路径（相对路径按工作区根目录解析）。 */
function resolveTemplatePath(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (path.isAbsolute(raw)) return raw;
  if (/^\.att[\\/]templates[\\/]/i.test(raw)) return path.join(storageRoot(), raw.slice(5));
  const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  if (!folder) return null;
  return path.join(folder.uri.fsPath, raw);
}

/**
 * 读取指定语言的代码模板文本：按语言的模板路径 → 旧版通用 template.path → 都缺失时返回 null（使用内置模板）。
 * @param {string} [language]
 */
function legacyTemplate(language, warn) {
  const lang = Object.hasOwn(TEMPLATE_PATH_KEYS, language) ? language : templateLanguage();
  for (const key of [TEMPLATE_PATH_KEYS[lang], 'template.path']) {
    const configured = cfg().get(key, '');
    if (!configured) continue;
    try {
      const file = resolveTemplatePath(configured);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(require('node:fs').readFileSync(file));
      if (text.trim() && !text.includes('\0')) return { text, name: path.basename(file), source: key === 'template.path' ? '通用文件' : '语言文件' };
    } catch { /* 下一个候选 */ }
    warn?.(TEMPLATE_LABELS[lang] + ' 模板文件不存在、为空或不是有效 UTF-8，将尝试下一可用模板。');
  }
  return null;
}

function templateText(language) {
  return legacyTemplate(language)?.text ?? null;
}

function templateInfo(library) {
  return Object.keys(TEMPLATE_PATH_KEYS).map(language => {
    const configured = cfg().get(TEMPLATE_PATH_KEYS[language], '');
    const row = { language, label: TEMPLATE_LABELS[language], path: configured, resolved: resolveTemplatePath(configured) || '' };
    try {
      const chosen = library?.selected(language);
      if (chosen) return { ...row, name: chosen.name, source: chosen.builtin ? '内置 · 已选' : '个人模板库', custom: !chosen.builtin };
    } catch { row.warning = '代码库不可读'; }
    const file = legacyTemplate(language, () => { row.warning = '文件不可用'; });
    return { ...row, name: file?.name || TEMPLATE_LABELS[language] + ' 基础模板', source: file?.source || '内置',
      exists: !!file, custom: !!file };
  });
}

function snippetOptions() {
  const settings = cfg();
  const get = (key, fallback) => settings.get('snippets.' + key, fallback);
  const prefix = get('prefix', 'att_');
  return { enabled: get('completion', true), prefix: /^[A-Za-z_][a-zA-Z0-9_]{1,23}$/.test(prefix) ? prefix : 'att_',
    prefer: get('preferLanguage', true), duplicates: get('duplicates', true),
    recent: Math.min(500, Math.max(1, Math.floor(Number(get('recentLimit', 50)) || 50))) };
}

// 仅查询本扩展宿主可见的 CPH，不激活或改写其他扩展。
function cphSettings() {
  const installed = !!vscode.extensions.getExtension('DivyanshuAgrawal.competitive-programming-helper');
  const location = String(vscode.workspace.getConfiguration('cph').get('general.saveLocation', '') || '').trim();
  return {
    installed,
    cacheDir: path.isAbsolute(location) ? location : '',
    writeCphCache: !installed && cfg().get('cph.writeCache', true) !== false,
  };
}

function companionSettings() {
  const c = cfg();
  const port = Number(c.get('companion.port', 27121));
  return {
    enabled: c.get('companion.enabled', true) !== false,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null,
    autoOpen: c.get('companion.autoOpen', true) !== false,
  };
}

function autoOpenPanel() {
  return cfg().get('panel.autoOpen', true) !== false;
}

/** 题面面板与代码编辑器的左右排列：right（代码左/题面右）、left（题面左/代码右）、same（同一标签组）。 */
function panelSettings() {
  const value = cfg().get('panel.layout', 'right');
  return {
    layout: ['right', 'left', 'same'].includes(value) ? value : 'right',
    autoOpen: autoOpenPanel(),
  };
}

/** 独立文件模式：任意源文件即使没有题面，也可以运行测试/在测试侧边栏管理用例。 */
function standaloneSettings() {
  return { enabled: cfg().get('standalone.enabled', true) !== false };
}

/** 题库侧边栏的分类 / 排序设置。 */
function problemsSettings() {
  const c = cfg();
  const groupBy = String(c.get('problems.groupBy', 'origin') || 'origin');
  const sortBy = String(c.get('problems.sortBy', 'recent') || 'recent');
  return {
    groupBy: ['origin', 'source', 'list', 'folder', 'category', 'status', 'difficulty', 'tag', 'none'].includes(groupBy) ? groupBy : 'origin',
    sortBy: ['recent', 'id', 'title', 'difficulty', 'tests'].includes(sortBy) ? sortBy : 'recent',
    hideSolved: c.get('problems.hideSolved', false) === true,
  };
}

function cphSubmitLanguageId(language = 'cpp') {
  const setting = cfg().inspect?.('cphSubmit.languageId');
  const explicit = setting?.workspaceFolderValue ?? setting?.workspaceValue ?? setting?.globalValue;
  const fallback = { cpp: 54, c: 43, python: 70, java: 87 }[language] || 54;
  const value = Number(explicit);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function submitSettings() {
  const c = cfg();
  const timeout = Number(c.get('submit.pollTimeoutSec', 120));
  const interval = Number(c.get('submit.pollIntervalSec', 3));
  return {
    pollTimeoutMs: (Number.isFinite(timeout) && timeout > 0 ? timeout : 120) * 1000,
    pollIntervalMs: (Number.isFinite(interval) && interval > 0 ? interval : 3) * 1000,
    hduUsername: String(c.get('submit.hduUsername', '') || '').trim(),
    autoLogin: c.get('submit.autoLogin', true) !== false,
  };
}

/** 浏览器登录（通解）相关设置：自定义浏览器路径与等待登录超时。 */
function loginSettings() {
  const c = cfg();
  const timeout = Number(c.get('login.timeoutSec', 300));
  return {
    browserPath: String(c.get('login.browserPath', '') || '').trim(),
    useDefaultProfile: !!c.get('login.useDefaultProfile', false),
    timeoutSec: Number.isFinite(timeout) && timeout > 0 ? Math.max(30, Math.round(timeout)) : 300,
  };
}

// ===== 界面 / 行为设置 =====

function toNumberInRange(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** 面板与侧边栏的文字 / 排版设置（文字颜色、字号、行高、内容宽度、强调色）。 */
function uiSettings() {
  const c = cfg();
  const styles = ['auto', 'high-contrast', 'soft', 'custom'];
  const textStyle = styles.includes(c.get('ui.textStyle', 'auto')) ? c.get('ui.textStyle', 'auto') : 'auto';
  return {
    fontSize: toNumberInRange(c.get('ui.fontSize', 13), 13, 11, 20),
    codeFontSize: toNumberInRange(c.get('ui.codeFontSize', 12.5), 12.5, 10, 20),
    lineHeight: toNumberInRange(c.get('ui.lineHeight', 1.6), 1.6, 1.3, 2.2),
    contentMaxWidth: toNumberInRange(c.get('ui.contentMaxWidth', 940), 940, 640, 1600),
    textStyle,
    textColor: String(c.get('ui.textColor', '') || '').trim(),
    mutedColor: String(c.get('ui.mutedColor', '') || '').trim(),
    accentColor: String(c.get('ui.accentColor', '') || '').trim(),
  };
}

function crawlSettings() {
  const c = cfg();
  return {
    openAfterCrawl: c.get('crawl.openAfterCrawl', true) !== false,
    createListFolder: c.get('crawl.createListFolder', true) !== false,
    translate: c.get('crawl.translate', true) !== false,
    useAI: c.get('crawl.useAI', true) !== false,
  };
}

function accountSettings() {
  return { rememberPassword: cfg().get('account.rememberPassword', true) !== false };
}

function kouhuSettings() {
  const value = cfg().get('kouhu.language', 'auto');
  return { language: ['auto', 'cpp', 'c', 'python', 'java'].includes(value) ? value : 'auto' };
}

function testsSettings() {
  return { autoRunOnSave: cfg().get('tests.autoRunOnSave', false) === true };
}

function statusBarVisible() {
  return cfg().get('statusBar.show', true) !== false;
}

/** 读取包在 JSON 里的安全存储映射。 */
async function readSecretJson(extContext, key) {
  const raw = await extContext.secrets.get(key);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// ===== 多 OJ 账号（本地安全存储，可多账号切换） =====

/**
 * 所有已保存账号：{ [oj]: [{ id, username, password, cookie, updatedAt }] }。
 * 账号与 Cookie / 密码都保存在 VS Code SecretStorage，不会写入 settings.json。
 */
async function getAccounts(extContext) {
  const map = await readSecretJson(extContext, ACCOUNTS_SECRET_KEY);
  const out = {};
  for (const [oj, list] of Object.entries(map)) {
    if (!Array.isArray(list)) continue;
    out[oj] = list
      .filter((item) => item && typeof item === 'object' && item.id)
      .map((item) => ({
        id: String(item.id),
        username: String(item.username || ''),
        password: String(item.password || ''),
        cookie: String(item.cookie || ''),
        updatedAt: Number(item.updatedAt) || 0,
      }));
  }
  return out;
}

async function writeAccounts(extContext, map) {
  await extContext.secrets.store(ACCOUNTS_SECRET_KEY, JSON.stringify(map || {}));
}

async function getAccountsFor(extContext, oj) {
  const map = await getAccounts(extContext);
  return map[oj] || [];
}

/**
 * 新增或更新一个账号（同 oj 下按账号名 id 去重）。保存成功后自动设为该 OJ 的当前账号。
 * @returns {Promise<{ id: string, username: string, password: string, cookie: string, updatedAt: number }>}
 */
async function saveAccount(extContext, oj, input = {}) {
  const map = await getAccounts(extContext);
  const list = Array.isArray(map[oj]) ? map[oj] : [];
  const username = String(input.username || '').trim();
  const id = String(input.id || username || `local-${Date.now().toString(36)}`).trim();
  const existing = list.find((item) => item.id === id || (username && item.username.toLowerCase() === username.toLowerCase()));
  const password = input.password === undefined ? (existing ? existing.password : '') : String(input.password || '');
  const cookie = input.cookie === undefined ? (existing ? existing.cookie : '') : String(input.cookie || '').trim();
  const account = {
    id: existing ? existing.id : id,
    username: username || (existing ? existing.username : ''),
    password,
    cookie,
    updatedAt: Date.now(),
  };
  if (existing) Object.assign(existing, account);
  else list.push(account);
  map[oj] = list;
  await writeAccounts(extContext, map);
  await setActiveAccountId(extContext, oj, account.id);
  return account;
}

async function removeAccount(extContext, oj, id) {
  const map = await getAccounts(extContext);
  const list = Array.isArray(map[oj]) ? map[oj] : [];
  const next = list.filter((item) => item.id !== id);
  map[oj] = next;
  await writeAccounts(extContext, map);
  const active = await readSecretJson(extContext, ACTIVE_ACCOUNTS_SECRET_KEY);
  if (active[oj] === id) {
    if (next.length) active[oj] = next[0].id;
    else delete active[oj];
    await extContext.secrets.store(ACTIVE_ACCOUNTS_SECRET_KEY, JSON.stringify(active));
  }
  return next;
}

async function getActiveAccountId(extContext, oj) {
  const active = await readSecretJson(extContext, ACTIVE_ACCOUNTS_SECRET_KEY);
  return String(active[oj] || '');
}

async function setActiveAccountId(extContext, oj, id) {
  const active = await readSecretJson(extContext, ACTIVE_ACCOUNTS_SECRET_KEY);
  if (id) active[oj] = String(id);
  else delete active[oj];
  await extContext.secrets.store(ACTIVE_ACCOUNTS_SECRET_KEY, JSON.stringify(active));
}

/** 当前选中的账号；没有选中时返回该 OJ 最近更新的账号。 */
async function getActiveAccount(extContext, oj) {
  const list = await getAccountsFor(extContext, oj);
  if (!list.length) return null;
  const id = await getActiveAccountId(extContext, oj);
  return list.find((item) => item.id === id) || list.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

/** 当前账号 Cookie 优先，其次旧版「单 Cookie」映射。 */
async function getEffectiveCookie(extContext, oj) {
  const account = await getActiveAccount(extContext, oj);
  if (account && account.cookie) return account.cookie;
  const map = await getSubmitCookies(extContext);
  return String(map[oj] || '');
}

/** 读取所有 OJ 的登录 Cookie（保存在 VS Code 安全存储里的 JSON 映射）。 */
async function getSubmitCookies(extContext) {
  const raw = await extContext.secrets.get(COOKIES_SECRET_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function getSubmitCookie(extContext, oj) {
  return getEffectiveCookie(extContext, oj);
}

async function setSubmitCookie(extContext, oj, cookie) {
  const map = await getSubmitCookies(extContext);
  const value = String(cookie || '').trim();
  if (value) map[oj] = value;
  else delete map[oj];
  await extContext.secrets.store(COOKIES_SECRET_KEY, JSON.stringify(map));
  return map;
}

// 命令只在 VS Code 安全存储中设置或清除密钥。
async function setApiKey(extContext, key) {
  if (key) await extContext.secrets.store(SECRET_KEY, key);
  else await extContext.secrets.delete(SECRET_KEY);
}

/** 优先读取 SecretStorage，保留旧版设置项和环境变量的读取顺序。 */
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
  COOKIES_SECRET_KEY,
  ACCOUNTS_SECRET_KEY,
  ACTIVE_ACCOUNTS_SECRET_KEY,
  cfg,
  storageRoot,
  compilerSettings,
  templateLanguage,
  templateText, legacyTemplate, snippetOptions,
  templateInfo,
  resolveTemplatePath,
  TEMPLATE_PATH_KEYS,
  TEMPLATE_LABELS,
  companionSettings,
  cphSettings,
  autoOpenPanel,
  panelSettings,
  standaloneSettings,
  problemsSettings,
  cphSubmitLanguageId,
  submitSettings,
  loginSettings,
  uiSettings,
  crawlSettings,
  accountSettings,
  kouhuSettings,
  testsSettings,
  statusBarVisible,
  getAccounts,
  getAccountsFor,
  saveAccount,
  removeAccount,
  getActiveAccountId,
  setActiveAccountId,
  getActiveAccount,
  getEffectiveCookie,
  getSubmitCookies,
  getSubmitCookie,
  setSubmitCookie,
  getLLMConfig,
  setApiKey,
};
