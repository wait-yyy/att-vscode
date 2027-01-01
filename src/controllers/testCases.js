'use strict';

const vscode = require('vscode');
const workspaceCore = require('../core/workspace');
const { cleanTests } = require('../core/problem-record');
const testFiles = require('../application/test-cases');
const { restoreLegacyDraft } = require('../application/state');

function testAccess(ctx) {
  return {
    root: ctx.storageRoot,
    resolve: file => ctx.resolveTarget(vscode.Uri.file(file)),
    workdirOptions: () => ctx.workdirOptions(),
  };
}

async function followCphTests(ctx) {
  const t = ctx.currentTarget;
  if (t?.cphSource !== 'override') return;
  const active = ctx.tasks.capture();
  const revision = workspaceCore.testsRevision(t.tests);
  const pick = await vscode.window.showWarningMessage('重新跟随 CPH 的样例？', {
    modal: true, detail: `当前 ${t.tests.length} 组 ATT 用例会备份到全局目录 standalone/backups/。CPH 原文件保持不变。\n${t.filePath}`,
  }, '备份并跟随');
  if (pick !== '备份并跟随' || !active() || ctx.currentTarget?.key !== t.key) return;
  try {
    const backup = testFiles.followCph(testAccess(ctx), t, revision);
    ctx.refreshActiveFile();
    vscode.window.showInformationMessage('已跟随 CPH 样例，原 ATT 用例备份在 ' + backup);
  } catch (error) {
    vscode.window.showWarningMessage('无法切换到 CPH 样例：' + error.message);
  }
}

function saveTargetTests(ctx, rawTests, t = ctx.currentTarget, revision) {
  const tests = testFiles.saveTests(testAccess(ctx), t, rawTests, revision);
  if (t.kind !== 'work' && t.cphSource) t.cphSource = 'override';
  t.tests = tests;
  t.problem = { ...t.problem, tests };
  if (ctx.lastResult?.key === t.key) ctx.lastResult = null;
  ctx.lensesChanged.fire();
  return tests;
}

function handleSaveTests(ctx, rawTests, announce, t = ctx.currentTarget, revision) {
  if (!t) return false;
  try {
    const tests = ctx.saveTargetTests(rawTests, t, revision);
    if (announce) ctx.toast('ok', `已保存 ${tests.length} 组测试`);
    ctx.log(`保存测试：${t.problem.title}（${tests.length} 组${announce ? '，手动' : '，自动'}）`);
    return true;
  } catch (error) {
    ctx.log(`保存测试失败：${error.message}`);
    ctx.toast('error', `保存测试失败：${error.message}`);
    vscode.window.showWarningMessage(`保存测试失败：${error.message}`);
    return false;
  }
}

function appendTests(ctx, target, newTests) {
  const appended = cleanTests(newTests);
  if (!appended.length) return 0;
  ctx.saveTargetTests([...target.tests, ...appended], target);
  if (target === ctx.currentTarget) ctx.pushState();
  return appended.length;
}

