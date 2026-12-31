'use strict';

const { smartRequest, sameOriginUrl } = require('../../engine/utils/http-request');
const { equationTexFromUrl, decodeHtmlEntities } = require('../../engine/utils/rich-text-source');
const { cleanNowcoderTitle, reformatNowcoderSections } = require('../../engine/utils/nowcoder-format');
const { UA_HOSTS, stripTags, preToText, normalizeSampleText, cookieJarFrom, toNumber, firstMatch, richMarkdown, makeProblem, extractBalancedDiv } = require('../crawler-common');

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

function nowcoderAttr(tag, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(String(tag || ''));
  return m ? decodeHtmlEntities(m[1] || m[2] || m[3] || '') : '';
}

/** 把牛客 equation 公式图片转成 $tex$，其余内容走通用 HTML → Markdown。 */
function nowcoderMarkdown(html) {
  if (!html || !String(html).trim()) return '';
  const withMath = String(html).replace(/<img\b[^>]*>/gi, (tag) => {
    const src = nowcoderAttr(tag, 'src');
    if (!/equation\?/i.test(src)) return tag;
    const tex = equationTexFromUrl(src);
    if (tex === null) return tag;
    return tex ? `$${tex}$` : '';
  });
  return richMarkdown(withMath, UA_HOSTS.nowcoder);
}

function nowcoderHeadings(html) {
  const heads = [];
  const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    heads.push({
      title: stripTags(m[2]).replace(/[:：]\s*$/, '').trim(),
      start: m.index,
      bodyStart: m.index + m[0].length,
    });
  }
  return heads;
}

function nowcoderSectionBody(html, heads, index) {
  const end = index + 1 < heads.length ? heads[index + 1].start : html.length;
  return html.slice(heads[index].bodyStart, end);
}

