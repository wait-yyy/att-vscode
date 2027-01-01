'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CodeLibrary } = require('../src/application/code-library');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-codes-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const open = active => new CodeLibrary(root, path.resolve(__dirname, '../resources'), active);
  return { open, lib: open() };
}

const sample = { name: '测试', language: 'cpp', code: 'int i;\r\n', kind: 'snippet' };
test('四语言独立默认模板，内置只读，复制、编辑、重置和删除回退', t => {
  const { lib, open } = setup(t);
  assert.equal(lib.list({ kind: 'template' }).rows.length, 12);
  const version = () => lib.snapshot().version;
  const ids = [];
  for (const language of ['cpp', 'c', 'python', 'java']) {
    const original = 'builtin.template.' + language + '.base';
    assert.throws(() => lib.save(sample, version(), original), /只读/);
    assert.throws(() => lib.remove([original], version()), /内置/);
    const copy = lib.copy(original, version());
    lib.save({ name: '新模板', code: '// changed' }, version(), copy);
    assert.notEqual(lib.get(original).code, lib.get(copy).code);
    lib.setDefault(copy, version());
    ids.push(copy);
  }
  for (const id of ids) assert.equal(open().selected(lib.get(id).language).id, id);
  lib.remove([ids[0]], version());
  assert.equal(lib.selected('cpp'), null);
  lib.reset();
  assert.equal(lib.selected('c'), null);
  assert.equal(lib.get(ids[1]).name, '新模板');
});

test('批量分类标签、收藏、最近使用独立持久化，删除分类保留正文', t => {
  const { lib, open } = setup(t);
  const version = () => lib.snapshot().version;
  const id = lib.save(sample, version());
  const copy = lib.copy(id, version());
  lib.category('', '比赛', version());
  lib.batch([id, copy], { category: '比赛', tags: ['树', '树', 'A'] }, version());
  lib.category('比赛', '训练', version());
  lib.favorite(id, version());
  assert.equal(lib.get(id).uses, 0);
  lib.used(id);
  assert.deepEqual(open().list({ category: '训练', tag: '树', favorite: true, recent: true }).rows.map(x => x.id), [id]);
  lib.clearRecent(version());
  lib.category('训练', '', version());
  lib.favorite(id, version());
  assert.equal(lib.get(id).favorite, false);
  assert.equal(lib.get(id).uses, 1);
  assert.equal(lib.get(id).lastUsed, '');
  assert.equal(lib.get(copy).category, '其他');
  assert.equal(lib.get(copy).code, sample.code);
  lib.remove([id, copy], version());
  assert.throws(() => lib.get(id));
  for (const patch of [{ code: ' \n' }, { language: 'js' }, { tags: [null] }, { name: '' }]) {
    assert.throws(() => lib.save({ ...sample, ...patch }, version()));
  }
});

test('并发编辑以表单版本为准，提交失败不更新缓存，换库或停用拒绝迟到操作', t => {
  const { open, lib } = setup(t);
  let active = true;
  const other = open(() => active);
  const id = lib.save(sample, '');
  const old = other.list().version;
  lib.save({ name: '窗口一' }, old, id);
  assert.throws(() => other.save({ name: '窗口二' }, old, id), /更新/);
  assert.equal(other.get(id).name, '窗口一');
  const original = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', (a, b) => {
    if (b === lib.storage.file) throw new Error('模拟写入失败');
    original(a, b);
  });
  assert.throws(() => lib.remove([id], lib.list().version), /模拟/);
  mock.mock.restore();
  assert.equal(lib.get(id).name, open().get(id).name);
  active = false;
  lib.dispose();
  for (const window of [lib, other]) assert.throws(() => window.used(id), /重载/);
});

test('索引和单条损坏均保护原件，其他有效记录可读', t => {
  const { lib, open } = setup(t);
  const id = lib.save(sample, '');
  const file = lib.storage.file;
  const data = JSON.parse(fs.readFileSync(file));
  data.items.push({ id: 'broken' });
  fs.writeFileSync(file, JSON.stringify(data));
  const other = open();
  assert.equal(other.get(id).code, sample.code);
  assert.equal(other.list().invalid, 1);
  assert.throws(() => other.used(id), /只读/);
  assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify(data));
  for (const bad of ['{', '{"version":2}', '']) {
    fs.writeFileSync(file, bad);
    assert.throws(() => open().save(sample, ''));
    assert.equal(fs.readFileSync(file, 'utf8'), bad);
  }
});
