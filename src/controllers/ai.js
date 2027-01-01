'use strict';

const vscode = require('vscode');
const { kinds, limits, defaults, CandidateError, candidateOptions, candidateProblem } = require('../core/test-candidates');
const {
  generateCandidates, generateOne, candidateReview, validSelection, checkVersion, replaceCandidate, selectedTests, addSimilar,
} = require('../application/ai-tests');
const { TestVersionError } = require('../application/test-cases');
const aiCore = require('../core/ai');
const { samePath } = require('../core/library');
const { isAnalysis } = require('../core/code-analysis');
const { analyzeCode, analysisFailure } = require('../application/code-analysis');
const { isCoach, descriptionFor } = require('../core/idea-coach');
const { validCoachInput, coachProblem, evaluateIdea, compareSolutions } = require('../application/idea-coach');
const { LANGUAGE_BY_EXT } = require('../core/judge');
const { taskSignal } = require('../application/tasks');
const { generateAnswer, publishConversation } = require('../application/conversations');
const { limits: chatLimits } = require('../core/ai-conversation');
const { verificationAction, selectReference } = require('./verification');
const { searchOptions, searchDifference, candidateRun } = require('../application/counterexample-search');

const AI_TITLES = {
  hint: 'AI 提示',
  debug: 'AI 找错',
  complexity: 'AI 复杂度分析',
  review: 'AI 竞赛代码审查',
  evaluateIdea: '思路分级评估',
  compareSolutions: '双解法对比',
  ask: '问 AI',
  editorial: 'AI 题解',
  translate: 'AI 翻译题面',
  generateTests: 'AI 生成测试数据',
  kouhu: '口胡生成代码',
};

const HINT_LEVEL_LABELS = ['方向', '步骤', '伪代码'];

function pushAi(ctx, state) {
  ctx.aiState = state && { ...state, ts: Date.now() };
  ctx.panel.post({ type: 'ai', ai: ctx.aiState });
  ctx.updateStatusBar();
}

async function ensureAiReady(ctx) {
  const active = ctx.tasks.capture();
  const cfg = await ctx.getLLMConfig();
  if (!active()) return null;
  if (cfg.apiKey || cfg.provider === 'custom') return cfg;
  const pick = await vscode.window.showWarningMessage('尚未配置 AI API Key。', '设置 API Key', '打开设置面板');
  if (!active()) return null;
  if (pick === '设置 API Key') await vscode.commands.executeCommand('att.ai.setApiKey');
  else if (pick === '打开设置面板') await vscode.commands.executeCommand('att.settings.open');
  return null;
}

let nextPreview = 0;
function preview(ctx, status, options, details = {}) {
  ctx.pushAi({
    ...details,
    action: 'generateTests', title: options.hunt ? 'AI 找反例' : AI_TITLES.generateTests, status,
    requestId: ++nextPreview, options, kinds, limits,
  });
  return ctx.aiState;
}

function currentReview(state) {
  const { candidates, issues, review, selected, extra, remaining, revision, cphSource } = state;
  return { candidates, issues, review, selected, extra, remaining, revision, cphSource };
}

function checkDraft(ctx, target) {
  if (ctx._failedTestSaves.has(target.key)) throw new CandidateError('存在尚未保存的测试，请先在侧栏保存或解决冲突。');
}

