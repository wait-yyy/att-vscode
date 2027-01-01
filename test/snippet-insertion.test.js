'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { capture, valid, duplicate, prepareInsertion, dedent, completionPrefix } = require('../src/application/snippet-insertion');
const options = {};
const window = { showWarningMessage: async () => undefined };
const host = { window, EndOfLine: { CRLF:2 }, workspace: { getConfiguration: () => ({ get: (k,d) => options[k] ?? d }) },
  Selection: class { constructor(p) { this.start = p; } }, SnippetString: class { constructor(value) { this.value = value; } } };
let insert;
const load = Module._load;
try {
  Module._load = function (id, ...args) { return id === 'vscode' ? host : load.call(this,id,...args); };
  ({ insert } = require('../src/controllers/snippet-editor'));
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
