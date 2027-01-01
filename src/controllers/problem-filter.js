'use strict';

const vscode = require('vscode');
const { ProblemQueryError } = require('../core/problem-search');
const { ContestError, checkContestSetup, checkContestIds } = require('../core/contest');
const { randomId } = require('../application/problem-search');
const { resultPage, checkSelection } = require('../application/problem-filters');
const { choicesFrom } = require('../application/training');

// 两个入口共用一个原生选题确认框。过长的候选列表也允许从末尾选题。
async function selectContest(ctx, options, minutes) {
  checkContestSetup(ctx.contests(), minutes);
  const selected = await vscode.window.showQuickPick(options, {
    canPickMany: true, matchOnDescription: true, matchOnDetail: true,
    title: '选择模拟赛题目 · 确认后开始计时', placeHolder: '按题名、题单、来源或编号搜索，选择 1 至 26 题',
  });
  if (!selected) return;
  const ids = selected.map(p => p.id);
  checkContestIds(ids);
  return ids;
}

class ProblemFilter {
  constructor(ctx, session, started) {
    this.ctx = ctx;
    this.session = session;
    this.started = started;
    this.service = ctx.filters();
    this.sequence = 0;
  }

  leave() {
    this.active = undefined;
    this.snapshot = undefined;
  }

  async receive(msg) {
    const { request, action, name } = msg;
    if (!Number.isSafeInteger(request) || request <= this.sequence) return;
    this.sequence = request;
    if (action === 'leave') return this.leave();
    const captured = this.ctx.capture();
    const valid = () => this.active === request && captured() && this.ctx.libraryCurrent();
    this.active = request;
    const post = data => this.session.post({ type: 'filter', request, ...data });
    const progress = ({ done, total }) => post({ progress: `正在核对测试 · ${done} / ${total}` });
    const service = this.service;
    try {
      if (!valid()) return;
      if (action === 'cancel') return post({ message: '已取消，未应用新条件。' });
      if (action === 'init' || action === 'apply' || action === 'load') {
        if (action === 'init') this.snapshot = undefined;
        if (action === 'load' && typeof name !== 'string') throw new ProblemQueryError('请选择方案。');
        const query = action === 'apply' ? msg.query : service.load(action === 'load' ? name : undefined);
        const result = await service.search(query, valid, progress);
        if (!valid()) return;
        if (action !== 'init') service.write('remember', null, query, valid);
        if (!valid()) return;
        this.snapshot = { result, query, revision: request };
        return post({ revision: request, query, choices: service.choices(), plans: service.names(), result: resultPage(result, 0) });
      }
      const filter = this.snapshot;
      if (action !== 'delete' && (!filter || filter.revision !== msg.revision)) {
        throw new ProblemQueryError('结果已过期，请重新筛选。');
      }
      if (['save', 'update', 'delete'].includes(action)) {
        let expected;
        if (action !== 'save') {
          expected = service.version(name);
          if (!expected) throw new ProblemQueryError('请选择已有方案。');
          const verb = action === 'delete' ? '删除' : '更新';
          const answer = await vscode.window.showWarningMessage(`确认${verb}筛选方案「${name}」？`, { modal: true }, verb);
          if (!valid()) return;
          if (answer !== verb) return post({ message: '已取消，方案未变更。' });
        }
        service.write(action, name, filter?.query, valid, expected);
        if (valid()) return post({ plans: service.names(), selected: action === 'delete' ? '' : name.trim(),
          message: { save: '方案已保存。', update: '方案已更新。', delete: '方案已删除。' }[action] });
        return;
      }
      const { result, query } = filter;
      if (action === 'page') return post({ result: resultPage(result, msg.page) });
      if (!['open', 'random', 'contest'].includes(action)) throw new ProblemQueryError('无法识别筛选操作。');
      if (!result.count) throw new ProblemQueryError('没有匹配题目，请调整条件。');
      const ids = action === 'contest' ? await selectContest(this.ctx, choicesFrom(result), msg.minutes)
        : [action === 'random' ? randomId(result) : msg.id];
      if (!valid()) return;
      if (!ids) return post({ message: '已取消选题，未开始比赛。' });
      const latest = await service.search(query, valid, progress, true);
      if (!valid()) return;
      checkSelection(result, latest, ids);
      if (action === 'contest') {
        this.ctx.begin({ minutes: msg.minutes, name, ids }, filter);
        return this.started();
      }
      post({ message: `正在打开 #${ids[0]}…` });
      return this.ctx.open(ids[0]);
    } catch (error) {
      if (!valid()) return;
      const message = error instanceof ProblemQueryError || error instanceof ContestError
        ? error.message : '筛选操作失败，请检查题库或存储状态后重试。';
      let plans;
      try { plans = service.names(); }
      catch { return post({ error: '无法读取 problem-filters.json，请检查文件格式和权限。原件已保留。' }); }
      return post({ error: message, plans, ...(!this.snapshot && { choices: service.choices() }) });
    } finally {
      if (this.active === request && !valid()) post({ error: '题目或题库已切换，请重新筛选。更改数据目录后请重载窗口。' });
    }
  }
}

module.exports = { ProblemFilter, selectContest };
