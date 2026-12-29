'use strict';

// 本地数据层：用户自己的题库（Companion / 爬取 / 导入）与做题记录。纯 Node，不依赖 vscode，可单测。
//
// 存储目录（扩展里默认是工作区下的 .att/，无工作区时用全局存储）：
//   problems.json        我的题目
//   progress.json        做题记录（全部样例通过即记一次通过）
//   work/<id>_<slug>/    每道题的工作目录（main.cpp / problem.json / tests.json / statement.md / .cph 缓存）

const fs = require('node:fs');
const path = require('node:path');

const MAX_TESTS = 500;
const MAX_RUNS = 500;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isPositiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function slugify(text, fallback = 'problem') {
  const ascii = String(text == null ? '' : text)
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (ascii || fallback).slice(0, 40).replace(/-+$/g, '') || fallback;
}

function cleanTests(tests) {
  return (Array.isArray(tests) ? tests : [])
    .filter((test) => test && typeof test === 'object')
    .map((test) => ({
      input: String(test.input == null ? '' : test.input),
      output: String(test.output == null ? '' : test.output),
    }))
    .slice(0, MAX_TESTS);
}

// 去掉 undefined 等不可序列化字段，并保证基础字段类型正确。
function cleanProblem(problem) {
  const raw = JSON.parse(JSON.stringify(problem || {}));
  const record = {
    ...raw,
    id: Number(raw.id),
    title: String(raw.title == null ? '' : raw.title).trim() || '未命名题目',
    difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : 'medium',
    tags: Array.isArray(raw.tags) ? [...new Set(raw.tags.map((tag) => String(tag).trim()).filter(Boolean))] : [],
    description: String(raw.description == null ? '' : raw.description),
    input_format: String(raw.input_format == null ? '' : raw.input_format),
    output_format: String(raw.output_format == null ? '' : raw.output_format),
    constraints: String(raw.constraints == null ? '' : raw.constraints),
    time_limit: Number(raw.time_limit) > 0 ? Math.round(Number(raw.time_limit)) : 2000,
    memory_limit: Number(raw.memory_limit) > 0 ? Math.round(Number(raw.memory_limit)) : 256,
    tests: cleanTests(raw.tests),
  };
  if (raw.source_url) record.source_url = String(raw.source_url);
  if (raw.source) record.source = String(raw.source);
  const category = String(raw.category == null ? '' : raw.category).trim();
  if (category) record.category = category;
  else delete record.category;
  const createdAt = Number(raw.createdAt);
  if (Number.isFinite(createdAt) && createdAt > 0) record.createdAt = createdAt;
  else delete record.createdAt;
  return record;
}

