'use strict';

const vscode = require('vscode');

class ContestReview {
  constructor(ctx, session, dialogs = vscode.window) {
    this.ctx = ctx;
    this.session = session;
    this.dialogs = dialogs;
    this.serial = 0;
  }

  clear() {
    if (!this.preview) return;
    this.preview = null;
    this.ctx.cancelReview();
    this.session.post({ type: 'reviewState', preview: null });
  }

  current(preview) {
    if (this.preview !== preview) return false;
    if (preview.active() && this.ctx.libraryCurrent() && this.ctx.currentReview(preview)) return true;
    this.clear();
    this.session.post({ type: 'toast', message: '记录有变化，请重新预览复盘。' });
    return false;
  }

  show(note = '') {
    const { token, facts, markdown, busy } = this.preview;
    return this.session.post({ type: 'reviewState', preview: { token, id: facts.id, markdown, busy, note } });
  }

  async receive(msg) {
    if (msg.type === 'previewReview') {
      if (!Number.isSafeInteger(msg.id) || msg.id < 1) return;
      this.clear();
      if (!this.ctx.libraryCurrent()) return this.session.post({ type: 'toast', message: '题库已切换，请重载窗口后打开复盘。' });
      this.ctx.refresh();
      const review = this.ctx.review(msg.id);
      if (!review) return this.session.post({ type: 'toast', message: '请选择仍在历史中的已结束比赛。' });
      this.preview = { ...review, token: ++this.serial, active: this.ctx.capture() };
      return this.show();
    }
    const preview = this.preview;
    if (!preview || msg.token !== preview.token) return;
    if (msg.type === 'closeReview') return this.clear();
    if (msg.type === 'cancelReview') {
      if (preview.busy !== 'ai') return;
      this.ctx.cancelReview();
      this.preview = { ...preview, token: ++this.serial, busy: undefined };
      return this.show('已取消 AI 分析。');
    }
    const ai = msg.type === 'analyzeReview';
    if ((!ai && msg.type !== 'saveReview') || preview.busy || !this.current(preview)) return;
    preview.busy = ai ? 'ai' : 'save';
    this.show(ai ? '正在生成 AI 推测…' : '正在选择保存位置…');
    let note;
    try {
      if (ai) {
        const result = await this.ctx.analyzeReview(preview);
        if (!this.current(preview)) return;
        if (result?.markdown) preview.markdown = result.markdown;
        note = result?.note || 'AI 分析已停止。';
      } else {
        const uri = await this.dialogs.showSaveDialog({
          title: '保存模拟赛复盘 · 请选择新文件名', filters: { Markdown: ['md'] }, saveLabel: '保存复盘',
        });
        if (!this.current(preview)) return;
        note = !uri ? '已取消保存。' : this.ctx.saveReview(preview, uri.scheme === 'file' ? uri.fsPath : null);
      }
    } catch {
      note = ai ? 'AI 分析未完成，请检查服务配置或重试。仍可保存当前复盘。' : '无法保存复盘，请检查位置后重试。';
    }
    if (this.preview === preview) {
      preview.busy = undefined;
      return this.show(note);
    }
  }
}

module.exports = { ContestReview };
