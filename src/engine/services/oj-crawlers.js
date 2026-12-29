'use strict';

// 多 OJ 题面爬虫：AtCoder / 牛客 / QOJ / HDU / VJudge（+ Codeforces / 洛谷 由已有模块负责）。
// 输出结构与 codeforces.js / luogu.js 的题目对象保持一致，供 Context.normalizeCrawled → store.upsertProblem 使用。

const { htmlToMarkdown, decodeHtmlEntities } = require('../utils/rich-text-source');
const { smartRequest, requestJson, parseCookieString } = require('../utils/http-request');
const codeforces = require('./codeforces');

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
  return decodeHtmlEntities(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/\r/g, '')
    .replace(/^\n+|\n+$/g, '');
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

/** 把 HTML 片段转成 Markdown，并把相对图片地址补成绝对地址。 */
function richMarkdown(html, base) {
  if (!html || !String(html).trim()) return '';
  const withImages = String(html).replace(/<img\b[^>]*>/gi, (tag) => {
    const src = firstMatch(tag, /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i, 1) || firstMatch(tag, /src\s*=\s*'([^']+)'/i) || '';
    const abs = ensureAbsoluteUrl(base, src);
    return abs ? `<img src="${abs}">` : tag;
  });
  return htmlToMarkdown(withImages)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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
  const samples = new Map(); // n -> {input, output}
  for (const sec of sections) {
    const title = sec.title.trim();
    const isSample = /(入力例|出力例|sample\s*(input|output)|example\s*(input|output))/i.test(title);
    if (isSample) {
      const numMatch = /(\d+)/.exec(title);
      const n = numMatch ? Number(numMatch[1]) : samples.size + 1;
      const isOutput = /(出力|output)/i.test(title);
      const pre = firstMatch(sec.html, /<pre>([\s\S]*?)<\/pre>/i);
      const text = preToText(pre);
      const item = samples.get(n) || {};
      if (isOutput) item.output = text;
      else item.input = text;
      samples.set(n, item);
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
  result.tests = [...samples.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => ({ input: v.input || '', output: v.output || '' })).filter((t) => t.input !== '' || t.output !== '');
  result.description = result.description.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  return result;
}

async function crawlAtCoderSingle(input) {
  const contest = typeof input === 'string' ? input : input.contest;
  const task = typeof input === 'string' ? '' : input.task;
  const url = task ? `https://atcoder.jp/contests/${contest}/tasks/${task}` : String(input.url || '');
  if (!url) throw new Error('AtCoder URL 无效：需要 /contests/<比赛>/tasks/<题目> 形式');
  const res = await smartRequest(url, { cookies: {}, timeoutMs: 20000, accept: 'text/html' });
  if (res.status !== 200) throw new Error(`AtCoder 题面获取失败（HTTP ${res.status}）`);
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

async function crawlAtCoderContest(contest) {
  const clean = String(contest || '').trim().toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(clean)) throw new Error('AtCoder 比赛 ID 无效，示例：abc402');
  const res = await smartRequest(`https://atcoder.jp/contests/${clean}/tasks`, { cookies: {}, timeoutMs: 20000, accept: 'text/html' });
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
      problems.push(await crawlAtCoderSingle({ contest: clean, task, url: `https://atcoder.jp/contests/${clean}/tasks/${task}` }));
    } catch (error) {
      // 单题失败不阻断整场
    }
  }
  if (!problems.length) throw new Error(`AtCoder 比赛 ${clean} 的题面全部获取失败`);
  return { contestName: `AtCoder ${contestName}`, problems };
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

  // 题目描述：<div class="subject-question"> 到下一个 <h2 或 .question-oi 之前
  let descHtml = '';
  const dStart = source.indexOf('<div class="subject-question">');
  if (dStart >= 0) {
    const bodyStart = dStart + '<div class="subject-question">'.length;
    const rest = source.slice(bodyStart);
    const ends = ['<h2', '<div class="question-oi"', '<div class="js-sample-io"'].map((k) => rest.indexOf(k)).filter((i) => i >= 0);
    const cut = ends.length ? Math.min(...ends) : Math.min(rest.length, 60000);
    descHtml = rest.slice(0, cut);
  }
  // 牛客公式图片 → $tex$
  descHtml = descHtml.replace(/<img\b[^>]*src="[^"]*equation\?tex=([^"&]*)[^"]*"[^>]*>/gi, (all, tex) => {
    try {
      return `$${decodeURIComponent(tex.replace(/\+/g, ' '))}$`;
    } catch (_) {
      return all;
    }
  });

  const inputHtml = firstMatch(source, /输入描述[:：]?\s*<\/h2>\s*(?:<pre[^>]*>([\s\S]*?)<\/pre>|<div[^>]*>([\s\S]*?)<\/div>)/i, 1) || firstMatch(source, /输入描述[:：]?\s*<\/h2>\s*<pre[^>]*>([\s\S]*?)<\/pre>/i);
  const outputHtml = firstMatch(source, /输出描述[:：]?\s*<\/h2>\s*(?:<pre[^>]*>([\s\S]*?)<\/pre>|<div[^>]*>([\s\S]*?)<\/div>)/i, 1) || firstMatch(source, /输出描述[:：]?\s*<\/h2>\s*<pre[^>]*>([\s\S]*?)<\/pre>/i);

  // 样例：每个 question-oi 块内两个 question-oi-mod（输入/输出），优先读隐藏 textarea 的原文
  const tests = [];
  const blockRe = /<div class="question-oi">([\s\S]*?)(?=<div class="question-oi">|<div class="subject-item-wrap"|<\/div>\s*<\/div>\s*<\/div>\s*<div class="topic-popup|$)/g;
  let bm;
  while ((bm = blockRe.exec(source))) {
    const block = bm[1];
    const input = extractNowcoderSamplePart(block, 'input');
    const output = extractNowcoderSamplePart(block, 'output');
    if (input !== null || output !== null) tests.push({ input: input || '', output: output || '' });
  }

  return {
    pageInfo,
    title,
    time_limit: timeSec ? Math.round(timeSec * 1000) : 2000,
    memory_limit: memoryMb,
    description: richMarkdown(descHtml, UA_HOSTS.nowcoder),
    input_format: richMarkdown(inputHtml, UA_HOSTS.nowcoder),
    output_format: richMarkdown(outputHtml, UA_HOSTS.nowcoder),
    tests,
  };
}

