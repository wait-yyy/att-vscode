'use strict';

const { smartRequest } = require('../../engine/utils/http-request');
const { decodeHtmlEntities } = require('../../engine/utils/rich-text-source');
const { UA_HOSTS, stripTags, preToText, cookieJarFrom, firstMatch, ensureAbsoluteUrl, richMarkdown, makeProblem, extractBalancedDiv } = require('../crawler-common');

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

module.exports = {
  parseHduProblem,
  crawlHduSingle,
  parseHduVolumeProblems,
  crawlHduVolume,
};
