'use strict';

const vscode = require('vscode');
const config = require('../config');
const { capture } = require('../application/snippet-insertion');
const { preview, exportLibrary } = require('../application/library-transfer');
const { check } = require('../core/code-library');
const { renderTemplate } = require('../core/template-variables');
const { SOURCE_FILE_BY_LANGUAGE } = require('../core/workspace');
const { openPanel } = require('../code-library-panel');
const { used, newFile, insert, quickPick, saveEditor, completions, split } = require('./snippet-editor');

const confirm = async (question, action) =>
  await vscode.window.showWarningMessage(question, { modal: true }, action) === action;

async function importFiles(lib, live, preferred) {
  const paths = await vscode.window.showOpenDialog({ canSelectMany: true, title: '选择 ATT 备份、源码或 VS Code snippets',
    filters: { '代码与备份': ['cpp','cc','cxx','c','java','py','json','code-snippets'] } });
  if (!paths?.length || !live()) return;
  check(paths.every(p => p.scheme === 'file'), '请选择本地文件');
  let kind = 'snippet', language = preferred || config.templateLanguage();
  if (paths.some(p => !/\.(json|code-snippets)$/i.test(p.fsPath))) {
    const choice = await vscode.window.showQuickPick(['算法片段','完整模板'], { title: '源码文件导入为' });
    if (!choice || !live()) return;
    kind = choice === '完整模板' ? 'template' : 'snippet';
  }
  if (paths.some(p => /\.(json|code-snippets)$/i.test(p.fsPath))) {
    const choice = await vscode.window.showQuickPick([language, ...Object.keys(config.TEMPLATE_LABELS).filter(l => l !== language)],
      { title: '无语言声明的 VS Code 片段使用（ATT 备份保留原语言）' });
    if (!choice || !live()) return;
    language = choice;
  }
  const plan = preview(lib, paths.map(p => p.fsPath), { kind, language });
  const options = [['skip','跳过冲突和重复'], ['both','保留两份'], ['overwrite','覆盖同名或同 ID，跳过歧义和纯代码重复']].map(([policy, label]) => {
    const { counts: c } = plan(policy);
    return { label, policy, detail: '共 ' + c.total + ' · 新增 ' + c.added + ' · 重复 ' + c.duplicates + ' · 冲突 ' + c.conflicts +
      ' · 无效 ' + c.invalid + ' · 跳过 ' + c.skipped + ' · 覆盖 ' + c.replaced + ' · 设置默认 ' + c.defaults };
  });
  const choice = await vscode.window.showQuickPick(options, { title: '导入预览 · 选择冲突处理方式' });
  if (!choice || !live()) return;
  const result = plan(choice.policy);
  const notice = result.counts.warnings ? '\nVS Code 片段按纯文本导入。多语言或前缀取首个可用值，文件条件不保留。请核对后手动启用占位符。' : '';
  if (!await confirm(choice.detail + notice, '确认导入') || !live()) return;
  result.commit();
  vscode.window.setStatusBarMessage('ATT · 导入完成', 3000);
}

async function exportFiles(lib, live, ids, version) {
  let raw = false;
  if (ids?.length === 1) {
    const choice = await vscode.window.showQuickPick(['ATT JSON','独立源码文件'], { title: '导出格式' });
    if (!choice || !live()) return;
    raw = choice === '独立源码文件';
  }
  const ext = raw ? SOURCE_FILE_BY_LANGUAGE[lib.get(ids[0]).language].split('.').pop() : 'json';
  const uri = await vscode.window.showSaveDialog({ title: raw ? '导出源码' : '导出 ATT 代码库', filters: { 'ATT': [ext] } });
  if (!uri || !live()) return;
  check(uri.scheme === 'file', '请选择本地文件');
  exportLibrary(lib, uri.fsPath, ids, raw, version);
  vscode.window.setStatusBarMessage('ATT · 导出完成', 3000);
}

