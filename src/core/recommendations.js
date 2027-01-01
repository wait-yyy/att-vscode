'use strict';

const { contestFacts, isKnownError } = require('./contest-review');
const { MAX_RUNS } = require('./progress');
const { timestamp } = require('./progress-analysis');

class RecommendationError extends Error {}
const levels = { easy: '简单', medium: '中等', hard: '困难' };
const fold = value => value.trim().normalize('NFKC').toLowerCase();
const day = 86400000;

function preferences({ topic, count, difficulty, ai }) {
  if (typeof topic !== 'string' || topic.length > 80 || /[\r\n]/.test(topic) ||
      !Number.isInteger(count) || count < 1 || count > 50 ||
      !['any', 'easy', 'medium', 'hard'].includes(difficulty) || typeof ai !== 'boolean') {
    throw new RecommendationError('请检查专项标签、难度和数量（1 至 50 的整数）。');
  }
  return { topic: fold(topic), count, difficulty, ai };
}

function add(map, key, n = 1) {
  map.set(key, (map.get(key) || 0) + n);
}

function strongest(map) {
  let best;
  for (const [key, count] of map) if (!best || best.count < count) best = { key, count };
  return best;
}

// 比赛快照能覆盖已淘汰的明细。没有归属的旧明细可能也在快照内，按错误类型取下界。
function history(progress, now) {
  const records = new Map();
  function record(id) {
    if (!records.has(id)) records.set(id, {
      runs: new Map(), contest: new Map(), failures: 0, attempts: 0, last: -Infinity, solved: false,
    });
    return records.get(id);
  }
  const ended = new Set();
  for (const contest of progress.contests) {
    const facts = contestFacts(progress, contest.id, now);
    if (!facts) continue;
    ended.add(contest.id);
    facts.rows.forEach((row, i) => {
      if (!row.attempts) return;
      const entry = record(contest.problems[i].id);
      entry.solved ||= row.solved;
      entry.attempts += row.attempts;
      entry.failures += row.solved ? row.failures ?? 0 : row.attempts;
      const last = Math.max(row.latest ?? -Infinity, row.acTime ?? -Infinity);
      if (last > entry.last) {
        entry.last = last;
        entry.lastVerdict = last === row.acTime ? 'AC' : row.last;
      }
      for (const [type, count] of Object.entries(row.errors)) add(entry.contest, type, count);
    });
  }
  for (const run of progress.runs.slice(-MAX_RUNS)) {
    const at = timestamp(run.at);
    if (!Number.isFinite(at) || at > now || ended.has(run.contestId)) continue;
    const entry = record(Number(run.problemId));
    if (at >= entry.last) {
      entry.last = at;
      entry.lastVerdict = run.verdict;
    }
    if (isKnownError(run.verdict)) add(entry.runs, run.verdict);
    if (run.verdict === 'AC') entry.solved = true;
  }
  return records;
}

function evidence(row, state, record, now) {
  const { id } = row.problem;
  const summary = state.progress.problems[id];
  const practice = state.practice.get(id);
  const solved = !!(summary?.solved || record?.solved);
  const attempts = Math.max(practice?.attempts || 0, record?.attempts || 0);
  const last = Math.max(practice?.last ?? -Infinity, record?.last ?? -Infinity);
  const days = Number.isFinite(last) && last <= now ? Math.floor((now - last) / day) : null;
  const errors = new Map(record?.runs);
  for (const [type, n] of record?.contest || []) errors.set(type, Math.max(n, errors.get(type) || 0));
  const latest = record?.last === last && record.lastVerdict ? record.lastVerdict : summary?.lastVerdict;
  const lastError = attempts && isKnownError(latest) ? latest : null;
  if (lastError && !errors.has(lastError)) errors.set(lastError, 1);
  const failures = Math.max(record?.failures || 0, [...errors.values()].reduce((a, b) => a + b, 0),
    !solved && summary?.solved === false && Number.isSafeInteger(summary.attempts) ? summary.attempts : 0);
  const review = solved && (!!lastError || (days !== null && days >= 14));
  return { solved, attempts, days, failures, errors, review };
}

