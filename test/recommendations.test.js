'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/core/store');
const { startContest } = require('../src/core/contest');
const { recordRun } = require('../src/core/progress');
const { recommendations } = require('../src/application/recommendations');
const { searchProblems } = require('../src/application/problem-search');
const { begin, finish } = require('../src/application/training');
const { openReview, saveReview } = require('../src/application/contest-review');

const yes = () => true;
const quiet = () => {};
const defaults = { topic: '图论', count: 5, difficulty: 'any', ai: false };
const make = (service, options) => service.generate({ ...defaults, ...options }, yes, quiet);
const ids = plan => plan.preview.rows.map(p => p.id);
const note = plan => plan.preview.notes.join('');

function fixture(t, ai) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-recommend-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new Store({ root });
  store.saveLists([{ key: 'old', name: '来源' }, { key: 'extra', name: '收藏' }]);
  store.saveProblems([1, 2, 3, 4, 5].map(id => ({
    id, title: '本地题 ' + id, description: '题面占位', source_url: 'https://fixture.invalid/' + id,
    tags: id <= 3 ? ['图论', '图论'] : id === 4 ? ['DP'] : ['Companion'],
    listKey: 'old', listName: '来源', listFolder: 'old', folderId: 'archive', category: '分类',
    collections: ['extra'], difficulty: ['', 'easy', 'medium', 'hard'][id] || '',
    tests: [{ input: '样例', output: '1' }],
  })));
  const service = recommendations(store, ai);
  return { store, service, other: new Store({ root }) };
}

test('图论 5 题，混杂编号逐个核对，模型不能修改本地题目，漏选按本地排序补足', async t => {
  let prompt;
  const { store, service } = fixture(t, { ready: async () => ({ provider: 'custom' }), llm: {
    async llmChat(_, messages) {
      prompt = messages[1].content;
      return { text: JSON.stringify({ ids: [3, 3, 999, 4, '2', 1.5, -1, null, { id: 2 }, 1],
        title: '伪造题名', url: 'https://fake.invalid/', description: '伪造内容' }) };
    },
  } });
  const original = fs.readFileSync(store.userFile);
  const plan = await make(service, { ai: true });
  assert.deepEqual(JSON.parse(prompt).candidates.map(c => c.id), [1, 2, 3]);
  assert.doesNotMatch(prompt, /本地题|题面占位|样例|fixture|来源|分类/);
  assert.deepEqual(ids(plan), [3, 1, 2]);
  assert.match(note(plan), /仅匹配 3 题，还差 2 题/);
  assert.match(note(plan), /采纳 2 个有效编号/);
  assert.doesNotMatch(JSON.stringify(plan.preview), /伪造|fake|fixture|样例/);
  for (const { id, title } of plan.preview.rows) {
    assert.equal(title, store.getProblem(id).title);
    assert.equal(service.checkOpen(plan, id)[0].problem, store.getProblem(id));
  }
  assert.deepEqual(fs.readFileSync(store.userFile), original);
  assert.throws(() => service.checkOpen(plan, 4), /预览/);
});

test('无历史、空库、无匹配、不分大小写和缺失难度，方向不因缺题而放宽', async t => {
  const { store, service } = fixture(t);
  const plan = await make(service, { difficulty: 'hard' });
  assert.match(note(plan), /尚无可用练习/);
  assert.match(note(plan), /1 题缺少算法标签/);
  assert.deepEqual(ids(plan), [3, 1, 2]);
  assert.match(plan.preview.rows[0].reason, /困难（符合偏好）/);
  assert.deepEqual(ids(await make(service, { topic: ' ＤＰ ' })), [4]);
  assert.deepEqual(ids(await make(service, { topic: '数论' })), []);
  assert.equal((await make(service, { topic: '' })).preview.total, 5);
  store.saveProblems([]);
  const empty = await make(service, { ai: true });
  assert.match(note(empty), /题库为空/);
  assert.deepEqual(ids(empty), []);
  assert.throws(() => service.create(empty, [], '空', yes), /勾选/);
});

