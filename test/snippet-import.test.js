'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { parseFiles, planImport, serialize } = require('../src/core/snippet-import');
const { emptyLibrary } = require('../src/core/code-library');
const { CodeLibrary } = require('../src/application/code-library');
const { preview, exportLibrary } = require('../src/application/library-transfer');

const entry = { kind:'snippet', name:'树', language:'cpp', code:'int n;\r\n', id:'s1' };
const parse = data => parseFiles([{ name:'data.json', text:JSON.stringify(data) }]);
const att = items => parse({ format:'att-code-library',version:1,items });
test('四种源码、VS Code 数组和字符串、作用域及占位符保持纯文本', () => {
  const files = ['p.py','q.cpp','r.c','Main.java'].map(name => ({ name, text: '中文\r\n$1' }));
  const parsed = parseFiles(files, { kind:'template' });
  assert.deepEqual(parsed.items.map(x => x.value.language), ['python','cpp','c','java']);
  assert.ok(parsed.items.every(x => x.value.kind === 'template' && x.value.code === '中文\r\n$1'));
  const data = { word:{ scope:'python,cpp', body:['a','${1:value}'], prefix:['try','b'] },
    x:{ body:'x', prefix:'short' }, bad:{ body:[null] } };
  const result = parseFiles([{ name:'example.code-snippets', text:JSON.stringify(data) }]);
  assert.equal(result.items[0].value.language,'python');
  assert.equal(result.items[0].value.code, 'a\n${1:value}');
  assert.equal(result.items[0].value.snippetMode,false);
  assert.equal(result.items[1].value.code,'x');
  assert.equal(result.invalid,1);
  assert.equal(result.warnings,1);
});

test('校验格式、版本、字段、大小和重复 ID/代码/同名策略', () => {
  assert.throws(() => parse({format:'att-code-library',version:2,items:[]}));
  assert.throws(() => parseFiles([{name:'x.json',text:'{'}]));
  assert.throws(() => parseFiles(Array(201).fill({})));
  const bad = ['language','id','tags','variables','name','category','uses'].map(key => ({ ...entry,[key]:null }));
  bad.push({...entry,code:'a'.repeat(524289)},{...entry,id:'../escape'});
  assert.equal(att(bad).invalid,bad.length);
  const data = { ...emptyLibrary(), items:[entry] };
  const parsed = att([{...entry,id:'s2',code:'new'}, {...entry,id:'s3',name:'重复正文'}, {...entry,name:'新名称',code:'updated'}]);
  const plan = policy => planImport(data,parsed,policy,()=>'copy');
  assert.equal(plan('skip').counts.skipped,3);
  assert.equal(plan('skip').counts.duplicates,1);
  assert.equal(plan('both').draft.items.length,4);
  assert.equal(plan('both').draft.items[1].name,'树 (2)');
  assert.equal(plan('overwrite').draft.items[0].code,'updated');
  assert.equal(data.items[0].code,entry.code);
});

test('取消与预览无落盘，ATT JSON 备份恢复保留 ID、分类、正文和默认，排除额外字段', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'att-import-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const open = name => new CodeLibrary(path.join(root,name), path.resolve(__dirname,'../resources'));
  const a = open('A'), b = open('B'), file = path.join(root,'backup.json');
  a.category('','我的分类','');
  const id = a.save({...entry,kind:'template',category:'我的分类',extra:'unrelated'},a.snapshot().version);
  a.favorite(id,a.snapshot().version);
  a.used(id);
  a.setDefault(id,a.snapshot().version);
  exportLibrary(a,file,undefined,false,a.snapshot().version);
  assert.ok(!fs.readFileSync(file,'utf8').includes('unrelated'));
  assert.ok(!serialize([{...entry,path:'unrelated'}]).includes('unrelated'));
  assert.throws(() => exportLibrary(a,a.storage.file,[id],true,a.snapshot().version));
  const plan = preview(b,[file],{})('skip');
  assert.equal(plan.counts.added,1);
  assert.ok(!fs.existsSync(b.storage.file));
  plan.commit();
  assert.deepEqual(b.selected('cpp'),a.selected('cpp'));
  assert.throws(() => plan.commit(),/更新/);
  const raw = path.join(root,'copy.cpp');
  exportLibrary(b,raw,[id],true,b.snapshot().version);
  assert.equal(fs.readFileSync(raw,'utf8'),entry.code);
});
