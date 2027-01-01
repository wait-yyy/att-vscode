'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CodeLibrary } = require('../src/application/code-library');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

test('搜索名称、别名、分类和前缀，不读取正文，热查询不重读索引', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'att-search-'));
  t.after(() => fs.rmSync(root,{ recursive:true,force:true }));
  const lib = new CodeLibrary(root, path.resolve(__dirname, '../resources'));
  const code = t.mock.method(lib.storage,'code');
  const index = t.mock.method(lib.storage,'read');
  for (const [query, prefix] of [['并查集','dsu'],['DSU','dsu'],['union Find','dsu'],['bit','bit'],['fenwick','bit'],
    ['segment','seg'],['字符串匹配','kmp'],['背包','knapsack'],['最短路','dijkstra'],['最短路','floyd'],['图论 单源','dijkstra']]) {
    const rows = lib.list({ query, kind: 'snippet', language: 'cpp' }).rows;
    assert.ok(rows.some(row => row.prefix === prefix), query);
    assert.ok(rows.every(row => !Object.hasOwn(row, 'code')));
  }
  assert.equal(index.mock.callCount(), 1);
  assert.equal(code.mock.callCount(), 0);
  const rows = lib.list({ query:'dsu', prefer:'python', tag:'dsu', origin:'builtin' }).rows;
  assert.equal(rows[0].language, 'python');
  const id = lib.copy(rows[0].id,lib.snapshot().version);
  lib.save({ name:'DSU',code:'pass' }, lib.snapshot().version,id);
  lib.favorite(id,lib.snapshot().version);
  lib.used(id);
  assert.equal(lib.list({ query:'dsu' }).rows[0].id, id);
  assert.ok(lib.get(rows[0].id).code.includes('class DSU'));
  assert.equal(code.mock.callCount(),1);
  assert.equal(lib.list({ query:'dsu',favorite:true,recent:true,language:'python',tag:'dsu',origin:'mine' }).rows.length,1);
});
