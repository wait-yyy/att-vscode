'use strict';

const { isPositiveId, sourceGroupOf } = require('./problem-record');
const { originOf, listMemberships, listRegistry, SITE_INFO } = require('./problem-origin');
const { timestamp } = require('./progress-analysis');
const { parseProblemUrl, problemToken } = require('./oj');

const levels = ['easy', 'medium', 'hard'];
const fold = value => String(value ?? '').trim().normalize('NFKC').toLowerCase();
class ProblemQueryError extends TypeError {}

function folderPath(byId, id) {
  const path = [];
  const seen = new Set();
  while (byId.has(id) && !seen.has(id)) {
    seen.add(id);
    const folder = byId.get(id);
    path.unshift(folder);
    id = folder.parentId;
  }
  return path;
}

function ratingOf(problem, site) {
  if (Number.isFinite(problem.rating)) return problem.rating;
  // 旧爬虫把原分放在固定的来源说明行中。不能从任意题面数字推断分数。
  const lines = String(problem.constraints || '');
  if (site === 'codeforces' && /^来源: Codeforces /m.test(lines)) {
    return Number(/^难度评分: (\d+)\s*$/m.exec(lines)?.[1]);
  }
  if (site === 'luogu' && /^来源: 洛谷 /m.test(lines)) {
    return Number(/^难度: (\d+)\/10\s*$/m.exec(lines)?.[1]);
  }
  return NaN;
}

// 数组只保留题库顺序。题单、祖先目录和原站比赛都是同一行的属性，不能展开成多张选票。
function indexProblems(problems, lists, folders) {
  const registry = listRegistry(lists);
  const byId = new Map(folders.map(f => [f.id, f]));
  const seen = new Set();
  const rows = [];
  for (const problem of problems) {
    if (!isPositiveId(problem?.id) || seen.has(problem.id)) continue;
    seen.add(problem.id);
    const { id, source_url: url, source, companionGroup } = problem;
    // 显式主题单可覆盖来源树的比赛名，检索仍须保留 URL 对应的比赛。
    const origin = originOf({ source_url: url, source }, registry);
    const ref = parseProblemUrl(url);
    const token = problemToken(ref);
    const group = sourceGroupOf(problem);
    const memberships = new Map(listMemberships(problem, registry).map(m => [m.key, m.name]));
    if (origin.hasContest) memberships.set(origin.contestKey, origin.contestLabel);
    if (!memberships.size && (problem.listName || companionGroup)) {
      const name = problem.listName || companionGroup;
      memberships.set(name, name);
    }
    const listLabels = [...memberships.values()];
    const listNames = [...new Set(listLabels)];
    const path = folderPath(byId, problem.folderId);
    const category = fold(problem.category);
    // 来源、导入渠道与平台附带的比赛名不属于算法标签。
    const markers = new Set([group, origin.site, origin.siteLabel, 'Companion', '导入',
      companionGroup, ref?.contest, '其他'].map(fold));
    const tags = [...new Set((problem.tags || []).map(fold).filter(tag => tag && !markers.has(tag)))];
    // 自定义题单的稳定键可能含旧名称，仅索引当前展示名。
    const words = [id, problem.title, token, url, group, origin.site, origin.siteLabel, ...listNames,
      ...tags, category, ...path.map(f => f.name), problem.description];
    rows.push({
      problem, group, token, listNames, tags, category, site: origin.site, siteLabel: fold(origin.siteLabel),
      lists: [...memberships.keys()], listLabels, folders: path.map(f => f.id),
      rating: ratingOf(problem, origin.site), text: fold(words.join('\n')),
    });
  }
  return rows;
}

// 汇总可能包含已淘汰的历史。明细只补足下界，不与汇总相加。
function indexPractice(progress) {
  const result = new Map();
  for (const run of progress.runs) {
    const id = Number(run.problemId);
    const at = timestamp(run.at);
    if (!isPositiveId(id) || !Number.isFinite(at) || typeof run.verdict !== 'string' || !run.verdict.trim()) continue;
    const row = result.get(id) || { attempts: 0, last: -Infinity };
    row.attempts++;
    row.last = Math.max(row.last, at);
    result.set(id, row);
  }
  for (const [key, entry] of Object.entries(progress.problems)) {
    const id = Number(key);
    const attempts = Number(entry?.attempts);
    if (!isPositiveId(id) || !Number.isSafeInteger(attempts) || attempts <= 0) continue;
    const row = result.get(id);
    result.set(id, {
      attempts: Math.max(attempts, row?.attempts || 0),
      last: Math.max(timestamp(entry.lastAt), entry.solved ? timestamp(entry.solvedAt) : -Infinity,
        row?.last ?? -Infinity),
    });
  }
  return result;
}