async function importPreview(ctx, target, state) {
  const verified = state.selected.filter(i => state.candidates[i].verified).length;
  const restore = error => preview(ctx, 'done', state.options, { ...currentReview(state), error });
  try {
    checkDraft(ctx, target);
    selectedTests(target, state);
  } catch (error) {
    return restore(error instanceof CandidateError ? error.message : '无法核对候选。');
  }
  const live = ctx.tasks.capture();
  const pending = preview(ctx, 'confirm', state.options);
  const current = () => live() && ctx.aiState === pending && ctx.currentTarget?.key === target.key;
  try {
    const choice = await vscode.window.showQuickPick(['取消，保留预览', '确认追加'], {
      title: `向「${target.problem.title}」追加 ${state.selected.length} 组 AI 测试？`,
      placeHolder: `可靠参考已核验 ${verified} 组，未经验证 ${state.selected.length - verified} 组。保留已有测试。`,
    });
    if (!current()) return;
    if (choice !== '确认追加') return restore();
    checkDraft(ctx, ctx.currentTarget);
    const tests = selectedTests(ctx.currentTarget, state);
    const added = ctx.appendTests(ctx.currentTarget, tests, state.revision);
    if (current()) preview(ctx, 'imported', state.options, {
      added, verified, imported: state.selected.map(i => i + 1), skipped: state.candidates.length - added,
    });
  } catch (error) {
    if (current()) restore(error instanceof CandidateError || error instanceof TestVersionError ? error.message :
      '追加失败，已保留选择。请检查磁盘和题目来源，重新核对后重试。');
  }
}

function requestCandidates(ctx, target, options, previous, index, similar = false) {
  const replacing = !!previous;
  const review = replacing ? currentReview(previous) : null;
  const baseline = { ...target, tests: target.tests.map(test => ({ ...test })) };
  return ctx.tasks.run('ai', async () => {
    const live = ctx.tasks.capture();
    const request = preview(ctx, 'start', options, replacing ? { ...review, replacing: index, similar } : {});
    const active = () => live() && ctx.aiState === request && ctx.currentTarget?.key === target.key;
    try {
      if (replacing) checkVersion(target, previous);
      const config = await ctx.ensureAiReady();
      if (!active()) return;
      if (!config) throw new CandidateError('请配置 AI 服务后重试。');
      const services = { readSource: ctx.readSource, llm: ctx.llm, testCases: ctx.testCases, active };
      const result = replacing
        ? await generateOne(services, baseline, config, options, previous.candidates[index])
        : await generateCandidates(services, baseline, config, options);
      if (!active()) return;
      if (similar) {
        const next = addSimilar(ctx.currentTarget, previous, result.candidates[0]);
        return preview(ctx, 'done', options, { ...next, issues: result.issues,
          notice: '已保留原候选，新增 #' + next.candidates.length + '，请单独核验。' });
      }
      if (replacing) {
        const next = replaceCandidate(ctx.currentTarget, previous, index, result.candidates[0]);
        return preview(ctx, 'done', options, {
          ...next, issues: result.issues, notice: `已重生成 #${index + 1}，请核对输入、答案和选择。`,
        });
      }
      if (!result.candidates.length) return preview(ctx, 'error', options, { error: '没有可预览的候选。', issues: result.issues });
      preview(ctx, 'done', options, { ...candidateReview(baseline, result.candidates), issues: result.issues });
    } catch (error) {
      if (!active()) return;
      const reason = error instanceof CandidateError ? error.message : '请求未完成，请检查网络或 AI 配置后重试。';
      if (replacing) return preview(ctx, 'done', options, { ...review, error: `#${index + 1} ${similar ? '寻找同类' : '重生成'}失败，已保留原候选。${reason}` });
      preview(ctx, 'error', options, { error: reason });
    }
  });
}

async function searchAction(ctx, target, state, { op, index, cursor }) {
  if (!state.options.hunt || !Number.isInteger(index) || !state.candidates[index]) return;
  const item = state.candidates[index];
  const live = ctx.tasks.capture();
  const active = () => live() && ctx.aiState === state && ctx.currentTarget?.key === target.key;
  try {
    if (op === 'next' || op === 'copy') {
      const result = searchDifference(item.check, cursor, op === 'copy');
      if (!result) return;
      if (op === 'next') return ctx.panel.post({ type: 'candidateDiff', requestId: state.requestId, index, cursor, diff: result });
      await vscode.env.clipboard.writeText(result);
      if (active()) ctx.toast('ok', '已复制当前差异');
      return;
    }
    checkVersion(target, state);
    if (op === 'similar') return requestCandidates(ctx, target, state.options, state, index, true);
    if (vscode.workspace.isTrusted !== true) throw new CandidateError('仅可在受信任的工作区复测。');
    const setup = candidateRun(target, item);
    if (!setup.reference) setup.reference = await selectReference(target);
    if (!active() || !setup.reference) return;
    checkVersion(ctx.currentTarget, state);
    await ctx.runCandidateStress(setup);
  } catch (error) {
    if (active()) preview(ctx, 'done', state.options, { ...currentReview(state),
      error: error instanceof CandidateError ? error.message : '操作未完成，请检查本地环境或权限。' });
  }
}

