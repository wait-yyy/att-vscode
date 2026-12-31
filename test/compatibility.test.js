'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const manifest = require('../package.json');
const engine = require('../src/engine');
const oj = require('../src/core/oj');
const { Store } = require('../src/core/store');
const contract = require('./compatibility.json');

test('514ee52 扩展身份、命令、设置和快捷键契约', () => {
  assert.equal(manifest.publisher + '.' + manifest.name, contract.id);
  const { commands, configuration, keybindings } = manifest.contributes;
  assert.deepEqual(commands.map(c => c.command), contract.commands);
  assert.deepEqual(Object.keys(configuration.properties), contract.settings);
  assert.deepEqual(keybindings, contract.keybindings);
});

test('OJ 旧入口与平台能力一致，VJudge 仅手动提交', () => {
  for (const key of ['ojLogin', 'ojCrawlers', 'ojSubmit']) {
    for (const name of contract[key]) assert.ok(engine[key][name], key + '.' + name);
  }
  for (const id of ['codeforces', 'luogu', 'atcoder', 'nowcoder', 'vjudge', 'qoj', 'hdu']) {
    assert.equal(engine.ojSubmit.supportsOj(id), id !== 'vjudge');
    assert.equal(oj.supportsAutoSubmit(id), engine.ojSubmit.supportsOj(id));
    assert.ok(engine.ojLogin.loginMeta(id));
  }
});

function pair(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-contract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return [new Store({ root }), new Store({ root })];
}

test('两个窗口交替导入改名删除后按编号和 URL 读取一致', (t) => {
  const [a, b] = pair(t);
  const [{ problem }] = a.upsertProblems([{ id: 7, title: 'p', source_url: 'url-a' }]);
  b.updateProblem(7, { title: 'q', source_url: 'url-b' });
  a.refreshIfChanged();
  assert.equal(a.findBySourceUrl('url-a'), null);
  assert.equal(a.findBySourceUrl(' url-b '), a.getProblem('7'));
  assert.equal(a.getProblem(7).title, 'q');
  a.recordRun({ problemId: problem.id, verdict: 'AC' });
  b.removeProblem(7);
  a.refreshIfChanged();
  assert.equal(a.getProblem(7), null);
  assert.equal(a.findBySourceUrl('url-b'), null);
  assert.notEqual(a.upsertProblem({ id: 7, title: 'other' }).problem.id, 7);
});

test('索引替换失败后内存回到磁盘版本，锁和临时文件均释放', (t) => {
  const [a, b] = pair(t);
  a.upsertProblem({ id: 1, title: 'old' });
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (src, dst) => {
    if (dst === a.userFile) throw new Error('fixture rename failure');
    return rename(src, dst);
  });
  assert.throws(() => a.updateProblem(1, { title: 'new' }), /fixture rename failure/);
  assert.deepEqual(fs.readdirSync(a.root), ['problems.json']);
  assert.equal(a.getProblem(1).title, 'old');
  assert.deepEqual(a.problems(), b.problems());
});