function invalid(field) {
  throw new ProblemQueryError('题库检索条件无效：' + field);
}

function checkObject(value, fields, name) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Object.keys(value).some(key => !fields.includes(key))) invalid(name);
}

function selection(values, name, normalize = fold) {
  if (values === undefined) return null;
  if (!Array.isArray(values)) invalid(name);
  if (!values.length) return null;
  return new Set(values.map(value => {
    if (value === null) return null;
    if (typeof value !== 'string' || !value.trim()) invalid(name);
    return normalize(value);
  }));
}

function overlaps(set, values) {
  return !set || (values.length ? values.some(value => set.has(value)) : set.has(null));
}

function dateBound(value, end) {
  if (typeof value !== 'string') return NaN;
  if (/^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(timestamp(value))) {
    const date = new Date(value + 'T00:00:00');
    if (end) date.setDate(date.getDate() + 1);
    return date.getTime() - (end ? 1 : 0);
  }
  return /T(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ? timestamp(value) : NaN;
}

function range(value, field, convert) {
  if (value === undefined) return null;
  checkObject(value, field === 'difficultyRange' ? ['min', 'max', 'site'] : ['min', 'max'], field);
  const bound = (input, end) => {
    if (input === undefined) return end ? Infinity : -Infinity;
    const number = convert(input, end);
    if (!Number.isFinite(number)) invalid(field);
    return number;
  };
  const min = bound(value.min, false);
  const max = bound(value.max, true);
  if (min > max || (value.min === undefined && value.max === undefined)) invalid(field);
  return n => Number.isFinite(n) && min <= n && n <= max;
}

function compileQuery(query) {
  checkObject(query, ['text', 'oj', 'lists', 'tags', 'difficulties', 'difficultyRange', 'categories',
    'folders', 'solved', 'lastPractice', 'attempts', 'hasTests'], 'query');
  if (query.text !== undefined && typeof query.text !== 'string') invalid('text');
  for (const key of ['solved', 'hasTests']) {
    if (query[key] !== undefined && typeof query[key] !== 'boolean') invalid(key);
  }
  const words = fold(query.text).split(/\s+/).filter(Boolean);
  const oj = selection(query.oj, 'oj');
  const lists = selection(query.lists, 'lists', key => key);
  const tags = selection(query.tags, 'tags');
  const categories = selection(query.categories, 'categories');
  const folders = selection(query.folders, 'folders', key => key);
  const difficulties = selection(query.difficulties, 'difficulties');
  if (difficulties && [...difficulties].some(d => d !== null && !levels.includes(d))) invalid('difficulties');
  const site = query.difficultyRange?.site;
  if (site !== undefined && (typeof site !== 'string' || !Object.hasOwn(SITE_INFO, site))) invalid('difficultyRange.site');
  const difficulty = range(query.difficultyRange, 'difficultyRange', n => {
    if (site) return n;
    return levels.includes(n) ? levels.indexOf(n) : NaN;
  });
  const attempts = range(query.attempts, 'attempts', n => Number.isSafeInteger(n) && n >= 0 ? n : NaN);
  const date = query.lastPractice === null ? n => !Number.isFinite(n) :
    range(query.lastPractice, 'lastPractice', dateBound);

  return (row, practice, solved) => {
    const { problem } = row;
    if (query.solved !== undefined && solved !== query.solved) return false;
    if (oj && !oj.has(row.site) && !oj.has(row.siteLabel) && !(oj.has(null) && !Object.hasOwn(SITE_INFO, row.site))) return false;
    if (!overlaps(lists, row.lists) || !overlaps(tags, row.tags) || !overlaps(folders, row.folders)) return false;
    if (categories && !categories.has(row.category || null)) return false;
    if (difficulties && !difficulties.has(problem.difficulty || null)) return false;
    if (difficulty && (site ? site !== row.site || !difficulty(row.rating) :
      !problem.difficulty || !difficulty(levels.indexOf(problem.difficulty)))) return false;
    if (attempts && !attempts(practice?.attempts ?? 0)) return false;
    if (date && !date(practice?.last)) return false;
    return words.every(word => /^#\d+$/.test(word) ? Number(word.slice(1)) === problem.id : row.text.includes(word));
  };
}

module.exports = { indexProblems, indexPractice, compileQuery, ProblemQueryError };