async function runTestGeneration(ctx, target, payload, hunt = false) {
  const state = ctx.aiState;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  if (hunt || !Object.hasOwn(payload, 'op')) {
    if (['start', 'confirm', 'reviewCode'].includes(state?.status)) return ctx.toast('warn', '上一次 AI 请求还在处理，请稍候');
    ctx.panel.ensure(true);
    ctx.panel.post({ type: 'showTab', tab: 'ai' });
    if (state?.action === 'generateTests' && state.status !== 'imported' && state.candidates?.length) {
      if (!!state.options.hunt !== hunt) ctx.toast('warn', '请先处理或关闭当前候选预览。');
      return;
    }
    if (hunt) {
      const result = ctx._failedTestSaves.has(target.key) ? null : ctx.lastResult;
      preview(ctx, 'configure', searchOptions(target, result, payload.symptom, payload.index));
    } else if (payload.range) {
      const { scale, requirements } = payload.range;
      preview(ctx, 'configure', candidateOptions({ ...defaults, kind: 'boundary', scale, requirements }));
    } else if (state?.action !== 'generateTests' || state.status === 'imported' || state.options.hunt) preview(ctx, 'configure', defaults);
    return;
  }
  // 页面只能引用当前预览，不接受页面回传的输入输出、题目或文件路径。
  if (state?.action !== 'generateTests' || state.requestId !== payload.requestId) return;
  if (payload.op === 'dismiss') {
    if (state.status === 'start') ctx.tasks.cancel('ai');
    return ctx.pushAi(null);
  }
  if (state.status === 'start') {
    if (payload.op === 'cancel') {
      ctx.tasks.cancel('ai');
      if (state.checking) return;
      if (state.candidates) return preview(ctx, 'done', state.options, { ...currentReview(state), notice: '已取消生成，保留原候选。' });
      preview(ctx, 'configure', state.options, { notice: '已取消生成。' });
    }
    return;
  }
  const verify = () => verificationAction(ctx, target, state, payload,
    (status, details) => preview(ctx, status, state.options, { ...currentReview(state), ...details }));
  if (state.status === 'reviewCode' && ['back', 'execute'].includes(payload.op)) return verify();
  if (state.status === 'done') {
    if (['similar', 'stress', 'next', 'copy'].includes(payload.op)) return searchAction(ctx, target, state, payload);
    if (!['select', 'refresh', 'regenerate', 'import', 'edit', 'verify', 'trial', 'accept'].includes(payload.op)) return;
    if (payload.op === 'regenerate' && (!Number.isInteger(payload.index) || !state.candidates[payload.index])) return;
    if (Object.hasOwn(payload, 'selected')) {
      if (!validSelection(state, payload.selected)) return;
      state.selected = [...payload.selected].sort((a, b) => a - b);
    }
    if (payload.op === 'select') {
      if (validSelection(state, payload.extra, true)) state.extra = [...payload.extra];
      return;
    }
    if (['verify', 'trial', 'accept'].includes(payload.op)) return verify();
    if (payload.op === 'refresh') {
      try {
        checkDraft(ctx, target);
        ctx.refreshActiveFile();
        if (ctx.aiState !== state || ctx.currentTarget?.key !== target.key) return;
        preview(ctx, 'done', state.options, {
          ...candidateReview(ctx.currentTarget, state.candidates, state.selected, state.extra), issues: state.issues,
          notice: '已按当前测试重新核对，请检查选择后再追加。',
        });
      } catch (error) {
        if (ctx.aiState === state) preview(ctx, 'done', state.options, {
          ...currentReview(state), error: error instanceof CandidateError ? error.message : '读取失败，请检查题目和测试文件。',
        });
      }
      return;
    }
    if (payload.op === 'regenerate') return requestCandidates(ctx, target, state.options, state, payload.index);
    if (payload.op === 'import') return importPreview(ctx, target, state);
    if (payload.op === 'edit') preview(ctx, 'configure', state.options);
    return;
  }
  if (payload.op !== 'generate' || !['configure', 'error'].includes(state.status)) return;
  let options = state.options;
  try {
    if (!payload.options) throw new CandidateError('请填写生成参数。');
    const parsed = candidateOptions(payload.options);
    if (state.options.hunt && parsed.kind !== 'weakness') throw new CandidateError('找反例需要分析当前源码。');
    options = state.options.hunt ? { ...parsed, hunt: true, observation: state.options.observation } : parsed;
    candidateProblem(target);
  } catch (error) {
    return preview(ctx, 'error', options, { error: error instanceof CandidateError ? error.message : '生成参数无效。' });
  }
  return requestCandidates(ctx, target, options);
}

