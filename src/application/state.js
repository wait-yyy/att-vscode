'use strict';

const { testsRevision } = require('../core/workspace');
const { conversationKey } = require('../core/ai-conversation');
const { Conversations } = require('./conversations');

// 旧版 Webview 只保存路径。升级后的第一次恢复仍须手动确认，不能自动重放。
function restoreLegacyDraft(failed, target) {
  if (!target || !failed?.size || failed.has(target.key)) return;
  const legacy = (target.kind === 'work' ? 'work:' : 'file:') + target.filePath;
  if (legacy === target.key || !failed.has(legacy)) return;
  failed.set(target.key, failed.get(legacy));
  failed.delete(legacy);
  target.legacyKey = legacy;
}

// 路径可被新题复用。只改用例时保留提交记录，换题则同时失效任务和显示状态。
function selectTarget(state, target) {
  const previous = state._target;
  const conversations = state.conversations ??= new Conversations();
  const topic = conversationKey(state.storageRoot, target);
  const changed = topic !== conversations.key || target?.key !== previous?.key || target?.problem?.id !== previous?.problem?.id ||
    target?.problem?.source_url !== previous?.problem?.source_url || target?.dataPath !== previous?.dataPath;
  if (changed) {
    conversations.attach(topic);
    state.tasks.changeTarget();
    state.stressResult = null;
    if (state.lastResult) state.lastResult = null;
    if (state.lastSubmit) state.lastSubmit = null;
    if (state.aiState) state.aiState = null;
  } else if (state.lastResult && previous && target && previous.tests !== target.tests &&
             testsRevision(previous.tests) !== testsRevision(target.tests)) {
    state.lastResult = null;
  }
  // 侧栏防抖写入可能在编辑器切换后到达，只保留最近解析过的目标。
  if (target) {
    restoreLegacyDraft(state._failedTestSaves, target);
    const recent = state._recentTargets;
    recent.delete(target.key);
    recent.set(target.key, target);
    if (recent.size > 6) recent.delete(recent.keys().next().value);
  }
  state._target = target;
  if (changed) {
    state.stressPanel?.reset();
    state.training?.clearPreviews();
  }
}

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

module.exports = { initState, selectTarget, restoreLegacyDraft };
