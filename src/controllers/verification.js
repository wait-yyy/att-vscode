'use strict';

const vscode = require('vscode');
const path = require('node:path');
const config = require('../config');
const judge = require('../core/judge');
const { CandidateError } = require('../core/test-candidates');
const { taskSignal } = require('../application/tasks');
const { checkVersion, checkedReview, acceptReference, validSelection } = require('../application/ai-tests');
const { preparePrograms, checkPrograms, verifyInputs } = require('../application/verification');
const { annotateCheck } = require('../application/counterexample-search');

const sessions = new WeakMap();

async function selectReference(target) {
  const opened = vscode.workspace.textDocuments
    .filter(doc => doc.uri.scheme === 'file' && doc.uri.fsPath !== target.filePath && judge.detectLanguage(doc.uri.fsPath))
    .map(doc => ({ label: path.basename(doc.uri.fsPath), description: doc.uri.fsPath, file: doc.uri.fsPath }));
  if (opened.length) {
    const choice = await vscode.window.showQuickPick([...opened, { label: '浏览本地文件…' }], {
      title: '选择独立参考解或暴力解', matchOnDescription: true,
    });
    if (!choice || choice.file) return choice?.file;
  }
  const [uri] = await vscode.window.showOpenDialog({
    title: '选择独立参考解或暴力解', canSelectMany: false, canSelectFolders: false,
    filters: { '本地源文件': Object.keys(judge.LANGUAGE_BY_EXT).map(ext => ext.slice(1)) },
  }) || [];
  if (uri?.scheme === 'file') return uri.fsPath;
}

function requireTrust() {
  if (vscode.workspace.isTrusted !== true) throw new CandidateError('仅可在受信任的工作区试跑或核验。');
}

function runSelection(state, extra = []) {
  if (!validSelection(state, extra, true)) throw new CandidateError('请选择当前预览中的输入。');
  const indices = [...state.selected, ...extra].sort((a, b) => a - b);
  if (!indices.length) throw new CandidateError('请先勾选要运行的输入。');
  return indices;
}

// 题目键和 requestId 已由 AI 入口校验。文件、认可方式和采用的值均不接收页面传参。
async function verificationAction(ctx, target, state, payload, show) {
  const live = ctx.tasks.capture();
  let pending = state;
  const current = () => live() && ctx.aiState === pending && ctx.currentTarget?.key === target.key;
  const done = details => show('done', details);
  const confirm = prompt => { pending = show('confirm', { prompt }); };
  try {
    if (payload.op === 'back') return done();
    checkVersion(target, state);
    if (payload.op === 'accept') {
      const index = payload.index;
      if (!Number.isInteger(index)) return;
      const next = acceptReference(target, state, index);
      confirm('等待确认采用参考值…');
      const choice = await vscode.window.showQuickPick(['取消，保留原值', '确认采用'], {
        title: '用 ' + state.candidates[index].check.reference.name + ' 的输出更新候选 #' + (index + 1) + '？',
        placeHolder: '只更新预览，追加测试时还要单独确认。',
      });
      if (!current()) return;
      if (choice !== '确认采用') return done();
      checkVersion(ctx.currentTarget, state);
      return done({ ...next, notice: '已更新候选 #' + (index + 1) + '，请核对重复提示和勾选。' });
    }
    requireTrust();
    if (payload.op === 'verify' || payload.op === 'trial') {
      const indices = runSelection(state, payload.extra);
      const withReference = payload.op === 'verify';
      confirm('正在准备源码预览…');
      const file = withReference ? await selectReference(target) : null;
      if (!current()) return;
      if (withReference && !file) return done();
      const programs = await preparePrograms(ctx.readSource, target.filePath, file);
      if (!current()) return;
      checkVersion(ctx.currentTarget, state);
      const sources = Object.values(programs).filter(Boolean).map(({ name, sourceCode, version }) => ({ name, sourceCode, version }));
      const review = show('reviewCode', { sources, indices });
      sessions.set(review, { programs, indices });
      return;
    }
    const session = sessions.get(state);
    if (payload.op !== 'execute' || !session) return;
    sessions.delete(state);
    const { programs, indices } = session;
    const trial = '确认运行，仅试跑（含 AI 生成代码）';
    const trust = state.options.hunt ? '已核对输入合法并认可独立参考解，运行' : '认可独立参考解并运行';
    confirm('等待确认当前版本…');
    const choice = await vscode.window.showQuickPick(['取消', trial, ...(programs.reference ? [trust] : [])], {
      title: '确认运行刚才展示的完整源码？' + (programs.reference ? ' 参考文件 ' + programs.reference.name : ''),
      placeHolder: '仅认可你独立核对过的可靠解。AI 生成的参考程序请选择仅试跑。',
    });
    if (!current()) return;
    if (choice !== trial && choice !== trust) return done();
    await checkPrograms(ctx.readSource, ctx.currentTarget.filePath, programs);
    if (!current()) return;
    checkVersion(ctx.currentTarget, state);
    requireTrust();
    const cases = indices.map(i => state.candidates[i]);
    pending = show('start', { checking: true });
    // 只有主动取消可返回部分结果。切题、切库和关闭使外层的 current() 同时失效。
    const result = await ctx.tasks.run('ai', () => verifyInputs({
      programs, cases, trustedReference: choice === trust, problem: target.problem,
      settings: config.compilerSettings(), signal: taskSignal(),
      onProgress: progress => {
        if (!current()) return;
        pending.progress = progress;
        ctx.panel.post({ type: 'verificationProgress', requestId: pending.requestId, progress });
      },
    }));
    if (!current() || !result) return;
    if (state.options.hunt) result.results.forEach(check => annotateCheck(check, programs));
    const next = checkedReview(ctx.currentTarget, state, indices, result.results);
    const failed = result.results.filter(row => row.status === 'failed').length;
    return done({ ...next, notice: (result.cancelled ? '已取消，保留已完成结果' : '运行结束') +
      ' · ' + result.completed + '/' + result.total + ' 次 · ' + failed + ' 组失败。仅在预览中显示，未记成绩。' });
  } catch (error) {
    if (current()) done({ error: error instanceof CandidateError ? error.message : '无法完成核验，请检查本地源文件和运行环境。' });
  }
}

module.exports = { verificationAction, selectReference };
