'use strict';

const { fetchJSON } = require('../../engine/utils/http-client');
const { smartRequest } = require('../../engine/utils/http-request');
const { parseCodeforcesProblemHtml } = require('../../engine/utils/codeforces-html');

// ===== Codeforces 爬取模块 =====
// 元数据取自 Codeforces 官方 API；题面与样例来自题目页 HTML。
// 官方题目页受 Cloudflare 防护，直接请求常返回 403 验证页，
// 因此按顺序尝试多个来源，直到拿到含 problem-statement 的页面。
const CF_API = 'https://codeforces.com/api';
const CF_BASE = 'https://codeforces.com';

const PAGE_SOURCES = [
  {
    name: 'codeforces',
    buildUrl: (contestId, index) => `${CF_BASE}/contest/${contestId}/problem/${index}`,
    timeoutMs: 12000,
  },
  {
    // Google 翻译代理：目标语言选英文（与原文一致）不会改写题目文字，仅作为跳板取回页面
    name: 'translate',
    buildUrl: (contestId, index) =>
      `https://codeforces-com.translate.goog/contest/${contestId}/problem/${index}?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en`,
    timeoutMs: 15000,
  },
  {
    name: 'allorigins',
    buildUrl: (contestId, index) =>
      `https://api.allorigins.win/raw?url=${encodeURIComponent(`${CF_BASE}/contest/${contestId}/problem/${index}`)}`,
    timeoutMs: 25000,
  },
];

const PROBLEMSET_TTL = 10 * 60 * 1000;
let problemsetCache = null;
let problemsetRequest = null;

function extractCFProblem(url) {
  const m1 = url.match(/\/contest\/(\d+)\/problem\/(\w+)/);
  const m2 = url.match(/\/problemset\/problem\/(\d+)\/(\w+)/);
  const m3 = url.match(/\/gym\/(\d+)\/problem\/(\w+)/);
  if (m1) return { contestId: m1[1], problemIndex: m1[2] };
  if (m2) return { contestId: m2[1], problemIndex: m2[2] };
  if (m3) return { contestId: m3[1], problemIndex: m3[2] };
  return null;
}

async function loadAllProblems(fetchJsonImpl) {
  const request = async () => {
    const result = await fetchJsonImpl(`${CF_API}/problemset.problems`);
    if (!result || result.status !== 'OK') {
      throw new Error(`Codeforces API 异常: ${result?.comment || '未知'}`);
    }
    return result.result?.problems || [];
  };
  // 测试或自定义请求实现不共享模块缓存
  if (fetchJsonImpl !== fetchJSON) return request();

  if (problemsetCache && Date.now() - problemsetCache.at < PROBLEMSET_TTL) {
    return problemsetCache.problems;
  }
  if (!problemsetRequest) {
    problemsetRequest = request()
      .then((problems) => {
        problemsetCache = { at: Date.now(), problems };
        return problems;
      })
      .finally(() => {
        problemsetRequest = null;
      });
  }
  return problemsetRequest;
}

// 默认抓取通道：Node 直连失败或被 Cloudflare 拦截时自动改用系统 curl（见 http-request.js）
async function defaultFetchText(url, options = {}) {
  const res = await smartRequest(url, {
    timeoutMs: options.timeoutMs,
    cookie: options.cookie || undefined,
    accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
  });
  return { status: res.status, data: res.data };
}

// 依次尝试各来源，成功返回解析后的题面，全部失败时抛出带原因的异常
async function fetchCodeforcesPage(contestId, problemIndex, options = {}) {
  const fetchImpl = options.fetchImpl || defaultFetchText;
  const sources = Array.isArray(options.sources) ? options.sources : PAGE_SOURCES;
  let lastError = null;
  for (const source of sources) {
    const url =
      typeof source.buildUrl === 'function' ? source.buildUrl(contestId, problemIndex) : String(source.url || '');
    if (!url) continue;
    try {
      const official = new URL(url).origin === CF_BASE;
      const response = await fetchImpl(url, { timeoutMs: source.timeoutMs, cookie: official ? options.cookie || undefined : undefined });
      if (response.status !== 200) {
        lastError = new Error(`${source.name} 返回 HTTP ${response.status}`);
        continue;
      }
      const parsed = parseCodeforcesProblemHtml(response.data);
      if (parsed) {
        return { ...parsed, htmlSource: source.name };
      }
      lastError = new Error(`${source.name} 未返回题面内容`);
    } catch (error) {
      lastError = error;
    }
  }
  const reason = lastError?.message || '未知错误';
  throw new Error(`Codeforces 题面获取失败（${reason}），请检查网络后重试`);
}

