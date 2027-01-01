'use strict';

const { MAX_RUNS } = require('./progress');
const { timestamp } = require('./progress-analysis');

const knownErrors = new Set(['WA', 'TLE', 'RE', 'CE', 'MLE', 'OLE', 'PE']);
const isKnownError = value => knownErrors.has(value);
const source = value => value === 'oj' ? 'OJ' : value === 'local' ? '本地' : '未知';
const verdict = value => value === 'AC' || value === 'OTHERS' || isKnownError(value) ? value : '未知';

function distribution(events) {
  const counts = {};
  for (const key of events) counts[key] = (counts[key] || 0) + 1;
  return counts;
}

// 只关联记分时确认的记录。早结束可能与最后一次得分在同一毫秒，
// 自然截止则严格排除等于 deadline 的回执。旧记录和迁入数据没有本库归属。
function problemFacts(contest, problem, index, runs) {
  const { start, ended, deadline } = contest;
  const end = ended ?? deadline;
  const scored = [], late = [], practice = [], uncertain = [], after = [];
  for (const run of runs) {
    if (String(run.problemId) !== String(problem.id)) continue;
    const at = timestamp(run.at);
    if (at < start) continue;
    const event = { at, source: source(run.channel), verdict: verdict(run.verdict) };
    if (run.contestId != null) {
      if (run.contestId === contest.id && at <= end && at < deadline) scored.push(event);
      continue;
    }
    const sent = run.practiceStartedAt;
    if (!Number.isSafeInteger(sent) || sent > at) {
      (at < end ? uncertain : after).push(event);
    } else if (at >= end && sent >= start) {
      (sent < end ? late : practice).push(event);
    }
  }
  const { attempts, solvedAt, firstAc, beforeAc, lastVerdict } = problem;
  const solved = solvedAt != null;
  const acTime = Number.isSafeInteger(solvedAt) && solvedAt >= start && solvedAt <= end && solvedAt < deadline
    ? solvedAt : null;
  const failures = solved && Number.isSafeInteger(beforeAc) && beforeAc >= 0 && beforeAc < attempts ? beforeAc : null;
  const first = scored.findIndex(e => e.verdict === 'AC');
  // 快照始终决定成绩。只有完整明细才能用下标核对首过前失败次数。
  const ac = scored[first];
  const conflict = scored.length > attempts ||
    scored.some(e => e.verdict === 'AC' && (!solved || (acTime != null && e.at < acTime))) ||
    (scored.length === attempts && (solved !== !!ac ||
      (ac && acTime != null && ac.at !== acTime) ||
      (ac && failures != null && first !== failures) ||
      (ac && firstAc && ac.source !== source(firstAc)) ||
      (attempts > 0 && !!lastVerdict && scored.at(-1).verdict !== verdict(lastVerdict))));
  if (conflict) scored.length = 0;
  const times = scored.map(e => e.at);
  const phases = [0, 0, 0];
  for (const at of times) phases[end === start ? 0 : Math.min(2, Math.floor(3 * (at - start) / (end - start)))]++;
  const errors = scored.map(e => e.verdict).filter(isKnownError);
  // 没有明细时，快照仍能证明最后一次错误。不能把它与可能重合的明细相加。
  if (!scored.length && attempts && isKnownError(lastVerdict)) errors.push(lastVerdict);
  return {
    letter: String.fromCharCode(65 + index), title: problem.title, attempts, solved, acTime, failures,
    firstSource: source(firstAc), oj: !!problem.ojAccepted, last: attempts ? verdict(lastVerdict) : '未尝试',
    covered: scored.length, conflict, sources: distribution(scored.map(e => e.source)),
    errors: distribution(errors), unknown: scored.some(e => e.verdict === '未知' || e.verdict === 'OTHERS'),
    phases, earliest: times.length ? Math.min(...times) : null, latest: times.length ? Math.max(...times) : null,
    practice, late, uncertain, after,
  };
}

function contestFacts(progress, id, now = Date.now()) {
  const contest = progress.contests?.find(c => c.id === id);
  if (!contest || (contest.ended ?? contest.deadline) > now) return null;
  const runs = progress.runs.slice(-MAX_RUNS);
  const rows = contest.problems.map((p, i) => problemFacts(contest, p, i, runs));
  const sum = field => rows.reduce((n, row) => n + row[field], 0);
  const errors = {};
  for (const row of rows) {
    for (const [type, count] of Object.entries(row.errors)) errors[type] = (errors[type] || 0) + count;
  }
  return {
    id, name: contest.name, start: contest.start, end: contest.ended ?? contest.deadline, early: contest.ended != null,
    solved: rows.filter(r => r.solved).length, oj: rows.filter(r => r.oj).length,
    untouched: rows.filter(r => !r.attempts).length, attempts: sum('attempts'), covered: sum('covered'), rows, errors,
    phases: [0, 1, 2].map(i => rows.reduce((n, row) => n + row.phases[i], 0)),
  };
}

module.exports = { contestFacts, isKnownError };