// 只有宿主持有源码和路径。页面只能通过本次报告编号和条目下标请求定位。
const snapshots = new WeakMap();

function markAnalysisStale(ctx, document) {
  const state = ctx.aiState;
  const snapshot = snapshots.get(state);
  if (!snapshot || (document && (document.uri.scheme !== 'file' ||
      !samePath(document.uri.fsPath, snapshot.filePath)))) return;
  ctx.pushAi({ ...state, stale: true });
}

async function locateAnalysis(ctx, state, index) {
  const snapshot = snapshots.get(state);
  if (!snapshot || !Number.isInteger(index) || index < 0) return;
  const line = state.report.items[index]?.line;
  if (!line) return;
  const live = ctx.tasks.capture();
  const current = () => live() && ctx.aiState === state && ctx.currentTarget?.filePath === snapshot.filePath;
  if (!current()) return;
  try {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(snapshot.filePath));
    if (!current()) return;
    if (doc.isClosed || !samePath(doc.uri.fsPath, snapshot.filePath) ||
        doc.getText() !== snapshot.code || line > doc.lineCount) return markAnalysisStale(ctx);
    const editor = await vscode.window.showTextDocument(doc, { viewColumn: ctx.sourceViewColumn(), preview: false });
    if (!current()) return;
    if (editor.document !== doc || doc.isClosed || doc.getText() !== snapshot.code) return markAnalysisStale(ctx);
    const { start, end } = doc.lineAt(line - 1).range;
    editor.selection = new vscode.Selection(start, end);
    editor.revealRange(editor.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  } catch {
    if (current()) markAnalysisStale(ctx);
  }
}

async function executeAnalysis(ctx, target, action) {
  const live = ctx.tasks.capture();
  const base = { action, title: AI_TITLES[action], requestId: ++nextPreview };
  ctx.panel.ensure(true);
  ctx.panel.post({ type: 'showTab', tab: 'ai' });
  ctx.pushAi({ ...base, status: 'start' });
  const request = ctx.aiState;
  const active = () => live() && ctx.aiState === request && ctx.currentTarget?.key === target.key;
  try {
    const config = await ctx.ensureAiReady();
    if (!active()) return;
    if (!config) return ctx.pushAi({ ...base, status: 'error', error: '请配置 AI 服务后重试。' });
    const result = await analyzeCode({ readSource: ctx.readSource, llm: ctx.llm, active }, target, config, action);
    if (!active()) return;
    const { report, filePath, code } = result;
    const stale = result.stale || filePath !== ctx.currentTarget.filePath;
    ctx.pushAi({ ...base, status: 'done', report, stale });
    if (!stale) snapshots.set(ctx.aiState, { filePath, code });
  } catch (error) {
    if (active()) ctx.pushAi({ ...base, status: 'error', error: analysisFailure(error) });
  }
}

async function selectSolution(side) {
  const [uri] = await vscode.window.showOpenDialog({
    title: '选择解法 ' + side + ' 的源文件', canSelectMany: false, canSelectFolders: false,
    filters: { '本地源文件': Object.keys(LANGUAGE_BY_EXT).map(ext => ext.slice(1)) },
  }) || [];
  if (uri?.scheme === 'file') return uri.fsPath;
}

