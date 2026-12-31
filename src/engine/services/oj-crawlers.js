'use strict';

// 多 OJ 题面爬虫：AtCoder / 牛客 / QOJ / HDU / VJudge（+ Codeforces / 洛谷 由已有模块负责）。
// 输出结构与 codeforces.js / luogu.js 的题目对象保持一致，供 Context.normalizeCrawled → store.upsertProblem 使用。

const {
  htmlToCleanMarkdown,
  normalizeMarkdown,
  equationTexFromUrl,
  decodeHtmlEntities,
} = require('../utils/rich-text-source');
const { smartRequest, requestJson, parseCookieString, sameOriginUrl } = require('../utils/http-request');
const codeforces = require('./codeforces');
const { cleanNowcoderTitle, reformatNowcoderSections } = require('../utils/nowcoder-format');

const UA_HOSTS = {
  atcoder: 'https://atcoder.jp',
  nowcoder: 'https://ac.nowcoder.com',
  qoj: 'https://qoj.ac',
  hdu: 'https://acm.hdu.edu.cn',
  vjudge: 'https://vjudge.net',
};

// ===== 通用小工具 =====

function stripTags(html) {
  return decodeHtmlEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|pre|section)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function preToText(html) {
  // <br> 与块级结束标签（HDU / Codeforces 旧版把每一行放在一个 div 里）都要还原成换行
  const text = decodeHtmlEntities(
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:div|p|li|tr)\s*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
  return normalizeSampleText(text);
}

/** 样例文本归一化：统一换行、去 NBSP、只去掉首尾空行，不破坏行首缩进。 */
function normalizeSampleText(value) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/\n+$/, '');
}

function cookieJarFrom(options) {
  const text = String((options && options.cookie) || '').trim();
  return text ? parseCookieString(text) : {};
}

function toNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function toMs(seconds) {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : 2000;
}

function firstMatch(text, regex, group = 1) {
  const m = regex.exec(String(text || ''));
  return m ? m[group] : '';
}

function ensureAbsoluteUrl(base, src) {
  const value = String(src || '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('//')) return 'https:' + value;
  if (value.startsWith('/')) return base.replace(/\/$/, '') + value;
  return value;
}

/** 把 HTML 片段转成干净 Markdown，并把相对图片地址补成绝对地址。 */
function richMarkdown(html, base) {
  if (!html || !String(html).trim()) return '';
  const withImages = String(html).replace(/<img\b[^>]*>/gi, (tag) => {
    const src = firstMatch(tag, /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i, 1) || firstMatch(tag, /src\s*=\s*'([^']+)'/i) || '';
    const abs = ensureAbsoluteUrl(base, src);
    return abs ? `<img src="${abs}">` : tag;
  });
  return normalizeMarkdown(htmlToCleanMarkdown(withImages)).trim();
}

function makeProblem({ title, difficulty = 'medium', tags, description, input_format = '', output_format = '', constraints = '', time_limit = 2000, memory_limit = 256, source_url, source, tests = [], extra = {} }) {
  return {
    title: String(title || '未命名题目').trim(),
    difficulty,
    tags: [...new Set((tags || []).filter(Boolean))],
    description: description || '请参考原题页面',
    input_format: input_format || '',
    output_format: output_format || '',
    constraints: constraints || '',
    time_limit,
    memory_limit,
    source_url,
    source,
    tests: tests.filter((t) => t && (t.input != null || t.output != null)).map((t) => ({ input: String(t.input == null ? '' : t.input), output: String(t.output == null ? '' : t.output) })),
    ...extra,
  };
}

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
  const memoryText = firstMatch(metaHtml, /空间限制[：:]\s*(?:[^0-9]*?)([\d.]+)\s*([MG])/i, 0);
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

// ===== QOJ =====

function splitH3Sections(html) {
  const source = String(html || '');
  const heads = [];
  const re = /<h3[^>]*>([\s\S]*?)<\/h3>/gi;
  let m;
  while ((m = re.exec(source))) heads.push({ title: stripTags(m[1]), start: m.index, bodyStart: m.index + m[0].length });
  const sections = [];
  if (!heads.length) return [{ title: '', html: source }];
  if (heads[0].start > 0) sections.push({ title: '', html: source.slice(0, heads[0].start) });
  for (let i = 0; i < heads.length; i++) {
    const end = i + 1 < heads.length ? heads[i + 1].start : source.length;
    sections.push({ title: heads[i].title.trim(), html: source.slice(heads[i].bodyStart, end) });
  }
  return sections;
}

