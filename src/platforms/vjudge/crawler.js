'use strict';

const { smartRequest, requestJson, parseCookieString, sameOriginUrl } = require('../../engine/utils/http-request');
const { decodeHtmlEntities } = require('../../engine/utils/rich-text-source');
const { UA_HOSTS, stripTags, normalizeSampleText, cookieJarFrom, richMarkdown, makeProblem } = require('../crawler-common');
const codeforces = require('../codeforces/crawler');
const { crawlAtCoderSingle } = require('../atcoder/crawler');
const { crawlHduSingle } = require('../hdu/crawler');
const { crawlQojSingle } = require('../qoj/crawler');

// ===== VJudge =====

function parseVjudgeDescriptionHtml(html) {
  const source = String(html || '');
  const ta =
    /<textarea[^>]*(?:class=["'][^"']*data-json-container[^"']*["']|name=["']dataJson["'])[^>]*>([\s\S]*?)<\/textarea>/i.exec(source) ||
    /<textarea[^>]*class="data-json-container"[^>]*>([\s\S]*?)<\/textarea>/i.exec(source);
  if (!ta) return null;
  let json = null;
  try {
    json = JSON.parse(ta[1].trim());
  } catch (_) {
    try {
      json = JSON.parse(decodeHtmlEntities(ta[1].trim()));
    } catch (_) {
      return null;
    }
  }
  return json;
}

/**
 * VJudge 上的题面由前端异步加载，无登录 Cookie 时拿不到正文；
 * 但 VJudge 题号（handle）本身带原站信息，可直接回源到原 OJ 抓取题面与样例。
 */
async function crawlVjudgeFromSource(handle) {
  const m = /^([A-Za-z]+)-(.+)$/.exec(String(handle || '').trim());
  if (!m) return null;
  const prefix = m[1].toLowerCase();
  const rest = m[2];
  try {
    if (prefix === 'codeforces') {
      const mm = /^(\d+)-?([A-Za-z][0-9]?)$/.exec(rest);
      if (!mm) return null;
      const index = mm[2].toUpperCase();
      const problem = await codeforces.crawlCodeforcesSingle(`https://codeforces.com/contest/${mm[1]}/problem/${index}`);
      return { problem, label: `Codeforces ${mm[1]}${index}` };
    }
    if (prefix === 'atcoder') {
      let task = rest.toLowerCase();
      if (!task.includes('_')) {
        const mm = /^([a-z]+\d+)-([a-z0-9]+)$/.exec(task);
        if (!mm) return null;
        task = `${mm[1]}_${mm[2]}`;
      }
      const contest = task.split('_')[0];
      if (!/^[a-z0-9]+$/.test(contest) || !/^[a-z0-9]+_[a-z0-9]+$/.test(task)) return null;
      const problem = await crawlAtCoderSingle({ contest, task });
      return { problem, label: `AtCoder ${task}` };
    }
    if (prefix === 'hdu') {
      if (!/^\d+$/.test(rest)) return null;
      const problem = await crawlHduSingle(rest);
      return { problem, label: `HDU ${rest}` };
    }
    if (prefix === 'qoj' || prefix === 'uoj' || prefix === 'universaloj') {
      if (!/^\d+$/.test(rest)) return null;
      const problem = await crawlQojSingle(rest);
      return { problem, label: `QOJ ${rest}` };
    }
  } catch (_) {
    return null;
  }
  return null;
}

function normalizeVjudgeSamples(samples) {
  if (!Array.isArray(samples)) return [];
  const out = [];
  for (const item of samples) {
    if (Array.isArray(item)) {
      const input = normalizeSampleText(item[0]);
      const output = normalizeSampleText(item[1]);
      if (input !== '' || output !== '') out.push({ input, output });
    } else if (item && typeof item === 'object') {
      const input = normalizeSampleText(item.input != null ? item.input : item.in);
      const output = normalizeSampleText(item.output != null ? item.output : item.out);
      if (input !== '' || output !== '') out.push({ input, output });
    }
  }
  return out;
}

