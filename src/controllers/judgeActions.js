'use strict';

const vscode = require('vscode');
const path = require('node:path');
const config = require('../config');
const judge = require('../core/judge');
const diagnosticsCore = require('../core/diagnostics');
const { publishConversation } = require('../application/conversations');

function trustedWorkspace() {
  if (vscode.workspace.isTrusted === true) return true;
  vscode.window.showWarningMessage('ATT 已阻止本地编译和运行。请先检查代码和工作区信任设置。');
  return false;
}

async function runTests(ctx, { singleIndex = null } = {}) {
  if (!trustedWorkspace()) return;
  if (ctx._failedTestSaves.has(ctx.currentTarget?.key)) {
    vscode.window.showWarningMessage('测试尚未保存成功，请在「测试」侧栏重试保存或读取磁盘版本。');
    return;
  }
  // CPH 或另一窗口可能刚在同一文件下改了测试，当前编辑器没有切换事件。
  if (ctx.currentTarget && !ctx._runBusy && !ctx._submitBusy) {
    const previous = ctx.currentTarget;
    ctx.refreshActiveFile();
    if (previous.key !== ctx.currentTarget?.key || (singleIndex != null && previous !== ctx.currentTarget)) {
      vscode.window.showWarningMessage('题目或测试已更新，请核对后重新选择要运行的用例。');
      return;
    }
  }
  const t = ctx.currentTarget;
  if (!t) {
    vscode.window.showWarningMessage('当前文件没有题目数据：请从侧边栏打开题目、使用爬取 / Companion / 导入，或打开任意 .cpp/.c/.py/.java 源文件（独立文件模式，可直接运行测试）。');
    return;
  }
  if (ctx._runBusy || ctx._submitBusy) {
    vscode.window.showInformationMessage('正在运行或提交，请稍候…');
    return;
  }
  const tests = singleIndex == null ? t.tests : [t.tests[singleIndex]].filter(Boolean);
  if (!tests.length) {
    ctx.toast('warn', '没有测试用例：请在侧边栏「测试」视图添加，或用 Companion / 爬取补充样例。');
    await ctx.openTestsView();
    return;
  }

  ctx.tasks.cancel('compile');
  const active = ctx.tasks.capture();
  const valid = ctx.tasks.captureTestRun(t.key);
  ctx._runBusy = true;
  ctx._busyLabel = singleIndex == null ? '正在编译并运行测试…' : `正在运行测试 #${singleIndex + 1}…`;
  ctx.panel.post({ type: 'busy', busy: ctx._busyLabel });
  ctx.testsView.update(ctx.buildTestsViewState());
  ctx.updateStatusBar();

  let result;
  const startedAt = Date.now();
  try {
    const code = await ctx.readSource(t.filePath);
    const compileOptions = judge.buildCompileOptions(t.language, config.compilerSettings());
    result = await judge.runTests({
      language: t.language,
      sourceCode: code,
      tests,
      timeLimitMs: t.problem.time_limit,
      memoryLimitMB: t.problem.memory_limit,
      compileOptions,
    });
  } catch (error) {
    result = { language: t.language, verdict: 'CE', total: tests.length, passed: 0, cases: [], timeMs: 0, compileError: error.message || String(error), error: '' };
  }

  if (ctx._disposed) return;
  // 独立文件没有写进度事务，CPH 可在运行中改写同一来源的用例。
  const checkExternal = singleIndex != null || t.kind !== 'work';
  if (valid() && active() && checkExternal) ctx.refreshActiveFile();
  if (singleIndex != null) {
    result = {
      ...result,
      total: 1,
      cases: result.cases.map((item) => ({ ...item, index: singleIndex })),
      passed: result.cases.filter((item) => item.pass).length,
    };
  }

  const payload = { key: t.key, ts: Date.now(), singleIndex, ...result };
  const current = active() && ctx.currentTarget?.key === t.key;
  const unchanged = valid() && current && JSON.stringify(singleIndex == null ? ctx.currentTarget.tests : [ctx.currentTarget.tests[singleIndex]]) === JSON.stringify(tests);
  if (unchanged) {
    ctx.lastResult = payload;
    try {
      await ctx.applyDiagnostics(t, result, valid);
    } catch (error) {
      ctx.log('无法标注编译诊断：' + error.message);
    }
  }
  ctx._runBusy = false;
  ctx._busyLabel = '';
  if (ctx._disposed) return;

  if (unchanged && valid() && active() && checkExternal) ctx.refreshActiveFile();
  if (valid() && singleIndex == null && t.problem.id > 0 && (!current || unchanged)) {
    try {
      if (!ctx.recordResult(t, { ...result, startedAt }, tests, valid) && valid() && active()) {
        ctx.lastResult = null;
        ctx.refreshActiveFile();
      }
    } catch (error) {
      ctx.log('记录运行结果失败：' + error.message);
    }
  }

  ctx.panel.post({ type: 'busy', busy: '' });
  publishConversation(ctx);
  ctx.testsView.update(ctx.buildTestsViewState());
  if (unchanged && valid() && active() && ctx.lastResult === payload) ctx.testsView.reveal(true);
  if (singleIndex == null && t.problem.id > 0) ctx.refreshTree();
  ctx.updateStatusBar();
}