function scoreCandidate(row, facts, weak, common, options) {
  const { problem, tags } = row;
  const { solved, attempts, days, failures, errors, review } = facts;
  const match = options.difficulty === problem.difficulty;
  const reasons = [options.topic || tags.slice(0, 2).join(' / ') || '无算法标签',
    (levels[problem.difficulty] || '难度未知') + (match ? '（符合偏好）' : '')];
  let score = match ? 24 : 0;
  if (weak) {
    score += Math.min(16, 4 + weak.count);
    reasons.push('「' + weak.key + '」至少失败 ' + weak.count + ' 次');
  }
  if (review) {
    score += 16;
    reasons.push('已通过，建议复习');
  } else if (solved) {
    score -= 12;
    reasons.push('已通过');
  } else {
    score += failures ? 20 : 10;
    reasons.push(attempts ? '暂无通过记录，尝试至少 ' + attempts + ' 次' : '暂无练习记录');
  }
  if (failures) {
    score += Math.min(failures, 5) * 3;
    const error = strongest(errors);
    reasons.push('本题至少失败 ' + failures + ' 次' + (error ? '，含 ' + error.key + ' × ' + error.count : ''));
    if (common && errors.has(common.key)) score += 5;
  }
  if (days !== null) {
    if (days < 3) score -= 8;
    reasons.push(days ? '距上次练习 ' + days + ' 天' : '近 24 小时练过');
  }
  const signals = { id: problem.id, difficulty: problem.difficulty, solved, attempts, failures,
    days, review, tagFailures: weak?.count || 0, errors: Object.fromEntries(errors) };
  return { row, score, signals, reason: reasons.join(' · ') };
}

// 只读任务 16 的去重快照。大库按批让出执行权，取消后不再生成下一批。
async function rankProblems(state, options, checkpoint, now = Date.now()) {
  const records = history(state.progress, now);
  const tags = new Map(), errors = new Map(), pool = [];
  let practiced = 0, untagged = 0;
  for (const [index, row] of state.rows.entries()) {
    if (index % 500 === 0 && !await checkpoint(index, state.rows.length)) return;
    const facts = evidence(row, state, records.get(row.problem.id), now);
    if (facts.attempts || facts.solved) practiced++;
    if (!row.tags.length) untagged++;
    if (facts.failures) for (const tag of row.tags) add(tags, tag, facts.failures);
    for (const [type, n] of facts.errors) add(errors, type, n);
    if (!options.topic || row.tags.includes(options.topic)) pool.push({ row, facts });
  }
  const frequent = strongest(errors);
  const common = frequent?.count >= 2 ? frequent : null;
  const notes = [];
  if (!state.rows.length) notes.push('当前题库为空，请先添加本地题目。');
  else {
    if (!practiced) notes.push('尚无可用练习记录，按标签和难度选择。');
    else {
      const weakness = strongest(tags);
      notes.push(weakness?.count >= 2 ? '全库失误较多的标签「' + weakness.key + '」（至少失败 ' + weakness.count + ' 次）。'
        : '带标签的失败记录不足，暂不判断薄弱方向。');
      if (common) notes.push('全库常见错误 ' + common.key + '（至少 ' + common.count + ' 次）。');
      notes.push('依据当前标签、最近 500 条明细及保留的比赛和练习汇总，次数是下限，不能据此确定错因。');
    }
    if (untagged) notes.push(untagged + ' 题缺少算法标签，无法按方向匹配。');
  }
  if (pool.length < options.count) notes.push('目标 ' + options.count + ' 题，仅匹配 ' + pool.length + ' 题，还差 ' + (options.count - pool.length) + ' 题。');
  const candidates = [];
  for (const [index, { row, facts }] of pool.entries()) {
    if (index && index % 500 === 0 && !await checkpoint(index, pool.length, true)) return;
    const weak = strongest(row.tags.map(tag => [tag, tags.get(tag) || 0]));
    candidates.push(scoreCandidate(row, facts, weak?.count >= 2 ? weak : null, common, options));
  }
  candidates.sort((a, b) => b.score - a.score || a.row.problem.id - b.row.problem.id);
  return { total: pool.length, notes, candidates: candidates.slice(0, options.count + 5) };
}

// 不发送题面、自由文本、标题、地址或逐次记录。模型只决定已选候选的相对次序。
function rankingMessages(candidates, { difficulty, count }) {
  return [
    { role: 'system', content: '为专项训练排序。优先符合难度偏好、反复失误、薄弱标签或需要复习的候选，兼顾未练题。仅返回 JSON {"ids":[整数编号,...]}，不得添加候选。' },
    { role: 'user', content: JSON.stringify({ difficulty, count, candidates: candidates.map(c => c.signals) }) },
  ];
}

function reorder(candidates, response) {
  const ids = response?.ids;
  if (!Array.isArray(ids)) return;
  const remaining = new Map(candidates.map(c => [c.row.problem.id, c]));
  const ordered = [];
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || !remaining.has(id)) continue;
    ordered.push(remaining.get(id));
    remaining.delete(id);
  }
  if (ordered.length) return { candidates: [...ordered, ...remaining.values()], accepted: ordered.length };
}

module.exports = { RecommendationError, preferences, rankProblems, rankingMessages, reorder, fold };