const NCODER_INPUT_TITLE = /^(?:输入描述|输入格式|输入说明|输入要求|输入)$/;
const NCODER_OUTPUT_TITLE = /^(?:输出描述|输出格式|输出说明|输出要求|输出)$/;
const NCODER_HINT_TITLE = /^(?:提示|说明|备注|数据范围|注意|hint|note)$/i;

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

  // 样例区域起点（question-oi / js-sample-io），用于把正文与样例区分开
  const sampleMarker = /<div[^>]*class=["'][^"']*\bquestion-oi\b/i.exec(source);
  const jsSampleIdx = source.indexOf('js-sample-io');
  const sampleStart = sampleMarker ? sampleMarker.index : jsSampleIdx >= 0 ? jsSampleIdx : -1;
  const headRegion = sampleStart > 0 ? source.slice(0, sampleStart) : source;

  // 题目描述容器（平衡 div，避免被内部嵌套 div 提前截断）
  let descHtml = '';
  const descOpen = /<div[^>]*class=["'][^"']*\bsubject-question\b[^"']*["'][^>]*>/i.exec(source);
  if (descOpen) descHtml = extractBalancedDiv(source, descOpen.index);

  let inputHtml = '';
  let outputHtml = '';
  let hintHtml = '';

  // 情况一：输入 / 输出 / 提示小标题嵌在描述容器内部
  const innerHeads = nowcoderHeadings(descHtml);
  const innerInputIdx = innerHeads.findIndex((h) => NCODER_INPUT_TITLE.test(h.title));
  if (innerInputIdx >= 0) {
    const outIdx = innerHeads.findIndex((h) => NCODER_OUTPUT_TITLE.test(h.title));
    const hintIdx = innerHeads.findIndex((h) => NCODER_HINT_TITLE.test(h.title));
    inputHtml = nowcoderSectionBody(descHtml, innerHeads, innerInputIdx);
    if (outIdx >= 0) outputHtml = nowcoderSectionBody(descHtml, innerHeads, outIdx);
    if (hintIdx >= 0) hintHtml = nowcoderSectionBody(descHtml, innerHeads, hintIdx);
    descHtml = descHtml.slice(0, innerHeads[innerInputIdx].start);
  } else {
    // 情况二：牛客常规布局，描述在 .subject-question，输入 / 输出描述是同级的 h2 + pre/div
    const heads = nowcoderHeadings(headRegion);
    const inIdx = heads.findIndex((h) => NCODER_INPUT_TITLE.test(h.title));
    const outIdx = heads.findIndex((h) => NCODER_OUTPUT_TITLE.test(h.title));
    const hintIdx = heads.findIndex((h) => NCODER_HINT_TITLE.test(h.title));
    if (inIdx >= 0) inputHtml = nowcoderSectionBody(headRegion, heads, inIdx);
    if (outIdx >= 0) outputHtml = nowcoderSectionBody(headRegion, heads, outIdx);
    if (hintIdx >= 0) hintHtml = nowcoderSectionBody(headRegion, heads, hintIdx);
  }
  const cutAtSample = (value) => {
    const s = String(value || '');
    const idx = s.search(/<div[^>]*class=["'][^"']*\bquestion-oi\b/i);
    return idx >= 0 ? s.slice(0, idx) : s;
  };
  inputHtml = cutAtSample(inputHtml);
  outputHtml = cutAtSample(outputHtml);
  hintHtml = cutAtSample(hintHtml);

  // 兜底：更老的排版没有可识别标题时按旧的 pre/div 正则提取
  if (!inputHtml.trim()) {
    inputHtml = firstMatch(source, /输入描述[:：]?\s*<\/h[1-6]>\s*(?:<pre[^>]*>([\s\S]*?)<\/pre>|<div[^>]*>([\s\S]*?)<\/div>)/i, 1) || '';
  }
  if (!outputHtml.trim()) {
    outputHtml = firstMatch(source, /输出描述[:：]?\s*<\/h[1-6]>\s*(?:<pre[^>]*>([\s\S]*?)<\/pre>|<div[^>]*>([\s\S]*?)<\/div>)/i, 1) || '';
  }

  const tests = extractNowcoderSamples(source);
  const formatted = reformatNowcoderSections({
    description: nowcoderMarkdown(descHtml),
    input_format: nowcoderMarkdown(inputHtml),
    output_format: nowcoderMarkdown(outputHtml),
    hint: nowcoderMarkdown(hintHtml),
  });

  return {
    pageInfo,
    title: cleanNowcoderTitle(title),
    time_limit: timeSec ? Math.round(timeSec * 1000) : 2000,
    memory_limit: memoryMb,
    ...formatted,
    tests,
  };
}

/** 提取牛客样例：优先读取隐藏 textarea（data-clipboard-text-id="inputN/outputN"），再回退到 DOM 块解析。 */
function extractNowcoderSamples(source) {
  const html = String(source || '');
  const groups = new Map();
  const taRe = /<textarea\b[^>]*data-clipboard-text-id\s*=\s*["'](input|output)(\d+)["'][^>]*>([\s\S]*?)<\/textarea>/gi;
  let tm;
  while ((tm = taRe.exec(html))) {
    const kind = tm[1].toLowerCase();
    const index = Number(tm[2]);
    const value = normalizeSampleText(decodeHtmlEntities(tm[3]));
    const item = groups.get(index) || {};
    item[kind] = value;
    groups.set(index, item);
  }
  if (groups.size) {
    return [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, item]) => ({ input: item.input || '', output: item.output || '' }))
      .filter((t) => t.input !== '' || t.output !== '');
  }

  // 回退：按 <div class="question-oi"> 平衡 div 提取每个样例块（支持任意多个样例与嵌套结构）
  const tests = [];
  const marker = /<div[^>]*class=["'][^"']*\bquestion-oi\b[^"']*["'][^>]*>/gi;
  let m;
  while ((m = marker.exec(html))) {
    const block = extractBalancedDiv(html, m.index);
    if (!block) continue;
    const input = extractNowcoderSamplePart(block, 'input');
    const output = extractNowcoderSamplePart(block, 'output');
    if (input !== null || output !== null) tests.push({ input: input || '', output: output || '' });
    marker.lastIndex = m.index + block.length + 1;
  }
  return tests;
}

function extractNowcoderSamplePart(block, kind) {
  const label = kind === 'input' ? '输入' : '输出';
  // 先找带 kind 标记的隐藏 textarea
  const ta = new RegExp(`<textarea[^>]*data-clipboard-text-id=["']${kind}\\d+["'][^>]*>([\\s\\S]*?)<\\/textarea>`, 'i').exec(block);
  if (ta) return normalizeSampleText(decodeHtmlEntities(ta[1]));

  // 再按 question-oi-mod 块：<h2>输入/输出</h2> 下的 <pre>
  const modRe = /<div[^>]*class=["'][^"']*\bquestion-oi-mod\b[^"']*["'][^>]*>/gi;
  let mm;
  while ((mm = modRe.exec(block))) {
    const mod = extractBalancedDiv(block, mm.index);
    if (!mod) continue;
    if (!new RegExp(`<h2[^>]*>\\s*${label}\\s*</h2>`).test(mod)) continue;
    const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(mod);
    if (pre) return preToText(pre[1]);
    return '';
  }
  return null;
}

async function crawlNowcoderSingle(input, options = {}) {
  const url = typeof input === 'string' ? input : input.url;
  if (!/nowcoder\.com\/acm\/(?:problem|contest)\//i.test(String(url || ''))) throw new Error('牛客 URL 无效');
  const res = await smartRequest(sameOriginUrl(UA_HOSTS.nowcoder, url), { cookies: cookieJarFrom(options), timeoutMs: 20000, accept: 'text/html' });
  if (res.status !== 200) throw new Error(`牛客题目获取失败（HTTP ${res.status}）`);
  const parsed = parseNowcoderProblem(res.data);
  if (!parsed.title && !parsed.description) {
    throw new Error('未能解析牛客题目页面（该题可能需要登录后查看；已登录请先在「账号与登录」中保存牛客账号或 Cookie）');
  }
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
  let contestName = '';
  try {
    const page = await smartRequest(`https://ac.nowcoder.com/acm/contest/${id}`, { cookies, timeoutMs: 20000, accept: 'text/html' });
    if (page.status === 200) {
      const pageInfo = parseNowcoderPageInfo(page.data);
      contestName = String(pageInfo.name || pageInfo.competitionName_var || '').trim();
    }
  } catch (_) {
    // 比赛名拿不到不影响按题号爬取
  }
  const rows = [];
  for (let page = 1; page <= 30; page++) {
    const res = await smartRequest(`https://ac.nowcoder.com/acm/contest/problem-list?id=${encodeURIComponent(id)}&page=${page}&pageSize=100`, {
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
      const problem = await crawlNowcoderSingle(url, { cookie: options.cookie });
      if (row.title && (!problem.title || problem.title === `牛客 ${row.problemId}`)) problem.title = row.title;
      problems.push(problem);
    } catch (error) {
      console.error(`[NC] Failed: ${url}: ${error.message}`);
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