async function confirmSolutions(labels, files) {
  const detail = ['A', 'B'].map(side => {
    const item = files.find(file => file.side === side);
    return side + ' · ' + labels[side] + (item ? '\n' + item.file : '');
  }).join('\n\n');
  const accept = '确认同题并发送';
  return await vscode.window.showWarningMessage('确认两份解法都针对当前题意？', {
    modal: true, detail: detail + '\n\n请排除敏感内容。将向 AI 发送题面与两份输入，源码含未保存修改。',
  }, accept) === accept;
}

async function executeCoach(ctx, target, action, payload) {
  const live = ctx.tasks.capture();
  const base = { action, title: AI_TITLES[action], requestId: ++nextPreview, level: payload.level };
  ctx.pushAi({ ...base, status: 'start' });
  const request = ctx.aiState;
  const active = () => live() && ctx.aiState === request && ctx.currentTarget?.key === target?.key;
  try {
    const problem = coachProblem(target, payload.statement);
    const config = await ctx.ensureAiReady();
    if (!active()) return;
    if (!config) return ctx.pushAi({ ...base, status: 'error', error: '请配置 AI 服务后重试。' });
    const services = { llm: ctx.llm, active };
    const result = action === 'evaluateIdea'
      ? await evaluateIdea(services, config, problem, payload.idea, payload.level)
      : await compareSolutions({
        ...services, readSource: ctx.readSource, select: selectSolution, confirm: confirmSolutions,
        resolve: file => ctx.resolveTarget(vscode.Uri.file(file)),
      }, config, problem, target, payload);
    if (!active()) return;
    if (descriptionFor(ctx.currentTarget) !== descriptionFor(target)) {
      return ctx.pushAi({ ...base, status: 'error', error: '题面已变化，请核对后重试。' });
    }
    ctx.pushAi({ ...base, status: result ? 'done' : 'cancelled', ...result });
  } catch (error) {
    if (active()) ctx.pushAi({ ...base, status: 'error', error: analysisFailure(error) });
  }
}

async function runConversation(ctx, target, payload) {
  const book = ctx.conversations;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  // 旧命令直接传入问题。Webview 入口另行强制要求操作和版本。
  if (!payload.op && Object.keys(payload).length === 1 && typeof payload.question === 'string') {
    payload = { op: 'send', revision: book.revision, question: payload.question, refs: [] };
  }
  if (payload.revision !== book.revision) return;
  const starting = payload.op === 'send' || payload.op === 'regenerate';
  if (starting && (book.pending || ['start', 'confirm', 'reviewCode'].includes(ctx.aiState?.status))) {
    return ctx.toast('warn', '上一次 AI 请求还在处理，请稍候');
  }
  if (payload.op === 'send' && typeof payload.question === 'string' && payload.question.length > chatLimits.question) {
    return ctx.toast('warn', `问题最多 ${chatLimits.question} 字符，请缩短后再发送。`);
  }
  const previous = book.pending;
  if (!book.change(payload, target, ctx.lastResult)) {
    if (payload.op === 'send') {
      ctx.toast('warn', '请输入问题并重新核对所选引用。');
      publishConversation(ctx);
    }
    return;
  }
  if (previous) {
    ctx.tasks.cancel('chat');
    ctx.updateStatusBar();
  }
  if (!starting) return publishConversation(ctx);
  const job = book.pending;
  return ctx.tasks.run('chat', async () => {
    ctx.panel.ensure(true);
    ctx.panel.post({ type: 'showTab', tab: 'ai' });
    ctx.updateStatusBar();
    publishConversation(ctx);
    await generateAnswer(ctx, target, job);
    if (taskSignal()?.aborted) return;
    ctx.updateStatusBar();
    publishConversation(ctx);
  });
}

