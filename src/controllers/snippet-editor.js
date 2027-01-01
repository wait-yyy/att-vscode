'use strict';

const vscode = require('vscode');
const config = require('../config');
const { languages, check } = require('../core/code-library');
const { capture, valid, prepareInsertion, duplicate, completionPrefix, dedent } = require('../application/snippet-insertion');
const { SOURCE_FILE_BY_LANGUAGE } = require('../core/workspace');
const { renderTemplate } = require('../core/template-variables');

const label = lang => config.TEMPLATE_LABELS[lang];
const split = text => text.split(/[,，\s]+/).filter(Boolean);

function used(lib, id) {
  try { lib.used(id, config.snippetOptions().recent); }
  catch { vscode.window.showWarningMessage('操作已完成，未能保存使用记录。'); }
}

async function newFile(lib, item, live) {
  const { text, cursor } = item.kind === 'template' ? renderTemplate(item, {}, SOURCE_FILE_BY_LANGUAGE[item.language]) : { text: item.code };
  const doc = await vscode.workspace.openTextDocument({ language: item.language, content: text });
  if (!live()) return;
  await vscode.window.showTextDocument(doc, { preview: false,
    selection: cursor && new vscode.Selection(cursor.line, cursor.character, cursor.line, cursor.character) });
  if (live()) used(lib, item.id);
}

async function chooseTarget(item, lib, live) {
  const options = vscode.window.visibleTextEditors.map(capture).filter(Boolean)
    .map(target => ({ label: target.doc.fileName, description: label(target.doc.languageId), target }));
  const pick = await vscode.window.showQuickPick([{ label: '新建未保存文件', create: true }, ...options], { title: '选择插入位置' });
  if (!live()) return;
  if (pick?.create) await newFile(lib, item, live);
  return pick?.target;
}

async function insert(lib, item, target, live) {
  if (!target) target = await chooseTarget(item, lib, live);
  if (!target || !live()) return;
  const verify = () => {
    check(live() && valid(target, vscode.window.activeTextEditor, vscode.window.visibleTextEditors),
      '目标编辑器、选区或文档版本已变更。请返回源码重新发起插入。');
    lib.guard();
  };
  verify();
  const { doc, selection } = target;
  const before = doc.lineAt(selection.start.line).text.slice(0, selection.start.character);
  const text = prepareInsertion(item.code, before, doc.eol === vscode.EndOfLine.CRLF);
  const warning = config.snippetOptions().duplicates && (duplicate(doc.getText(), text) || duplicate(doc.getText(), item.code));
  const mismatch = item.language !== doc.languageId;
  if (warning || mismatch) {
    const reason = [mismatch && label(item.language) + ' 与目标语言 ' + label(doc.languageId) + ' 不同', warning?.reason].filter(Boolean).join('，');
    const choice = await vscode.window.showWarningMessage(reason, { modal: true, detail: item.dependencies || '请核对目标文件' },
      '继续插入', ...(warning ? ['查看位置'] : []));
    verify();
    if (choice === '查看位置' && warning) {
      target.editor.revealRange(doc.lineAt(warning.line).range, vscode.TextEditorRevealType.InCenter);
      return;
    }
    if (choice !== '继续插入') return;
  }
  if (!vscode.window.activeTextEditor) {
    await vscode.window.showTextDocument(doc, { viewColumn: target.editor.viewColumn, preview: false });
  }
  verify();
  const options = { undoStopBefore: true, undoStopAfter: true };
  const ok = item.snippetMode
    ? await target.editor.insertSnippet(new vscode.SnippetString(item.code), selection, options)
    : await target.editor.edit(edit => edit.replace(selection, text), options);
  check(ok, '编辑器未接受插入，请检查文档状态。');
  if (!item.snippetMode && !doc.isClosed && doc.version === target.version + 1) {
    const pos = doc.positionAt(doc.offsetAt(selection.start) + text.length);
    target.editor.selection = new vscode.Selection(pos, pos);
  }
  if (live()) used(lib, item.id);
  if (item.dependencies) vscode.window.setStatusBarMessage('ATT · 依赖 ' + item.dependencies, 7000);
}

async function saveEditor(lib, kind, live) {
  const target = capture(vscode.window.activeTextEditor);
  check(target, '请先打开支持的源码编辑器');
  const snippet = kind === 'snippet';
  const code = snippet ? dedent(target.doc.getText(target.selection)) : target.doc.getText();
  check(code.trim(), snippet ? '请先选择代码' : '文件为空');
  const { version, categories } = lib.list();
  const name = await vscode.window.showInputBox({ prompt: snippet ? '片段名称' : '模板名称', ignoreFocusOut: true });
  if (!name || !live()) return;
  const category = await vscode.window.showQuickPick([snippet ? '其他' : '竞赛模板', ...categories.filter(c => c !== (snippet ? '其他' : '竞赛模板'))],
    { title: '选择分类', ignoreFocusOut: true });
  if (!category || !live()) return;
  const tags = await vscode.window.showInputBox({ prompt: '标签（可选，空格分隔）' });
  if (tags === undefined || !live()) return;
  const prefix = snippet ? await vscode.window.showInputBox({ prompt: '快捷前缀（可选，如 dsu）' }) : '';
  if (prefix === undefined || !live()) return;
  check(valid(target, vscode.window.activeTextEditor, vscode.window.visibleTextEditors), '编辑器已变更，请重新保存');
  const id = lib.save({ language: target.doc.languageId, name, category, tags: split(tags), prefix, code, kind }, version);
  vscode.window.setStatusBarMessage('ATT · 已保存 ' + name, 3500);
  return id;
}

