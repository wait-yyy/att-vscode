'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { capture, valid, duplicate, prepareInsertion, dedent, completionPrefix } = require('../src/application/snippet-insertion');
const options = {};
const window = { showWarningMessage: async () => undefined };
const host = { window, EndOfLine: { CRLF:2 }, workspace: { getConfiguration: () => ({ get: (k,d) => options[k] ?? d }) },
  Selection: class { constructor(p) { this.start = p; } }, SnippetString: class { constructor(value) { this.value = value; } } };
let insert, completions;
const load = Module._load;
try {
  Module._load = function (id, ...args) { return id === 'vscode' ? host : load.call(this,id,...args); };
  ({ insert, completions } = require('../src/controllers/snippet-editor'));
} finally { Module._load = load; }

function setup() {
  const doc = { languageId:'cpp', uri:'untitled:1', eol:2, version:7, getText:()=>'    old',
    lineAt:() => ({ text:'    old' }), positionAt:x=>x, offsetAt:p=>p.character };
  const selection = { start:{line:0,character:4}, end:{line:0,character:7}, isEqual:other => other === selection };
  const calls = [];
  const editor = { selection, document:doc,
    async edit(fn,opts) {
      fn({replace:(range,text) => calls.push({range,text,opts})});
      doc.version++;
      return true;
    },
    async insertSnippet(text,range,opts) { calls.push({range,text,opts}); return true; } };
  window.activeTextEditor=editor;
  window.visibleTextEditors=[editor];
  const lib = { count:0, used(){this.count++;},guard(){} };
  const item = { language:'cpp', code:'中文😀$1\n\t\\d+${x}', id:'test' };
  const target = capture(editor);
  return { doc, editor, selection, calls, lib, item, target, run: () => insert(lib,item,target,()=>true) };
}

test('选区公共缩进、Tab、LF 和 CRLF、普通文本保留美元与反斜杠', async () => {
  assert.equal(dedent('\tint x;\r\n\t\tint y;'), 'int x;\r\n\tint y;');
  assert.equal(prepareInsertion('a\r\n  b','\t',false),'a\n\t  b');
  const { run,lib,calls,selection,editor } = setup();
  await run();
  assert.deepEqual(calls,[{range:selection,text:'中文😀$1\r\n    \t\\d+${x}',opts:{ undoStopBefore:true,undoStopAfter:true }}]);
  assert.equal(lib.count,1);
  assert.equal(editor.selection.start,4+calls[0].text.length);
});

test('Snippet 主动开启，保留占位符，取消、失败和目标失效不计数', async () => {
  const a = setup();
  a.item.snippetMode=true;
  await a.run();
  assert.equal(a.calls[0].text.value,a.item.code);
  for (const change of [x=>x.doc.version++, x=>x.doc.isClosed=true, x=>x.doc.uri='untitled:2',
    x=>x.editor.selection={}, ()=>window.visibleTextEditors=[], ()=>window.activeTextEditor={}]) {
    const x = setup();
    change(x);
    assert.equal(valid(x.target,window.activeTextEditor,window.visibleTextEditors),false);
    await assert.rejects(x.run(),/变更/);
    assert.equal(x.lib.count,0);
  }
  const b = setup();
  b.item.language='python';
  await b.run();
  b.item.language='cpp';
  b.item.code='old';
  await b.run();
  assert.equal(b.calls.length,0);
  b.editor.edit=async()=>false;
  b.item.code='new';
  await assert.rejects(b.run(),/未接受/);
  assert.equal(b.lib.count,0);
});

test('重复位置和同名声明提示，补全开关、专用前缀与普通输入隔离', () => {
  assert.equal(duplicate('a\r\nb\r\nc','b\nc').line,1);
  assert.match(duplicate('struct A {};','class A { int i; };').reason,/同名/);
  assert.match(duplicate('int solve() {}','void solve() {}').reason,/同名/);
  const opts = {enabled:true,prefix:'att_'};
  assert.equal(completionPrefix('  att_ds',opts),'att_ds');
  assert.equal(completionPrefix('att_ds',{...opts,enabled:false}),undefined);
  assert.equal(completionPrefix('letter_att_ds',opts),undefined);
  assert.equal(completionPrefix('word',opts),undefined);
});

test('完整前缀仅触发一次刷新，尊重语言、补全开关和实时修改的前缀', async t => {
  const { editor, doc } = setup();
  editor.selections = [editor.selection];
  const commands = [], disposed = [];
  const subscription = name => ({ dispose: () => disposed.push(name) });
  let changed, configure, provider;
  host.workspace.onDidChangeTextDocument = fn => { changed = fn; return subscription('input'); };
  host.workspace.onDidChangeConfiguration = fn => { configure = fn; return subscription('config'); };
  host.languages = { registerCompletionItemProvider(_, p) { provider = p; return subscription('provider'); } };
  host.commands = { executeCommand: async command => { commands.push(command); } };
  host.Disposable = { from: (...items) => ({ dispose: () => items.forEach(item => item.dispose()) }) };
  const rows = [{ kind: 'snippet', language: 'cpp', prefix: 'dsu' }, { kind: 'template', language: 'java', prefix: 'dsu' }];
  const registration = completions({ snapshot: () => ({ rows }) }, () => true);
  t.after(() => {
    delete options['snippets.prefix'];
    delete options['snippets.completion'];
    delete options.suggestOnTriggerCharacters;
  });
  async function type(line, text, reason) {
    doc.lineAt = () => ({ text: line });
    const range = { isEmpty: true, start: { line: 0, character: line.length - text.length } };
    await changed({ document: doc, contentChanges: [{ range, text }], reason });
    return commands.splice(0);
  }
  const refresh = ['hideSuggestWidget', 'editor.action.triggerSuggest'];
  assert.deepEqual(await type('  att_', '_'), refresh);
  assert.deepEqual(await type('att_dsu', 'att_dsu'), refresh);
  assert.deepEqual(await type('att_dsu_', '_'), []);
  assert.deepEqual(await type('letter_att_', '_'), []);
  assert.deepEqual(await type('att_', '_', 1), []);
  doc.languageId = 'java';
  assert.deepEqual(await type('att_', '_'), []);
  doc.languageId = 'cpp';
  const update = () => configure({ affectsConfiguration: key => key === 'att.snippets' });
  options['snippets.prefix'] = 'cp';
  update();
  assert.deepEqual(await type('att_', '_'), []);
  assert.deepEqual(await type('cp', 'p'), refresh);
  options.suggestOnTriggerCharacters = false;
  assert.deepEqual(await type('cp', 'p'), []);
  options.suggestOnTriggerCharacters = true;
  options['snippets.completion'] = false;
  update();
  assert.deepEqual(await type('cp', 'p'), []);
  assert.deepEqual(provider.provideCompletionItems(doc, { line: 0, character: 2 }), []);
  registration.dispose();
  assert.deepEqual(disposed.sort(), ['config', 'input', 'provider']);
});