async function runAi(ctx, action, payload = {}, currentDiff) {
  const t = ctx.currentTarget;
  if (isCoach(action)) {
    if (payload?.op === 'cancel' && Object.keys(payload).length === 2) {
      const state = ctx.aiState;
      if (state?.action === action && state.requestId === payload.requestId && state.status === 'start') {
        ctx.tasks.cancel('ai');
        ctx.pushAi({ ...state, status: 'cancelled' });
      }
      return;
    }
    if (!validCoachInput(action, payload)) return;
  } else if (!t) {
    vscode.window.showWarningMessage('请先打开一道题的源文件。');
    return;
  }
  if (action === 'ask') return runConversation(ctx, t, payload);
  if (ctx.conversations?.pending) return ctx.toast('warn', '请先停止正在生成的回答。');
  if (action === 'generateTests') return runTestGeneration(ctx, t, payload);
  if (action === 'findCounterexamples') return runTestGeneration(ctx, t, payload, true);
  if (isAnalysis(action)) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    const keys = Object.keys(payload);
    if (keys.length) {
      const state = ctx.aiState;
      if (state?.action !== action || payload.requestId !== state.requestId) return;
      if (payload.op === 'locate' && keys.length === 3) return locateAnalysis(ctx, state, payload.index);
      if (keys.length !== 2) return;
      if (payload.op === 'cancel' && state.status === 'start') {
        ctx.tasks.cancel('ai');
        return ctx.pushAi({ ...state, status: 'cancelled' });
      }
      if (payload.op !== 'retry' || !['error', 'done', 'cancelled'].includes(state.status)) return;
    }
  }
  if (t?.kind === 'plain' && ['hint', 'editorial', 'translate'].includes(action)) {
    vscode.window.showWarningMessage('当前是「独立文件」（没有关联题面）：AI 题解 / 提示 / 翻译 / 造测试需要题面。请在「我的题目」中打开题目，或先用「爬取题目」关联题面；「问 AI」「AI 找错」仍可直接使用当前代码。');
    return;
  }
  if (['start', 'confirm', 'reviewCode'].includes(ctx.aiState?.status)) {
    ctx.toast('warn', '上一次 AI 请求还在处理，请稍候');
    return;
  }
  if (isCoach(action)) return ctx.tasks.run('ai', () => executeCoach(ctx, t, action, payload));
  if (!currentDiff) return ctx.tasks.run('ai', () => executeAi(ctx, t, action, payload));
  return ctx.tasks.run('diffDebug', () => {
    const active = ctx.tasks.capture();
    return vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification, title: 'ATT · 正在分析测试差异', cancellable: true,
    }, async (_, token) => {
      const cancel = token?.onCancellationRequested(() => {
        if (active()) ctx.tasks.cancel('diffDebug');
      });
      try {
        if (active() && currentDiff() && !token?.isCancellationRequested) await executeAi(ctx, t, action, payload, currentDiff);
      } catch {
        if (active() && currentDiff()) ctx.toast('error', '无法启动 AI 找错，请检查 AI 配置与源文件。');
      } finally {
        cancel?.dispose();
      }
    });
  });
}