test('失败与复习依据来自有效记录，比赛快照、日常汇总和同一明细不重复相加', async t => {
  const { store, service } = fixture(t);
  const start = Date.now() - 30.5 * 86400000;
  const contests = startContest([], { minutes: 5, ids: [2, 3] }, id => store.getProblem(id), start);
  let progress = { ...store.loadProgress(), contests };
  let elapsed = 0;
  for (const [problemId, verdict] of [[2,'WA'], [2,'WA'], [2,'TLE'], [3,'RE'], [3,'AC']]) {
    progress = recordRun(progress, { problemId, verdict, channel: 'local' }, new Date(start + ++elapsed * 1000)).progress;
  }
  store.saveProgress(progress);
  const plan = await make(service);
  assert.deepEqual(ids(plan), [2, 3, 1]);
  assert.match(note(plan), /图论.*至少失败 4 次/);
  assert.match(note(plan), /常见错误 WA（至少 2 次）/);
  assert.match(plan.preview.rows[0].reason, /本题至少失败 3 次，含 WA × 2/);
  assert.match(plan.preview.rows[1].reason, /建议复习.*本题至少失败 1 次.*30 天/);
  store.saveProgress({ ...progress, problems: {}, runs: [] });
  const old = await make(service);
  assert.match(old.preview.rows.find(p => p.id === 2).reason, /本题至少失败 3 次，含 TLE × 1/);
  assert.match(old.preview.rows.find(p => p.id === 3).reason, /建议复习/);
  assert.doesNotMatch(note(old), /常见错误/);
});

test('高级筛选到复盘与题单共用真实比赛记录，写入失败、伪造编号和重开不改变得分', async t => {
  const { store, service } = fixture(t, {
    ready: async () => ({ provider: 'custom' }),
    llm: { llmChat: async () => ({ text: '{"ids":[999,2,2,4]}' }) },
  });
  const query = { tags: ['图论'], difficulties: ['medium', 'hard'], hasTests: true };
  const result = searchProblems(store, query);
  assert.deepEqual(result.ids, [2, 3]);
  const contest = begin(store, { ids: result.ids, minutes: 15 }, { query, result });
  assert.equal(openReview(store, contest.id), null);
  for (const [problemId, verdict] of [[2, 'WA'], [3, 'WA'], [3, 'AC']]) {
    store.recordRun({ problemId, verdict, channel: 'local' });
  }
  finish(store, contest.id);
  const original = fs.readFileSync(store.progressFile);
  const review = openReview(store, contest.id);
  assert.deepEqual([review.facts.attempts, review.facts.solved, review.facts.errors], [3, 1, { WA: 2 }]);
  const file = path.join(store.root, 'review.md');
  assert.match(saveReview(review, file), /已保存/);
  assert.match(saveReview(review, file), /未覆盖/);
  assert.equal(fs.readFileSync(file, 'utf8'), review.markdown);
  const plan = await make(service, { ai: true });
  assert.deepEqual([...ids(plan)].sort(), [1, 2, 3]);
  assert.match(note(plan), /至少失败 2 次/);
  assert.throws(() => service.create(plan, [2, 4], '复练', yes), /预览/);
  const list = service.create(plan, [2], '复练', yes);
  const reopened = new Store({ root: store.root });
  assert.deepEqual(searchProblems(reopened, { lists: [list.key] }).ids, [2]);
  assert.deepEqual(openReview(reopened, contest.id), review);
  assert.deepEqual(fs.readFileSync(reopened.progressFile), original);
});

