'use strict';

function initState(ctx, extContext) {
  ctx._recentTargets = new Map();
  // 草稿属于侧栏会话。同一文件切题或刷新后会重新解析，不能把失败状态存在临时目标上。
  ctx._failedTestSaves = new Map();
  ctx.currentTarget = null;
  ctx.lastResult = null;
  ctx.lastSubmit = null;
  ctx.aiState = null;
  ctx.aiConfigured = false;
  const savedStatementZoom = Number(extContext.globalState.get('att.statementZoom'));
  ctx.statementZoom =
    Number.isFinite(savedStatementZoom) && savedStatementZoom >= 0.7 && savedStatementZoom <= 2.2
      ? Math.round(savedStatementZoom * 100) / 100
      : 1;
  ctx.diagUri = null;
  ctx._runBusy = false;
  ctx._submitBusy = false;
  ctx._busyLabel = '';
  ctx._loginBrowser = null;
}

module.exports = { initState };