function extractNowcoderSamplePart(block, kind) {
  const label = kind === 'input' ? '输入' : '输出';
  const modRe = /<div class="question-oi-mod">([\s\S]*?)<\/div>\s*(?=<div class="question-oi-mod">|<\/div>\s*<\/div>|$)/g;
  let m;
  while ((m = modRe.exec(block))) {
    const mod = m[1];
    if (!new RegExp(`<h2[^>]*>\\s*${label}\\s*</h2>`).test(mod)) continue;
    const textarea = /<textarea[^>]*>([\s\S]*?)<\/textarea>/i.exec(mod);
    if (textarea) return decodeHtmlEntities(textarea[1]).replace(/\r/g, '').replace(/\n+$/, '');
    const pre = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(mod);
    if (pre) return preToText(pre[1]).trim();
    return '';
  }
  // 兜底：直接在块内按 data-clipboard-text-id 查找
  const fallback = new RegExp(`<textarea[^>]*data-clipboard-text-id="${kind}\\d*"[^>]*>([\\s\\S]*?)</textarea>`, 'i').exec(block);
  return fallback ? decodeHtmlEntities(fallback[1]).replace(/\r/g, '') : null;
}

async function crawlNowcoderSingle(input) {
  const url = typeof input === 'string' ? input : input.url;
  if (!/nowcoder\.com\/acm\/(?:problem|contest)\//i.test(String(url || ''))) throw new Error('牛客 URL 无效');
  const res = await smartRequest(url, { cookies: {}, timeoutMs: 20000, accept: 'text/html' });
  if (res.status !== 200) throw new Error(`牛客题目获取失败（HTTP ${res.status}）`);
  const parsed = parseNowcoderProblem(res.data);
  if (!parsed.title && !parsed.description) throw new Error('未能解析牛客题目页面（可能需要登录或页面结构变化）');
  const constraints = [
    `来源: 牛客 ${parsed.pageInfo.problemId || ''}${parsed.pageInfo.contestId ? '（比赛 ' + parsed.pageInfo.contestId + '）' : ''}`.trim(),
    `时间限制: ${parsed.time_limit} ms`,
    `内存限制: ${parsed.memory_limit} MB`,
  ].join('\n');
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

function parseQojStatement(html) {
  const source = String(html || '');
  const title = stripTags(firstMatch(source, /<h1[^>]*class="[^"]*page-header[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)) || stripTags(firstMatch(source, /<title>([\s\S]*?)<\/title>/i)).replace(/\s*-\s*Problem\s*-\s*QOJ\.ac\s*$/i, '');
  const timeText = firstMatch(source, /Time Limit:\s*([\d.]+)\s*(ms|s)/i, 0);
  const timeM = /Time Limit:\s*([\d.]+)\s*(ms|s)/i.exec(timeText || '');
  const memM = /Memory Limit:\s*(\d+)\s*(MB|GB)/i.exec(source);
  const timeLimit = timeM ? (timeM[2].toLowerCase() === 'ms' ? Math.round(Number(timeM[1])) : Math.round(Number(timeM[1]) * 1000)) : 2000;
  const memoryLimit = memM ? (memM[2].toUpperCase() === 'GB' ? Number(memM[1]) * 1024 : Number(memM[1])) : 512;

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
  const sections = splitH3Sections(article);
  const descriptionParts = [];
  let inputFormat = '';
  let outputFormat = '';
  let constraints = '';
  const tests = [];
  for (const sec of sections) {
    const t = sec.title;
    if (/样例|sample|example/i.test(t)) {
      const pres = [];
      const preRe = /<pre[^>]*>([\s\S]*?)<\/pre>/gi;
      let pm;
      while ((pm = preRe.exec(sec.html))) pres.push(preToText(pm[1]).trim());
      const inputPres = [];
      const outputPres = [];
      // 若带 h4 input/output 标记，按标记归类；否则按顺序成对
      const h4Re = /<h4[^>]*>([\s\S]*?)<\/h4>\s*(?:<pre[^>]*>([\s\S]*?)<\/pre>)/gi;
      let hm;
      let hasH4 = false;
      while ((hm = h4Re.exec(sec.html))) {
        hasH4 = true;
        const kind = stripTags(hm[1]).toLowerCase();
        if (kind.includes('input') || kind.includes('输入')) inputPres.push(preToText(hm[2]).trim());
        else if (kind.includes('output') || kind.includes('输出')) outputPres.push(preToText(hm[2]).trim());
      }
      if (hasH4) {
        const n = Math.min(inputPres.length, outputPres.length);
        for (let i = 0; i < n; i++) tests.push({ input: inputPres[i], output: outputPres[i] });
      } else {
        for (let i = 0; i + 1 < pres.length; i += 2) tests.push({ input: pres[i], output: pres[i + 1] });
      }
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
  const res = await smartRequest(url, { cookies: {}, timeoutMs: 25000, accept: 'text/html' });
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

async function crawlQojContest(contestId) {
  const id = String(contestId || '').replace(/\D/g, '');
  if (!id) throw new Error('QOJ 比赛 ID 无效');
  const res = await smartRequest(`https://qoj.ac/contest/${id}`, { cookies: {}, timeoutMs: 25000, accept: 'text/html' });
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
      problems.push(await crawlQojSingle(pid));
    } catch (_) {}
  }
  if (!problems.length) throw new Error(`QOJ 比赛 ${id} 的题面全部获取失败`);
  return { contestName: `QOJ ${contestName}`, problems };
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
    else if (/sample input|样例输入/i.test(name)) sampleInputs.push(preToText(String(sec.html || '').replace(/<\/?div[^>]*>/gi, '')).trim());
    else if (/sample output|样例输出/i.test(name)) sampleOutputs.push(preToText(String(sec.html || '').replace(/<\/?div[^>]*>/gi, '')).trim());
    else if (/note|hint|提示|说明/i.test(name)) {
      const md = richMarkdown(absHtml, UA_HOSTS.hdu);
      if (md) description.push(`### ${name}\n\n${md}`);
    } else if (/author|source|来源|作者/i.test(name)) {
      const text = stripTags(absHtml);
      if (text) constraints = `${constraints ? constraints + '\n' : ''}${name}: ${text}`;
    }
  }
  // 样例文本里残留的 <pre> 包裹
  const cleanSample = (t) => preToText(String(t || '').replace(/<\/?pre[^>]*>/gi, '')).trim();
  const tests = [];
  const n = Math.min(sampleInputs.length, sampleOutputs.length);
  for (let i = 0; i < n; i++) tests.push({ input: cleanSample(sampleInputs[i]), output: cleanSample(sampleOutputs[i]) });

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

async function crawlHduSingle(pid) {
  const id = String(pid || '').replace(/\D/g, '');
  if (!id) throw new Error('HDU 题号无效');
  const url = `https://acm.hdu.edu.cn/showproblem.php?pid=${id}`;
  const res = await smartRequest(url, { cookies: {}, timeoutMs: 20000, accept: 'text/html' });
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
          const src = ensureAbsoluteUrl(UA_HOSTS.vjudge, decodeHtmlEntities(iframe[1]));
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
        if (Array.isArray(data.samples)) tests = data.samples.map((s) => ({ input: String(s.input || ''), output: String(s.output || '') }));
      } else if (data && typeof data.content === 'string') {
        description = richMarkdown(data.content, UA_HOSTS.vjudge);
      }
    }
  } catch (_) {
    // 忽略，走下方回源 / 占位说明
  }

  // 页面没有正文（未登录或前端延迟加载）时，按 handle 回源到原 OJ
  if (!description) {
    const mapped = await crawlVjudgeFromSource(clean);
    if (mapped && mapped.problem) {
      const p = mapped.problem;
      description = p.description || '';
      inputFormat = p.input_format || '';
      outputFormat = p.output_format || '';
      sourceConstraints = p.constraints || '';
      if (Array.isArray(p.tests) && p.tests.length) tests = p.tests;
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

// ===== 统一入口 =====

async function crawlUrl(url, options = {}) {
  const ref = require('../../core/oj').parseProblemUrl(url);
  if (!ref) throw new Error('不支持的题目链接：' + url);
  switch (ref.oj) {
    case 'atcoder':
      return crawlAtCoderSingle(ref);
    case 'nowcoder':
      return crawlNowcoderSingle(ref.url);
    case 'qoj':
      return crawlQojSingle(ref.problemId, options);
    case 'hdu':
      return crawlHduSingle(ref.pid);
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
  crawlQojSingle,
  crawlQojContest,
  crawlHduSingle,
  crawlVjudgeSingle,
  crawlVjudgeFromSource,
  crawlUrl,
  // 纯解析函数（可单测）
  parseAtCoderStatement,
  parseNowcoderPageInfo,
  parseNowcoderProblem,
  parseQojStatement,
  parseHduProblem,
  parseVjudgeDescriptionHtml,
  extractBalancedDiv,
  preToText,
  stripTags,
  richMarkdown,
};
