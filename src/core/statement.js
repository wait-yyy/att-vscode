'use strict';

// 题面与输出处理的纯函数（不依赖 vscode，可单测）。

const { normalizeMarkdown } = require('../engine/utils/rich-text-source');
const { reformatNowcoderSections } = require('../engine/utils/nowcoder-format');

const DIFFICULTY_LABELS = {
  easy: '简单',
  medium: '中等',
  hard: '困难',
};

function difficultyLabel(value) {
  return DIFFICULTY_LABELS[String(value || '').toLowerCase()] || '未分级';
}

function tagsOf(problem) {
  if (!Array.isArray(problem && problem.tags)) return [];
  const seen = new Set();
  const tags = [];
  for (const raw of problem.tags) {
    const tag = String(raw == null ? '' : raw).trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}

// 生成安全代码围栏：文本里出现的反引号串不会提前闭合围栏。
function codeFence(text) {
  const body = String(text == null ? '' : text);
  let longest = 2;
  for (const run of body.match(/`+/g) || []) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(longest + 1);
  const suffix = body.endsWith('\n') ? '' : '\n';
  return `${fence}\n${body}${suffix}${fence}`;
}

// 输出对比：忽略行尾空白与首尾空行（与 cph-add-tool 的 Get-NormalizedText 口径一致，不做浮点容差）。
function normalizeOutput(text) {
  const lines = String(text == null ? '' : text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''));
  let first = 0, end = lines.length;
  while (first < end && !lines[first]) first++;
  while (end > first && !lines[end - 1]) end--;
  return lines.slice(first, end).join('\n');
}

function truncate(text, max = 4000) {
  const value = String(text == null ? '' : text);
  if (value.length <= max) return value;
  return value.slice(0, max) + `\n…（已截断，共 ${value.length} 字符）`;
}

// 结构化题目 → Markdown 题面（同时用于面板预览、statement.md 与 AI 提示词）。
function problemToMarkdown(problem, options = {}) {
  const p = problem || {};
  const lines = [];
  lines.push(`# ${p.title || '未命名题目'}`);
  lines.push('');

  // 面板顶部已经展示难度 / 时限 / 内存 / 原题链接与标签，preview 模式不再在题面开头重复
  if (!options.preview) {
    const meta = [`难度：${difficultyLabel(p.difficulty)}`];
    if (Number(p.time_limit) > 0) meta.push(`时间限制：${p.time_limit} ms`);
    if (Number(p.memory_limit) > 0) meta.push(`内存限制：${p.memory_limit} MB`);
    lines.push(meta.join(' · '));
  }

  const tags = tagsOf(p);
  if (tags.length && !options.preview) {
    lines.push('');
    lines.push(tags.map((tag) => '`' + tag + '`').join(' '));
  }
  if (p.source_url && !options.preview) {
    lines.push('');
    lines.push(`原题链接：<${p.source_url}>`);
  }

  const section = (title, content) => {
    if (content == null) return;
    const text = normalizeMarkdown(String(content)).trim();
    if (!text) return;
    lines.push('');
    lines.push(`## ${title}`);
    lines.push('');
    lines.push(text);
  };

  // 旧版已保存的牛客题目同样享受爬后重排（幂等：新爬题目已清理过横幅与数据范围）
  const nc = p.source === 'nowcoder'
    ? reformatNowcoderSections({
        description: p.description,
        input_format: p.input_format,
        output_format: p.output_format,
        hint: p.constraints,
      })
    : null;
  section('题目描述', (nc ? nc.description : p.description) || '（暂无题目描述，可点击「重新抓取题面」或在浏览器打开原题链接）');
  section('输入格式', nc ? nc.input_format : p.input_format);
  section('输出格式', nc ? nc.output_format : p.output_format);
  section('数据范围与提示', nc ? nc.hint : p.constraints);

  const tests = Array.isArray(p.tests) ? p.tests : [];
  if (tests.length && options.includeSamples !== false) {
    const limit = Number(options.maxSamples) > 0 ? Number(options.maxSamples) : tests.length;
    lines.push('');
    lines.push('## 样例');
    tests.slice(0, limit).forEach((test, index) => {
      lines.push('');
      lines.push(`### 样例 #${index + 1}`);
      lines.push('');
      lines.push('输入：');
      lines.push(codeFence(test && test.input));
      lines.push('');
      lines.push('输出：');
      lines.push(codeFence(test && test.output));
    });
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

module.exports = {
  DIFFICULTY_LABELS,
  difficultyLabel,
  tagsOf,
  codeFence,
  normalizeOutput,
  truncate,
  problemToMarkdown,
};
