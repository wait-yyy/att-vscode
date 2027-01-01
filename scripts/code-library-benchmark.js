'use strict';

// 只生成临时题库。计时覆盖真实 JSON 仓储和摘要序列化，不含 Webview 渲染。
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { CodeLibrary } = require('../src/application/code-library');
const { prepareInsertion } = require('../src/application/snippet-insertion');
const { Store } = require('../src/core/store');
const { emptyLibrary, entry } = require('../src/core/code-library');
const { writeJson } = require('../src/infrastructure/storage/files');

function time(fn, n = 1) {
  const results = [];
  for (let i=0; i<n; i++) {
    const start = performance.now();
    fn(i);
    results.push(performance.now()-start);
  }
  return +results.sort((a,b) => a-b)[Math.floor(n/2)].toFixed(3);
}

function run(problems, templates, snippets, categories) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'att-code-bench-'));
  const open = () => new CodeLibrary(root, path.resolve(__dirname,'../resources'));
  try {
    const store = new Store({ root });
    store.saveProblems(Array.from({length:problems},(_,i) => ({id:i+1,title:'模拟题'+i,tests:[]})));
    const data = emptyLibrary();
    data.categories = Array.from({length:categories},(_,i) => '模拟分类'+i);
    const code = '    int a = 42;\n'.repeat(40);
    for (let i=0;i<templates+snippets;i++) {
      data.items.push(entry({name:'算法 ' + i, language:'cpp', category:data.categories[i%categories],
        tags:['DP','标签'+(i%7)],kind:i<templates?'template':'snippet',code,description:'动态规划样例',
        prefix:'sample'+i,aliases:['algorithm '+i]},'item'+i));
    }
    const lib = open();
    writeJson(lib.storage.file,data);
    let indexReads = 0;
    const read = lib.storage.read.bind(lib.storage);
    lib.storage.read = (...args) => { indexReads++; return read(...args); };
    const cold = time(()=>lib.snapshot());
    let message;
    const first = time(()=>{
      const result = lib.list();
      message = JSON.stringify({ ...result, rows:result.rows.slice(0,80), total:result.rows.length });
    });
    assert.ok(!message.includes('int a ='));
    const query = key => lib.list({query:key});
    const hot = time(()=>query('算法 dp'),51);
    const typing = time(()=>['a','al','alg','algo','algor','algorithm'].forEach(query),21);
    const category = time(()=>lib.list({category:'模拟分类3'}),31);
    const tag = time(()=>lib.list({tag:'标签3'}),31);
    const detail = time(()=>lib.get('item'+templates),51);
    const insertion = time(()=>prepareInsertion(code,'    ',true),101);
    assert.equal(indexReads,1);
    const peer = open();
    const before = peer.snapshot().version;
    const save = time(i=>lib.save({name:'改名'+i},lib.snapshot().version,'item0'),5);
    const refresh = time(()=>assert.equal(peer.get('item0').name,'改名4'));
    assert.throws(()=>peer.save({name:'冲突'},before,'item0'));
    lib.setDefault('item0',lib.snapshot().version);
    assert.equal(peer.selected('cpp').id,'item0');
    const release = time(()=>{
      const window = open();
      window.get('builtin.cpp.dsu');
      window.dispose();
      assert.equal(window.cache.size,0);
      assert.equal(window.view,null);
    },10);
    console.log(JSON.stringify({problems,templates,snippets,categories,cold,first,bytes:Buffer.byteLength(message),
      hot,typing,category,tag,detail,insertion,save,refresh,release,indexReads}));
    assert.ok(hot < 20);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}

console.log(process.version,process.platform,os.release(),os.cpus()[0].model);
run(1000,10,50,10);
run(10000,30,300,30);
run(50000,100,1000,100);