function registerCodeLibrary(reg, ctx) {
  const lib = ctx.codes;
  let session, target, timer, filters, initial, draft, closed = false, seen, stale = false;
  const disposables = new Set();
  const live = () => !closed && !ctx._disposed;
  const own = fn => { disposables.add(fn); return () => disposables.delete(fn); };
  const report = error => {
    const message = error.code ? '本地文件操作失败，请核对权限、路径和文件大小。' : error.message;
    if (session) session.post({ type: 'toast', message });
    if (live()) vscode.window.showErrorMessage(message);
  };
  function refresh(focus) {
    if (!session?.surface || !live()) return;
    const result = lib.list({ ...filters, prefer: config.snippetOptions().prefer ? target?.doc.languageId : '' });
    seen = result.version;
    const rows = result.rows, total = rows.length;
    const focusIndex = focus ? rows.findIndex(row => row.id === focus) : -1;
    const limit = Math.min(total, Math.max(80, Number(filters.limit) || 80, focusIndex + 1));
    const all = lib.snapshot().rows;
    const counts = [all.length, ...['template','snippet'].map(k => all.filter(x => x.kind === k).length),
      all.filter(x => x.favorite).length, all.filter(x => x.lastUsed).length, all.filter(x => !x.builtin).length];
    session.post({ ...result, type: 'list', counts, total, rows: rows.slice(0, limit), focus,
      target: stale ? '已失效，请从源码重新打开' : target?.doc.fileName.split(/[\\/]/).pop() });
  }
  function show(view = {}) {
    if (draft && view.create) throw new Error('请先保存或取消未完成的编辑。');
    const active = capture(vscode.window.activeTextEditor);
    if (active || !session) { target = active; stale = false; }
    initial = { ...view, language: target?.doc.languageId || config.templateLanguage() };
    filters = view.filters || {};
    if (session) {
      session.surface.reveal();
      session.post({ type: 'init', ...initial });
      return refresh();
    }
    const current = openPanel(ctx, msg => receive(current, msg), () => {
      clearInterval(timer);
      session = target = initial = filters = null;
      seen = undefined;
    });
    session = current;
    timer = setInterval(() => {
      try { if (session?.surface?.visible && lib.version() !== seen) refresh(); }
      catch (error) { clearInterval(timer); report(error); }
    }, 1250);
  }

  async function receive(current, msg) {
    const active = () => live() && session === current;
    if (!active()) return;
    const { type, id, version } = msg;
    try {
      if (type === 'ready') {
        current.post({ type: 'init', ...initial, draft });
        return refresh();
      }
      if (type === 'list') { filters = msg.filters || {}; return refresh(); }
      if (type === 'draft') { draft = msg.draft; return; }
      if (type === 'detail') {
        const row = lib.get(id);
        return current.post({ type, item: row, version: lib.snapshot().version,
          preview: row.kind === 'template' && row.variables ? renderTemplate(row, {}, SOURCE_FILE_BY_LANGUAGE[row.language]).text : undefined });
      }
      if (type === 'preview') {
        const text = renderTemplate(msg.item, {}, SOURCE_FILE_BY_LANGUAGE[msg.item.language]).text;
        return current.post({ type, text });
      }
      if (type === 'import') await importFiles(lib, active, target?.doc.languageId);
      else if (type === 'export') return await exportFiles(lib, active, msg.filtered ? lib.list(filters).rows.map(x => x.id) : msg.ids, version);
      else {
        if (!['save','delete','copy','favorite','default','reset','clear','category','batch','clipboard','newFile','insert'].includes(type)) return;
        check(lib.snapshot().version === version, '代码库已更新，请重新核对。编辑中的内容可另存为副本。');
        switch (type) {
          case 'save': {
            const saved = lib.save(msg.item, version, id);
            draft = null;
            filters = {};
            current.post({ type: 'saved' });
            return refresh(saved);
          }
          case 'delete': {
            const rows = msg.ids.map(key => lib.get(key));
            const extra = rows.some(row => row.isDefault) ? '默认模板将回退到旧文件或内置模板。' : '';
            if (!await confirm('删除选中的 ' + rows.length + ' 项？' + extra, '删除') || !active()) return;
            lib.remove(msg.ids, version);
            break;
          }
          case 'copy': {
            const copy = lib.copy(id, version);
            filters = {};
            current.post({ type: 'saved' });
            return refresh(copy);
          }
          case 'favorite': lib.favorite(id, version); break;
          case 'default': lib.setDefault(id, version); break;
          case 'reset': lib.reset(msg.language, version); break;
          case 'clear': lib.clearRecent(version); break;
          case 'category': {
            if (msg.remove) {
              if (!await confirm('删除分类？其中的条目将移入「其他」。', '删除') || !active()) return;
              lib.category(msg.from, '', version);
            } else {
              const name = await vscode.window.showInputBox({ prompt: '分类名称', value: msg.from || '' });
              if (!name || !active()) return;
              lib.category(msg.from, name, version);
            }
            if (filters.category === msg.from) filters.category = '';
            break;
          }
          case 'batch': {
            const value = msg.tags ? await vscode.window.showInputBox({ prompt: '替换标签（空格分隔，留空清空）' })
              : await vscode.window.showQuickPick(lib.list().categories, { title: '移动到分类' });
            if (value === undefined || !active()) return;
            lib.batch(msg.ids, msg.tags ? { tags: split(value) } : { category: value }, version);
            break;
          }
          case 'clipboard':
            await vscode.env.clipboard.writeText(lib.get(id).code);
            if (active()) { used(lib, id); current.post({ type: 'toast', message: '源码已复制' }); }
            break;
          case 'newFile': await newFile(lib, lib.get(id), active); break;
          case 'insert':
            check(!stale, '目标已变更，请从源码编辑器重新打开代码库。');
            await insert(lib, lib.get(id), target, () => active() && !stale);
            break;
          default: return;
        }
      }
      if (active()) {
        refresh(id);
        if (ctx.settingsPanel.exists) await ctx.settingsPanel.sendState();
      }
    } catch (error) { if (active()) report(error); }
  }

  const commands = {
    'templates.open': () => show(),
    'templates.create': () => show({ create: 'template' }),
    'templates.fromEditor': () => saveEditor(lib, 'template', live),
    'templates.setDefault': async () => {
      const { rows, version } = lib.list({ kind: 'template' });
      const pick = await vscode.window.showQuickPick(rows.map(row => ({ id: row.id, label: row.name,
        description: config.TEMPLATE_LABELS[row.language] + (row.isDefault ? ' · 当前默认' : '') })), { title: '为对应语言设置默认模板' });
      if (live() && pick) lib.setDefault(pick.id, version);
    },
    'snippets.open': () => show({ filters: { kind: 'snippet' } }),
    'snippets.create': () => show({ create: 'snippet' }),
    'snippets.fromSelection': () => saveEditor(lib, 'snippet', live),
    'snippets.insert': async () => {
      const dest = capture(vscode.window.activeTextEditor);
      const id = await quickPick(lib, dest, own);
      if (live() && id) await insert(lib, lib.get(id), dest, live);
    },
    'snippets.favorites': () => show({ filters: { favorite: true } }),
    'snippets.recent': () => show({ filters: { recent: true } }),
    'snippets.import': () => importFiles(lib, live),
    'snippets.export': () => exportFiles(lib, live, undefined, lib.snapshot().version),
  };
  for (const [key, run] of Object.entries(commands)) reg('att.' + key, async () => {
    if (!live()) return vscode.window.showWarningMessage('存储目录已更改，请重新加载窗口。');
    try {
      lib.guard();
      const result = await run();
      if (live() && session && seen !== undefined && seen !== lib.version()) refresh();
      if (live() && ctx.settingsPanel.exists && /setDefault|import/.test(key)) await ctx.settingsPanel.sendState();
      return result;
    } catch (error) { report(error); }
  });
  if (vscode.languages?.registerCompletionItemProvider) {
    const provider = completions(lib, live);
    const record = vscode.commands.registerCommand('att._completionUsed', (id, uri, version) => {
      const doc = vscode.window.activeTextEditor?.document;
      if (live() && doc?.uri.toString() === uri && doc.version > version) used(lib, id);
    });
    const change = vscode.window.onDidChangeActiveTextEditor(editor => {
      if (session && editor && target && editor !== target.editor) stale = true;
    });
    own(() => { change.dispose(); record.dispose(); provider.dispose(); });
  }
  return {
    get session() { return session; },
    dispose() {
      closed = true;
      session?.surface?.dispose();
      clearInterval(timer);
      for (const release of disposables) release();
      disposables.clear();
      target = draft = null;
    },
  };
}

module.exports = { registerCodeLibrary };
