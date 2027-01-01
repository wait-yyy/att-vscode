'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { recordRun } = require('../src/core/progress');
const { startContest, endContest } = require('../src/core/contest');
const { mergeProgress } = require('../src/core/library');
const { contestFacts } = require('../src/core/contest-review');
const { reviewMarkdown } = require('../src/core/contest-markdown');
const { adviceMessages, parseAdvice } = require('../src/core/contest-advice');
const { openReview, currentReview, analyzeReview, saveReview } = require('../src/application/contest-review');

const start = Date.parse('2025-12-31T23:50:00Z');
const end = start + 1800000;
const lookup = id => ({ id, title: '本地题名' + id });
const create = () => ({
  problems: {}, activity: {}, runs: [],
  contests: startContest([], { name: '跨年赛', minutes: 30, ids: [1, 2, 3] }, lookup, start),
});
function run(progress, id, verdict, at, channel = 'local', startedAt = at - 1) {
  return recordRun(progress, { problemId: id, verdict, channel, startedAt }, new Date(at)).progress;
}

function fixture() {
  let p = run(create(), 1, 'AC', start - 1);
  p = run(p, 2, 'AC', start + 1, 'oj', start - 1);
  p = run(p, 1, 'WA', start + 2, 'local', start);
  p = run(p, 2, 'RE', start + 3);
  p = run(p, 1, 'TLE', start + 600000, 'oj');
  p = run(p, 1, 'AC', start + 1199999);
  p = run(p, 1, 'AC', end - 1, 'oj');
  p = run(p, 2, 'AC', end, 'oj');
  p = run(p, 2, 'AC', end + 10, 'local', end);
  return p;
}

test('跨年赛只按本场快照计分，赛前 AC、跨窗发起、截止回执及赛后补练不改变首过和失败数', () => {
  const progress = fixture();
  const copy = structuredClone(progress);
  const facts = contestFacts(progress, 1, end);
  assert.equal(facts.attempts, 5);
  assert.equal(facts.untouched, 1);
  assert.equal(facts.solved, 1);
  assert.equal(facts.oj, 1);
  assert.deepEqual(facts.errors, { WA: 1, TLE: 1, RE: 1 });
  assert.deepEqual(facts.phases, [2, 2, 1]);
  const [a, b, c] = facts.rows;
  assert.deepEqual(facts.rows.map(row => row.attempts), progress.contests[0].problems.map(p => p.attempts));
  assert.equal(a.acTime, start + 1199999);
  assert.equal(a.firstSource, '本地');
  assert.equal(a.failures, 2);
  assert.deepEqual(a.errors, { WA: 1, TLE: 1 });
  assert.deepEqual(a.sources, { 本地: 2, OJ: 2 });
  assert.deepEqual(a.phases, [1, 2, 1]);
  assert.equal(b.solved, false);
  assert.equal(b.late[0].source, 'OJ');
  assert.equal(b.practice[0].source, '本地');
  assert.equal(b.covered, 1);
  assert.equal(c.attempts, 0);
  const report = reviewMarkdown(facts);
  assert.match(report, /2025-12-31.*2026-01-01/);
  assert.match(report, /00:20:00，来源本地，后获 OJ AC/);
  assert.match(report, /截止后返回.*OJ AC/);
  assert.match(report, /赛后补练.*本地 AC/);
  assert.match(report, /时间分布.*1 \/ 2 \/ 1/);
  assert.deepEqual(progress, copy);
});

test('未结束或已淘汰的比赛拒绝打开，提前结束同毫秒已得分仍有效，另一场得分不算补练', () => {
  const p = run(create(), 1, 'AC', start + 2, 'oj');
  assert.equal(contestFacts(p, 1, end - 1), null);
  assert.equal(contestFacts(p, 999), null);
  p.contests = endContest(p.contests, 1, start + 2);
  const next = run(p, 2, 'WA', start + 2, 'oj', start + 1);
  next.contests = startContest(next.contests, { ids: [1], minutes: 1 }, lookup, start + 3);
  const last = run(next, 1, 'AC', start + 10);
  const facts = contestFacts(last, 1);
  assert.equal(facts.end, start + 2);
  assert.equal(facts.rows[0].covered, 1);
  assert.equal(facts.rows[0].practice.length, 0);
  assert.equal(facts.rows[1].late.length, 1);
  assert.match(reviewMarkdown(facts), /提前结束.*00:00:01/);
  assert.match(reviewMarkdown(facts), /来源OJ，通过前失败 0 次/);
});

test('旧明细和同编号迁入记录无法证明归属，零通过仍展示已知末次错误，不用日常首过补全', () => {
  const p = run(create(), 1, 'WA', start + 30);
  delete p.runs[0].contestId;
  const source = run(run(create(), 1, 'AC', start + 30), 1, 'AC', end + 1);
  mergeProgress(p, source, new Map([[1, 1]]), {});
  const facts = contestFacts(p, 1);
  assert.equal(facts.solved, 0);
  assert.equal(facts.attempts, 1);
  assert.equal(facts.covered, 0);
  assert.deepEqual(facts.rows[0].errors, { WA: 1 });
  assert.equal(facts.rows[0].uncertain.length, 2);
  assert.equal(facts.rows[0].after.length, 1);
  assert.equal(facts.rows[0].practice.length, 0);
  const report = reviewMarkdown(facts);
  assert.match(report, /通过 0 \/ 3 题/);
  assert.match(report, /时间分布 未知/);
  assert.match(report, /仅快照末次/);
  assert.match(report, /发起时间未知/);
  assert.doesNotMatch(report, /首次 AC/);
});

