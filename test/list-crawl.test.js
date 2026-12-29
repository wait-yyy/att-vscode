'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const crawlers = require('../src/engine/services/oj-crawlers');
const luogu = require('../src/engine/services/luogu');

test('牛客比赛题目列表：parseNowcoderContestProblemList 解析分页与题号', () => {
  const parsed = crawlers.parseNowcoderContestProblemList(
    JSON.stringify({
      msg: 'OK',
      code: 0,
      data: {
        data: [
          { index: 'A', problemId: 216159, title: 'Matrix Equation' },
          { index: 'b', problemId: '216160', title: 'Number Game' },
          { title: '缺少题号会被忽略' },
        ],
        basicInfo: { contestId: 16692, pageCount: 2, problemCount: 13, pageSize: 100, pageCurrent: 1 },
      },
    }),
  );
  assert.deepEqual(parsed.problems, [
    { index: 'A', problemId: '216159', title: 'Matrix Equation' },
    { index: 'B', problemId: '216160', title: 'Number Game' },
  ]);
  assert.equal(parsed.total, 13);
  assert.equal(parsed.pageCount, 2);
  // 非法 JSON 不抛错
  assert.deepEqual(crawlers.parseNowcoderContestProblemList('not json'), { problems: [], total: 0, pageCount: 1 });
});

test('HDU 题单：parseHduVolumeProblems 解析 p(color,pid,solved,"title",ac,sub)', () => {
  const html = `<script>
    p(0,1000,-1,"A + B Problem",340121,1153512)
    p(1,1001,-1,"Sum Problem",205015,799233)
    p(0,1000,5,"A + B Problem",1,2)
    p(0,1002,-1,"Say \\"Hello\\"",1,2)
  </script>`;
  assert.deepEqual(crawlers.parseHduVolumeProblems(html), [
    { pid: '1000', title: 'A + B Problem' },
    { pid: '1001', title: 'Sum Problem' },
    { pid: '1002', title: 'Say "Hello"' },
  ]);
  assert.deepEqual(crawlers.parseHduVolumeProblems(''), []);
});

test('VJudge 比赛：parseVjudgeContestProblems 从 JSON / HTML 提取 handle', () => {
  assert.deepEqual(
    crawlers.parseVjudgeContestProblems(JSON.stringify({ data: { problems: [{ pid: 'CodeForces-1A' }, { pid: 'AtCoder-abc402_a' }] } })),
    ['CodeForces-1A', 'AtCoder-abc402_a'],
  );
  const html = `<a href="/problem/HDU-1000">1000</a><a href="https://vjudge.net/problem/QOJ-9">9</a>`;
  assert.deepEqual(crawlers.parseVjudgeContestProblems(html), ['HDU-1000', 'QOJ-9']);
  assert.deepEqual(crawlers.parseVjudgeContestProblems('<html>登录</html>'), []);
});

test('洛谷题单：parseLuoguProblemSetPayload 兼容训练 / 题单 / 旧 list 结构', () => {
  const training = luogu.parseLuoguProblemSetPayload(
    JSON.stringify({
      currentData: {
        training: {
          title: '入门题单',
          problems: [{ problem: { pid: 'P1000' } }, { pid: 'P1001' }, { problemId: 1002 }, { pid: 'CF1A' }],
        },
      },
    }),
  );
  assert.equal(training.title, '入门题单');
  assert.deepEqual(training.pids, ['P1000', 'P1001', 'P1002']);

  const set = luogu.parseLuoguProblemSetPayload(
    JSON.stringify({ currentData: { problemSet: { title: 'DP 专项', problems: [{ pid: 'P1000' }, { pid: 'P1000' }] } } }),
  );
  assert.equal(set.title, 'DP 专项');
  assert.deepEqual(set.pids, ['P1000']);

  const legacy = luogu.parseLuoguProblemSetPayload(JSON.stringify({ list: [{ problemId: 'P1000' }, { id: 1005 }] }));
  assert.deepEqual(legacy.pids, ['P1000', 'P1005']);
  assert.deepEqual(luogu.parseLuoguProblemSetPayload(''), { title: '', pids: [] });
});
