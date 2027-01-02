'use strict';

const { smartRequest, sameOriginUrl } = require('../../engine/utils/http-request');
const { cleanNowcoderTitle } = require('../../engine/utils/nowcoder-format');
const { UA_HOSTS, stripTags, cookieJarFrom, toNumber, firstMatch, makeProblem } = require('../crawler-common');
const { parseStatement, extractNowcoderSamples } = require('./statement');
const { validateStatement } = require('./definition');

// ===== 牛客 =====

function parseNowcoderPageInfo(html) {
  const idx = String(html || '').indexOf('window.pageInfo');
  if (idx < 0) return {};
  const start = html.indexOf('{', idx);
  if (start < 0) return {};
  // 找到匹配的右花括号
  let depth = 0;
  let end = -1;
  for (let i = start; i < html.length && i < start + 8000; i++) {
    const ch = html[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  const body = end > 0 ? html.slice(start, end + 1) : '';
  const info = {};
  const re = /(\w+)\s*:\s*(?:'([^']*)'|"([^"]*)"|(-?\d+)|(true|false))/g;
  let m;
  while ((m = re.exec(body))) {
    const key = m[1];
    let value = m[2] != null ? m[2] : m[3] != null ? m[3] : m[4] != null ? Number(m[4]) : m[5] === 'true';
    info[key] = value;
  }
  return info;
}

function parseNowcoderProblem(html) {
  const source = String(html || '');
  const pageInfo = parseNowcoderPageInfo(source);
  const title = stripTags(firstMatch(source, /<title>([\s\S]*?)<\/title>/i))
    .replace(/_[^_]*$/, '')
    .replace(/\s*-\s*牛客网.*$/, '')
    .trim();
  const metaHtml = stripTags(firstMatch(source, /<div class="subject-item-wrap">([\s\S]*?)<\/div>/i));
  const timeSec = toNumber(firstMatch(metaHtml, /时间限制[^\d]*([\d.]+)\s*秒/i), 0);
  let memoryMb = 256;
  const mm = /空间限制[：:][^0-9]*([\d.]+)\s*([MG])/i.exec(metaHtml);
  if (mm) memoryMb = mm[2].toUpperCase() === 'G' ? Math.round(Number(mm[1]) * 1024) : Math.round(Number(mm[1]));

  const formatted = parseStatement(source);
  validateStatement({ title, description: formatted.description });

  return {
    pageInfo,
    title: cleanNowcoderTitle(title),
    time_limit: timeSec ? Math.round(timeSec * 1000) : 2000,
    memory_limit: memoryMb,
    ...formatted,
  };
}

async function crawlNowcoderSingle(input, options = {}) {
  const url = typeof input === 'string' ? input : input.url;
  if (!/nowcoder\.com\/acm\/(?:problem|contest)\//i.test(String(url || ''))) throw new Error('牛客 URL 无效');
  const res = await (options.requestImpl || smartRequest)(sameOriginUrl(UA_HOSTS.nowcoder, url), { cookies: cookieJarFrom(options), timeoutMs: 20000, accept: 'text/html' });
  if (res.status !== 200) throw new Error(`牛客题目获取失败（HTTP ${res.status}）`);
  const parsed = parseNowcoderProblem(res.data);
  const meta = [
    `来源: 牛客 ${parsed.pageInfo.problemId || ''}${parsed.pageInfo.contestId ? '（比赛 ' + parsed.pageInfo.contestId + '）' : ''}`.trim(),
    `时间限制: ${parsed.time_limit} ms`,
    `内存限制: ${parsed.memory_limit} MB`,
  ].join('\n');
  const constraints = [meta, parsed.hint || ''].filter(Boolean).join('\n\n');
  return makeProblem({
    title: parsed.title || `牛客 ${parsed.pageInfo.problemId || ''}`,
    tags: ['牛客'],
    description: parsed.description,
    input_format: parsed.input_format,
    output_format: parsed.output_format,
    constraints,
    time_limit: parsed.time_limit,
    memory_limit: parsed.memory_limit,
    source_url: String(url).replace(/#.*$/, ''),
    source: 'nowcoder',
    tests: parsed.tests,
    extra: { _ojInfo: { oj: 'nowcoder', pageInfo: parsed.pageInfo } },
  });
}

// ===== 牛客：整场比赛题目列表 =====

/** 解析牛客 /acm/contest/problem-list 接口响应 → { problems:[{index,problemId,title}], total, pageCount }。 */
function parseNowcoderContestProblemList(input) {
  let payload = input;
  if (typeof input === 'string') {
    try {
      payload = JSON.parse(input);
    } catch (_) {
      return { problems: [], total: 0, pageCount: 1 };
    }
  }
  const data = payload && payload.data ? payload.data : payload || {};
  const rows = Array.isArray(data.data) ? data.data : Array.isArray(data) ? data : [];
  const basic = data.basicInfo && typeof data.basicInfo === 'object' ? data.basicInfo : {};
  const problems = rows
    .map((row) => ({
      index: String((row && row.index) || '').toUpperCase(),
      problemId: String((row && (row.problemId || row.id)) || ''),
      title: String((row && row.title) || ''),
    }))
    .filter((row) => row.index);
  return {
    problems,
    total: Number(basic.problemCount) || problems.length,
    pageCount: Number(basic.pageCount) || 1,
  };
}

/**
 * 爬取牛客整场比赛：先取比赛名 + problem-list 接口拿到全部题号，再逐题抓题面。
 * @param {string} contestId
 * @param {{ cookie?: string }} [options]
 */
async function crawlNowcoderContest(contestId, options = {}) {
  const id = String(contestId || '').replace(/\D/g, '');
  if (!id) throw new Error('牛客比赛 ID 无效');
  const cookies = cookieJarFrom(options);
  const request = options.requestImpl || smartRequest;
  let contestName = '';
  try {
    const page = await request(`https://ac.nowcoder.com/acm/contest/${id}`, { cookies, timeoutMs: 20000, accept: 'text/html' });
    if (page.status === 200) {
      const pageInfo = parseNowcoderPageInfo(page.data);
      contestName = String(pageInfo.name || pageInfo.competitionName_var || '').trim();
    }
  } catch (_) {
    // 比赛名拿不到不影响按题号爬取
  }
  const rows = [];
  for (let page = 1; page <= 30; page++) {
    const res = await request(`https://ac.nowcoder.com/acm/contest/problem-list?id=${encodeURIComponent(id)}&page=${page}&pageSize=100`, {
      cookies,
      timeoutMs: 20000,
      accept: 'application/json',
      headers: { Referer: `https://ac.nowcoder.com/acm/contest/${id}`, 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (res.status !== 200) throw new Error(`牛客比赛题目列表获取失败（HTTP ${res.status}）`);
    const parsed = parseNowcoderContestProblemList(res.data);
    rows.push(...parsed.problems);
    if (page >= parsed.pageCount || !parsed.problems.length) break;
  }
  if (!rows.length) throw new Error(`牛客比赛 ${id} 未找到题目（比赛可能不存在或需要报名 / 登录）`);
  const problems = [];
  for (const row of rows) {
    const url = `https://ac.nowcoder.com/acm/contest/${id}/${row.index}`;
    try {
      const problem = await crawlNowcoderSingle(url, options);
      if (row.title && (!problem.title || problem.title === `牛客 ${row.problemId}`)) problem.title = row.title;
      problems.push(problem);
    } catch {
      // total 与实际题数之差由入库界面提示，失败页面不参与入库。
    }
  }
  if (!problems.length) throw new Error(`牛客比赛 ${id} 的题面全部获取失败（可能需要登录 / 报名，或题目权限受限）`);
  return { title: contestName ? `牛客 ${contestName}` : `牛客比赛 ${id}`, contestName, problems, total: rows.length };
}

module.exports = {
  parseNowcoderPageInfo,
  parseNowcoderProblem,
  extractNowcoderSamples,
  crawlNowcoderSingle,
  parseNowcoderContestProblemList,
  crawlNowcoderContest,
};