function difficultyFromRating(rating) {
  if (!Number.isFinite(rating)) return null;
  if (rating <= 1200) return 'easy';
  if (rating <= 1900) return 'medium';
  return 'hard';
}

function difficultyFromTags(tags) {
  if (tags.some((tag) => ['dp', 'graphs', 'math', 'geometry', 'string', 'data structures', 'trees'].includes(tag))) {
    return 'medium';
  }
  if (tags.some((tag) => ['brute force', 'implementation', 'sortings'].includes(tag))) return 'easy';
  return 'medium';
}

function buildCodeforcesProblem(info, meta, page) {
  const contestId = String(info.contestId);
  const index = info.problemIndex;
  const sourceUrl = info.sourceUrl || `${CF_BASE}/contest/${contestId}/problem/${index}`;
  const tags = Array.isArray(meta.tags) ? meta.tags : [];
  const rating = meta.rating != null && Number.isFinite(Number(meta.rating)) ? Number(meta.rating) : null;
  const difficulty = difficultyFromRating(rating) ?? difficultyFromTags(tags);
  const timeLimit = page?.timeLimit || 1000;
  const memoryLimit = page?.memoryLimit || 256;
  const tests = Array.isArray(page?.tests) ? page.tests : [];

  const constraints = [
    `来源: Codeforces ${contestId}${index}`,
    rating ? `难度评分: ${rating}` : '',
    tags.length ? `标签: ${tags.join(', ')}` : '',
    `时间限制: ${timeLimit}ms`,
    `内存限制: ${memoryLimit}MB`,
  ]
    .filter(Boolean)
    .join('\n');

  const fallbackText = '见题目描述';
  const description =
    page?.description && page.description.trim()
      ? page.description.trim()
      : `未能获取题目描述，请前往原题页面查看：${sourceUrl}`;

  return {
    id: 10000 + parseInt(contestId, 10) * 100 + index.charCodeAt(0),
    title: `${contestId}${index}. ${String(meta.name || `Codeforces ${contestId}${index}`).trim()}`,
    difficulty,
    tags: ['Codeforces', ...tags],
    description,
    input_format: page?.inputFormat?.trim() || fallbackText,
    output_format: page?.outputFormat?.trim() || fallbackText,
    constraints,
    time_limit: timeLimit,
    memory_limit: memoryLimit,
    source_url: sourceUrl,
    source: 'codeforces',
    tests,
    _cfInfo: { contestId, problemIndex: index },
  };
}

async function localizeProblemImages(problem, options) {
  const cache = options.imageCache;
  if (!cache || typeof cache.localizeProblem !== 'function') return problem;
  try {
    return await cache.localizeProblem(problem);
  } catch (error) {
    options.logger?.warn?.(`[CF] 题面图片本地化失败，保留原链接: ${error.message}`);
    return problem;
  }
}

async function crawlCodeforcesSingle(url, options = {}) {
  const info = extractCFProblem(url);
  if (!info) throw new Error('无法解析 Codeforces URL，格式如 https://codeforces.com/contest/1700/problem/A');

  const ref = require('../../core/oj').parseProblemUrl(url);
  const scoped = ref?.oj === 'codeforces' && ['gym', 'group'].includes(ref.kind);
  if (scoped) info.sourceUrl = ref.url;
  // Gym 和团队赛没有可靠的公开元数据，直接解析官方页面，避免额外等待及误用其他题目的标题。
  const problems = scoped ? [] : Array.isArray(options.problems)
    ? options.problems
    : await loadAllProblems(options.fetchJsonImpl || fetchJSON).catch(() => []);
  const meta = problems.find(
    (problem) => problem.contestId === parseInt(info.contestId, 10) && problem.index === info.problemIndex,
  );

  const page = await fetchCodeforcesPage(info.contestId, info.problemIndex, scoped
    ? { ...options, sources: [{ name: 'codeforces', url: ref.url, timeoutMs: 12000 }] }
    : options);
  const fallbackMeta = {
    name: String((page && page.title) || `${info.contestId}${info.problemIndex}`).replace(/^[A-Z][0-9]?\.\s+/, ''),
    tags: [],
    rating: null,
  };
  return localizeProblemImages(buildCodeforcesProblem(info, meta || fallbackMeta, page), options);
}

