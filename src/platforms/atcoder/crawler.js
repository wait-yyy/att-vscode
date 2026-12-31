'use strict';

const { smartRequest, sameOriginUrl } = require('../../engine/utils/http-request');
const { UA_HOSTS, stripTags, preToText, cookieJarFrom, toNumber, toMs, firstMatch, richMarkdown, makeProblem } = require('../crawler-common');

// ===== AtCoder =====

function parseAtCoderStatement(html) {
  const source = String(html || '');
  // 优先英文版，其次日文版
  let region = '';
  const enStart = source.indexOf('<span class="lang-en">');
  const jaStart = source.indexOf('<span class="lang-ja">');
  if (enStart >= 0) {
    const rest = source.slice(enStart);
    const end = rest.indexOf('<span class="lang-ja">');
    region = end > 0 ? rest.slice(0, end) : rest;
  } else if (jaStart >= 0) {
    region = source.slice(jaStart);
  } else {
    region = source;
  }
  // 截断到 task-statement 结束（下一个同级块）即可，多余部分不影响按 h3 解析
  const sections = [];
  const h3Re = /<h3>([\s\S]*?)<\/h3>/gi;
  const heads = [];
  let m;
  while ((m = h3Re.exec(region))) heads.push({ title: stripTags(m[1]), start: m.index, bodyStart: m.index + m[0].length });
  for (let i = 0; i < heads.length; i++) {
    const end = i + 1 < heads.length ? heads[i + 1].start : Math.min(region.length, heads[i].bodyStart + 20000);
    sections.push({ title: heads[i].title, html: region.slice(heads[i].bodyStart, end) });
  }

  const result = { description: [], input_format: '', output_format: '', constraints: '', tests: [] };
  // 样例按标题出现顺序配对（Input 1 / Output 1 / Input 2 / Output 2…），
  // 不再依赖标题里的编号：无编号或编号重复（如样例 0）时也能拿到全部样例。
  const sampleEvents = [];
  for (const sec of sections) {
    const title = sec.title.trim();
    const isSample = /(入力例|输入例|出力例|sample\s*(input|output)|example\s*(input|output))/i.test(title);
    if (isSample) {
      const pres = [];
      const preRe = /<pre[^>]*>([\s\S]*?)<\/pre>/gi;
      let pm;
      while ((pm = preRe.exec(sec.html))) pres.push(preToText(pm[1]));
      const isOutput = /(出力|output)/i.test(title);
      if (!pres.length) pres.push('');
      for (const text of pres) sampleEvents.push({ kind: isOutput ? 'output' : 'input', text });
      continue;
    }
    if (/^(問題文|problem statement|statement)$/i.test(title)) {
      result.description.push(richMarkdown(sec.html, UA_HOSTS.atcoder));
    } else if (/^(制約|constraints)$/i.test(title)) {
      result.constraints = richMarkdown(sec.html, UA_HOSTS.atcoder);
    } else if (/^(入力|input)$/i.test(title)) {
      result.input_format = richMarkdown(sec.html, UA_HOSTS.atcoder);
    } else if (/^(出力|output)$/i.test(title)) {
      result.output_format = richMarkdown(sec.html, UA_HOSTS.atcoder);
    } else if (title) {
      // 其他小节（如 注意/Note）并入题面
      const md = richMarkdown(sec.html, UA_HOSTS.atcoder);
      if (md) result.description.push(`### ${title}\n\n${md}`);
    }
  }
  let pendingInput = null;
  for (const event of sampleEvents) {
    if (event.kind === 'input') {
      if (pendingInput !== null) result.tests.push({ input: pendingInput, output: '' });
      pendingInput = event.text;
    } else {
      result.tests.push({ input: pendingInput === null ? '' : pendingInput, output: event.text });
      pendingInput = null;
    }
  }
  if (pendingInput !== null) result.tests.push({ input: pendingInput, output: '' });
  result.tests = result.tests.filter((t) => t.input !== '' || t.output !== '');
  result.description = result.description.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  return result;
}