async function crawlVjudgeSingle(handle, options = {}) {
  const clean = String(handle || '').trim();
  if (!/^[A-Za-z0-9_.]+-[A-Za-z0-9_]+$/.test(clean)) throw new Error('VJudge 题号格式无效，示例：CodeForces-1A 或 AtCoder-abc402_a');
  const cookieText = String(options.cookie || '').trim();
  const cookies = {};
  if (cookieText) Object.assign(cookies, parseCookieString(cookieText));
  const infoRes = await requestJson(`https://vjudge.net/problem/info/${encodeURIComponent(clean)}`, { cookies, timeoutMs: 20000 });
  const info = infoRes.json || {};
  if (!info.pid && !info.title) throw new Error(`VJudge 未找到题目 ${clean}`);
  let title = `${clean} - ${info.title || '未知题目'}`;
  const canonical = `https://vjudge.net/problem/${clean}`;
  let description = '';
  let tests = [];
  let note = '';
  let inputFormat = '';
  let outputFormat = '';
  let sourceConstraints = '';
  let timeLimit = 2000;
  let memoryLimit = 256;
  let viaSource = '';

  try {
    const page = await smartRequest(canonical, { cookies, timeoutMs: 20000, accept: 'text/html' });
    if (page.status === 200) {
      const html = page.data;
      let data = parseVjudgeDescriptionHtml(html);
      if (!data) {
        const iframe = /<iframe[^>]*id=["']frame-description["'][^>]*src=["']([^"']+)["']/i.exec(html);
        if (iframe) {
          const src = sameOriginUrl(canonical, decodeHtmlEntities(iframe[1]));
          const frame = await smartRequest(src, { cookies, timeoutMs: 20000, accept: 'text/html' });
          if (frame.status === 200) data = parseVjudgeDescriptionHtml(frame.data);
        }
      }
      if (data && Array.isArray(data.sections)) {
        const parts = [];
        for (const sec of data.sections) {
          const st = stripTags(sec.title || '');
          const md = richMarkdown(sec.content || '', UA_HOSTS.vjudge);
          if (md) parts.push(st ? `### ${st}\n\n${md}` : md);
        }
        description = parts.join('\n\n');
        if (Array.isArray(data.samples)) tests = normalizeVjudgeSamples(data.samples);
        if (!tests.length && Array.isArray(data.sampleTests)) tests = normalizeVjudgeSamples(data.sampleTests);
      } else if (data && typeof data.content === 'string') {
        description = richMarkdown(data.content, UA_HOSTS.vjudge);
      }
    }
  } catch (_) {
    // 忽略，走下方回源 / 占位说明
  }

  // 页面没有正文（未登录或前端延迟加载）或没有样例时，按 handle 回源到原 OJ
  const needSource = !description || !tests.length;
  if (needSource) {
    const mapped = await crawlVjudgeFromSource(clean);
    if (mapped && mapped.problem) {
      const p = mapped.problem;
      if (!description) {
        description = p.description || '';
        inputFormat = p.input_format || '';
        outputFormat = p.output_format || '';
        sourceConstraints = p.constraints || '';
      } else {
        if (!inputFormat) inputFormat = p.input_format || '';
        if (!outputFormat) outputFormat = p.output_format || '';
        if (!sourceConstraints) sourceConstraints = p.constraints || '';
      }
      if (!tests.length && Array.isArray(p.tests) && p.tests.length) tests = p.tests;
      if (Number(p.time_limit) > 0) timeLimit = p.time_limit;
      if (Number(p.memory_limit) > 0) memoryLimit = p.memory_limit;
      viaSource = mapped.label || '';
      if (!info.title && p.title) title = `${clean} - ${p.title}`;
    }
  }

  if (!description) {
    note = [
      '> VJudge 题面由前端登录后加载，暂未直接抓到正文；且该题号未能自动映射到可回源的原站。',
      `> 已识别题目：**${info.title || clean}**（${clean}）。`,
      `> 可尝试在命令「ATT: 设置 OJ 登录 Cookie」中填入 VJudge 的 Cookie 后重新抓取，或直接打开[原题页面](${canonical})查看/复制题面。`,
    ].join('\n');
  }
  const constraints = [`来源: VJudge ${clean}`, viaSource ? `原题: ${viaSource}` : '', `时间限制: ${timeLimit} ms`, `内存限制: ${memoryLimit} MB`, sourceConstraints]
    .filter(Boolean)
    .join('\n');
  return makeProblem({
    title,
    tags: viaSource ? ['VJudge', viaSource.split(' ')[0]] : ['VJudge'],
    description: description || note,
    descriptionIsNote: !description,
    input_format: inputFormat,
    output_format: outputFormat,
    constraints,
    time_limit: timeLimit,
    memory_limit: memoryLimit,
    source_url: canonical,
    source: 'vjudge',
    tests,
    extra: { _ojInfo: { oj: 'vjudge', handle: clean, title: info.title || '' } },
  });
}

// ===== VJudge：整场比赛 =====

/** 从 VJudge 比赛页面 / 接口响应里提取题目 handle（如 CodeForces-1A）。 */
function parseVjudgeContestProblems(input) {
  const text = typeof input === 'string' ? input : JSON.stringify(input || {});
  const handles = [];
  const push = (value) => {
    const handle = String(value == null ? '' : value).trim();
    if (/^[A-Za-z0-9_.]+-[A-Za-z0-9_]+$/.test(handle) && !handles.includes(handle)) handles.push(handle);
  };
  if (input && typeof input === 'object') {
    const data = input.data && typeof input.data === 'object' ? input.data : input;
    const candidates = [
      Array.isArray(data.problems) ? data.problems : null,
      data.contest && Array.isArray(data.contest.problems) ? data.contest.problems : null,
      Array.isArray(input.problems) ? input.problems : null,
    ].filter(Boolean);
    for (const list of candidates) {
      for (const item of list) {
        if (item && typeof item === 'object') push(item.pid || item.problemId || item.id);
      }
    }
  }
  if (!handles.length) {
    let m;
    // 一次扫描同时兼容 JSON pid 与 HTML /problem/<handle> 链接，并按出现顺序保留
    const re = /(?:"(?:pid|problemId)"\s*:\s*"|\/problem\/)([A-Za-z0-9_.]+-[A-Za-z0-9_]+)/g;
    while ((m = re.exec(text))) push(m[1]);
  }
  return handles;
}

/**
 * 爬取 VJudge 整场比赛：VJudge 比赛页需要登录 Cookie 才能看到题表；未登录会给出明确提示。
 */
async function crawlVjudgeContest(contestId, options = {}) {
  const id = String(contestId || '').replace(/\D/g, '');
  if (!id) throw new Error('VJudge 比赛 ID 无效');
  const res = await smartRequest(`https://vjudge.net/contest/${id}`, {
    cookies: cookieJarFrom(options),
    timeoutMs: 20000,
    accept: 'application/json,text/html;q=0.8,*/*;q=0.5',
    headers: { Referer: 'https://vjudge.net/', 'X-Requested-With': 'XMLHttpRequest' },
  });
  const url = String(res.url || '');
  const loginLike = res.status === 401 || res.status === 403 || /[?&]login=1|continue=%2Fcontest|name=["']username/i.test(url + ' ' + String(res.data || '').slice(0, 3000));
  const handles = res.status === 200 && !loginLike ? parseVjudgeContestProblems(res.data) : [];
  if (!handles.length) {
    const error = new Error(`VJudge 比赛 ${id} 需要登录且有权限访问（请先「浏览器登录」VJudge，或粘贴包含 JSESSIONID 的 Cookie 后重试）`);
    error.auth = loginLike || res.status === 401 || res.status === 403;
    throw error;
  }
  const problems = [];
  for (const handle of handles) {
    try {
      problems.push(await crawlVjudgeSingle(handle, { cookie: options.cookie }));
    } catch (_) {
      // 单题失败不阻断
    }
  }
  if (!problems.length) throw new Error(`VJudge 比赛 ${id} 的题面全部获取失败`);
  return { title: `VJudge 比赛 ${id}`, problems, total: handles.length };
}

module.exports = {
  parseVjudgeDescriptionHtml,
  crawlVjudgeFromSource,
  crawlVjudgeSingle,
  parseVjudgeContestProblems,
  crawlVjudgeContest,
};