async function scopedContestProblems(contestId, options) {
  const group = options.groupId;
  if (group != null && !/^[a-zA-Z0-9]+$/.test(group)) throw new Error('Codeforces 团队 ID 格式无效');
  const path = group ? `/group/${group}/contest/${contestId}` : `/gym/${contestId}`;
  const url = CF_BASE + path;
  const response = await (options.fetchImpl || defaultFetchText)(url, { cookie: options.cookie, timeoutMs: 15000 });
  if (response.status !== 200) throw new Error(`Codeforces 比赛页获取失败（HTTP ${response.status}），请检查登录和比赛权限`);
  const indices = new Set();
  for (const match of String(response.data || '').matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"']+)["']/gi)) {
    let link;
    try {
      link = new URL(match[1], url);
    } catch {
      continue;
    }
    const prefix = path + '/problem/';
    if (link.origin !== CF_BASE || !link.pathname.startsWith(prefix)) continue;
    const index = link.pathname.slice(prefix.length).replace(/\/$/, '');
    if (/^[A-Za-z0-9]+$/.test(index)) indices.add(index);
  }
  if (!indices.size) throw new Error('未找到 Codeforces 比赛题目，请检查登录及报名权限，或逐题抓取原题链接');
  return [...indices].map((index) => ({ index, url: url + '/problem/' + index }));
}

async function crawlCodeforcesContest(contestId, options = {}) {
  const normalizedContestId = String(contestId ?? '').trim();
  if (!/^\d{1,10}$/.test(normalizedContestId)) {
    throw new Error('Codeforces 比赛 ID 格式无效，请输入纯数字');
  }
  contestId = normalizedContestId;
  const scoped = options.gym || options.groupId != null;
  let contestProblems;
  if (scoped) {
    contestProblems = await scopedContestProblems(contestId, options);
  } else {
    const problems = Array.isArray(options.problems) ? options.problems : await loadAllProblems(options.fetchJsonImpl || fetchJSON);
    contestProblems = problems.filter((problem) => problem.contestId === parseInt(contestId, 10));
  }
  if (contestProblems.length === 0) throw new Error(`比赛 ${contestId} 无题目数据`);

  const results = new Array(contestProblems.length).fill(null);
  let cursor = 0;
  const worker = async () => {
    while (cursor < contestProblems.length) {
      const position = cursor++;
      const meta = contestProblems[position];
      try {
        if (scoped) {
          results[position] = await crawlCodeforcesSingle(meta.url, options);
          continue;
        }
        const page = await fetchCodeforcesPage(contestId, meta.index, options);
        results[position] = await localizeProblemImages(
          buildCodeforcesProblem({ contestId, problemIndex: meta.index }, meta, page),
          options,
        );
      } catch (error) {
        console.error(`[CF] Failed: ${contestId}${meta.index}: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, contestProblems.length) }, () => worker()));
  const collected = results.filter(Boolean);
  if (collected.length === 0) throw new Error(`比赛 ${contestId} 的题面均获取失败，请检查网络后重试`);
  const kind = options.groupId ? '团队赛' : options.gym ? 'Gym' : 'Contest';
  return { contestName: `Codeforces ${kind} ${contestId}`, problems: collected, total: contestProblems.length };
}

module.exports = {
  extractCFProblem,
  crawlCodeforcesSingle,
  crawlCodeforcesContest,
  fetchCodeforcesPage,
  buildCodeforcesProblem,
};