async function executeAi(ctx, t, action, payload, currentDiff) {
  if (isAnalysis(action)) return executeAnalysis(ctx, t, action);
  const live = ctx.tasks.capture();
  const active = () => live() && (!currentDiff || currentDiff());
  const cfg = await ctx.ensureAiReady();
  if (!cfg || !active() || ctx.currentTarget?.key !== t.key) return;

  const title = action === 'hint' ? `${AI_TITLES.hint}（${HINT_LEVEL_LABELS[Math.min(3, Math.max(1, Number(payload.level) || 1)) - 1]}）` : AI_TITLES[action] || 'AI';
  const code = await ctx.readSource(t.filePath);
  if (!active() || ctx.currentTarget?.key !== t.key || ctx.aiState?.status === 'start') return;
  const problem = { ...t.problem };
  // 普通找错保留题面样例。差异入口只带所选测试的有界片段。
  if (currentDiff) problem.tests = [];
  ctx.panel.ensure(true);
  ctx.panel.post({ type: 'showTab', tab: 'ai' });
  const origin = currentDiff ? { fromDiff: true } : {};
  ctx.pushAi({ ...origin, action, status: 'start', title, markdown: '', error: '', code: null });
  const request = ctx.aiState;
  const signal = currentDiff && taskSignal();
  const clear = () => { if (ctx.aiState === request) ctx.pushAi(null); };
  signal?.addEventListener('abort', clear, { once: true });

  try {
    let markdown = '';
    const codeOut = null;
    if (action === 'hint') {
      const level = Math.min(3, Math.max(1, Number(payload.level) || 1));
      markdown = await aiCore.chat(ctx.llm, cfg, aiCore.hintMessages(problem, code, level));
    } else if (action === 'debug') {
      markdown = await aiCore.chat(ctx.llm, cfg, aiCore.debugMessages(problem, code, payload.symptom || ''));
      if (currentDiff && active() && ctx.aiState === request && await ctx.readSource(t.filePath) !== code) {
        if (active() && ctx.aiState === request) {
          clear();
          ctx.toast('warn', '源码已变化，已忽略旧的分析结果，请重新运行测试。');
        }
        return;
      }
    } else if (action === 'editorial') {
      markdown = await aiCore.chat(ctx.llm, cfg, aiCore.editorialMessages(problem));
    } else if (action === 'translate') {
      markdown = await ctx.translateCurrent(cfg);
    } else {
      throw new Error('未知的 AI 操作：' + action);
    }
    if (ctx.aiState !== request || !active() || ctx.currentTarget?.key !== t.key) return;
    ctx.pushAi({ ...origin, action, status: 'done', title, markdown, error: '', code: codeOut });
  } catch (error) {
    const message = currentDiff ? '请求未完成，请检查 AI 配置或稍后重试。' : error && error.message ? error.message : String(error);
    if (ctx.aiState !== request || !active() || ctx.currentTarget?.key !== t.key) return;
    ctx.pushAi({ ...origin, action, status: 'error', title, markdown: '', error: message, code: null });
    vscode.window.showErrorMessage(`${title} 失败：${message}`);
  } finally {
    signal?.removeEventListener('abort', clear);
    if (currentDiff && !active()) clear();
  }
}

async function translateCurrent(ctx, cfg) {
  const active = ctx.tasks.capture();
  const t = ctx.currentTarget;
  let result;
  if (cfg.apiKey || cfg.provider === 'custom') {
    result = await ctx.translator.translateProblemWithLLM(cfg, t.problem, 'zh-CN');
  } else {
    result = await ctx.translator.translateProblemFree(t.problem, 'zh-CN');
  }
  if (!active() || ctx.currentTarget?.key !== t.key) return '';
  const translation = (result && result.translation) || {};
  const persisted = t.kind === 'work' && t.problem.id > 0;
  const merged = ctx.mergeTranslation(t.problem, translation, persisted);
  if (!merged) return '题目已移除或来源已变化，未保存旧译文。';
  if (persisted) {
    ctx.refreshWorkdirCaches(t.workDir, merged);
    ctx.currentTarget.problem = { ...merged, tests: ctx.currentTarget.tests };
    ctx.refreshTree();
  } else {
    ctx.currentTarget.problem = merged;
  }
  ctx.updateStatusBar();
  ctx.panel.post({ type: 'state', state: ctx.buildState() });
  const lines = [
    `题面已翻译${persisted ? '并保存' : '（仅本次会话生效）'} · 模型：\`${(result && result.model) || cfg.model}\``,
    '',
    `## ${merged.title}`,
    '',
    merged.description || '',
  ];
  if (merged.input_format) lines.push('', '### 输入格式', '', merged.input_format);
  if (merged.output_format) lines.push('', '### 输出格式', '', merged.output_format);
  if (merged.constraints) lines.push('', '### 数据范围与提示', '', merged.constraints);
  return lines.join('\n');
}

module.exports = {
  AI_TITLES,
  HINT_LEVEL_LABELS,
  pushAi,
  markAnalysisStale,
  ensureAiReady,
  runAi,
  translateCurrent,
};
