'use strict';

const vscode = require('vscode');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const config = require('../config');
const { LANGUAGE_BY_EXT, detectLanguage } = require('../core/judge');
const { CandidateError, limits } = require('../core/test-candidates');
const { defaults, stressConfig, roundParameters } = require('../core/stress');
const { preparePrograms, checkPrograms, independent } = require('../application/verification');
const { StressSession } = require('../application/stress');
const { shrinkSetup, shrinkFailure } = require('../application/shrink');
const examples = require('../application/counterexamples');
const stressAi = require('../application/ai-stress');
const aiCore = require('../core/ai');
const { debugRecord } = require('../application/counterexample-debug');
const { samePath } = require('../core/library');
const { TestVersionError } = require('../application/test-cases');
const { labels, chooseSource, checkChoice, createTemplate, templateFor, progressFor } = require('../application/stress-setup');
const { taskSignal } = require('../application/tasks');

const confirmRun = '已审阅并认可独立参考解，运行';
const info = message => { void vscode.window.showInformationMessage(message); };

function parseNumbers(text) {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 4 || parts.some(n => !/^\d+$/.test(n))) throw new RangeError('请输入四个非负整数，以空格分隔。');
  const [rounds, seed, size, timeoutMs] = parts.map(Number);
  return stressConfig({ rounds, seed, size, timeoutMs });
}

async function pickFile(title) {
  const [uri] = await vscode.window.showOpenDialog({
    title, canSelectMany: false, canSelectFolders: false,
    filters: { '本地源文件': Object.keys(LANGUAGE_BY_EXT).map(ext => ext.slice(1)) },
  }) || [];
  if (uri?.scheme === 'file') return uri.fsPath;
}

async function selectFile(files, role, method, current, live) {
  let file;
  if (method === 'current') {
    file = current;
    if (!file) throw new CandidateError('请先打开本地源文件。');
  } else if (method === 'pick') {
    file = await pickFile('选择' + labels[role]);
  } else {
    const directory = current ? path.dirname(current) : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const uri = await vscode.window.showSaveDialog({
      title: '新建' + labels[role] + ' · 按扩展名生成模板，不覆盖已有文件',
      defaultUri: directory ? vscode.Uri.file(path.join(directory, role + '.py')) : undefined,
      filters: { Python: ['py'], 'C++': ['cpp', 'cc', 'cxx'], C: ['c'], Java: ['java'] },
    });
    if (!uri || !live()) return;
    if (uri.scheme !== 'file') throw new CandidateError('请保存到本地文件。');
    file = uri.fsPath;
    checkChoice(files, role, file);
    const source = templateFor(role, detectLanguage(file));
    const create = '新建并选用';
    const answer = await vscode.window.showInformationMessage('确认新建' + labels[role] + '？',
      { modal: true, detail: file + '\n\n' + source }, create);
    if (!live() || answer !== create) return;
    createTemplate(file, source);
  }
  if (file && live()) return chooseSource(files, role, file);
}

async function configure(live, replay, previous) {
  if (replay && previous?.setup.generator) return previous.setup;
  const generator = await pickFile('选择对拍生成器');
  if (!generator || !live()) return;
  const reference = await pickFile('选择独立参考解或暴力解');
  if (!reference || !live()) return;
  const text = await vscode.window.showInputBox({
    title: '自动对拍 · 轮数 主种子 规模 单次限时（毫秒）',
    prompt: '用空格分隔。整项限时 60 秒，含编译和暂停。重放只执行指定的一轮。',
    value: [defaults.rounds, defaults.seed, defaults.size, defaults.timeoutMs].join(' '),
    validateInput(value) {
      try { parseNumbers(value); } catch (error) { return error.message; }
    },
  });
  if (!text || !live()) return;
  const choices = ['cph', 'strict'].flatMap(mode => (replay ? [true] : [true, false]).map(stopOnFailure => ({
    label: mode + (replay ? '' : stopOnFailure ? ' · 遇错即停' : ' · 出错后继续'),
    description: mode === 'cph' ? '忽略行尾空格、Tab 和首尾空行' : '保留空白',
    mode, stopOnFailure,
  })));
  const choice = await vscode.window.showQuickPick(choices, { title: '自动对拍 · 比较与停止方式' });
  if (!choice || !live()) return;
  return { generator, reference, config: stressConfig({ ...parseNumbers(text), ...choice }) };
}