async function handleTestsViewMessage(ctx, message) {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'save') {
    const target = ctx._recentTargets.get(message.key);
    if (!target) {
      ctx._failedTestSaves.set(message.key, message.seq);
      ctx.testsView.post({ type: 'saved', key: message.key, seq: message.seq, ok: false });
      return ctx.toast('warn', '原题已关闭，未写入其他题目的测试。');
    }
    const ownPrevious = message.previous && target.lastSaveSeq === message.previous;
    const revision = ownPrevious ? target.lastSaveRevision : message.revision;
    const ok = ctx.handleSaveTests(message.tests, false, target, revision);
    if (ok) {
      ctx._failedTestSaves.delete(target.key);
      target.lastSaveSeq = message.seq;
      target.lastSaveRevision = workspaceCore.testsRevision(target.tests);
    } else {
      ctx._failedTestSaves.set(target.key, message.seq);
    }
    // 失败时重试仍以本次编辑的起点为准，不认可其他窗口刚写入的版本。
    ctx.testsView.post({ type: 'saved', key: message.key, ok, seq: message.seq, revision: ok ? target.lastSaveRevision : revision });
    if (ok && target === ctx.currentTarget) ctx.pushState();
    return;
  }
  if (['run', 'runIndex', 'submit', 'followCph'].includes(message.type) &&
      (message.key !== ctx.currentTarget?.key || ctx._failedTestSaves.has(message.key))) return;
  switch (message.type) {
    case 'ready':
      ctx._failedTestSaves.clear();
      for (const item of Array.isArray(message.drafts) ? message.drafts : []) {
        if (typeof item?.key === 'string' && Number.isSafeInteger(item.seq)) ctx._failedTestSaves.set(item.key, item.seq);
      }
      restoreLegacyDraft(ctx._failedTestSaves, ctx.currentTarget);
      ctx.testsView.refresh();
      break;
    case 'run':
      await ctx.runTests({});
      break;
    case 'followCph':
      await ctx.followCphTests();
      break;
    case 'reloadTests': {
      const t = ctx.currentTarget;
      if (!t || message.key !== t.key || !ctx._failedTestSaves.has(t.key)) return;
      const active = ctx.tasks.capture();
      const failedSeq = ctx._failedTestSaves.get(t.key);
      const pick = await vscode.window.showWarningMessage('放弃侧栏未保存的编辑并读取磁盘版本？', {
        modal: true, detail: '请先复制需要保留的内容。已有的冲突副本会保留。\n' + t.filePath,
      }, '读取磁盘版本');
      if (pick !== '读取磁盘版本' || !active() || ctx.currentTarget?.key !== t.key ||
          !ctx._failedTestSaves.has(t.key) || ctx._failedTestSaves.get(t.key) !== failedSeq) return;
      try {
        testFiles.readTests(ctx.storageRoot, t);
        const target = ctx.resolveTarget(vscode.Uri.file(t.filePath));
        if (target?.key !== t.key) throw new Error('原文件已变动，请重新打开题目');
        ctx.currentTarget = target;
        ctx.lastResult = null;
        ctx.testsView.post({ type: 'reloaded', seq: message.seq, state: ctx.buildTestsViewState() });
        ctx.lensesChanged.fire();
        ctx.pushState();
      } catch (error) {
        vscode.window.showWarningMessage('读取失败：' + error.message);
      }
      break;
    }
    case 'reloadApplied':
      // 确认对话框期间可能继续编辑或切题。只有侧栏已接收磁盘版本，才允许快捷键使用它。
      if (ctx._failedTestSaves.get(message.key) === message.seq) ctx._failedTestSaves.delete(message.key);
      break;
    case 'runIndex': {
      const index = Number(message.index);
      if (Number.isInteger(index) && index >= 0) await ctx.runTests({ singleIndex: index });
      break;
    }
    case 'submit':
      if (message.method === 'browser') await ctx.submitBrowser();
      else await ctx.submitAuto();
      break;
    case 'openPanel':
      ctx.panel.ensure(true);
      if (message.tab) ctx.panel.showTab(message.tab);
      break;
    case 'openExternal':
      await ctx.openExternalUrl(message.url);
      break;
    case 'command':
      if (['att.openProblem', 'att.crawl', 'att.openPanel', 'att.settings.open', 'att.tests.open'].includes(message.name)) {
        await vscode.commands.executeCommand(message.name);
      }
      break;
    default:
      break;
  }
}

async function openTestsView(ctx) {
  try {
    await vscode.commands.executeCommand('workbench.view.extension.att');
    await vscode.commands.executeCommand('att.tests.focus');
  } catch (error) {
    ctx.log('打开测试侧边栏失败：' + (error && error.message ? error.message : error));
  }
  ctx.testsView.refresh();
}

module.exports = {
  followCphTests,
  saveTargetTests,
  handleSaveTests,
  appendTests,
  handleTestsViewMessage,
  openTestsView,
};