async function crawlAtCoderSingle(input, options = {}) {
  const contest = typeof input === 'string' ? input : input.contest;
  const task = typeof input === 'string' ? '' : input.task;
  const url = task ? `https://atcoder.jp/contests/${contest}/tasks/${task}` : String(input.url || '');
  if (!url) throw new Error('AtCoder URL 无效：需要 /contests/<比赛>/tasks/<题目> 形式');
  const res = await (options.requestImpl || smartRequest)(sameOriginUrl(UA_HOSTS.atcoder, url), {
    cookies: cookieJarFrom(options), timeoutMs: 20000, accept: 'text/html',
  });
  if (res.status !== 200) throw new Error(`AtCoder 题面获取失败（HTTP ${res.status}）`);
  if (/^https:\/\/atcoder\.jp\/login\b/i.test(res.url || '')) throw new Error('AtCoder 题目需要登录，请检查登录状态和比赛权限');
  const html = res.data;
  const pageTitle = stripTags(firstMatch(html, /<title>([\s\S]*?)<\/title>/i));
  const contestName = stripTags(firstMatch(html, /class="contest-title"[^>]*>([\s\S]*?)<\/a>/i));
  const limitText = firstMatch(html, /Time Limit:\s*([\d.]+)\s*sec[\s\S]{0,80}?Memory Limit:\s*(\d+)\s*MiB/i, 0);
  const secMatch = /Time Limit:\s*([\d.]+)\s*sec/i.exec(limitText || '');
  const memMatch = /Memory Limit:\s*(\d+)\s*MiB/i.exec(limitText || '');
  const parsed = parseAtCoderStatement(html);
  const title = `${contest.toUpperCase()} ${pageTitle || task}`.trim();
  const constraints = [
    `来源: AtCoder ${contest}${task ? ' / ' + task : ''}`,
    contestName ? `比赛: ${contestName}` : '',
    `时间限制: ${toMs(secMatch ? secMatch[1] : 2)} ms`,
    `内存限制: ${toNumber(memMatch && memMatch[1], 1024)} MiB`,
    parsed.constraints ? `\n约束:\n${parsed.constraints}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return makeProblem({
    title,
    tags: ['AtCoder', contest],
    description: parsed.description || `见原题页面：${url}`,
    input_format: parsed.input_format,
    output_format: parsed.output_format,
    constraints,
    time_limit: toMs(secMatch ? secMatch[1] : 2),
    memory_limit: toNumber(memMatch && memMatch[1], 1024),
    source_url: url,
    source: 'atcoder',
    tests: parsed.tests,
  });
}

async function crawlAtCoderContest(contest, options = {}) {
  const clean = String(contest || '').trim().toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(clean)) throw new Error('AtCoder 比赛 ID 无效，示例：abc402');
  const res = await (options.requestImpl || smartRequest)(`https://atcoder.jp/contests/${clean}/tasks`, { cookies: cookieJarFrom(options), timeoutMs: 20000, accept: 'text/html' });
  if (res.status !== 200) throw new Error(`AtCoder 比赛页面获取失败（HTTP ${res.status}）`);
  const html = res.data;
  const contestName = stripTags(firstMatch(html, /class="contest-title"[^>]*>([\s\S]*?)<\/a>/i)) || clean;
  const tasks = [];
  const re = new RegExp(`/contests/${clean}/tasks/([a-z0-9_]+)`, 'gi');
  let m;
  while ((m = re.exec(html))) {
    if (!tasks.includes(m[1])) tasks.push(m[1]);
  }
  if (!tasks.length) throw new Error(`未在比赛 ${clean} 中找到题目`);
  const problems = [];
  for (const task of tasks) {
    try {
      problems.push(await crawlAtCoderSingle({ contest: clean, task }, options));
    } catch (error) {
      // 单题失败不阻断整场
    }
  }
  if (!problems.length) throw new Error(`AtCoder 比赛 ${clean} 的题面全部获取失败`);
  return { contestName: `AtCoder ${contestName}`, problems, total: tasks.length };
}

module.exports = {
  parseAtCoderStatement,
  crawlAtCoderSingle,
  crawlAtCoderContest,
};
