'use strict';

const { chat } = require('../core/ai');
const { contestFacts } = require('../core/contest-review');
const { reviewMarkdown } = require('../core/contest-markdown');
const { adviceMessages, parseAdvice } = require('../core/contest-advice');
const { createText } = require('../infrastructure/storage/files');

// 快照和导出正文都由宿主持有。页面只回传当前预览的编号。
function openReview(store, id) {
  const facts = contestFacts(store.loadProgress(), id);
  return facts && { facts, markdown: reviewMarkdown(facts) };
}

function currentReview(store, review) {
  // 另一个窗口可能已改写进度，目录监听通知还在路上。不要推进观察者的缓存版本。
  if (store.repository?.changed().includes(store.progressFile)) return false;
  const latest = contestFacts(store.loadProgress(), review.facts.id);
  return JSON.stringify(latest) === JSON.stringify(review.facts);
}

async function analyzeReview({ llm, ready, active }, review) {
  const config = await ready();
  if (!active()) return;
  if (!config) return { note: 'AI 未配置，仍可保存当前复盘。' };
  const text = await chat(llm, config, adviceMessages(review.facts), 4096);
  if (!active()) return;
  let advice;
  try { advice = parseAdvice(review.facts, text); } catch { /* 不展示服务原文 */ }
  if (!advice) return { note: 'AI 结果格式不符或缺少记录依据，未采用。可重试或保存当前复盘。' };
  return { markdown: reviewMarkdown(review.facts, advice), note: '已附上 AI 推测，请结合原题核对。' };
}

function saveReview(review, file) {
  if (typeof file !== 'string' || !/\.md$/i.test(file)) return '请选择本地 .md 文件。';
  try {
    createText(file, review.markdown);
    return 'Markdown 复盘已保存。';
  } catch (error) {
    return error?.code === 'EEXIST' ? '同名文件已存在，未覆盖。请换一个文件名。' :
      '写入失败，请检查目录与写入权限后重试。';
  }
}

module.exports = { openReview, currentReview, analyzeReview, saveReview };