async function pickRound(settings, previous) {
  const text = await vscode.window.showInputBox({
    title: '重放指定轮次 · 主种子 ' + settings.seed + ' · 规模 ' + (settings.sizes || [settings.size]).join('、'),
    value: String(previous?.result.firstFailure?.params.round ?? 1),
    validateInput(value) {
      if (!/^\d+$/.test(value)) return '请输入正整数。';
      try { roundParameters(settings, Number(value)); } catch (error) { return error.message; }
    },
  });
  if (text) return roundParameters(settings, Number(text)).round;
}

function preview(programs, settings, round, notice, shrink) {
  const parts = [shrink ? '自动缩减' : round ? '重放第 ' + round + ' 轮' : '自动对拍', notice, JSON.stringify(settings)];
  if (shrink) parts.push(JSON.stringify(shrink));
  for (const role of ['generator', 'reference', 'actual']) {
    if (!programs[role]) continue;
    const { file, sourceCode, version, draft, language } = programs[role];
    const label = shrink && role === 'generator' ? '自定义缩减器与校验器' : labels[role];
    parts.push('\n===== ' + label + ' · ' + (draft ? 'AI 草稿 · ' + language : file) + ' =====', 'SHA-256 ' + version, '', sourceCode);
  }
  return parts.join('\n');
}

function report(record) {
  const { generator, actual, reference, input, ...detail } = record;
  const lines = [JSON.stringify(detail, null, 2)];
  for (const [role, row] of Object.entries({ generator, reference, actual })) {
    const { stdout, stderr, ...status } = row;
    lines.push('\n===== ' + labels[role] + ' =====', JSON.stringify(status, null, 2),
      role === 'generator' ? '原始输入' : '标准输出', (role === 'generator' ? input : stdout) ?? '（未运行）',
      '标准错误', stderr ?? '（未运行）');
  }
  return lines.join('\n');
}

function runWithProgress(session, options, round, live) {
  return vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification, title: 'ATT 自动对拍', cancellable: true,
  }, async (progress, token) => {
    const cancel = token.onCancellationRequested(() => session.stop());
    let percent = 0;
    const update = options.onEvent;
    options.onEvent = event => {
      if (!live()) return;
      update(event);
      if (event.type === 'round') return;
      const next = event.completed * 100 / event.total;
      const action = { start: '准备程序', replay: '准备重放', pausing: '将在下一轮前暂停',
        paused: '已暂停，使用「继续自动对拍」恢复', running: '继续', stopping: '终止中' }[event.type];
      const message = (action || '第 ' + event.round + ' 轮') + ' · 已完成 ' + event.completed +
        '/' + event.total + ' · 失败 ' + event.failed;
      progress.report({ message, increment: next - percent });
      percent = next;
    };
    try {
      if (!live() || token.isCancellationRequested || !vscode.workspace.isTrusted) return;
      return await (round ? session.replay(options, round) : session.start(options));
    } finally { cancel.dispose(); }
  });
}

function summary(result, original) {
  const { firstFailure: failure, terminal, lastRound } = result;
  const prefix = result.replay ? '重放第 ' + result.startRound + ' 轮' : '自动对拍';
  let text = prefix + '完成 ' + result.completed + '/' + result.total + '，通过 ' + result.passed + '，失败 ' + result.failed;
  if (result.state === 'cancelled') text += '，已终止';
  if (failure) text += '。首次失败在第 ' + failure.params.round + ' 轮，' +
    (labels[failure.role] || '') + labels[failure.stage] + ' ' + failure.verdict;
  if (terminal && terminal.stage !== 'compile') text += '。' + labels[terminal.stage] + ' ' + terminal.verdict;
  if (result.replay && lastRound && original?.params.round === lastRound.params.round && original.input != null) {
    text += original.input === lastRound.input ? '。与首次失败输入一致' : '。本次输入与首次失败不同，原文已保留';
  }
  return text;
}

