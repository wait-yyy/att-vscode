'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const workspaceCore = require('../core/workspace');
const { cleanTests, withLibraryLock, checkedLibraryPath, readJson, writeJson, MAX_TESTS } = require('../core/store');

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
    const backup = withLibraryLock(ctx.storageRoot, () => {
      const current = ctx.resolveTarget(vscode.Uri.file(t.filePath));
      if (current?.cphSource !== 'override' || current.dataPath !== t.dataPath ||
          workspaceCore.testsRevision(current.tests) !== revision) {
        throw new Error('用例或来源已变化，请刷新后重试');
      }
      const file = checkedLibraryPath(ctx.storageRoot, t.testsPath);
      const original = readJson(file, undefined);
      if (original !== undefined && !Array.isArray(original?.tests)) throw new Error('原测试文件格式异常，请先备份修复');
      const copy = checkedLibraryPath(ctx.storageRoot, path.join(ctx.storageRoot, 'standalone', 'backups',
        `${Date.now()}-${process.pid}-${path.basename(file)}`));
      writeJson(copy, original || { filePath: t.filePath, tests: current.tests });
      // 标记也能越过旧版源码旁的覆盖文件，无需修改或删除旧版文件。
      writeJson(file, { filePath: t.filePath, followCph: true });
      return copy;
    });
    ctx.refreshActiveFile();
    vscode.window.showInformationMessage('已跟随 CPH 样例，原 ATT 用例备份在 ' + backup);
  } catch (error) {
    vscode.window.showWarningMessage('无法切换到 CPH 样例：' + error.message);
  }
}

function saveTargetTests(ctx, rawTests, t = ctx.currentTarget, revision) {
  if (!t) throw new Error('没有对应的源文件');
  if (!Array.isArray(rawTests) || rawTests.length > MAX_TESTS) throw new Error(`测试应为数组且最多 ${MAX_TESTS} 组`);
  const tests = cleanTests(rawTests);
  withLibraryLock(ctx.storageRoot, () => {
    if (t.kind === 'work' && !fs.existsSync(path.join(t.workDir, 'problem.json'))) {
      throw new Error('原题工作目录已变动，请重新打开题目');
    }
    const disk = readJson(checkedLibraryPath(ctx.storageRoot, t.testsPath), undefined);
    const linked = t.kind !== 'work' && disk?.followCph === true;
    if (disk !== undefined && !linked && !Array.isArray(disk?.tests)) throw new Error('原测试文件格式异常，请先备份修复');
    const standalone = t.kind !== 'work' && ctx.resolveTarget(vscode.Uri.file(t.filePath));
    const written = standalone ? JSON.stringify(standalone.tests) : disk && JSON.stringify(cleanTests(disk.tests));
    const changedOnDisk = written !== undefined && written !== JSON.stringify(t.tests);
    const staleEditor = revision && revision !== workspaceCore.testsRevision(t.tests);
    if ((changedOnDisk || staleEditor) && written !== JSON.stringify(tests)) {
      const copy = checkedLibraryPath(ctx.storageRoot, path.join(ctx.storageRoot, 'conflicts', `tests-${Date.now()}-${process.pid}.json`));
      writeJson(copy, { filePath: t.filePath, tests });
      throw new Error(`另一个窗口已修改测试，本次编辑保存在 ${copy}，请核对后合并`);
    }
    if (t.kind === 'work') {
      workspaceCore.saveWorkdirTests(t.workDir, tests);
      workspaceCore.refreshCphCache(t.workDir, { ...t.problem, tests }, t.filePath, ctx.workdirOptions());
    } else {
      workspaceCore.saveStandaloneTests(t.filePath, tests, ctx.storageRoot);
      if (t.cphSource) t.cphSource = 'override';
    }
  });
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
        const disk = readJson(t.testsPath, undefined);
        if (disk !== undefined && !Array.isArray(disk?.tests) && !(t.kind !== 'work' && disk?.followCph === true)) {
          throw new Error('测试文件格式异常，请备份并修复 ' + t.testsPath);
        }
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