test('近期练习降低重复优先级，打开不算练习，缺标签旧题与已删除题不推断薄弱方向', async t => {
  const { store, service } = fixture(t);
  const past = new Date(Date.now() - 5 * 86400000).toISOString();
  const recent = new Date().toISOString();
  store.saveProgress({ ...store.loadProgress(), problems: {
    1: { solved: false, attempts: 1, lastAt: recent, lastVerdict: 'WA' },
    2: { solved: false, attempts: 1, lastAt: past, lastVerdict: 'WA' },
    5: { solved: false, attempts: 10, lastVerdict: '未知' },
    999: { solved: false, attempts: 90, lastVerdict: 'RE' },
  } });
  store.recordOpened(3);
  const plan = await make(service);
  assert.deepEqual(ids(plan), [2, 1, 3]);
  assert.match(plan.preview.rows[1].reason, /近 24 小时/);
  assert.match(plan.preview.rows[2].reason, /暂无练习记录/);
  assert.match(note(plan), /图论.*至少失败 2 次/);
  assert.doesNotMatch(note(plan), /RE|未知|Companion/);
  store.saveProgress({ ...store.loadProgress(), problems: { 5: { attempts: 9, solved: false } } });
  assert.match(note(await make(service)), /记录不足/);
});

test('旧库仅有逐次记录时，已通过题最近又出错应排入复习', async t => {
  const { service, store } = fixture(t);
  const now = Date.now();
  store.saveProgress({ ...store.loadProgress(), runs: [
    { problemId: '2', verdict: 'AC', at: new Date(now - 1000).toISOString() },
    { problemId: '2', verdict: 'WA', at: new Date(now).toISOString() },
  ] });
  const plan = await make(service);
  assert.match(plan.preview.rows.find(p => p.id === 2).reason, /建议复习.*WA/);
});

test('切库后相同编号、题名和来源均不能复用原预览', async t => {
  const a = fixture(t), b = fixture(t);
  const plan = await make(a.service);
  assert.throws(() => b.service.checkOpen(plan, 1), /变化/);
  assert.throws(() => b.service.create(plan, [1], '越库', yes), /变化/);
  assert.throws(() => b.service.start(plan, [1], { ids: [1], minutes: 1 }, yes), /变化/);
  assert.equal(b.store.lists().length, 2);
  assert.equal(b.store.loadProgress().contests.length, 0);
});

test('未配置、无效编号、格式错误和服务异常均回退，不暴露原文', async t => {
  const ai = { ready: async () => null, llm: {} };
  const { service } = fixture(t, ai);
  assert.match(note(await make(service, { ai: true })), /未配置/);
  ai.ready = async () => ({ provider: 'custom' });
  for (const text of ['{"ids":[999,"1",4]}', '坏响应内容', null]) {
    ai.llm.llmChat = async () => {
      if (!text) throw Error('模拟内部错误');
      return { text };
    };
    const plan = await make(service, { ai: true });
    assert.match(note(plan), /本地排序/);
    assert.doesNotMatch(note(plan), /坏响应内容|模拟内部错误/);
    assert.deepEqual(ids(plan), [1, 2, 3]);
  }
});

test('只接受预览范围、合法条件与有效名称，拒绝伪造消息及重复和超额选择', async t => {
  const { service, store } = fixture(t);
  for (const options of [{ count: 0 }, { count: 51 }, { count: 1.5 }, { count: '5' },
    { topic: [] }, { topic: 'a'.repeat(81) }, { difficulty: 'x' }, { ai: 1 }]) {
    await assert.rejects(make(service, options), /检查/);
  }
  const plan = await make(service, { count: 2 });
  for (const input of [null, [], [1, 1], [1, 2, 3], ['1'], [4], [-1], [999]]) {
    assert.throws(() => service.create(plan, input, '错误', yes), /选择|勾选/);
  }
  for (const name of ['', null, ' x\nx ', 'a'.repeat(51)]) assert.throws(() => service.create(plan, [1], name, yes), /名称/);
  assert.throws(() => service.create(plan, [1], '来源', yes), /同名/);
  assert.throws(() => service.create(plan, [1], '变更', () => false), /变化/);
  assert.equal(store.lists().length, 2);
});