// 题目来源分组（侧边栏 / 徽章共用）。
function sourceGroupOf(problem) {
  const source = String((problem && problem.source) || '');
  const url = String((problem && problem.source_url) || '');
  if (source === 'companion') return 'Companion';
  if (source === 'codeforces' || /codeforces\./i.test(url)) return 'Codeforces';
  if (source === 'atcoder' || /atcoder\.jp/i.test(url)) return 'AtCoder';
  if (source === 'luogu' || /luogu\./i.test(url)) return '洛谷';
  if (source === 'nowcoder' || /nowcoder\.com/i.test(url)) return '牛客';
  if (source === 'vjudge' || /vjudge\.net/i.test(url)) return 'VJudge';
  if (source === 'qoj' || /qoj\.ac/i.test(url)) return 'QOJ';
  if (source === 'hdu' || /hdu\.edu\.cn/i.test(url)) return 'HDU';
  if (source === 'import') return '导入';
  return '其他';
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

class Store {
  /**
   * @param {{ root: string }} options
   */
  constructor({ root }) {
    this.root = path.resolve(root);
    this.userFile = path.join(this.root, 'problems.json');
    this.progressFile = path.join(this.root, 'progress.json');
    this.workRoot = path.join(this.root, 'work');
    this._problems = null;
    this._progress = null;
  }

  ensureRoot() {
    fs.mkdirSync(this.root, { recursive: true });
  }

  // 外部改动（例如用户手动编辑 problems.json）后调用，丢弃内存缓存。
  invalidate() {
    this._problems = null;
    this._progress = null;
  }

  // ===== 我的题目 =====

  problems() {
    if (this._problems) return this._problems;
    const list = readJson(this.userFile, []);
    this._problems = (Array.isArray(list) ? list : [])
      .filter((item) => item && isPositiveId(Number(item.id)))
      .map((item) => cleanProblem({ ...item, source: item.source || 'user' }));
    return this._problems;
  }

  saveProblems(list) {
    this._problems = (Array.isArray(list) ? list : []).map(cleanProblem);
    this.ensureRoot();
    writeJson(this.userFile, this._problems);
    return this._problems;
  }

  getProblem(id) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return null;
    return this.problems().find((p) => p.id === numeric) || null;
  }

  findBySourceUrl(url) {
    const key = String(url || '').trim();
    if (!key) return null;
    return this.problems().find((p) => p.source_url === key) || null;
  }

  nextProblemId() {
    let max = 0;
    for (const problem of this.problems()) max = Math.max(max, problem.id);
    return max + 1;
  }

  /**
   * 新增或更新题目：按 id 优先匹配，其次按 source_url 匹配，否则分配新 id。
   * @returns {{ problem: object, created: boolean }}
   */
  upsertProblem(problem) {
    const list = this.problems().slice();
    const incoming = JSON.parse(JSON.stringify(problem || {}));
    const incomingId = Number(incoming.id);
    let index = -1;

    if (isPositiveId(incomingId)) index = list.findIndex((p) => p.id === incomingId);
    if (index < 0 && incoming.source_url) index = list.findIndex((p) => p.source_url === incoming.source_url);

    if (index < 0) {
      if (!isPositiveId(incomingId)) incoming.id = this.nextProblemId();
      const record = cleanProblem({ ...incoming, source: incoming.source || 'user', createdAt: incoming.createdAt || Date.now() });
      list.push(record);
      this.saveProblems(list);
      return { problem: record, created: true };
    }

    const existing = list[index];
    const merged = cleanProblem({ ...existing, ...incoming, id: existing.id, source: existing.source || incoming.source || 'user', createdAt: existing.createdAt || incoming.createdAt || Date.now() });
    list[index] = merged;
    this.saveProblems(list);
    return { problem: merged, created: false };
  }

  removeProblem(id) {
    const numeric = Number(id);
    const list = this.problems().filter((p) => p.id !== numeric);
    if (list.length === this.problems().length) return false;
    this.saveProblems(list);
    return true;
  }

  // ===== 工作目录 =====

  workDirName(problem) {
    return `${problem.id}_${slugify(problem.title)}`;
  }

  workDirFor(problem) {
    return path.join(this.workRoot, this.workDirName(problem));
  }

  findWorkDir(id) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return null;
    const problem = this.getProblem(numeric);
    if (problem) {
      const exact = this.workDirFor(problem);
      if (fs.existsSync(exact)) return exact;
    }
    let entries = [];
    try {
      entries = fs.readdirSync(this.workRoot, { withFileTypes: true });
    } catch {
      return null;
    }
    const prefix = `${numeric}_`;
    const hit = entries.find((entry) => entry.isDirectory() && entry.name.startsWith(prefix));
    return hit ? path.join(this.workRoot, hit.name) : null;
  }

  // ===== 做题记录 =====

  loadProgress() {
    if (this._progress) return this._progress;
    const raw = readJson(this.progressFile, null);
    this._progress = {
      problems: raw && typeof raw.problems === 'object' && raw.problems ? raw.problems : {},
      runs: Array.isArray(raw && raw.runs) ? raw.runs : [],
      activity: raw && typeof raw.activity === 'object' && raw.activity ? raw.activity : {},
    };
    return this._progress;
  }

  saveProgress(progress) {
    this._progress = progress;
    this.ensureRoot();
    writeJson(this.progressFile, progress);
  }

  /**
   * 记录一次「运行全部测试」。全部通过（verdict === 'AC'）时标记该题为已通过。
   */
  recordRun({ problemId, title, verdict, passed, total, timeMs, language }) {
    const progress = this.loadProgress();
    const at = new Date();
    const date = todayKey(at);
    const key = String(problemId == null ? '' : problemId);
    const entry = progress.problems[key] || { solved: false, attempts: 0, solvedAt: null };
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

    const day = progress.activity[date] || { runs: 0, solved: 0 };
    day.runs = Number(day.runs || 0) + 1;
    if (firstSolve) day.solved = Number(day.solved || 0) + 1;
    progress.activity[date] = day;

    this.saveProgress(progress);
    return { progress, firstSolve };
  }

  isSolved(id) {
    const entry = this.loadProgress().problems[String(id)];
    return !!(entry && entry.solved);
  }

  /** 记录题目最近打开时间（侧边栏「最近使用」排序使用）。 */
  recordOpened(id) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return;
    const progress = this.loadProgress();
    const key = String(numeric);
    const entry = progress.problems[key] || { solved: false, attempts: 0, solvedAt: null };
    entry.lastOpenedAt = new Date().toISOString();
    progress.problems[key] = entry;
    this.saveProgress(progress);
  }

  lastOpenedAt(id) {
    const entry = this.loadProgress().problems[String(id)];
    if (!entry || !entry.lastOpenedAt) return 0;
    const parsed = Date.parse(entry.lastOpenedAt);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  /** 所有自定义分类（去重、按名称排序）。 */
  categories() {
    const set = new Set();
    for (const problem of this.problems()) {
      const category = String(problem.category || '').trim();
      if (category) set.add(category);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  }

  getProgressSummary(now = new Date()) {
    const progress = this.loadProgress();
    const problems = this.problems();
    const solved = problems.filter((problem) => progress.problems[String(problem.id)] && progress.problems[String(problem.id)].solved).length;
    const today = progress.activity[todayKey(now)] || { runs: 0, solved: 0 };
    return {
      solved,
      total: problems.length,
      todayRuns: Number(today.runs) || 0,
      todaySolved: Number(today.solved) || 0,
      streakDays: computeStreak(progress.activity, now),
    };
  }
}

module.exports = {
  Store,
  readJson,
  writeJson,
  todayKey,
  isPositiveId,
  slugify,
  cleanTests,
  cleanProblem,
  sourceGroupOf,
  computeStreak,
  MAX_TESTS,
};
