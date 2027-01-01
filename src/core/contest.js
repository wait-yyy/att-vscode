'use strict';

// 每场保存题目快照和每题的汇总，不依赖会滚动淘汰的最近 500 次运行。
const MAX_CONTESTS = 20;
const MAX_PROBLEMS = 26;

function validContests(list) {
  return Array.isArray(list) && list.every(c =>
    Number.isSafeInteger(c?.id) && typeof c.name === 'string' &&
    Number.isSafeInteger(c.start) && Number.isSafeInteger(c.deadline) && c.deadline > c.start &&
    (c.ended == null || (Number.isSafeInteger(c.ended) && c.ended >= c.start && c.ended <= c.deadline)) &&
    Array.isArray(c.problems) && c.problems.length > 0 && c.problems.length <= MAX_PROBLEMS &&
    c.problems.every(p => Number.isSafeInteger(p?.id) && p.id > 0 && typeof p.title === 'string' &&
      Number.isSafeInteger(p.attempts) && p.attempts >= 0));
}

function activeContest(contests, now = Date.now()) {
  const latest = contests?.[0];
  return latest && latest.ended == null && now < latest.deadline ? latest : null;
}

class ContestError extends Error {}

function checkContestSetup(previous, minutes, now = Date.now()) {
  if (activeContest(previous, now)) throw new ContestError('已有进行中的模拟赛，请先结束比赛。');
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) throw new ContestError('比赛时长应为 1 至 600 分钟的整数。');
}

function checkContestIds(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_PROBLEMS || new Set(ids).size !== ids.length) {
    throw new ContestError('请选择 1 至 26 道不同的题目。');
  }
}

function startContest(previous, { name, minutes, ids }, lookup, now = Date.now()) {
  checkContestSetup(previous, minutes, now);
  checkContestIds(ids);
  const problems = ids.map(id => {
    const problem = Number.isSafeInteger(id) && id > 0 && lookup(id);
    if (!problem) throw new ContestError('所选题目已变化，请刷新后重新选题。');
    return { id, title: problem.title, attempts: 0 };
  });
  const contest = {
    id: (previous[0]?.id || 0) + 1,
    name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 50) : '模拟赛',
    start: now, deadline: now + minutes * 60000, problems,
  };
  return [contest, ...previous].slice(0, MAX_CONTESTS);
}

function endContest(previous, id, now = Date.now()) {
  const current = activeContest(previous, now);
  if (!current || current.id !== id) throw new Error('比赛已结束或已切换，请刷新复盘。');
  return [{ ...current, ended: Math.max(current.start, now) }, ...previous.slice(1)];
}

function scoreRun(contests, { problemId, verdict, startedAt, channel }, now) {
  const current = activeContest(contests, now);
  if (!current || (startedAt ?? now) < current.start || now < current.start) return contests;
  const index = current.problems.findIndex(p => p.id === Number(problemId));
  if (index === -1) return contests;
  const problems = current.problems.slice();
  const row = { ...problems[index], attempts: problems[index].attempts + 1, lastVerdict: verdict };
  if (verdict === 'AC' && row.solvedAt == null) {
    row.solvedAt = now;
    row.firstAc = channel === 'oj' ? 'oj' : 'local';
    row.beforeAc = row.attempts - 1;
  }
  if (verdict === 'AC' && channel === 'oj') row.ojAccepted = true;
  problems[index] = row;
  return [{ ...current, problems }, ...contests.slice(1)];
}

module.exports = { validContests, activeContest, startContest, endContest, scoreRun, ContestError, checkContestSetup, checkContestIds };
