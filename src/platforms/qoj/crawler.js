'use strict';

const { smartRequest } = require('../../engine/utils/http-request');
const { UA_HOSTS, stripTags, preToText, cookieJarFrom, firstMatch, richMarkdown, makeProblem } = require('../crawler-common');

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

module.exports = {
  splitQojSections,
  extractQojSamples,
  parseQojStatement,
  crawlQojSingle,
  crawlQojContest,
};