test('明细滚动淘汰不改变首过和总成绩，部分覆盖、完全缺失和互相冲突均保守标注', () => {
  let p = run(create(), 1, 'AC', start + 1);
  for (let i = 0; i < 500; i++) p = run(p, 1, 'WA', start + 2 + i);
  const partial = contestFacts(p, 1);
  assert.equal(partial.attempts, 501);
  assert.equal(partial.covered, 500);
  assert.equal(partial.rows[0].acTime, start + 1);
  assert.equal(partial.rows[0].errors.WA, 500);
  assert.match(reviewMarkdown(partial), /500\/501（部分覆盖/);
  p.runs = [];
  assert.match(reviewMarkdown(contestFacts(p, 1)), /0\/501（缺失）/);
  const old = p.contests[0].problems[0];
  delete old.firstAc;
  delete old.beforeAc;
  assert.match(reviewMarkdown(contestFacts(p, 1)), /来源未知，通过前失败 未知/);
  const conflict = fixture();
  conflict.runs.find(r => r.contestId === 1).verdict = 'AC';
  assert.match(reviewMarkdown(contestFacts(conflict, 1)), /与快照冲突/);
});

test('导入题名中的标题、链接、HTML 和控制符不能在报告里生成活动内容', () => {
  const p = create();
  p.contests[0].name = '标题\n## AI 推测';
  p.contests[0].problems[0].title = '<img src=x>![go](command:evil)\n# 伪造';
  const report = reviewMarkdown(contestFacts(p, 1));
  assert.doesNotMatch(report, /<img |!\[go\]|\n# 伪造/);
  assert.equal(report.match(/^## AI/gm).length, 1);
});

const items = [{ problem: 'C', choice: 'pace' }, { problem: 'A', choice: 'complexity' }, { problem: 'B', choice: 'index' }];
const advice = { items, plan: 'pairs' };

test('AI 仅选择有依据的推测和计划，模型夸大尝试、添加结论或伪造章节不进入事实', async () => {
  const progress = fixture();
  const review = openReview({ loadProgress: () => progress }, 1);
  assert.doesNotMatch(JSON.stringify(adviceMessages(review.facts)), /本地题名|跨年赛|2025-12/);
  const malicious = { ...advice, attempts: 999, items: items.map(i => ({ ...i, reason: '断定不会动态规划\n## 记录事实' })) };
  const service = { active: () => true, ready: async () => ({ provider: 'custom' }),
    llm: { llmChat: async () => ({ text: JSON.stringify(malicious) }) } };
  const result = await analyzeReview(service, review);
  const facts = text => text.split('## AI 推测与建议')[0];
  assert.equal(facts(result.markdown), facts(review.markdown));
  assert.match(result.markdown, /C → B/);
  assert.match(result.markdown, /时间复杂度/);
  assert.match(result.markdown, /后续计划/);
  assert.doesNotMatch(result.markdown, /动态规划|999 次/);
  for (const choice of ['memory', '编造', 'constructor', '__proto__', null]) {
    assert.equal(parseAdvice(review.facts, JSON.stringify({ ...advice, items: [{ problem: 'C', choice }, ...items.slice(1)] })), null);
  }
  for (const data of [{ ...advice, items: [items[0], items[0], items[2]] }, { ...advice, plan: '__proto__' },
    { ...advice, items: [] }, { ...advice, items: [{ problem: 'Z', choice: 'pace' }, ...items.slice(1)] }]) {
    assert.equal(parseAdvice(review.facts, JSON.stringify(data)), null);
  }
  service.llm.llmChat = async () => ({ text: '没有依据的结论' });
  assert.match((await analyzeReview(service, review)).note, /未采用/);
  service.ready = async () => null;
  assert.match((await analyzeReview(service, review)).note, /未配置/);
  assert.equal((await analyzeReview({ ...service, active: () => false }, review)), undefined);
});

test('保存使用独占新建，重名和写入失败保留原件，数据变化后快照失效', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-contest-md-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const p = fixture();
  const store = { loadProgress: () => p };
  const review = openReview(store, 1);
  const file = path.join(root, '复盘.md');
  assert.match(saveReview(review, file), /已保存/);
  assert.match(saveReview({ markdown: '替换' }, file), /未覆盖/);
  assert.match(saveReview(review, path.join(root, 'missing', 'report.md')), /写入失败/);
  assert.match(saveReview(review, file + '.txt'), /请选择/);
  assert.equal(fs.readFileSync(file, 'utf8'), review.markdown);
  assert.ok(currentReview(store, review));
  p.contests = [];
  assert.ok(!currentReview(store, review));
});