test('建单只追加勾选题的额外归属，保留并发编辑和原分组，同名不复用', async t => {
  const { service, store, other } = fixture(t);
  const plan = await make(service);
  other.updateProblem(1, { category: '另一个窗口', collections: ['extra', 'another'] });
  const before = other.problems();
  const list = service.create(plan, [1, 3], '  Graph  ', yes);
  assert.equal(list.name, 'Graph');
  const fresh = new Store({ root: store.root });
  assert.deepEqual(searchProblems(fresh, { lists: [list.key] }).ids, [1, 3]);
  assert.deepEqual(fresh.problems(), before.map(p => p.id === 1 || p.id === 3 ?
    { ...p, collections: [...p.collections, list.key] } : p));
  assert.ok(!fs.existsSync(store.workRoot) && !fs.existsSync(store.progressFile));
  assert.throws(() => service.create(plan, [2], 'ＧＲＡＰＨ', yes), /同名/);
  assert.deepEqual(searchProblems(store, { lists: [list.key] }).ids, [1, 3]);
  other.createList('并发');
  assert.throws(() => service.create(plan, [2], '并发', yes), /同名/);
});

test('建单的第二次写入失败时回滚，不能留下空题单或串入旧键', async t => {
  const { service, store } = fixture(t);
  const plan = await make(service);
  const save = t.mock.method(store, 'saveProblems', () => { throw Error('模拟失败'); });
  assert.throws(() => service.create(plan, [1], '新', yes), /模拟失败/);
  save.mock.restore();
  assert.equal(store.findListByName('新'), null);
  store.updateProblem(5, { collections: ['custom:新'] });
  assert.throws(() => service.create(plan, [1], '新', yes), /归属冲突/);
  assert.equal(store.findListByName('新'), null);
});

test('选择后删除、改来源、改名或改标签，打开、建单和开赛全部拒绝', async t => {
  const { service, store, other } = fixture(t);
  for (const patch of [{ source_url: 'https://changed.invalid' }, { title: '同号另一题' }, { tags: ['DP'] }, null]) {
    const plan = await make(service);
    const original = store.getProblem(1);
    if (patch) other.updateProblem(1, patch);
    else other.saveProblems(other.problems().filter(p => p.id !== 1));
    assert.throws(() => service.checkOpen(plan, 1), /变化/);
    assert.throws(() => service.create(plan, [1, 2], '新题单', yes), /变化/);
    assert.throws(() => service.start(plan, [1], { minutes: 1, ids: [1] }, yes), /变化/);
    if (patch) other.updateProblem(1, original);
  }
  assert.equal(store.lists().length, 2);
  assert.equal(store.loadProgress().contests.length, 0);
});

test('组赛只认勾选子集，并在锁内再次检查比赛状态和时长', async t => {
  const { service, store, other } = fixture(t);
  const plan = await make(service);
  assert.throws(() => service.start(plan, [1], { minutes: 1, ids: [2] }, yes), /超出/);
  assert.throws(() => service.start(plan, [1], { minutes: 601, ids: [1] }, yes), /600/);
  begin(other, { minutes: 10, ids: [3] });
  assert.throws(() => service.start(plan, [1], { minutes: 1, ids: [1] }, yes), /已有/);
  assert.deepEqual(store.loadProgress().contests[0].problems.map(p => p.id), [3]);
});

test('大库可分批停止，AI 只接收预览池，生成期间外部编辑会令结果失效', async t => {
  let offered;
  const ai = { ready: async () => ({ provider: 'custom' }), llm: { llmChat: async (_, messages) => {
    offered = JSON.parse(messages[1].content).candidates.length;
    other.updateProblem(5, { title: '改题名' });
    return { text: '{"ids":[501,1]}' };
  } } };
  const { service, store, other } = fixture(t, ai);
  store.saveProblems(Array.from({ length: 501 }, (_, i) => ({ id: i + 1, tags: ['图论'] })));
  let running = true;
  const cancelled = await service.generate(defaults, () => running, msg => { if (msg.includes('500 /')) running = false; });
  assert.equal(cancelled, undefined);
  assert.equal(ids(await make(service)).length, 10);
  await assert.rejects(make(service, { ai: true }), /变化/);
  assert.equal(offered, 10);
});