async function compileCheck(ctx) {
  if (!trustedWorkspace()) return;
  const t = ctx.currentTarget;
  if (!t) {
    vscode.window.showWarningMessage('当前文件没有可编译的数据。');
    return;
  }
  if (ctx._runBusy || ctx._submitBusy) return;
  const isActive = ctx.tasks.capture();
  const code = await ctx.readSource(t.filePath);
  if (!isActive()) return;
  const result = await judge.compileOnly({
    language: t.language,
    sourceCode: code,
    compileOptions: judge.buildCompileOptions(t.language, config.compilerSettings()),
  });
  if (!isActive() || ctx.currentTarget?.key !== t.key) return;
  if (result.compiled) {
    ctx.lastResult = null;
    publishConversation(ctx);
    ctx.testsView.refresh();
    ctx.diagnostics.clear();
    ctx.diagUri = null;
    vscode.window.showInformationMessage(`编译通过（${judge.languageLabel(t.language)}）。`);
    return;
  }
  const payload = { key: t.key, ts: Date.now(), kind: 'compile', singleIndex: null, language: t.language, verdict: 'CE', total: 0, passed: 0, cases: [], timeMs: 0, compileError: result.error || '编译失败', error: '', timeLimitMs: t.problem.time_limit, memoryLimitMB: t.problem.memory_limit };
  ctx.lastResult = payload;
  publishConversation(ctx);
  await ctx.applyDiagnostics(t, payload);
  if (!isActive()) return;
  ctx.testsView.update(ctx.buildTestsViewState());
  ctx.testsView.reveal(true);
  vscode.window.showErrorMessage('编译失败：已把错误标注到编辑器和「问题」面板，完整信息见侧边栏「测试」。');
}

async function applyDiagnostics(ctx, target, result, valid = () => true) {
  ctx.diagnostics.clear();
  ctx.diagUri = null;
  const output = result.compileError || (target.language === 'python' && result.cases?.find((item) => item.exitCode !== 0)?.stderr);
  if (!output) return;
  const parsed = diagnosticsCore.parseCompileDiagnostics(output, { language: target.language });
  if (!parsed.length) return;
  const uri = vscode.Uri.file(target.filePath);
  const active = ctx.tasks.capture();
  let doc = null;
  try {
    doc = await vscode.workspace.openTextDocument(uri);
  } catch {
    return;
  }
  if (!active() || !valid()) return;
  const list = parsed.map((item) => {
    const line = Math.min(Math.max(item.line - 1, 0), Math.max(doc.lineCount - 1, 0));
    const lineText = doc.lineAt(line).text;
    const column = Math.min(Math.max(item.column - 1, 0), lineText.length);
    const diagnostic = new vscode.Diagnostic(new vscode.Range(line, column, line, lineText.length), item.message, vscode.DiagnosticSeverity.Error);
    diagnostic.source = 'ATT';
    return diagnostic;
  });
  ctx.diagnostics.set(uri, list);
  ctx.diagUri = uri.fsPath.toLowerCase();
}

function clearDiagnosticsIfMatch(ctx, doc) {
  if (!doc || !doc.uri || doc.uri.scheme !== 'file') return;
  if (ctx.diagUri && path.resolve(doc.uri.fsPath).toLowerCase() === ctx.diagUri) {
    ctx.diagnostics.clear();
    ctx.diagUri = null;
  }
}

module.exports = {
  runTests,
  compileCheck,
  applyDiagnostics,
  clearDiagnosticsIfMatch,
};
