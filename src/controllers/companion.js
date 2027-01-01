'use strict';

const vscode = require('vscode');
const config = require('../config');
const companionCore = require('../core/companion');
const ojCore = require('../core/oj');
const judge = require('../core/judge');
const { DEFAULT_PORT } = require('../companion-server');
const { checkSubmitTarget } = require('./targets');

function receiverBlockReason(ctx) {
  const { port } = config.companionSettings();
  if (port === null) return '端口设置无效，请输入 1024 至 65535 的整数';
  if (ctx._cphInstalled && port === DEFAULT_PORT) {
    return '检测到 CPH，ATT 已让出 27121。请打开 CPH 生成的源文件读取样例，或在此工作区禁用 CPH 后重载窗口';
  }
  return '';
}

function canCphSubmit(ctx) {
  return ctx.companion.running && ctx.companion.port === DEFAULT_PORT && !ctx.receiverBlockReason();
}

function configureCompanion(ctx) {
  const { enabled, port } = config.companionSettings();
  const blocked = ctx.receiverBlockReason();
  if (!(ctx._receiverOverride ?? enabled) || blocked) {
    ctx.companion.stop();
    if (blocked) ctx.log('[Companion] ' + blocked);
  } else if (!ctx.companion.running || ctx.companion.port !== port) {
    ctx.companion.stop();
    ctx.companion.start();
  }
  ctx.updateCompanionUi();
}

function handleExtensionChange(ctx) {
  const { installed } = config.cphSettings();
  if (installed === ctx._cphInstalled) return;
  ctx._cphInstalled = installed;
  ctx.configureCompanion();
}

function updateCompanionUi(ctx) {
  ctx.lensesChanged.fire();
  ctx.pushState();
  if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
}

function companionState(ctx) {
  return {
    running: ctx.companion.running,
    port: ctx.companion.port || config.companionSettings().port,
    error: ctx.companion.lastError,
    status: ctx.companionStatusText(),
  };
}

function companionStatusText(ctx) {
  if (ctx.companion.running) {
    const note = ctx.companion.port === DEFAULT_PORT ? '' : ' · 请将端口添加到浏览器 Custom ports，默认端口仍会收题';
    return `运行中 · http://127.0.0.1:${ctx.companion.port}/${note}`;
  }
  if (ctx.companion.starting) return '正在启动';
  if (ctx.companion.lastError) return ctx.companion.lastError;
  return ctx.receiverBlockReason() || '未启动';
}

async function showCompanionStatus(ctx) {
  const actions = ['打开设置', '打开日志'];
  if (ctx.companion.running) actions.unshift('复制地址', '停用');
  else if (!ctx.receiverBlockReason()) actions.unshift(ctx.companion.starting ? '停用' : '启用');
  if (ctx.companion.pendingSubmit) actions.unshift('取消待提交');
  const pick = await vscode.window.showInformationMessage(
    `ATT · Competitive Companion 接收器：${ctx.companionStatusText()}。cph-submit 只轮询 27121。`,
    ...actions,
  );
  if (pick === '复制地址' && ctx.companion.running) await vscode.env.clipboard.writeText(`http://127.0.0.1:${ctx.companion.port}/`);
  else if (pick === '停用' || pick === '启用') await ctx.toggleCompanion(pick === '启用');
  else if (pick === '打开设置') ctx.openSettingsPanel();
  else if (pick === '打开日志') ctx.output.show(true);
  else if (pick === '取消待提交') ctx.companion.clearPendingSubmit();
}

async function toggleCompanion(ctx, enable = !ctx.companion.running && !ctx.companion.starting) {
  if (enable && ctx.receiverBlockReason()) return ctx.showCompanionStatus();
  ctx._receiverOverride = enable;
  if (!enable) {
    ctx.companion.stop();
    ctx.updateCompanionUi();
    vscode.window.showInformationMessage('已停用 ATT 接收器（仅本次会话）。');
    return;
  }
  const started = await ctx.companion.start();
  if (started && ctx.companion.running) vscode.window.showInformationMessage('ATT 接收器' + ctx.companionStatusText());
  else if (ctx.companion.lastError) vscode.window.showWarningMessage(ctx.companion.lastError);
}

/**
 * Companion POST 处理入口：同步保存并返回结果，打开文件与补全题面放到下一拍异步执行。
 */