function quickPick(lib, target, register) {
  const picker = vscode.window.createQuickPick();
  const prefer = target?.doc.languageId;
  let language = config.snippetOptions().prefer ? prefer : '';
  const toggle = { iconPath: new vscode.ThemeIcon('globe'), tooltip: '切换当前语言 / 所有语言' };
  picker.buttons = prefer ? [toggle] : [];
  picker.placeholder = '搜索名称、英文别名、标签或前缀';
  const refresh = () => {
    picker.title = 'ATT · 插入算法片段 · ' + (label(language) || '所有语言');
    picker.items = lib.list({ kind: 'snippet', language, prefer, query: picker.value }).rows.map(row => ({
      id: row.id, alwaysShow: true, label: (row.favorite ? '★ ' : '') + row.name,
      description: [label(row.language), row.category, row.time, row.prefix].filter(Boolean).join(' · '),
      detail: row.description,
    }));
  };
  return new Promise((resolve, reject) => {
    let finished = false;
    function finish(id, error) {
      if (finished) return;
      finished = true;
      unregister();
      picker.dispose();
      if (error) reject(error);
      else resolve(id);
    }
    const unregister = register(() => finish());
    function update() {
      try { refresh(); } catch (error) { finish(null, error); }
    }
    picker.onDidChangeValue(() => { if (!finished) update(); });
    picker.onDidTriggerButton(() => { language = language ? '' : prefer; update(); });
    picker.onDidAccept(() => finish(picker.selectedItems[0]?.id));
    picker.onDidHide(() => finish());
    update();
    if (!finished) picker.show();
  });
}

function matchesSnippet(row, language, prefix, word) {
  return row.kind === 'snippet' && row.language === language && row.prefix && (prefix + row.prefix).startsWith(word);
}

function completions(lib, live) {
  let options = config.snippetOptions();
  const settings = vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('att.snippets')) options = config.snippetOptions();
  });
  const provider = vscode.languages.registerCompletionItemProvider(languages, {
    provideCompletionItems(document, position) {
      const word = completionPrefix(document.lineAt(position.line).text.slice(0, position.character), options);
      if (!word || !live()) return [];
      const start = position.translate(0, -word.length);
      const snapshot = lib.snapshot();
      const rows = snapshot.rows.filter(row => matchesSnippet(row, document.languageId, options.prefix, word));
      return rows.map(row => {
        const key = options.prefix + row.prefix;
        const suggestion = new vscode.CompletionItem({ label: key, description: row.name + (row.builtin ? ' · 内置' : ' · 个人') }, vscode.CompletionItemKind.Snippet);
        suggestion.range = new vscode.Range(start, position);
        suggestion.detail = [row.name, label(row.language), row.description, row.time].filter(Boolean).join(' · ');
        suggestion.sortText = 'zz_' + key;
        const item = lib.readItem(snapshot, row.id);
        suggestion.insertText = item.snippetMode ? new vscode.SnippetString(item.code) : item.code;
        suggestion.command = { title: '记录片段使用', command: 'att._completionUsed',
          arguments: [row.id, document.uri.toString(), document.version] };
        suggestion.attId = row.id;
        return suggestion;
      });
    },
    resolveCompletionItem(suggestion) {
      if (!live()) return;
      const item = lib.get(suggestion.attId);
      suggestion.documentation = new vscode.MarkdownString().appendText(item.dependencies).appendCodeblock(item.code, item.language);
      return suggestion;
    },
  }, '_');

  // 下划线属于标识符。已有补全列表可能只在首字母时查询一次，完整前缀刚输入时需要重新请求。
  const trigger = vscode.workspace.onDidChangeTextDocument(async ({ document, contentChanges, reason }) => {
    if (!live() || !options.enabled || reason || contentChanges.length !== 1 || !languages.includes(document.languageId)) return;
    const { text, range } = contentChanges[0];
    if (!range.isEmpty || !text.includes(options.prefix.at(-1)) || !/^[a-zA-Z0-9_]+$/.test(text)) return;
    const editor = vscode.window.activeTextEditor;
    if (editor?.document !== document || editor.selections.length !== 1) return;
    const end = range.start.character + text.length;
    const word = completionPrefix(document.lineAt(range.start.line).text.slice(0, end), options);
    if (!word || word.length - text.length >= options.prefix.length) return;
    if (!vscode.workspace.getConfiguration('editor', document).get('suggestOnTriggerCharacters', true)) return;
    try {
      if (!lib.snapshot().rows.some(row => matchesSnippet(row, document.languageId, options.prefix, word))) return;
      await vscode.commands.executeCommand('hideSuggestWidget');
      if (live() && options.enabled && editor === vscode.window.activeTextEditor) {
        await vscode.commands.executeCommand('editor.action.triggerSuggest');
      }
    } catch { /* 自动补全失败时不打断源码输入。 */ }
  });
  return vscode.Disposable.from(provider, trigger, settings);
}

module.exports = { insert, saveEditor, quickPick, completions, newFile, used, split };
