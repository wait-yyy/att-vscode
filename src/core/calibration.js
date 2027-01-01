'use strict';

const { analyzeProgress, localRunDay, timestamp } = require('./progress-analysis');
const { count } = require('./activity');

function validDate(date) {
  return typeof date === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(date) && Number.isFinite(timestamp(date));
}

function group(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

// 只对当日尝试能逐条核对，且超额首过能归到具体题号的日期给出扣减。
// 早于当日的首过可由 01 的已入账时间证明，无须把早期汇总重建为明细。
function inspectDay(date, day, runs, first, counted, conflicts) {
  const attempts = count(day?.runs);
  const solved = count(day?.solved);
  const ids = [...new Set([...first, ...runs.map(run => String(run.problemId))])];
  const keep = (status, reason) => ({ status, reason, ids, after: solved });
  const suspect = reason => keep('疑似异常', reason);
  if (!day || !Number.isSafeInteger(day.runs) || day.runs < 0 ||
      !Number.isSafeInteger(day.solved) || day.solved < 0 || solved > attempts) {
    return suspect(day ? `计数无效，原记录保留（尝试 ${day.runs}、首过 ${day.solved}）` : '缺少日汇总，不推算');
  }
  if (runs.length < attempts) {
    return keep('明细不足', `仅有 ${runs.length}/${attempts} 条明细，保留全部日汇总`);
  }
  if (runs.length > attempts || first.length > solved || conflicts.has(date)) {
    return suspect('明细、时间或已知首过与日汇总冲突');
  }

  const matched = new Set();
  const repeats = new Set();
  let ac = 0;
  for (const run of runs) {
    const id = String(run.problemId);
    if (typeof run.verdict !== 'string' || !run.verdict) return suspect('存在无效判定');
    if (run.verdict !== 'AC') continue;
    ac++;
    if (run.firstSolveUnverified) return suspect('迁移前无法核实该题首过，保留原汇总');
    const evidence = counted.get(id);
    const at = timestamp(run.at);
    if (!evidence || at < evidence.time) return suspect('无法核实该题的最早首过或入账日期');
    if (at === evidence.time && !matched.has(id)) matched.add(id);
    else repeats.add(id);
  }
  if (matched.size !== first.length || solved > ac) return suspect('首过时间或计数与 AC 明细不符');
  if (solved === first.length) return keep('一致', '当日明细与首过计数一致');
  if (!repeats.size || (ac !== solved && repeats.size > 1)) return suspect('不能确定哪道题重复入账');
  const affected = [...repeats];
  const evidence = affected.map(id => `#${id} 首过 ${counted.get(id).day}`).join('、');
  return {
    status: '证实重复', after: first.length, ids: affected,
    reason: `当日 ${attempts} 次尝试可核对，${ac} 次 AC，重复计入 ${solved - first.length} 次。${evidence}`,
  };
}

function analyzeCalibration(raw) {
  const progress = { problems: {}, activity: {}, runs: [], ...raw };
  const { problems, counted } = analyzeProgress(progress);
  const byDay = new Map();
  const first = new Map();
  const conflicts = new Set();
  const matched = new Set();
  const attempts = new Map();
  const unresolved = [];
  for (const [id, entry] of problems) {
    if (!entry.solved) continue;
    // 校准只改日汇总，不能一边保留相互矛盾的题目时间，一边据此扣减。
    const original = timestamp(progress.problems[id].solvedAt);
    if (Number.isFinite(original) && original !== timestamp(entry.solvedAt)) counted.delete(id);
    if (counted.has(id)) group(first, counted.get(id).day, id);
    else unresolved.push({ ids: [id], reason: '首过时间或入账日期无法核实，保留题目状态与汇总' });
    if (entry.solved !== true || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) counted.delete(id);
  }
  for (const run of progress.runs) {
    const at = timestamp(run.at);
    const date = localRunDay(run);
    const id = String(run.problemId);
    attempts.set(id, (attempts.get(id) || 0) + 1);
    // 明细缺少日期时不能按校准机时区认领其他题目的日汇总。
    if (!date) {
      if (validDate(run.date)) conflicts.add(run.date);
      unresolved.push({ ids: [id], reason: '运行日期或时间无效，保留原值' });
      counted.delete(id);
    }
    if (date) group(byDay, date, run);
    const solve = counted.get(id);
    if (solve && run.verdict === 'AC') {
      if (at < solve.time) counted.delete(id);
      if (at === solve.time) matched.add(id);
    }
  }
  // 当首过日的明细齐全却没有对应 AC，或汇总本身不可能成立，不能用它扣另一日。
  for (const [id, { day }] of counted) {
    const { runs, solved } = progress.activity[day];
    const known = byDay.get(day)?.length || 0;
    const total = progress.problems[id].attempts;
    const retained = attempts.get(id) || 0;
    const inconsistent = total !== undefined && (!Number.isSafeInteger(total) || total < retained ||
      (total === retained && !matched.has(id)));
    if (!Number.isSafeInteger(runs) || !Number.isSafeInteger(solved) || solved > runs ||
        inconsistent || known > runs || (known === runs && !matched.has(id)) || conflicts.has(day)) {
      counted.delete(id);
      conflicts.add(day);
    }
  }
  const dates = new Set([...Object.keys(progress.activity), ...byDay.keys(), ...first.keys()]);
  const days = [];
  for (const date of [...dates].sort()) {
    const day = progress.activity[date];
    if (!validDate(date)) {
      unresolved.push({ ids: [], reason: `无效日期 ${date}，保留原汇总（尝试 ${day?.runs}、首过 ${day?.solved}）` });
      continue;
    }
    days.push({
      period: date, runs: count(day?.runs), before: count(day?.solved),
      ...inspectDay(date, day, byDay.get(date) || [], first.get(date) || [], counted, conflicts),
    });
  }
  return { days, unresolved };
}

// 月和年与热力图同口径，包含未改动的日期。恢复也从实际差异生成同一种预览。
function summarize(days) {
  const totals = new Map();
  for (const day of days) {
    for (const period of [day.period.slice(0, 4), day.period.slice(0, 7)]) {
      if (!totals.has(period)) totals.set(period, { period, before: 0, after: 0, runs: 0, ids: new Set(), changed: 0, kept: 0 });
      const row = totals.get(period);
      row.before += day.before;
      row.after += day.after;
      row.runs += day.runs;
      if (day.before !== day.after) {
        row.changed++;
        for (const id of day.ids) row.ids.add(id);
      } else if (day.status !== '一致') row.kept++;
    }
  }
  return Array.from(totals.values(), row => ({
    ...row, ids: [...row.ids], status: row.period.length === 4 ? '全年' : '全月',
    reason: `按本地日期合计，变动 ${row.changed} 天，存疑或明细不足保留 ${row.kept} 天`,
  }));
}

module.exports = { analyzeCalibration, summarize };