// 虚拟文档只读。只保存运行结果和角色版本，不存源码。
function registerStress(reg, ctx) {
  const session = new StressSession();
  const documents = new Map();
  let provider;
  let pending;
  let unsaved;
  let aiDraft;
  let aiError = '';
  let revision = 0;
  let generating;
  const current = () => ctx.currentTarget?.filePath || ctx.stressSource;
  const targetFor = file => ctx.resolveTarget(vscode.Uri.file(file));
  // 配置变化后，激活时绑定的题库只在重载窗口时才会切换。
  const validRoot = () => !ctx.stressLibraryChanged;

  function aiState() {
    if (!aiDraft) return generating ? { status: 'generating' } : aiError ? { status: 'error', error: aiError } : null;
    return {
      status: generating ? 'generating' : 'review', error: aiError, targetKey: aiDraft.targetKey,
      revision: aiDraft.revision, role: aiDraft.role, language: aiDraft.language,
      requirements: aiDraft.requirements, selected: [...aiDraft.selected],
      programs: Object.fromEntries(Object.entries(aiDraft.programs).map(([role, program]) => [role, {
        language: program.language, code: program.sourceCode, version: program.version,
      }])),
    };
  }

  function checkTarget() {
    if (!validRoot()) throw new CandidateError('题库已切换，请重载窗口。');
    if (!vscode.workspace.isTrusted || !ctx.currentTarget) throw new CandidateError('请在受信任的工作区打开当前题目源文件。');
    return ctx.currentTarget;
  }

  async function generateAiPrograms(options) {
    const target = checkTarget();
    const { role, language, requirements, config } = options;
    if (generating || pending || options.revision !== aiDraft?.revision) return;
    if (!['reference', 'generator', 'both'].includes(role) || !aiCore.AI_PROGRAM_LANGUAGES.includes(language) ||
        typeof requirements !== 'string' || requirements.length > 2000 ||
        (options.op === 'regenerate' && !aiDraft?.programs[role])) {
      throw new CandidateError('请检查程序角色、语言和补充要求（最多 2000 字符）。');
    }
    const roles = role === 'both' ? ['reference', 'generator'] : [role];
    const request = generating = {};
    aiError = '';
    ctx.stressPanel.setAi();
    try {
      await ctx.tasks.run('stressAi', async () => {
        const currentTask = ctx.tasks.capture();
        const active = () => request === generating && currentTask() && validRoot() &&
          vscode.workspace.isTrusted && ctx.currentTarget?.key === target.key;
        const cfg = await ctx.ensureAiReady();
        if (!active()) return;
        if (!cfg) throw new CandidateError('尚未配置 AI 服务，未执行任何程序。');
        const generated = await stressAi.generateStressPrograms({
          llm: ctx.llm, readSource: ctx.readSource, active,
        }, target, { ...config, language, roles, requirements, llmConfig: cfg });
        if (!generated || !active()) return;
        const programs = { ...aiDraft?.programs, ...generated };
        const selected = [...new Set([...(aiDraft?.selected || []), ...roles])];
        aiDraft = { targetKey: target.key, revision: ++revision, role, language, requirements, programs, selected };
      });
    } catch (error) {
      if (request === generating) aiError = error instanceof CandidateError ? error.message :
        'AI 生成失败或超时，原程序已保留。请检查模型服务后重试。';
    } finally {
      if (request === generating) {
        generating = undefined;
        ctx.stressPanel.setAi();
      }
    }
  }

  function changeAiProgram({ op, role, enabled, code, revision: expected }) {
    if (generating || !aiDraft || aiDraft.revision !== expected || aiDraft.targetKey !== checkTarget().key ||
        !['reference', 'generator'].includes(role) || !aiDraft.programs[role]) return;
    if (op === 'edit') {
      const language = aiDraft.programs[role].language;
      aiDraft.programs[role] = stressAi.programSnapshot(role, { language, code: aiCore.normalizeProgramCode(code, role) });
    } else if (op === 'use' && typeof enabled === 'boolean') {
      aiDraft.selected = aiDraft.selected.filter(item => item !== role);
      if (enabled) aiDraft.selected.push(role);
    } else return;
    aiDraft.revision = ++revision;
    aiError = '';
    ctx.stressPanel.setAi();
  }

  function resetAi() {
    generating = undefined;
    ctx.tasks.cancel('stressAi');
    ctx.tasks.cancel('stressAnalysis');
    aiDraft = null;
    aiError = '';
  }

  function cancelAi() {
    if (!generating) return;
    generating = undefined;
    ctx.tasks.cancel('stressAi');
    aiError = '已取消生成，未执行任何程序。';
    ctx.stressPanel.setAi();
  }

  function targetedTests(config, requirements) {
    checkTarget();
    if (typeof requirements !== 'string' || requirements.length > limits.requirements) {
      throw new CandidateError('定向造例的补充要求最多 ' + limits.requirements + ' 字符。');
    }
    return ctx.runAi('generateTests', { range: { scale: Math.min(config.size, limits.scale), requirements } });
  }

  async function analyzeCounterexample(record, active) {
    if (!record || !active()) return;
    if (record.id === unsaved?.id) throw new CandidateError('请先保存反例，再请求 AI 分析。');
    const target = checkTarget();
    if (!target || examples.scopeFor(target, current()) !== record.scope) throw new CandidateError('题目已变化，请重新选择这条反例。');
    const currentTask = ctx.tasks.capture();
    const live = () => active() && currentTask() && validRoot() && ctx.currentTarget?.key === target.key;
    const cfg = await ctx.ensureAiReady();
    if (!live()) return;
    if (!cfg) throw new CandidateError('尚未配置 AI 服务，原反例已保留。');
    return vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification, title: 'ATT · AI 正在分析失败记录', cancellable: true,
    }, async (_, token) => {
      if (!live()) return;
      const cancel = token.onCancellationRequested(() => { if (live()) ctx.tasks.cancel('stressAnalysis'); });
      try {
        const analysis = await ctx.tasks.run('stressAnalysis', () => stressAi.analyzeCounterexample({
          llm: ctx.llm, readSource: ctx.readSource, active: () => live() && !token.isCancellationRequested,
        }, target, record, cfg, aiDraft?.programs));
        if (live() && token.isCancellationRequested) throw new CandidateError('已取消分析，原反例保留。');
        if (analysis && live()) return analysis;
      } catch (error) {
        if (live()) throw error instanceof CandidateError ? error : new CandidateError('AI 分析失败，已保留原反例。');
      } finally { cancel.dispose(); }
    });
  }

  function history(file) {
    if (!validRoot()) throw new CandidateError('题库已切换，请重载窗口。');
    if (!file) return { records: [] };
    const scope = examples.scopeFor(targetFor(file), file);
    let result;
    try { result = examples.history(ctx.storageRoot, scope); }
    catch { result = { records: [], warning: '读取反例失败，请检查题库目录和权限。' }; }
    if (unsaved?.scope === scope && !result.records.some(item => item.id === unsaved.id)) {
      result.records.unshift(unsaved);
      result.unsaved = unsaved.id;
    }
    return result;
  }

  function persist(record) {
    try {
      const { cleanupFailed } = examples.saveRecord(ctx.storageRoot, record);
      if (unsaved?.id === record.id) unsaved = null;
      if (cleanupFailed) return '反例已保存，部分旧记录未能清理。';
    } catch {
      unsaved = record;
      return '反例写入失败，仅在本窗口临时保留。请检查磁盘与权限并重试保存。';
    }
    return '';
  }

  async function append(record, active) {
    const live = ctx.tasks.capture();
    ctx.refreshActiveFile();
    if (!active() || !live() || !validRoot()) return;
    const target = ctx.currentTarget;
    const state = examples.reviewTest(record, target, ctx._failedTestSaves);
    const choice = await vscode.window.showQuickPick(['取消', '确认追加'], {
      title: '向「' + target.problem.title + '」加入第 ' + record.params.round + ' 轮反例？',
      placeHolder: '确认采用参考解 ' + record.programs.reference.name + ' 的原始输出。保留已有测试。' +
        (target.cphSource === 'linked' ? '将另存为 ATT 用例。' : ''),
    });
    if (!live() || !active() || !validRoot() || ctx.currentTarget?.key !== target.key || choice !== '确认追加') return '已取消，测试未改动。';
    examples.reviewTest(record, ctx.currentTarget, ctx._failedTestSaves);
    const tests = examples.selectedTests(ctx.currentTarget, state);
    try {
      ctx.appendTests(ctx.currentTarget, tests, state.revision);
      return '已加入测试侧栏 #' + ctx.currentTarget.tests.length;
    } catch (error) {
      throw new CandidateError(error instanceof TestVersionError ? error.message : '加入测试失败，请检查题目来源、磁盘和权限。');
    }
  }

  async function show(title, content, live, beside = false) {
    if (!provider) {
      provider = vscode.workspace.registerTextDocumentContentProvider('att-stress', {
        provideTextDocumentContent: uri => documents.get(uri.path),
      });
      ctx.subscribe(provider);
    }
    const uri = vscode.Uri.from({ scheme: 'att-stress', path: '/' + randomUUID() + '/' + title + '.txt' });
    documents.set(uri.path, content);
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      if (!live()) return;
      await vscode.window.showTextDocument(doc, { preview: false, viewColumn: beside ? vscode.ViewColumn.Beside : undefined });
      return doc;
    } finally { documents.delete(uri.path); }
  }

  async function launch(replay, selection) {
    const signal = taskSignal();
    const live = ctx.tasks.capture();
    const fromPanel = !!selection;
    const job = pending = { fromPanel };
    let close;
    let final = { message: '已取消，未运行。' };
    let first;
    const update = (phase, data) => ctx.stressPanel.update({ phase, fromPanel, ...data });
    const abort = () => {
      if (pending !== job) return;
      if (job.reducing) {
        job.reducing.abort();
        return update('stopping');
      }
      if (session.state !== 'idle') return update('stopping');
      // 原生对话框可能很晚才关闭。解除配置锁，迟到的确认仍须通过 live()。
      pending = null;
      update('idle', { message: '已取消，未运行。' });
    };
    signal.addEventListener('abort', abort, { once: true });
    update('review');
    try {
      if (vscode.workspace.isTrusted !== true) throw new CandidateError('仅可在受信任的工作区运行对拍。');
      if (!validRoot()) throw new CandidateError('题库已切换，请重载窗口。');
      ctx.refreshActiveFile();
      if (!live()) return;
      const target = ctx.currentTarget;
      const previous = ctx.stressResult;
      if (!target && !selection && !(replay && previous)) throw new CandidateError('请先打开待测源文件。');
      const options = selection || await configure(live, replay, previous);
      if (!options || !live()) return;
      const { generator, reference, drafts = {}, config: settings } = options;
      const actual = options.actual || target.filePath;
      const setup = { actual, generator, reference, config: settings };
      const round = selection ? selection.round : replay ? await pickRound(settings, previous) : undefined;
      if (!live() || (replay && !round)) return;
      const owner = targetFor(actual);
      const scope = examples.scopeFor(owner, actual);
      const original = previous?.record;
      const candidate = typeof options.candidateInput === 'string';
      const parent = options.parent || (replay && !candidate && original?.inputOrigin !== 'ai' && original?.scope === scope ? original : undefined);
      if (parent && parent.scope !== scope) throw new CandidateError('题目来源已变化，请刷新历史。');
      const { shrink } = options;
      const custom = shrink?.format === 'custom';
      const third = custom ? await pickFile('选择自己认可的本地缩减器与校验器') : options.direct ? undefined : generator;
      if (!live() || (custom && !third)) return;
      const fileReference = !drafts.reference ? reference : undefined;
      const fileGenerator = !drafts.generator ? third : undefined;
      const basePrograms = await preparePrograms(ctx.readSource, actual, fileReference, fileGenerator);
      const aiRoles = Object.keys(drafts);
      const reviewedRevision = aiDraft?.revision;
      const checkDrafts = () => {
        if (!aiRoles.length) return;
        if (generating || !aiDraft || aiDraft.revision !== reviewedRevision || aiDraft.targetKey !== target?.key ||
            ctx.currentTarget?.key !== target.key || !samePath(actual, target.filePath) ||
            aiRoles.some(role => !aiDraft.selected.includes(role) || drafts[role] !== aiDraft.programs[role])) {
          throw new CandidateError('请确认待测程序是当前题源文件，且 AI 草稿版本和角色未变化。');
        }
      };
      checkDrafts();
      const programs = { ...basePrograms, ...drafts };
      if (!programs.reference || ((!options.direct || custom) && !programs.generator)) {
        throw new CandidateError('请为所需程序选择文件或已确认的 AI 草稿。');
      }
      independent(programs.actual, programs.reference, programs.generator);
      if (!live()) return;
      const changes = examples.changedPrograms(parent, shrink ? { actual: programs.actual, reference: programs.reference } : programs);
      if (shrink && changes.length) throw new CandidateError('两解版本已变化，请先重跑原始输入，选择新的 WA 再缩减。');
      const notice = (aiRoles.length ? '当前题「' + (target.problem.title || target.filePath) + '」。含 AI 生成的' + aiRoles.map(role => labels[role]).join('、') + '，仅在本次试跑使用，不自动视为可信答案。' : '') +
        (custom ? '缩减依赖所选程序的校验，请确认它完整检查题目约束。' : '') +
        (candidate ? '复测 AI 候选，跳过生成器。请核对输入合法性，仅在认可独立参考解正确时确认运行。' :
          shrink ? '将重复验证 WA，跳过生成器。' : options.direct ? '使用保存的原始输入，跳过生成器。' : '') +
        (changes.length ? changes.join('、') + '版本已变化。' : '');
      const reviewed = preview(programs, settings, round, notice, shrink);
      const doc = await show('对拍源码审阅', candidate ? reviewed + '\n\n===== AI 候选输入 =====\n' + options.candidateInput : reviewed, live, fromPanel);
      if (!live() || !doc || doc.isClosed) return;
      close = vscode.window.tabGroups.onDidChangeTabs(({ closed }) => {
        if (live() && closed.some(tab => tab.input?.uri?.toString() === doc.uri.toString())) ctx.tasks.cancel('stress');
      });
      const choice = candidate ? await vscode.window.showQuickPick(['取消', confirmRun], {
        title: '用刚才审阅的两份源码复测 AI 输入？',
        placeHolder: '请先核对输入合法性和参考解。程序能访问本机文件和网络，失败记录会保存在本题历史。',
      }) : await vscode.window.showWarningMessage(
        notice + '请完整审阅' + (programs.generator ? '三' : '两') + '份源码。程序能访问本机文件和网络，确认只会运行当前题目和当前版本。关闭预览可取消。',
        confirmRun, '取消');
      if (!live() || choice !== confirmRun) return;
      await checkPrograms(ctx.readSource, actual, basePrograms);
      if (!live()) return;
      ctx.refreshActiveFile();
      if (!live() || doc.isClosed || !vscode.workspace.isTrusted || !validRoot()) return;
      checkDrafts();
      if (scope !== examples.scopeFor(targetFor(actual), actual)) throw new CandidateError('题目来源已变化，请重新审阅。');
      if (fromPanel) ctx.stressPanel.reveal();
      const problem = owner ?
        { key: owner.key, id: owner.problem.id, memory_limit: owner.problem.memory_limit } :
        { key: 'file:' + actual, id: 0 };
      if (shrink) {
        job.reducing = new AbortController();
        const { record: reduced, progress } = await shrinkFailure({
          trusted: true, parent, programs, problem, settings: config.compilerSettings(), options: shrink,
          signal: job.reducing.signal,
          onProgress(reduction) {
            if (live() && validRoot() && !job.reducing.signal.aborted) update('shrinking', { reduction });
          },
        });
        if (!live() || !validRoot() || !vscode.workspace.isTrusted || doc.isClosed) return;
        if (scope !== examples.scopeFor(targetFor(actual), actual)) throw new CandidateError('题目来源已变化，未写入。');
        final = { actual, selectId: reduced?.id || parent.id, reduction: progress,
          message: progress.summary, error: reduced ? persist(reduced) : '' };
        return;
      }
      let record, warning = '';
      const capture = result => {
        if (!live() || !validRoot() || record) return;
        try {
          record = examples.makeRecord(scope, result, programs, {
            inputOrigin: candidate ? 'ai' : undefined,
            parent, changes, kind: options.direct ? 'input' : replay ? 'seed' : 'first',
          });
          warning = persist(record);
        } catch { warning = '反例保存失败，请从首次失败报告复制原文。'; }
        if (warning) void vscode.window.showWarningMessage(warning);
      };
      const request = {
        programs, config: settings, trusted: true, signal, settings: config.compilerSettings(), problem,
        onEvent(event) {
          if (!live()) return;
          if (event.type === 'firstFailure') capture(event.firstFailure);
          if (event.type === 'finish' && parent && !record && event.lastRound) capture(event);
          const stats = progressFor(event);
          first ??= stats.first;
          stats.first = first;
          stats.replay = replay;
          stats.seed = settings.seed;
          if (event.type === 'finish') final = { stats };
          else update(event.state, { stats });
        },
      };
      const result = options.direct ? await session.reproduce(request, round, options.candidateInput ?? parent.input) :
        fromPanel ? await (round ? session.replay(request, round) : session.start(request)) :
        await runWithProgress(session, request, round, live);
      if (!result || !live()) return;
      const current = replay && previous?.result.firstFailure && original?.scope === scope ? previous : { setup, result, record };
      ctx.stressResult = current;
      const text = notice + summary(result, parent);
      final.message = text;
      final.actual = actual;
      final.error = warning;
      final.hasFailure = !!current.result.firstFailure;
      if (fromPanel) return;
      const detail = result.firstFailure || (replay && result.lastRound &&
        { problem: result.problem, config: result.config, ...result.lastRound });
      if (!detail) return info(text);
      const button = replay ? '查看重放结果' : '查看首次失败';
      void vscode.window.showInformationMessage(text, button).then(choice => {
        if (choice === button && live() && ctx.stressResult === current) return show(button, report(detail), live);
      });
    } catch (error) {
      if (!live()) return;
      const message = error instanceof CandidateError ? error.message :
        '自动对拍未能启动，请检查所需源文件是否存在、可读且不超过 2 MiB，以及本地运行环境。';
      final = { error: message };
      if (!fromPanel) void vscode.window.showErrorMessage(message);
    } finally {
      close?.dispose();
      signal.removeEventListener('abort', abort);
      if (pending === job) {
        pending = null;
        update('idle', live() ? final : {});
      }
    }
  }

  async function debugSelected(record) {
    const signal = taskSignal();
    const valid = ctx.tasks.capture();
    const job = pending = { fromPanel: true };
    const live = () => pending === job && valid() && validRoot();
    const progress = message => {
      if (live()) ctx.stressPanel.update({ phase: 'debugging', fromPanel: true, message });
    };
    const finish = data => {
      if (pending !== job) return;
      pending = null;
      ctx.stressPanel.update({ phase: 'idle', ...data });
    };
    let close;
    const cancel = () => {
      close?.dispose();
      finish({ message: '已取消调试，可复制输入或原始输入重跑。' });
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      progress('正在核对待测源码和反例…');
      ctx.refreshActiveFile();
      const message = await debugRecord(record, {
        debug: vscode.debug, signal, live, owner: targetFor, current, progress, readSource: ctx.readSource,
        trusted: () => vscode.workspace.isTrusted === true,
        dirty: file => vscode.workspace.textDocuments.some(doc =>
          doc.isDirty && doc.uri.scheme === 'file' && samePath(doc.uri.fsPath, file)),
        adapter: id => vscode.extensions.getExtension(id),
        settings: config.compilerSettings,
        async review(actual) {
          const title = (record.kind === 'shrink' ? '缩减版' : '已保存输入') + ' · 第 ' + record.params.round + ' 轮';
          const text = [title, '记录 ' + record.id, '待测程序 ' + actual.file, 'SHA-256 ' + actual.version,
            '', actual.sourceCode].join('\n');
          const doc = await show('反例调试审阅', text, live, true);
          if (!live() || !doc || doc.isClosed) return false;
          close = vscode.window.tabGroups.onDidChangeTabs(({ closed }) => {
            if (live() && closed.some(tab => tab.input?.uri?.toString() === doc.uri.toString())) ctx.tasks.cancel('stress');
          });
          progress('请在只读预览中审阅完整待测源码。');
          const yes = '已审阅并调试此版本';
          const choice = await vscode.window.showWarningMessage(
            title + '。请完整审阅待测源码（含 AI 生成部分）。调试可访问本机文件和网络，本次确认仅适用于此版本。关闭预览可取消。',
            yes, '取消');
          close.dispose();
          close = null;
          return live() && !doc.isClosed && choice === yes;
        },
      });
      if (live()) finish({ message });
    } catch (error) {
      const reason = error instanceof CandidateError ? error.message : '调试失败，请检查本地工具链和临时目录权限。';
      if (live()) finish({ error: reason + ' 可复制输入或原始输入重跑。' });
    } finally {
      close?.dispose();
      signal.removeEventListener('abort', cancel);
      if (pending === job) finish({});
    }
  }

  function start(replay, selection) {
    if (pending || session.state !== 'idle') return info('已有对拍任务，请先结束当前任务。');
    return ctx.tasks.run('stress', () => launch(replay, selection));
  }

  function control(type) {
    if (type === 'stop' && pending?.reducing) {
      pending.reducing.abort();
      ctx.stressPanel.update({ phase: 'stopping', fromPanel: true });
      return;
    }
    if (type === 'pause' && !session.pause()) info('当前没有可暂停的对拍。');
    if (type === 'resume' && !session.resume()) info('当前没有已暂停的对拍。');
    if (type === 'stop' && !session.stop() && session.state === 'idle') {
      if (pending) ctx.tasks.cancel('stress');
      else info('当前没有对拍任务。');
    }
  }

  reg('att.stress.start', () => start(false));
  reg('att.stress.replay', () => start(true));
  for (const action of ['pause', 'resume', 'stop']) reg('att.stress.' + action, () => control(action));
  function failure() {
    const failure = ctx.stressResult?.result.firstFailure;
    if (failure) return show('对拍首次失败', report(failure), ctx.tasks.capture());
    info('当前题目没有保留的首次失败。');
  }
  reg('att.stress.showFailure', failure);
  function openPanel() {
    ctx.stressPanel.ensure({
      current, control, failure, history, append,
      aiState,
      aiGenerate: generateAiPrograms,
      aiCancel: cancelAi,
      aiChange: changeAiProgram,
      targetedTests,
      aiAnalyze: analyzeCounterexample,
      resetAi,
      debug(record) {
        if (pending || session.state !== 'idle') throw new CandidateError('请先结束当前对拍任务。');
        return ctx.tasks.run('stress', () => debugSelected(record));
      },
      retry: record => validRoot() && record === unsaved ? persist(record) : '记录已变化，请刷新历史。',
      copy: value => vscode.env.clipboard.writeText(value),
      reproduce: (record, direct) => start(true, stressAi.replayWithDrafts(record, direct, aiDraft)),
      shrink: (record, options) => start(true, shrinkSetup(record, options)),
      select: (files, role, method, live) => selectFile(files, role, method, current(), live),
      start: setup => {
        const draft = aiDraft?.targetKey === ctx.currentTarget?.key ? aiDraft : null;
        const drafts = Object.fromEntries((draft?.selected || []).map(role => [role, draft.programs[role]]));
        const selection = { ...setup, drafts };
        for (const role of Object.keys(drafts)) delete selection[role];
        return start(setup.round !== undefined, selection);
      },
      close: () => { if (pending?.fromPanel) ctx.tasks.cancel('stress'); resetAi(); },
    });
  }
  reg('att.stress.open', openPanel);
  // 仅供本窗口的候选控制器调用，不把原始输入或程序路径作为公开命令参数。
  return setup => {
    if (pending || session.state !== 'idle') throw new CandidateError('请先结束当前对拍任务。');
    if (ctx.currentTarget?.filePath !== setup.actual || !validRoot()) throw new CandidateError('题目或题库已变化。');
    openPanel();
    return start(false, setup);
  };
}

module.exports = { registerStress };
