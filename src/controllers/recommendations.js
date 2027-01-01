'use strict';

const { RecommendationError } = require('../core/recommendations');
const { ContestError } = require('../core/contest');
const { selectContest } = require('./problem-filter');

class Recommendations {
  constructor(ctx, session, started) {
    this.ctx = ctx;
    this.session = session;
    this.started = started;
    this.service = ctx.recommendations();
    this.sequence = 0;
  }

  clear(notify = true) {
    if (!this.active) return;
    const request = this.active;
    this.active = this.plan = undefined;
    this.service.cancel();
    if (notify) this.session.post({ type: 'recommend', request, reset: true,
      message: '题目或题库已切换，请重新推荐。更改数据目录后请重载窗口。' });
  }

  async receive(msg) {
    const { request, action, ids, name, minutes } = msg;
    if (!Number.isSafeInteger(request) || request <= this.sequence) return;
    this.sequence = request;
    if (action === 'leave') return this.clear(false);
    const { ctx, service } = this;
    service.cancel();
    this.active = request;
    const captured = ctx.capture();
    const current = () => this.active === request && captured() && ctx.libraryCurrent();
    const post = payload => this.session.post({ type: 'recommend', request, ...payload });
    try {
      if (!current()) return;
      if (['init', 'generate', 'cancel'].includes(action)) {
        this.plan = undefined;
        if (action === 'init') return post({ topics: service.topics() });
        if (action === 'cancel') return post({ reset: true, message: '已取消，未创建题单或比赛。' });
        const plan = await service.generate(msg, current, progress => post({ progress }));
        if (!current() || !plan) return;
        this.plan = { ...plan, revision: request, captured };
        return post({ preview: plan.preview, revision: request });
      }
      const plan = this.plan;
      if (!plan || msg.revision !== plan.revision || !plan.captured()) {
        throw new RecommendationError('预览已过期，请重新推荐。');
      }
      if (action === 'open') {
        service.checkOpen(plan, msg.id);
        post({ message: '正在打开 #' + msg.id + '…' });
        return await ctx.open(msg.id);
      }
      if (action === 'list') {
        const list = service.create(plan, ids, name, current);
        const note = service.refreshList(ids);
        return post({ message: '已创建「' + list.name + '」，共 ' + ids.length + ' 题。' + note });
      }
      if (action !== 'contest') throw new RecommendationError('无法识别推荐操作。');
      const choices = service.choices(plan, ids);
      const selected = await selectContest(ctx, choices, minutes);
      if (!current()) return;
      if (!selected) return post({ message: '已取消选题，未开始比赛。' });
      service.start(plan, ids, { name, minutes, ids: selected }, current);
      return this.started();
    } catch (error) {
      if (!current()) return;
      return post({ error: error instanceof RecommendationError || error instanceof ContestError
        ? error.message : '操作未完成，请检查本地题库与存储权限后重试。' });
    } finally {
      if (this.active === request && !current()) this.clear();
    }
  }
}

module.exports = { Recommendations };
