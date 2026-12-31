'use strict';

const vscode = require('vscode');
const config = require('../config');
const engine = require('../engine');
const statement = require('../core/statement');
const aiCore = require('../core/ai');

const AI_TITLES = {
  hint: 'AI 提示',
  debug: 'AI 找错',
  ask: '问 AI',
  editorial: 'AI 题解',
  translate: 'AI 翻译题面',
  generateTests: 'AI 生成测试数据',
  kouhu: '口胡生成代码',
};

const HINT_LEVEL_LABELS = ['方向', '步骤', '伪代码'];

function pushAi(ctx, state) {
  ctx.aiState = { ...state, ts: Date.now() };
  ctx.panel.post({ type: 'ai', ai: ctx.aiState });
  ctx.updateStatusBar();
}

async function ensureAiReady(ctx) {
  const cfg = await config.getLLMConfig(ctx.ext);
  if (cfg.apiKey || cfg.provider === 'custom') return cfg;
  const pick = await vscode.window.showWarningMessage('尚未配置 AI API Key。', '设置 API Key', '打开设置面板');
  if (pick === '设置 API Key') await vscode.commands.executeCommand('att.ai.setApiKey');
  else if (pick === '打开设置面板') await vscode.commands.executeCommand('att.settings.open');
  return null;
}

async function runAi(ctx, action, payload = {}) {
  const t = ctx.currentTarget;
  if (!t) {
    vscode.window.showWarningMessage('请先打开一道题的源文件。');
    return;
  }
  if (t.kind === 'plain' && ['hint', 'editorial', 'translate', 'generateTests'].includes(action)) {
    vscode.window.showWarningMessage('当前是「独立文件」（没有关联题面）：AI 题解 / 提示 / 翻译 / 造测试需要题面。请在「我的题目」中打开题目，或先用「爬取题目」关联题面；「问 AI」「AI 找错」仍可直接使用当前代码。');
    return;
  }
  if (ctx.aiState?.status === 'start') {
    ctx.toast('warn', '上一次 AI 请求还在处理，请稍候');
    return;
  }
  return ctx.tasks.run('ai', () => executeAi(ctx, t, action, payload));
}

async function executeAi(ctx, t, action, payload) {
  const active = ctx.tasks.capture();
  const cfg = await ctx.ensureAiReady();
  if (!cfg || !active() || ctx.currentTarget?.key !== t.key) return;

  const title = action === 'hint' ? `${AI_TITLES.hint}（${HINT_LEVEL_LABELS[Math.min(3, Math.max(1, Number(payload.level) || 1)) - 1]}）` : AI_TITLES[action] || 'AI';
  if (action === 'ask' && !String(payload.question || '').trim()) {
    ctx.toast('warn', '请先输入要问的问题');
    ctx.panel.showTab('ai');
    return;
  }

  const code = await ctx.readSource(t.filePath);
  if (!active() || ctx.currentTarget?.key !== t.key || ctx.aiState?.status === 'start') return;
  const problem = { ...t.problem };
  ctx.panel.ensure(true);
  ctx.panel.post({ type: 'showTab', tab: 'ai' });
  ctx.pushAi({ action, status: 'start', title, markdown: '', error: '', code: null });
  const request = ctx.aiState;

  try {
    let markdown = '';
    const codeOut = null;
    if (action === 'hint') {
      const level = Math.min(3, Math.max(1, Number(payload.level) || 1));
      markdown = await aiCore.chat(engine.llm, cfg, aiCore.hintMessages(problem, code, level));
    } else if (action === 'debug') {
      markdown = await aiCore.chat(engine.llm, cfg, aiCore.debugMessages(problem, code, payload.symptom || ''));
    } else if (action === 'ask') {
      markdown = await aiCore.chat(engine.llm, cfg, aiCore.askMessages(problem, code, payload.question));
    } else if (action === 'editorial') {
      markdown = await aiCore.chat(engine.llm, cfg, aiCore.editorialMessages(problem));
    } else if (action === 'translate') {
      markdown = await ctx.translateCurrent(cfg);
    } else if (action === 'generateTests') {
      const text = await aiCore.chat(engine.llm, cfg, aiCore.generateTestsMessages(problem));
      const cases = engine.testCases.extractTestCaseArray(text);
      if (!cases.length) throw new Error('模型没有返回可解析的测试用例 JSON，请重试或更换模型');
      if (ctx.aiState !== request || !active() || ctx.currentTarget?.key !== t.key) return;
      const base = ctx.currentTarget.tests.length;
      const added = ctx.appendTests(ctx.currentTarget, cases);
      markdown = [
        `已追加 **${added}** 组测试并保存到侧边栏「测试」。请自行核对期望输出（模型生成，可能有误）。`,
        '',
        ...cases.map((item, index) => `**#${base + index + 1}**\n\n输入：\n${statement.codeFence(item.input)}\n\n输出：\n${statement.codeFence(item.output)}`),
      ].join('\n\n');
    } else {
      throw new Error('未知的 AI 操作：' + action);
    }
    if (ctx.aiState !== request || !active() || ctx.currentTarget?.key !== t.key) return;
    ctx.pushAi({ action, status: 'done', title, markdown, error: '', code: codeOut });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    if (ctx.aiState !== request || !active() || ctx.currentTarget?.key !== t.key) return;
    ctx.pushAi({ action, status: 'error', title, markdown: '', error: message, code: null });
    vscode.window.showErrorMessage(`${title} 失败：${message}`);
  }
}

async function translateCurrent(ctx, cfg) {
  const active = ctx.tasks.capture();
  const t = ctx.currentTarget;
  let result;
  if (cfg.apiKey || cfg.provider === 'custom') {
    result = await engine.translator.translateProblemWithLLM(cfg, t.problem, 'zh-CN');
  } else {
    result = await engine.translator.translateProblemFree(t.problem, 'zh-CN');
  }
  if (!active() || ctx.currentTarget?.key !== t.key) return '';
  const translation = (result && result.translation) || {};
  const translatedFields = (current) => {
    const patch = {};
    for (const key of ['title', 'description', 'input_format', 'output_format', 'constraints']) {
      if (key === 'title' && current.customTitle) continue;
      if (current[key] === t.problem[key] && typeof translation[key] === 'string' && translation[key].trim()) patch[key] = translation[key];
    }
    return patch;
  };
  let merged;
  let persisted = false;
  if (t.kind === 'work' && t.problem.id > 0) {
    merged = ctx.store.updateProblem(t.problem.id, translatedFields);
    ctx.refreshWorkdirCaches(t.workDir, merged);
    ctx.currentTarget.problem = { ...merged, tests: ctx.currentTarget.tests };
    persisted = true;
    ctx.refreshTree();
  } else {
    merged = { ...t.problem, ...translatedFields(t.problem) };
    ctx.currentTarget.problem = merged;
  }
  ctx.updateStatusBar();
  ctx.panel.post({ type: 'state', state: ctx.buildState() });
  const lines = [
    `题面已翻译${persisted ? '并保存' : '（仅本次会话生效）'} · 模型：\`${(result && result.model) || cfg.model}\``,
    '',
    `## ${merged.title}`,
    '',
    merged.description || '',
  ];
  if (merged.input_format) lines.push('', '### 输入格式', '', merged.input_format);
  if (merged.output_format) lines.push('', '### 输出格式', '', merged.output_format);
  if (merged.constraints) lines.push('', '### 数据范围与提示', '', merged.constraints);
  return lines.join('\n');
}

module.exports = {
  AI_TITLES,
  HINT_LEVEL_LABELS,
  pushAi,
  ensureAiReady,
  runAi,
  translateCurrent,
};
