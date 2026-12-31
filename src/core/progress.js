'use strict';

const MAX_RUNS = 500;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validProgress(value) {
  return ['problems', 'activity', 'migrations'].every((key) =>
    value[key] === undefined || (isRecord(value[key]) && Object.values(value[key]).every(isRecord)))
    && (value.runs === undefined || (Array.isArray(value.runs) && value.runs.every(isRecord)));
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


function recordRun(previous, { problemId, title, verdict, passed, total, timeMs, language }) {
  const progress = { ...previous, problems: { ...previous.problems }, activity: { ...previous.activity }, runs: previous.runs.slice() };
  const at = new Date();
  const date = todayKey(at);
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
  }
  progress.problems[key] = entry;

  progress.runs.push({
    problemId: key,
    title: title || entry.title || '',
    verdict: String(verdict || ''),
    passed: Number(passed) || 0,
    total: Number(total) || 0,
    timeMs: Number(timeMs) || 0,
    language: String(language || ''),
    at: at.toISOString(),
  });
  if (progress.runs.length > MAX_RUNS) progress.runs = progress.runs.slice(-MAX_RUNS);

  const day = { runs: 0, solved: 0, ...progress.activity[date] };
  day.runs = Number(day.runs || 0) + 1;
  if (firstSolve) day.solved = Number(day.solved || 0) + 1;
  progress.activity[date] = day;

  return { progress, firstSolve };
}

module.exports = { validProgress, todayKey, computeStreak, recordRun, MAX_RUNS };
