'use strict';

const path = require('node:path');
const { chat } = require('../core/ai');
const { AnalysisError, analysisMessages, parseAnalysis } = require('../core/code-analysis');

async function analyzeCode({ readSource, llm, active }, target, config, action) {
  const { filePath, language } = target;
  const problem = { ...target.problem };
  if (!problem.description?.trim() && target.statementMarkdown) problem.description = target.statementMarkdown;
  const code = await readSource(filePath);
  if (!active()) return;
  const snapshot = { file: path.basename(filePath), language, code };
  const messages = analysisMessages(action, problem, snapshot);
  const text = await chat(llm, config, messages, 8192);
  if (!active()) return;
  const report = parseAnalysis(action, text, snapshot);
  // 只检查解析后的展示字段，连 JSON 转义的回显也不能进入页面。
  if (config.apiKey && [report, ...report.items].some(row => Object.values(row)
    .some(value => typeof value === 'string' && value.includes(config.apiKey)))) {
    throw new AnalysisError('AI 返回了不宜展示的内容，请检查服务配置。');
  }
  let stale = true;
  try { stale = await readSource(filePath) !== code; } catch { /* 文件已关闭或移动，只显示说明。 */ }
  return { report, stale, filePath, code };
}

function analysisFailure(error) {
  if (error instanceof AnalysisError) return error.message;
  if (error?.code === 'ETIMEDOUT') return 'AI 请求超时，请稍后重试。';
  const status = /^HTTP ([45]\d{2})\b/.exec(error?.message)?.[1];
  return (status ? `HTTP ${status} · ` : '') + '分析未完成，请检查源文件、网络或 AI 配置后重试。';
}

module.exports = { analyzeCode, analysisFailure };
