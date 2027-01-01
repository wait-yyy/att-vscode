'use strict';

const vscode = require('vscode');
const { isCoach } = require('../core/idea-coach');

async function handleWebviewMessage(ctx, message) {
  if (!message || typeof message !== 'object') return;
  if (['run', 'compile', 'saveTests', 'submit', 'ai', 'kouhu', 'refetch', 'openFile'].includes(message.type) &&
      message.key !== ctx.currentTarget?.key) return;
  switch (message.type) {
    case 'ready':
      ctx.pushState();
      break;
    case 'run':
      await ctx.runTests({ singleIndex: Number.isInteger(message.index) ? message.index : null });
      break;
    case 'compile':
      await ctx.compileCheck();
      break;
    case 'saveTests':
      ctx.handleSaveTests(message.tests, !!message.announce);
      break;
    case 'openFile':
      if (ctx.currentTarget) {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(ctx.currentTarget.filePath));
        await vscode.window.showTextDocument(doc, { preview: false, viewColumn: ctx.sourceViewColumn() });
      }
      break;
    case 'openExternal':
      await ctx.openExternalUrl(message.url);
      break;
    case 'statementZoom': {
      const zoom = Number(message.zoom);
      if (Number.isFinite(zoom)) {
        ctx.statementZoom = Math.round(Math.min(2.2, Math.max(0.7, zoom)) * 100) / 100;
        await ctx.saveZoom(ctx.statementZoom);
      }
      break;
    }
    case 'command':
      if (
        [
          'att.randomProblem',
          'att.openProblem',
          'att.crawl',
          'att.importProblems',
          'att.companion',
          'att.ai.setApiKey',
          'att.ai.settings',
          'att.setCookies',
          'att.accounts',
          'att.account.login',
          'att.login.nowcoder',
          'att.refetchStatement',
          'att.tests.open',
          'att.kouhu.open',
          'att.settings.open',
          'att.panel.cycleLayout',
          'att.problems.view',
        ].includes(message.name)
      ) {
        const oj = message.oj ? String(message.oj) : '';
        await vscode.commands.executeCommand(message.name, ...(oj ? [oj] : []));
      }
      break;
    case 'ai':
      if (!isCoach(message.action) && !['hint', 'ask', 'debug', 'editorial', 'translate', 'generateTests', 'findCounterexamples', 'complexity', 'review'].includes(message.action)) return;
      if (message.payload !== undefined && (!message.payload || typeof message.payload !== 'object' || Array.isArray(message.payload))) return;
      if (message.action === 'ask' && !message.payload?.op) return;
      if (message.action === 'findCounterexamples' && Object.entries(message.payload || {}).some(
        ([key, value]) => key !== 'symptom' || typeof value !== 'string')) return;
      await ctx.runAi(message.action, message.payload || {});
      break;
    case 'kouhu':
      await ctx.runKouhu(message.narration || '');
      break;
    case 'applyCode':
      await ctx.openUntitled(message.code || '', message.language || (ctx.currentTarget ? ctx.currentTarget.language : 'cpp'));
      break;
    case 'submit':
      if (message.method === 'browser') await ctx.submitBrowser();
      else if (message.method === 'auto') await ctx.submitAuto();
      else await ctx.cphSubmit();
      break;
    case 'refetch':
      await ctx.refetchStatement();
      break;
    case 'copy':
      await vscode.env.clipboard.writeText(String(message.text || ''));
      ctx.toast('ok', '已复制到剪贴板');
      break;
    default:
      break;
  }
}

async function openExternalUrl(ctx, rawUrl) {
  const url = String(rawUrl || '');
  if (!/^https?:\/\//i.test(url)) return;
  try {
    await vscode.env.openExternal(vscode.Uri.parse(url));
  } catch (error) {
    ctx.log('打开链接失败：' + error.message);
  }
}

module.exports = {
  handleWebviewMessage,
  openExternalUrl,
};