/**
 * 把 HTML 按标题拆成层级小节：返回每个标题的 level / title / body。
 * QOJ 同时存在两种排版：旧版用 h3 + h4（样例一 / input / output），
 * 新版用 h2 + h3（Statement / Example / Input 1 / Output 1），两种都要支持。
 */
function splitQojSections(html, levels) {
  const source = String(html || '');
  const wanted = new Set(levels);
  const heads = [];
  const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let m;
  while ((m = re.exec(source))) {
    const level = Number(m[1]);
    if (!wanted.has(level)) continue;
    heads.push({ level, title: stripTags(m[2]).replace(/\s+/g, ' ').trim(), start: m.index, bodyStart: m.index + m[0].length });
  }
  if (!heads.length) return [{ title: '', html: source }];
  const sections = [];
  if (heads[0].start > 0) sections.push({ title: '', level: 0, html: source.slice(0, heads[0].start) });
  for (let i = 0; i < heads.length; i++) {
    const end = i + 1 < heads.length ? heads[i + 1].start : source.length;
    sections.push({ title: heads[i].title, level: heads[i].level, html: source.slice(heads[i].bodyStart, end) });
  }
  return sections;
}

const QOJ_INPUT_TITLE = /^(?:input|输入|样例输入)(?:\s*#?\s*(?:\d+|[一二三四五六七八九十]+))?$/i;
const QOJ_OUTPUT_TITLE = /^(?:output|输出|样例输出)(?:\s*#?\s*(?:\d+|[一二三四五六七八九十]+))?$/i;
const QOJ_SAMPLE_TITLE = /(样例|sample|example)/i;

/** 提取一个样例区内的所有样例：优先按 Input/Output 标记（h2~h6）配对，否则按 <pre> 顺序两两配对。 */
function extractQojSamples(html) {
  const source = String(html || '');
  const labeled = [];
  const re = /<h([2-6])\b[^>]*>([\s\S]*?)<\/h\1>\s*(?:<p\b[^>]*>[\s\S]*?<\/p>\s*)?(?:<div\b[^>]*>\s*)?<pre\b[^>]*>([\s\S]*?)<\/pre>/gi;
  let m;
  while ((m = re.exec(source))) {
    const title = stripTags(m[2]).replace(/\s+/g, ' ').trim();
    let kind = '';
    if (QOJ_INPUT_TITLE.test(title)) kind = 'input';
    else if (QOJ_OUTPUT_TITLE.test(title)) kind = 'output';
    if (!kind) continue;
    labeled.push({ kind, text: preToText(m[3]) });
  }
  const tests = [];
  if (labeled.length) {
    let pending = null;
    for (const item of labeled) {
      if (item.kind === 'input') {
        if (pending !== null) tests.push({ input: pending, output: '' });
        pending = item.text;
      } else {
        tests.push({ input: pending === null ? '' : pending, output: item.text });
        pending = null;
      }
    }
    if (pending !== null) tests.push({ input: pending, output: '' });
    return tests.filter((t) => t.input !== '' || t.output !== '');
  }
  // 没有 Input/Output 标记时：按出现顺序两两配对（第 1 个输入、第 2 个输出…）
  const pres = [];
  const preRe = /<pre\b[^>]*>([\s\S]*?)<\/pre>/gi;
  let pm;
  while ((pm = preRe.exec(source))) pres.push(preToText(pm[1]));
  for (let i = 0; i + 1 < pres.length; i += 2) tests.push({ input: pres[i], output: pres[i + 1] });
  return tests.filter((t) => t.input !== '' || t.output !== '');
}

function parseQojStatement(html) {
  const source = String(html || '');
  const title = stripTags(firstMatch(source, /<h1[^>]*class="[^"]*page-header[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)) || stripTags(firstMatch(source, /<title>([\s\S]*?)<\/title>/i)).replace(/\s*-\s*Problem\s*-\s*QOJ\.ac\s*$/i, '');
  const timeText = firstMatch(source, /(?:Time Limit|时间限制)\s*[:：]?\s*\$?\s*([\d.]+)\s*(?:\\,|\\\s)?\s*(?:\\mathrm\{)?\s*(ms|s|毫秒|秒)/i, 0);
  const timeM = /[\d.]+\s*(?:\\,|\\\s)?\s*(?:\\mathrm\{)?\s*(ms|s|毫秒|秒)/i.exec(timeText || '');
  const timeVal = /([\d.]+)/.exec(timeText || '');
  const memM = /(?:Memory Limit|空间限制|内存限制)\s*[:：]?\s*\$?\s*(\d+)\s*(?:\\,|\\\s)?\s*(?:\\mathrm\{)?\s*(MB|GB|MiB|KiB|KB)/i.exec(source);
  const timeLimit = timeVal && timeM ? (/ms|毫秒/i.test(timeM[1]) ? Math.round(Number(timeVal[1])) : Math.round(Number(timeVal[1]) * 1000)) : 2000;
  const memoryLimit = memM
    ? memM[2].toUpperCase() === 'GB'
      ? Number(memM[1]) * 1024
      : memM[2].toUpperCase() === 'KB'
        ? Math.max(1, Math.round(Number(memM[1]) / 1024))
        : Number(memM[1])
    : 512;

  const artM = /<article[^>]*class="[^"]*uoj-article[^"]*"[^>]*>([\s\S]*?)<\/article>/i.exec(source);
  const article = artM ? artM[1].trim() : '';
  if (!article) {
    const pdfM = /download\.php\?type=statement(?:&amp;|&)id=(\d+)(?:&amp;|&)ver=([a-z]+)/i.exec(source);
    return {
      title,
      timeLimit,
      memoryLimit,
      pdfUrl: pdfM ? `https://qoj.ac/download.php?type=statement&id=${pdfM[1]}&ver=${pdfM[2]}` : '',
      description: '',
      inputFormat: '',
      outputFormat: '',
      constraints: '',
      tests: [],
    };
  }

  // 新版用 h2 分节（Statement / Example / Input / Output），旧版用 h3（输入格式 / 输出格式 / 样例一）
  const hasH2 = /<h2\b/i.test(article);
  const baseLevel = hasH2 ? 2 : 3;
  const sections = splitQojSections(article, [baseLevel]);
  const descriptionParts = [];
  let inputFormat = '';
  let outputFormat = '';
  let constraints = '';
  const tests = [];
  for (const sec of sections) {
    const t = sec.title;
    if (QOJ_SAMPLE_TITLE.test(t)) {
      tests.push(...extractQojSamples(sec.html));
      continue;
    }
    if (/^(输入格式|输入|input format|input)$/i.test(t)) {
      inputFormat = richMarkdown(sec.html, UA_HOSTS.qoj);
      continue;
    }
    if (/^(输出格式|输出|output format|output)$/i.test(t)) {
      outputFormat = richMarkdown(sec.html, UA_HOSTS.qoj);
      continue;
    }
    if (/限制|约束|数据范围|constraints|limits/i.test(t)) {
      constraints = richMarkdown(sec.html, UA_HOSTS.qoj);
      continue;
    }
    const md = richMarkdown(sec.html, UA_HOSTS.qoj);
    if (md) descriptionParts.push(t ? `### ${t}\n\n${md}` : md);
  }

  // 兜底：有些题直接以 Input 1 / Output 1 作为小节（没有 样例 标题），全文扫描一遍
  if (!tests.length) {
    const extracted = extractQojSamples(article);
    if (extracted.length) tests.push(...extracted);
  }

  return {
    title,
    timeLimit,
    memoryLimit,
    pdfUrl: '',
    description: descriptionParts.join('\n\n').trim(),
    inputFormat,
    outputFormat,
    constraints,
    tests,
  };
}

async function crawlQojSingle(problemId, options = {}) {
  const id = String(problemId || '').replace(/\D/g, '');
  if (!id) throw new Error('QOJ 题号无效');
  const url = `https://qoj.ac/problem/${id}/statement/default`;
  const res = await (options.requestImpl || smartRequest)(url, { cookies: cookieJarFrom(options), timeoutMs: 25000, accept: 'text/html' });
  if (res.status !== 200) throw new Error(`QOJ 题面获取失败（HTTP ${res.status}）`);
  const parsed = parseQojStatement(res.data);
  const canonical = `https://qoj.ac/problem/${id}`;
  const note = [
    `来源: QOJ #${id}`,
    `时间限制: ${parsed.timeLimit} ms`,
    `内存限制: ${parsed.memoryLimit} MB`,
    parsed.constraints || '',
  ]
    .filter(Boolean)
    .join('\n');
  let description = parsed.description || parsed.inputFormat || parsed.outputFormat || '';
  if (!description && parsed.pdfUrl) {
    description = `> 本题题面为 PDF：[点击查看 / 下载题面 PDF](${parsed.pdfUrl})\n>\n> 样例请使用 Competitive Companion 获取，或从原题页面手动添加。`;
  }
  const shortTitle = String(parsed.title || '').replace(/^#\d+\.\s*/, '').trim() || `Problem ${id}`;
  return makeProblem({
    title: `QOJ #${id}. ${shortTitle}`,
    tags: ['QOJ'],
    description: description || `见原题页面：${canonical}`,
    input_format: parsed.inputFormat,
    output_format: parsed.outputFormat,
    constraints: note,
    time_limit: parsed.timeLimit,
    memory_limit: parsed.memoryLimit,
    source_url: canonical,
    source: 'qoj',
    tests: parsed.tests,
    extra: { _ojInfo: { oj: 'qoj', problemId: id } },
  });
}

async function crawlQojContest(contestId, options = {}) {
  const id = String(contestId || '').replace(/\D/g, '');
  if (!id) throw new Error('QOJ 比赛 ID 无效');
  const res = await (options.requestImpl || smartRequest)(`https://qoj.ac/contest/${id}`, { cookies: cookieJarFrom(options), timeoutMs: 25000, accept: 'text/html' });
  if (res.status !== 200) throw new Error(`QOJ 比赛页面获取失败（HTTP ${res.status}）`);
  const html = res.data;
  const contestName = stripTags(firstMatch(html, /<title>([\s\S]*?)<\/title>/i)).replace(/\s*-\s*Contest\s*-\s*QOJ\.ac\s*$/i, '') || `QOJ Contest ${id}`;
  const ids = [];
  const re = new RegExp(`/contest/${id}/problem/(\\d+)|/problem/(\\d+)`, 'gi');
  let m;
  while ((m = re.exec(html))) {
    const pid = m[1] || m[2];
    if (pid && !ids.includes(pid)) ids.push(pid);
  }
  if (!ids.length) throw new Error(`未在 QOJ 比赛 ${id} 中找到题目链接`);
  const problems = [];
  for (const pid of ids.slice(0, 15)) {
    try {
      problems.push(await crawlQojSingle(pid, options));
    } catch (_) {}
  }
  if (!problems.length) throw new Error(`QOJ 比赛 ${id} 的题面全部获取失败`);
  return { contestName: `QOJ ${contestName}`, problems, total: ids.length, truncated: ids.length > 15 };
}

// ===== HDU =====

/** 从 startIndex（指向 '<div'）开始提取一个平衡的 div 的内部 HTML。 */
function extractBalancedDiv(html, startIndex) {
  const openEnd = html.indexOf('>', startIndex);
  if (openEnd < 0) return '';
  let depth = 1;
  let i = openEnd + 1;
  const re = /<\/?div\b[^>]*>/gi;
  re.lastIndex = i;
  let m;
  while ((m = re.exec(html))) {
    if (m[0][1] === '/') depth--;
    else depth++;
    if (depth === 0) return html.slice(openEnd + 1, m.index);
  }
  return html.slice(openEnd + 1);
}

function parseHduProblem(html) {
  const source = String(html || '');
  const title = stripTags(firstMatch(source, /<h1[^>]*>([\s\S]*?)<\/h1>/i));
  const timeM = /Time Limit:\s*(\d+)\s*\/\s*(\d+)\s*MS\s*\(Java\/Others\)/i.exec(source);
  const memM = /Memory Limit:\s*(\d+)\s*\/\s*(\d+)\s*K\s*\(Java\/Others\)/i.exec(source);
  const timeLimit = timeM ? Number(timeM[2]) || Number(timeM[1]) : 2000;
  const memoryMb = memM ? Math.max(1, Math.round((Number(memM[2]) || Number(memM[1])) / 1024)) : 256;

  const sections = [];
  const titleRe = /<div[^>]*class=["']?panel_title["']?[^>]*>([\s\S]*?)<\/div>/gi;
  let m;
  while ((m = titleRe.exec(source))) {
    const name = stripTags(m[1]).replace(/[:：]\s*$/, '');
    const afterTitle = source.slice(titleRe.lastIndex);
    const contentStartRel = afterTitle.search(/<div[^>]*class=["']?panel_content["']?[^>]*>/i);
    if (contentStartRel < 0) continue;
    const contentIdx = titleRe.lastIndex + contentStartRel;
    const contentHtml = extractBalancedDiv(source, contentIdx);
    sections.push({ name, html: contentHtml });
  }

  const description = [];
  let inputFormat = '';
  let outputFormat = '';
  let constraints = '';
  const sampleInputs = [];
  const sampleOutputs = [];
  for (const sec of sections) {
    const name = sec.name;
    const absHtml = String(sec.html || '').replace(/<img\b[^>]*>/gi, (tag) => {
      const src = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag);
      const raw = src ? src[1] || src[2] || src[3] || '' : '';
      return raw ? `<img src="${ensureAbsoluteUrl(UA_HOSTS.hdu, raw)}">` : tag;
    });
    if (/problem description|题目描述/i.test(name)) description.push(richMarkdown(absHtml, UA_HOSTS.hdu));
    else if (/^input|输入/i.test(name) && !/sample/i.test(name)) inputFormat = richMarkdown(absHtml, UA_HOSTS.hdu);
    else if (/^output|输出/i.test(name) && !/sample/i.test(name)) outputFormat = richMarkdown(absHtml, UA_HOSTS.hdu);
    else if (/sample input|样例输入/i.test(name)) sampleInputs.push(preToText(sec.html));
    else if (/sample output|样例输出/i.test(name)) sampleOutputs.push(preToText(sec.html));
    else if (/note|hint|提示|说明/i.test(name)) {
      const md = richMarkdown(absHtml, UA_HOSTS.hdu);
      if (md) description.push(`### ${name}\n\n${md}`);
    } else if (/author|source|来源|作者/i.test(name)) {
      const text = stripTags(absHtml);
      if (text) constraints = `${constraints ? constraints + '\n' : ''}${name}: ${text}`;
    }
  }
  // HDU 的每个样例面板可能包含多行（每行一个 div 或 <br>），preToText 已统一还原为换行
  const tests = [];
  const n = Math.min(sampleInputs.length, sampleOutputs.length);
  for (let i = 0; i < n; i++) tests.push({ input: sampleInputs[i], output: sampleOutputs[i] });

  return {
    title,
    timeLimit,
    memoryMb,
    description: description.join('\n\n').trim(),
    inputFormat,
    outputFormat,
    constraints,
    tests,
  };
}

async function crawlHduSingle(pid, options = {}) {
  const id = String(pid || '').replace(/\D/g, '');
  if (!id) throw new Error('HDU 题号无效');
  const url = `https://acm.hdu.edu.cn/showproblem.php?pid=${id}`;
  const res = await smartRequest(url, { cookies: cookieJarFrom(options), timeoutMs: 20000, accept: 'text/html' });
  if (res.status !== 200) throw new Error(`HDU 题面获取失败（HTTP ${res.status}）`);
  const parsed = parseHduProblem(res.data);
  if (!parsed.title) throw new Error('未能解析 HDU 题面（题号可能不存在）');
  const constraints = [`来源: HDU ${id}`, `时间限制: ${parsed.timeLimit} ms`, `内存限制: ${parsed.memoryMb} MB`, parsed.constraints].filter(Boolean).join('\n');
  return makeProblem({
    title: `HDU ${id} - ${parsed.title}`,
    tags: ['HDU'],
    description: parsed.description || `见原题页面：${url}`,
    input_format: parsed.inputFormat,
    output_format: parsed.outputFormat,
    constraints,
    time_limit: parsed.timeLimit,
    memory_limit: parsed.memoryMb,
    source_url: url,
    source: 'hdu',
    tests: parsed.tests,
    extra: { _ojInfo: { oj: 'hdu', pid: id } },
  });
}

// ===== HDU：题单（Problem Set Vol）=====

/** 解析 HDU listproblem.php?vol=N 页面中的 p(color,pid,solved,"title",ac,sub) 调用。 */
function parseHduVolumeProblems(html) {
  const source = String(html || '');
  const out = [];
  const seen = new Set();
  const re = /\bp\(\s*\d+\s*,\s*(\d+)\s*,\s*-?\d+\s*,\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(source))) {
    const pid = m[1];
    if (seen.has(pid)) continue;
    seen.add(pid);
    const title = decodeHtmlEntities(String(m[2] || '').replace(/\\"/g, '"').replace(/\\'/g, "'")).trim();
    out.push({ pid, title });
  }
  return out;
}

/**
 * 爬取 HDU 题单（Vol）：默认只取前 30 题（可在 options.limit 调整），返回 total / truncated 便于提示。
 */
async function crawlHduVolume(vol, options = {}) {
  const v = String(vol || '').replace(/\D/g, '');
  if (!v) throw new Error('HDU 题单 Vol 编号无效');
  const res = await smartRequest(`https://acm.hdu.edu.cn/listproblem.php?vol=${v}`, {
    cookies: cookieJarFrom(options),
    timeoutMs: 20000,
    accept: 'text/html',
  });
  if (res.status !== 200) throw new Error(`HDU 题单获取失败（HTTP ${res.status}）`);
  const all = parseHduVolumeProblems(res.data);
  if (!all.length) throw new Error(`HDU 题单 Vol.${v} 中未解析到题目`);
  const limit = Number(options.limit) > 0 ? Number(options.limit) : 30;
  const items = all.slice(0, limit);
  const problems = [];
  for (const item of items) {
    try {
      problems.push(await crawlHduSingle(item.pid, { cookie: options.cookie }));
    } catch (_) {
      // 单题失败不阻断
    }
  }
  if (!problems.length) throw new Error(`HDU 题单 Vol.${v} 的题面全部获取失败`);
  return { title: `HDU 题单 Vol.${v}`, problems, total: all.length, truncated: all.length > items.length };
}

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

// ===== 统一入口 =====

async function crawlUrl(url, options = {}) {
  const ref = require('../../core/oj').parseProblemUrl(url);
  if (!ref) throw new Error('不支持的题目链接：' + url);
  switch (ref.oj) {
    case 'atcoder':
      return crawlAtCoderSingle(ref, options);
    case 'nowcoder':
      return crawlNowcoderSingle(ref.url, options);
    case 'qoj':
      return crawlQojSingle(ref.problemId, options);
    case 'hdu':
      return crawlHduSingle(ref.pid, options);
    case 'vjudge':
      return crawlVjudgeSingle(ref.handle, options);
    default:
      throw new Error(`请使用对应平台的抓取方式：${ref.oj}`);
  }
}

module.exports = {
  crawlAtCoderSingle,
  crawlAtCoderContest,
  crawlNowcoderSingle,
  crawlNowcoderContest,
  crawlQojSingle,
  crawlQojContest,
  crawlHduSingle,
  crawlHduVolume,
  crawlVjudgeSingle,
  crawlVjudgeContest,
  crawlVjudgeFromSource,
  crawlUrl,
  // 纯解析函数（可单测）
  parseAtCoderStatement,
  parseNowcoderPageInfo,
  parseNowcoderProblem,
  parseNowcoderContestProblemList,
  parseQojStatement,
  parseHduProblem,
  parseHduVolumeProblems,
  parseVjudgeContestProblems,
  parseVjudgeDescriptionHtml,
  extractBalancedDiv,
  preToText,
  stripTags,
  richMarkdown,
  normalizeSampleText,
  extractNowcoderSamples,
  extractQojSamples,
  splitQojSections,
};