function receiveCompanion(ctx, data) {
  const payload = data && typeof data === 'object' ? data : {};
  const url = String(payload.url || '').trim();
  const { problem: saved, created } = ctx.store.transaction(() => {
    const existing = url ? ctx.store.findBySourceUrl(url) : null;
    const problem = companionCore.companionToProblem(payload, existing);
    // 无链接的载荷使用推导出的编号，不能据此覆盖已有的导入题或手动题。
    if (!url) {
      const previous = ctx.store.problems().find((item) =>
        !item.source_url && item.source === 'companion' && item.title === problem.title &&
        item.companionGroup === problem.companionGroup);
      if (previous) return ctx.store.upsertProblem(companionCore.companionToProblem(payload, previous));
    }
    return ctx.store.upsertProblems([problem], { matchById: false })[0];
  });
  ctx.log(`[Companion] ${created ? '新增' : '更新'}题目：${saved.title}（${saved.tests.length} 组样例）`);
  ctx.tasks.defer(() => {
    if (ctx._disposed) return;
    ctx.afterCompanion(saved).catch((error) => ctx.log('[Companion] 打开题目失败：' + (error && error.message ? error.message : error)));
  }, 60);
  return { title: saved.title, tests: saved.tests.length, created };
}

async function afterCompanion(ctx, problem) {
  ctx.refreshTree();
  if (config.companionSettings().autoOpen) {
    await ctx.openProblem(problem.id);
    vscode.window.setStatusBarMessage(`$(check) 已接收题目：${problem.title}（${problem.tests.length} 组样例）`, 5000);
  } else {
    vscode.window.showInformationMessage(`已接收题目：${problem.title}（${problem.tests.length} 组样例）`, '打开')
      .then((pick) => { if (pick === '打开' && !ctx._disposed) return ctx.openProblem(problem.id); })
      .catch((error) => ctx.log('[Companion] 打开失败：' + error.message));
  }
  const url = String(problem.source_url || '');
  if (ojCore.parseProblemUrl(url)) {
    ctx.enrichProblem(problem.id, { notify: false })
      .then((ok) => {
        if (ok) ctx.log(`[Companion] 已自动补全题面：${problem.title}`);
      })
      .catch((error) => ctx.log(`[Companion] 后台补全题面失败（${problem.title}）：${error.message}`));
  }
}

async function cphSubmit(ctx) {
  const current = ctx.tasks.capture();
  const t = ctx.currentTarget;
  if (!t) {
    vscode.window.showWarningMessage('请先打开一道题的源文件。');
    return;
  }
  const url = String(t.problem.source_url || '');
  const ref = ojCore.parseProblemUrl(url);
  if (!ojCore.supportsCphSubmit(ref?.oj)) {
    vscode.window.showWarningMessage('CPH 提交只支持可识别的 Codeforces 题目，其他平台请用「浏览器提交」。');
    return;
  }
  if (!ctx.canCphSubmit()) {
    const pick = await vscode.window.showWarningMessage(
      `cph-submit 只轮询 27121。ATT 接收器${ctx.companionStatusText()}。请使用 CPH 自身的提交命令或 ATT 浏览器提交。`,
      '接收器状态', '浏览器提交',
    );
    if (!current()) return;
    if (pick === '接收器状态') await ctx.showCompanionStatus();
    if (pick === '浏览器提交' && ctx.currentTarget?.key === t.key) await ctx.submitBrowser();
    return;
  }
  const receiver = ctx.companion.server;
  const languageId = config.cphSubmitLanguageId(t.language);
  const confirm = await vscode.window.showWarningMessage(
    `将 ${ref.contestId}${ref.index}（${judge.languageLabel(t.language)}，语言 ID ${languageId}）交给 cph-submit？`,
    { modal: true, detail: '浏览器扩展可能直接点击提交。请先核对题号、源文件和语言。\n' + t.filePath },
    '交给 cph-submit',
  );
  if (confirm !== '交给 cph-submit' || !current()) return;
  const sourceCode = await ctx.readSource(t.filePath);
  if (!current() || ctx.currentTarget?.key !== t.key || receiver !== ctx.companion.server || !ctx.canCphSubmit()) {
    vscode.window.showWarningMessage('文件或接收器已经切换，请确认当前题目后重新提交。');
    return;
  }
  if (!sourceCode.trim()) {
    vscode.window.showWarningMessage('当前文件为空，未准备提交。');
    return;
  }
  if (!checkSubmitTarget(ctx, t)) return;
  const payload = { empty: false, problemName: ref.contestId + ref.index, languageId, sourceCode, url: ref.url };
  if (!ctx.companion.setPendingSubmit(payload)) {
    vscode.window.showWarningMessage('上一份代码仍在等待浏览器取走，请稍后重试，或在「Companion 接收器状态」取消等待。');
    return;
  }
  vscode.window.showInformationMessage(
    `已准备 ${payload.problemName}（语言 ID ${payload.languageId}），等待 cph-submit 取走代码，60 秒后失效。请在浏览器核对提交状态。`,
  );
}

module.exports = {
  receiverBlockReason,
  canCphSubmit,
  configureCompanion,
  handleExtensionChange,
  updateCompanionUi,
  companionState,
  companionStatusText,
  showCompanionStatus,
  toggleCompanion,
  receiveCompanion,
  afterCompanion,
  cphSubmit,
};
