'use strict';

const vscode = require('vscode');
const config = require('../config');
const engine = require('../engine');
const ojCore = require('../core/oj');
const { recordResult } = require('../application/results');
const { checkSubmitTarget } = require('./targets');
const judge = require('../core/judge');

/** 判断一次提交失败是否属于「登录失效 / 未登录」，需要走重新登录并重试的恢复流程。 */
function isAuthFailure(error, message) {
  if (error && error.auth) return true;
  return /登录已失效|未登录|请先登录|请登录|需要登录|登录状态|not\s+logged\s*in|login\s+required|session\s+(?:expired|invalid)/i.test(
    String(message || ''),
  );
}

/** Cookie 自动提交当前题并轮询判题结果；不支持的平台回退到浏览器提交。 */
async function submitAuto(ctx, t = ctx.currentTarget) {
  const active = ctx.tasks.capture();
  if (t && t.key !== ctx.currentTarget?.key) return;
  if (!t) {
    vscode.window.showWarningMessage('请先打开一道题的源文件。');
    return;
  }
  const url = String(t.problem.source_url || '');
  const ref = ojCore.parseProblemUrl(url);
  if (!ref) {
    const pick = await vscode.window.showWarningMessage('当前题目没有可识别的 OJ 链接，无法自动提交。', '浏览器提交（复制代码）');
    if (!active()) return;
    if (pick) await ctx.submitBrowser(t);
    return;
  }
  const label = ojCore.ojLabel(ref.oj);
  if (!ojCore.supportsAutoSubmit(ref.oj)) {
    const pick = await vscode.window.showInformationMessage(`${label} 暂不支持 Cookie 自动提交（题面/提交由前端脚本加载），可以复制代码并打开提交页手动提交。`, '浏览器提交');
    if (!active()) return;
    if (pick) await ctx.submitBrowser(t);
    return;
  }
  if (ctx._submitBusy || ctx._runBusy) {
    vscode.window.showInformationMessage('上一次提交或运行还没结束，请稍候…');
    return;
  }
  const spec = ojCore.languageSpecFor(ref.oj, t.language);
  if (!spec) {
    const pick = await vscode.window.showWarningMessage(`${label} 自动提交不支持当前语言（${judge.languageLabel(t.language)}）。`, '浏览器提交');
    if (!active()) return;
    if (pick) await ctx.submitBrowser(t);
    return;
  }
  let cookie = await ctx.cookieForOj(ref.oj);
  if (!active()) return;
  if (!cookie) {
    const login = await ctx.ensureLoggedIn(ref.oj, { reason: `尚未登录 ${label}（没有可用 Cookie），无法自动提交` });
    if (!active()) return;
    if (login.browserSubmit) {
      await ctx.submitBrowser(t);
      return;
    }
    if (!login.cookie) return;
    cookie = login.cookie;
  }
  const code = await ctx.readSource(t.filePath);
  const settings = config.submitSettings();

  const runSubmit = async (activeCookie) => {
    if (ctx._submitBusy || ctx._runBusy || !active() || ctx.currentTarget?.key !== t.key) {
      vscode.window.showWarningMessage('当前文件已切换或其他操作正在执行，本次未提交。');
      return null;
    }
    if (!code.trim()) throw new Error('当前文件为空，未提交');
    ctx._submitBusy = true;
    ctx._busyLabel = `正在提交到 ${label}…`;
    ctx.updateStatusBar();
    if (active()) ctx.setSubmitState(t, {
      ts: Date.now(),
      oj: ref.oj,
      ojLabel: label,
      languageLabel: judge.languageLabel(t.language),
      phase: 'submitting',
      done: false,
      timeout: false,
      verdict: 'PENDING',
      verdictText: '正在提交代码…',
      resultName: '',
      id: '',
      url: '',
      submissionUrl: '',
      compileError: '',
      timeMs: 0,
      error: '',
    });
    ctx.testsView.reveal(true);
    ctx.panel.post({ type: 'busy', busy: ctx._busyLabel });
    ctx.log(`提交到 ${label}：${t.problem.title}（${spec.label}）`);
    try {
      return await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `提交到 ${label}…`, cancellable: false }, async (progress) => {
        if (!active() || !checkSubmitTarget(ctx, t)) return null;
        progress.report({ message: '正在提交代码…' });
        return engine.ojSubmit.submitAndPoll({
          ref,
          language: t.language,
          code,
          cookie: activeCookie,
          options: { hduUsername: settings.hduUsername },
          pollTimeoutMs: settings.pollTimeoutMs,
          pollIntervalMs: settings.pollIntervalMs,
          onUpdate: (event) => {
            if (!active()) return;
            if (event.phase === 'submitted') {
              ctx.log(`已提交到 ${label}${event.id ? '：#' + event.id : ''}${event.url ? '（' + event.url + '）' : ''}`);
              progress.report({ message: `已提交${event.id ? ' #' + event.id : ''}，等待评测…` });
              ctx._busyLabel = `${label} 评测中${event.id ? ' #' + event.id : ''}…`;
              ctx.updateStatusBar();
              if (active()) ctx.setSubmitState(t, {
                phase: 'polling',
                done: false,
                verdict: 'PENDING',
                verdictText: '已提交，等待评测…',
                id: event.id != null ? String(event.id) : '',
                url: event.url || '',
                submissionUrl: event.url || '',
              });
            } else if (event.phase === 'polling') {
              if (event.status && event.status.verdictText) {
                progress.report({ message: `评测中… ${event.status.verdictText}` });
                if (active()) ctx.setSubmitState(t, { verdictText: String(event.status.verdictText) });
              } else if (event.error) {
                if (active()) ctx.setSubmitState(t, { verdictText: '轮询异常，重试中：' + event.error });
              }
            }
          },
        });
      });
    } finally {
      ctx._submitBusy = false;
      ctx._busyLabel = '';
      if (!ctx._disposed) {
        ctx.updateStatusBar();
        ctx.testsView.update(ctx.buildTestsViewState());
        ctx.panel.post({ type: 'busy', busy: '' });
      }
    }
  };

  let outcome = null;
  let failure = null;
  try {
    outcome = await runSubmit(cookie);
  } catch (error) {
    failure = error;
  }
  if (ctx._disposed) return;
  if (failure && !active()) { ctx.log(label + ' 提交状态未知，请核对原站记录。'); return; }
  if (failure) {
    const message = failure && failure.message ? failure.message : String(failure);
    if (active()) ctx.setSubmitState(t, { phase: 'error', done: false, timeout: false, verdict: 'ERROR', verdictText: message, error: message, resultName: '提交失败' });
    const retryAfterLogin = async () => {
      const login = await ctx.ensureLoggedIn(ref.oj, { reason: `${label} 登录已失效（${message}），请重新登录` });
      if (!active()) return;
      if (login.browserSubmit) {
        await ctx.submitBrowser(t);
        return;
      }
      if (!login.cookie) return;
      try {
        outcome = await runSubmit(login.cookie);
        failure = null;
      } catch (error) {
        failure = error;
      }
      if (!failure || !active()) return;
      const again = failure && failure.message ? failure.message : String(failure);
      if (active()) ctx.setSubmitState(t, { phase: 'error', done: false, timeout: false, verdict: 'ERROR', verdictText: again, error: again, resultName: '提交失败' });
      ctx.log(`重新登录后提交仍失败（${label}）：${again}`);
      const next = await vscode.window.showWarningMessage(`重新登录后提交仍失败：${again}`, '重试', '浏览器提交');
      if (!active()) return;
      if (next === '重试') {
        failure = null;
        outcome = null;
        await ctx.submitAuto(t);
      } else if (next === '浏览器提交') {
        failure = null;
        await ctx.submitBrowser(t);
      }
    };
    if (isAuthFailure(failure, message)) {
      ctx.log(`提交到 ${label} 时登录状态失效：${message}`);
      const pick = await vscode.window.showWarningMessage(`${label} 登录已失效：${message}`, '重新登录并重试', '浏览器提交', '取消');
      if (!active()) return;
      if (pick === '重新登录并重试') {
        await retryAfterLogin();
        if (!outcome || failure) return;
      } else if (pick === '浏览器提交') {
        await ctx.submitBrowser(t);
        return;
      } else {
        return;
      }
    } else {
      ctx.log(`提交失败（${label}）：${message}`);
      const action = await vscode.window.showErrorMessage(`提交到 ${label} 失败：${message}`, '重试', '重新登录', '浏览器提交');
      if (!active()) return;
      if (action === '重试') return ctx.submitAuto(t);
      if (action === '重新登录') {
        const login = await ctx.ensureLoggedIn(ref.oj, { reason: `提交到 ${label} 失败：${message}` });
        if (!active()) return;
        if (login.cookie) return ctx.submitAuto(t);
        if (login.browserSubmit) await ctx.submitBrowser(t);
        return;
      }
      if (action === '浏览器提交') await ctx.submitBrowser(t);
      return;
    }
  }
  if (!outcome || ctx._disposed) return;

  const verdictNames = { AC: 'Accepted（通过）', WA: 'Wrong Answer（WA）', TLE: 'Time Limit Exceeded', MLE: 'Memory Limit Exceeded', RE: 'Runtime Error', CE: 'Compile Error', OLE: 'Output Limit Exceeded', PE: 'Presentation Error', OTHERS: '其他错误', PENDING: '仍在评测' };
  const resultName = outcome.done ? verdictNames[outcome.verdict] || outcome.verdictText || outcome.verdict : `还在评测中（${outcome.verdictText || '超时'}）`;
  ctx.log(`判题结果（${label}${outcome.id ? ' #' + outcome.id : ''}）：${resultName}${outcome.submissionUrl ? ' ' + outcome.submissionUrl : ''}`);
  if (outcome.compileError) ctx.log('编译诊断：\n' + outcome.compileError);

  if (active()) ctx.setSubmitState(t, {
    ts: Date.now(),
    oj: ref.oj,
    ojLabel: label,
    languageLabel: judge.languageLabel(t.language),
    phase: 'done',
    done: !!outcome.done && !outcome.timeout,
    timeout: !!outcome.timeout,
    verdict: outcome.timeout ? 'PENDING' : String(outcome.verdict || 'OTHERS'),
    verdictText: outcome.verdictText || '',
    resultName,
    id: outcome.id != null ? String(outcome.id) : '',
    url: outcome.url || '',
    submissionUrl: outcome.submissionUrl || outcome.url || '',
    compileError: outcome.compileError || '',
    timeMs: Number(outcome.timeMs) || 0,
    error: '',
  });
  if (active()) ctx.testsView.reveal(true);

  if (outcome.done && t.problem.id > 0) {
    try {
      const saved = recordResult(ctx.store, t, {
        verdict: outcome.verdict, passed: outcome.verdict === 'AC' ? 1 : 0,
        total: 1, timeMs: outcome.timeMs,
      });
      if (saved) ctx.refreshTree();
    } catch (error) {
      ctx.log('记录 OJ 提交结果失败：' + error.message);
    }
  }
  if (!active()) return;
  const linkHint = outcome.url || outcome.submissionUrl ? '（提交链接已写入输出面板）' : '';
  if (outcome.timeout) {
    vscode.window.showInformationMessage(`已提交到 ${label}${outcome.id ? '（#' + outcome.id + '）' : ''}，但等待评测超时：请稍后到 OJ 查看结果。`);
    ctx.toast('warn', `已提交，等待评测超时：${outcome.verdictText || ''}`);
  } else if (outcome.verdict === 'AC') {
    vscode.window.showInformationMessage(`${label} 判题结果：Accepted（通过）🎉`);
    ctx.toast('ok', `${label}：Accepted`);
  } else {
    vscode.window.showWarningMessage(`${label} 判题结果：${resultName}${outcome.compileError || outcome.verdict === 'CE' ? '（编译信息见输出面板）' : ''}${linkHint}`);
    ctx.toast('warn', `${label}：${resultName}`);
  }
}

async function submitBrowser(ctx, t = ctx.currentTarget) {
  const active = ctx.tasks.capture();
  if (t && t.key !== ctx.currentTarget?.key) return;
  if (!t) {
    vscode.window.showWarningMessage('请先打开一道题的源文件。');
    return;
  }
  const code = await ctx.readSource(t.filePath);
  if (!active() || !checkSubmitTarget(ctx, t)) return;
  await vscode.env.clipboard.writeText(code);
  if (!active() || !checkSubmitTarget(ctx, t)) return;
  const url = String(t.problem.source_url || '');
  const ref = ojCore.parseProblemUrl(url);
  const submitUrl = ref ? ojCore.submitPageUrl(ref) : url;
  if (/^https?:\/\//i.test(submitUrl)) {
    await vscode.env.openExternal(vscode.Uri.parse(submitUrl));
    vscode.window.showInformationMessage('代码已复制到剪贴板，并已打开提交页：粘贴代码、选择语言后提交。');
  } else {
    vscode.window.showInformationMessage('代码已复制到剪贴板。当前题目缺少原题链接，请手动打开对应 OJ 提交页。');
  }
}

module.exports = {
  submitAuto,
  submitBrowser,
};
