'use strict';

const { descriptionFor, isCoach } = require('../core/idea-coach');

const path = require('node:path');
const config = require('../config');
const statement = require('../core/statement');
const ojCore = require('../core/oj');
const workspaceCore = require('../core/workspace');
const judge = require('../core/judge');
const { sourceGroupOf } = require('../core/problem-record');
const { selectionOf } = require('../application/output-diff');

function buildState(ctx) {
  const summary = ctx.store.getProgressSummary();
  const base = {
    stats: summary,
    aiConfigured: ctx.aiConfigured,
    companion: ctx.companionState(),
    busy: ctx._runBusy ? ctx._busyLabel || '运行中…' : '',
  };
  const t = ctx.currentTarget;
  if (!t) return { ...base, empty: true, ai: isCoach(ctx.aiState?.action) ? ctx.aiState : null };

  const isPlain = t.kind === 'plain';
  const plainMarkdown = isPlain
    ? t.statementMarkdown ||
      [
        '# 独立文件模式',
        '',
        `当前文件 \`${path.basename(t.filePath)}\` 没有关联题面，可以直接编写代码并在侧边栏「测试」视图中添加用例、运行测试与仅编译。`,
        '',
        '### 说明',
        '',
        `- 测试用例保存在全局目录的 \`standalone/${path.basename(t.testsPath)}\`，不会生成额外题目。`,
        '- 如果同目录存在同名 `.md` 文件，会作为题面显示在这里。',
        '- 想使用样例自动爬取、翻译、AI 题解、提交判题等功能时，请在「我的题目」中打开题目或使用「爬取题目」。',
      ].join('\n')
    : '';
  const markdown = isPlain ? plainMarkdown : t.kind === 'standalone' && t.statementMarkdown ? t.statementMarkdown : statement.problemToMarkdown(t.problem, { preview: true });
  const sourceUrl = t.problem.source_url || '';
  const ref = sourceUrl ? ojCore.parseProblemUrl(sourceUrl) : null;
  const oj = ref ? ref.oj : '';
  return {
    ...base,
    empty: false,
    needsStatement: !descriptionFor(t),
    key: t.key,
    kind: t.kind,
    problemId: t.problem.id > 0 ? t.problem.id : 0,
    title: t.problem.title,
    difficulty: isPlain ? '' : t.problem.difficulty,
    difficultyLabel: isPlain ? '独立文件' : statement.difficultyLabel(t.problem.difficulty),
    tags: isPlain ? [] : statement.tagsOf(t.problem),
    timeLimitMs: isPlain ? 0 : t.problem.time_limit,
    memoryLimitMB: isPlain ? 0 : t.problem.memory_limit,
    sourceUrl,
    oj,
    ojLabel: oj ? ojCore.ojLabel(oj) : '',
    autoSubmit: !!(oj && ojCore.supportsAutoSubmit(oj)),
    canCphSubmit: ojCore.supportsCphSubmit(oj) && ctx.canCphSubmit(),
    group: isPlain ? '' : sourceGroupOf(t.problem),
    statementMarkdown: markdown,
    statementZoom: ctx.statementZoom,
    testCount: t.tests.length,
    language: t.language,
    languageLabel: judge.languageLabel(t.language),
    fileName: path.basename(t.filePath),
    filePath: t.filePath,
    panelLayout: config.panelSettings().layout,
    solved: t.problem.id > 0 ? ctx.store.isSolved(t.problem.id) : false,
    ai: ctx.aiState,
    chat: ctx.conversations.view(t, ctx.lastResult),
  };
}

function pushState(ctx) {
  if (ctx._disposed) return;
  ctx.testsView.update(ctx.buildTestsViewState());
  if (ctx.kouhuPanel.exists) ctx.kouhuPanel.syncContext();
  if (!ctx.panel.exists) return;
  ctx.panel.post({ type: 'state', state: ctx.buildState() });
}

function toast(ctx, level, message) {
  ctx.panel.post({ type: 'toast', level, message });
  ctx.testsView.post({ type: 'toast', level, message });
}

/** 更新最近一次 OJ 提交状态并推送到侧边栏「测试」视图。 */
function setSubmitState(ctx, t, patch) {
  if (!t || t.key !== ctx.currentTarget?.key) return;
  const prev = ctx.lastSubmit && ctx.lastSubmit.key === t.key ? ctx.lastSubmit : {};
  ctx.lastSubmit = { ...prev, key: t.key, ...patch };
  ctx.testsView.update(ctx.buildTestsViewState());
}

/** 侧边栏「测试」视图状态：当前题目 + 测试 + 完整运行结果 + OJ 提交结果 + 提交入口信息。 */
function buildTestsViewState(ctx) {
  const t = ctx.currentTarget;
  if (!t) return { empty: true, key: '__empty__' };
  const result = ctx.lastResult && ctx.lastResult.key === t.key ? ctx.lastResult : null;
  const submission = ctx.lastSubmit && ctx.lastSubmit.key === t.key ? ctx.lastSubmit : null;
  const ref = t.problem.source_url ? ojCore.parseProblemUrl(String(t.problem.source_url)) : null;
  const oj = ref ? ref.oj : '';
  const busy = ctx._runBusy ? ctx._busyLabel || '运行中…' : ctx._submitBusy ? ctx._busyLabel || '提交中…' : '';
  return {
    empty: false,
    key: t.key,
    legacyKey: t.legacyKey,
    title: t.problem.title,
    testsFile: t.kind === 'work' ? 'tests.json' : '全局目录 standalone/',
    cphSource: t.cphSource,
    revision: workspaceCore.testsRevision(t.tests),
    languageLabel: judge.languageLabel(t.language),
    oj,
    ojLabel: oj ? ojCore.ojLabel(oj) : '',
    canSubmit: !!oj,
    autoSubmit: !!(oj && ojCore.supportsAutoSubmit(oj)),
    submitBusy: ctx._submitBusy,
    tests: t.tests,
    result: result
      ? {
          ...result,
          cases: (Array.isArray(result.cases) ? result.cases : []).map(item => ({ ...item, diff: selectionOf(item) })),
        }
      : null,
    submission: submission ? { ...submission } : null,
    busy,
  };
}

function ojLabelOf(ctx, url) {
  const ref = url ? ojCore.parseProblemUrl(String(url)) : null;
  return ref ? ojCore.ojLabel(ref.oj) : '';
}

module.exports = {
  buildState,
  pushState,
  toast,
  setSubmitState,
  buildTestsViewState,
  ojLabelOf,
};
