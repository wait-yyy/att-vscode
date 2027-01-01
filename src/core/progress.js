'use strict';

const MAX_RUNS = 500;
const { validContests, scoreRun } = require('./contest');
const { firstSolveDay, timestamp } = require('./progress-analysis');

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validProgress(value) {
  return ['problems', 'activity', 'migrations'].every((key) =>
    value[key] === undefined || (isRecord(value[key]) && Object.values(value[key]).every(isRecord)))
    && (value.runs === undefined || (Array.isArray(value.runs) && value.runs.every(isRecord)))
    && (value.contests === undefined || validContests(value.contests));
}
function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
function computeStreak(activity, now = new Date()) {
  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // 今天还没有记录时从昨天开始算，避免早上打开就把连续天数清零。
  if (!activity[todayKey(cursor)]) cursor.setDate(cursor.getDate() - 1);
  for (;;) {
    const key = todayKey(cursor);
    const day = activity[key];
    if (!day || !(day.runs > 0)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}


// 旧版仅在明细中保存日期。复刷与迁移都可能挤掉最后一份首过日期证据。
function retainRecentRuns(problems, runs) {
  if (runs.length <= MAX_RUNS) return runs;
  const pending = new Map();
  for (let i = 0; i < runs.length - MAX_RUNS; i++) {
    const run = runs[i];
    if (run.verdict !== 'AC' || !run.date) continue;
    const id = String(run.problemId);
    const entry = problems[id];
    if (!entry?.solved || entry.solvedDate || !entry.solvedAt || timestamp(run.at) !== timestamp(entry.solvedAt)) continue;
    pending.set(id, []);
  }
  if (pending.size) {
    for (const run of runs) pending.get(String(run.problemId))?.push(run);
  }
  for (const [id, history] of pending) {
    const entry = problems[id];
    const date = firstSolveDay(entry, entry.solvedAt, history);
    if (date) problems[id] = { ...entry, solvedDate: date };
  }
  return runs.slice(-MAX_RUNS);
}

function recordRun(previous, input, at = new Date()) {
  const { problemId, title, verdict, passed, total, timeMs, language, channel } = input;
  const progress = { ...previous, problems: { ...previous.problems }, activity: { ...previous.activity }, runs: previous.runs.slice() };
  const date = todayKey(at);
  if (previous.contests?.length) progress.contests = scoreRun(previous.contests, input, at.getTime());
  const key = String(problemId == null ? '' : problemId);
  const entry = { solved: false, attempts: 0, solvedAt: null, ...progress.problems[key] };
  entry.attempts = Number(entry.attempts || 0) + 1;
  entry.lastVerdict = String(verdict || '');
  entry.lastAt = at.toISOString();
  if (title) entry.title = String(title);
  const firstSolve = verdict === 'AC' && !entry.solved;
  if (firstSolve) {
    entry.solved = true;
    entry.solvedAt = at.toISOString();
    // UTC 时刻不能还原记分时的本地日。首过归属与题目一起保留，不受明细上限影响。
    entry.solvedDate = date;
  }
  progress.problems[key] = entry;

  // scoreRun 只在真正计分时返回新数组。赛外回执另留发起时刻，区分迟到与补练。
  const attribution = {};
  if (progress.contests !== previous.contests) attribution.contestId = progress.contests[0].id;
  else if (Number.isSafeInteger(input.startedAt) && input.startedAt <= at.getTime() &&
           previous.contests?.some(c => c.problems.some(p => p.id === Number(problemId)))) {
    attribution.practiceStartedAt = input.startedAt;
  }
  progress.runs.push({
    ...attribution,
    problemId: key,
    title: title || entry.title || '',
    verdict: String(verdict || ''),
    passed: Number(passed) || 0,
    total: Number(total) || 0,
    timeMs: Number(timeMs) || 0,
    language: String(language || ''),
    channel: channel === 'oj' ? 'oj' : 'local',
    date,
    at: at.toISOString(),
  });
  progress.runs = retainRecentRuns(progress.problems, progress.runs);

  const day = { runs: 0, solved: 0, ...progress.activity[date] };
  day.runs = Number(day.runs || 0) + 1;
  if (firstSolve) day.solved = Number(day.solved || 0) + 1;
  progress.activity[date] = day;

  return { progress, firstSolve };
}

module.exports = { validProgress, todayKey, computeStreak, recordRun, retainRecentRuns, MAX_RUNS };
