'use strict';

// 进度时间由 recordRun 写成 ISO 字符串。按时刻比较带偏移量的旧值，
// 排除 Date.parse 会自动滚入下月的日期和会被当作年份的任意数字。
function timestamp(at) {
  if (typeof at !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d(?:[T ]|$)/.test(at)) return -Infinity;
  const time = Date.parse(at);
  if (!Number.isFinite(time)) return -Infinity;
  const day = new Date(at.slice(0, 10) + 'T00:00:00Z');
  return day.getUTCDate() === Number(at.slice(8, 10)) ? time : -Infinity;
}

function analyzeProblem(entry, runs) {
  const attempts = Number(entry.attempts);
  let lastAt = Number.isFinite(timestamp(entry.lastAt)) ? entry.lastAt : undefined;
  let lastVerdict = lastAt ? entry.lastVerdict : undefined;
  let solvedAt = entry.solved && Number.isFinite(timestamp(entry.solvedAt)) ? entry.solvedAt : null;
  let earliest;
  let valid = Number.isSafeInteger(entry.attempts) && attempts > 0 && attempts >= runs.length;
  for (const run of runs) {
    const time = timestamp(run.at);
    if (!Number.isFinite(time) || typeof run.verdict !== 'string' || !run.verdict) valid = false;
    if (time > timestamp(lastAt)) {
      lastAt = run.at;
      lastVerdict = run.verdict;
    }
    if (run.verdict === 'AC' && (!earliest || time < timestamp(earliest))) earliest = run.at;
  }
  // 完整历史能纠正格式合法但指错日期的首过。截断后的第一条 AC 可能只是复刷。
  if (entry.solved && valid && attempts === runs.length && timestamp(earliest) !== timestamp(solvedAt)) {
    solvedAt = earliest || null;
  }
  const time = timestamp(solvedAt);
  const reliable = valid && entry.solved === true && solvedAt && (!earliest || timestamp(earliest) >= time);
  const solvedDate = reliable ? firstSolveDay(entry, solvedAt, runs) : undefined;
  return {
    ...entry, attempts: Math.max(Number.isSafeInteger(attempts) ? attempts : 0, runs.length),
    solvedAt, solvedDate, lastAt, lastVerdict,
  };
}

function validDay(day) {
  return typeof day === 'string' && day.length === 10 && Number.isFinite(timestamp(day));
}

// 全球民用时区从 UTC-12 到 UTC+14。只校验本地日是否可能，不推断使用了哪个时区。
function possibleDay(day, time) {
  if (!validDay(day)) return false;
  const hours = (time - timestamp(day)) / 3600000;
  return hours >= -14 && hours < 24 + 12;
}

function localRunDay(run) {
  const day = run.date ?? (typeof run.at === 'string' && /[+-]\d\d:?\d\d$/.test(run.at) ? run.at.slice(0, 10) : undefined);
  return possibleDay(day, timestamp(run.at)) ? day : undefined;
}

function firstSolveDay(entry, solvedAt, runs) {
  const time = timestamp(solvedAt);
  let savedDay;
  let matched = false, otherVerdict = false;
  for (const run of runs) {
    if (timestamp(run.at) !== time) continue;
    if (run.verdict !== 'AC') {
      otherVerdict = true;
      continue;
    }
    if (run.firstSolveUnverified) return;
    matched = true;
    const day = localRunDay(run);
    if (!day && run.date == null) continue;
    if (!day || (savedDay && savedDay !== day)) return;
    savedDay = day;
  }
  if (savedDay) return savedDay;
  if (otherVerdict && !matched) return;
  if (timestamp(entry.solvedAt) === time && entry.solvedDate != null) {
    return possibleDay(entry.solvedDate, time) ? entry.solvedDate : undefined;
  }
  // 旧库显式保存的偏移量携带当地日期。仅有 toISOString() 的 Z 时刻不能确定原时区。
  const day = solvedAt.slice(0, 10);
  if (/[+-]\d\d:?\d\d$/.test(solvedAt) && possibleDay(day, time)) return day;
}

// 只读分析。日汇总可能包含已删除题目和已淘汰明细，不能由 runs 重建。
function analyzeProgress(progress) {
  const byProblem = new Map();
  const retained = new Map();
  for (const run of progress.runs) {
    const id = String(run.problemId);
    if (!byProblem.has(id)) byProblem.set(id, []);
    byProblem.get(id).push(run);
    // 坏时刻不能证明某题已入账，但其原始日期上的孤立 AC 仍可能占用首过。
    const date = validDay(run.date) ? run.date : localRunDay(run);
    if (date) {
      if (!retained.has(date)) retained.set(date, { runs: 0, accepted: new Set() });
      const day = retained.get(date);
      day.runs++;
      if (run.verdict === 'AC') day.accepted.add(id);
    }
  }
  const problems = new Map();
  const byDay = new Map();
  for (const [id, raw] of Object.entries(progress.problems)) {
    const runs = byProblem.get(id) || [];
    const entry = analyzeProblem(raw, runs);
    problems.set(id, entry);
    const day = entry.solvedDate;
    if (!day) continue;
    const time = timestamp(entry.solvedAt);
    if (!byDay.has(day)) byDay.set(day, []);
    const matched = runs.some(r => r.verdict === 'AC' && localRunDay(r) === day && timestamp(r.at) === time);
    byDay.get(day).push({ id, time, matched });
  }
  const counted = new Map();
  for (const [day, solves] of byDay) {
    // 没有题目进度的 AC 也可能占用一个首过名额，不能把它让给已知题目。
    const summary = progress.activity[day];
    const known = retained.get(day);
    let uncertain = 0;
    for (const id of known?.accepted || []) {
      if (!problems.get(id)?.solvedDate) uncertain++;
    }
    const missing = solves.filter(solve => !solve.matched).length;
    if (!Number.isSafeInteger(summary?.solved) || !Number.isSafeInteger(summary.runs) ||
        summary.solved < solves.length + uncertain || summary.solved > summary.runs ||
        (known?.runs || 0) + missing > summary.runs) continue;
    for (const { id, time } of solves) counted.set(id, { day, time });
  }
  return { problems, counted };
}

module.exports = { analyzeProgress, firstSolveDay, localRunDay, timestamp };
