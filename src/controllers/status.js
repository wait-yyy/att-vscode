'use strict';

const config = require('../config');

function refreshTree(ctx) {
  if (ctx._disposed) return;
  ctx.treeProvider.refresh();
  ctx.updateViewDescription();
}

function updateViewDescription(ctx) {
  if (!ctx.treeView) return;
  const s = ctx.store.getProgressSummary();
  if (!s.total) {
    ctx.treeView.description = '还没有题目';
    return;
  }
  const parts = [`已通过 ${s.solved}/${s.total}`];
  if (s.streakDays > 1) parts.push(`连续 ${s.streakDays} 天`);
  ctx.treeView.description = parts.join(' · ');
}

function updateStatusBar(ctx) {
  if (ctx._disposed) return;
  if (!config.statusBarVisible()) {
    ctx.statusBar.hide();
    return;
  }
  ctx.statusBar.command = 'att.openPanel';
  const aiBusy = ctx.aiState?.status === 'start' || ctx.conversations?.pending;
  if (ctx._runBusy || ctx._submitBusy || aiBusy) {
    const label = ctx._runBusy ? ctx._busyLabel || '运行中…' : ctx._submitBusy ? ctx._busyLabel || '提交中…' :
      ctx.conversations?.pending ? '问 AI…' : ctx.aiState?.title || 'AI 处理中…';
    ctx.statusBar.text = `$(sync~spin) ${label}`;
    ctx.statusBar.tooltip = 'ATT 正在处理…';
    ctx.statusBar.show();
    return;
  }
  const t = ctx.currentTarget;
  if (!t) {
    ctx.statusBar.text = '$(book) ATT';
    ctx.statusBar.tooltip = 'ATT 算法训练：点击打开题目面板';
  } else {
    const solved = t.problem.id > 0 && ctx.store.isSolved(t.problem.id);
    const title = t.problem.title.length > 22 ? t.problem.title.slice(0, 21) + '…' : t.problem.title;
    ctx.statusBar.text = `$(beaker) ${solved ? '$(pass-filled) ' : ''}${title}`;
    ctx.statusBar.tooltip = `${t.problem.title}\n${t.filePath}\n点击打开 / 聚焦题目面板`;
  }
  ctx.statusBar.show();
}

async function refreshAiStatus(ctx) {
  const request = ctx._statusRequest = Symbol();
  const cfg = await ctx.getLLMConfig();
  if (ctx._disposed || request !== ctx._statusRequest) return;
  ctx.aiConfigured = !!(cfg.apiKey || cfg.provider === 'custom');
  if (!config.statusBarVisible()) {
    ctx.aiStatusBar.hide();
  } else {
    ctx.aiStatusBar.text = ctx.aiConfigured ? `$(sparkle) ${cfg.model || 'AI'}` : '$(sparkle) AI 未配置';
    ctx.aiStatusBar.tooltip = ctx.aiConfigured
      ? `ATT AI：${cfg.provider} · ${cfg.baseUrl} · ${cfg.model}\n点击修改 API Key`
      : 'ATT AI 尚未配置，点击设置 API Key';
    ctx.aiStatusBar.command = 'att.ai.setApiKey';
    ctx.aiStatusBar.show();
  }
  if (ctx.settingsPanel.exists) ctx.settingsPanel.refresh();
  ctx.pushState();
}

module.exports = {
  refreshTree,
  updateViewDescription,
  updateStatusBar,
  refreshAiStatus,
};
