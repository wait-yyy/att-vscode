'use strict';

const vscode = require('vscode');
const config = require('./config');
const { page, WebviewSession } = require('./ui/webview');
const { activeContest } = require('./core/contest');
const { ContestReview } = require('./controllers/contest-review');
const { ProblemFilter, selectContest } = require('./controllers/problem-filter');
const { Recommendations } = require('./controllers/recommendations');

const links = new Map([
  ['codes', 'att.templates.open'],
  ['settings', 'att.settings.open'], ['crawl', 'att.crawl'], ['import', 'att.importProblems'],
  ['receiver', 'att.companion'], ['tests', 'att.tests.open'], ['importCph', 'att.importCph'],
]);

function countdown(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

class TrainingPanel {
  constructor(ctx) {
    this.ctx = ctx;
    this.session = null;
    this.ready = false;
    this.closed = false;
  }

  ensure(tab = 'stats', diagnose = false) {
    if (this.closed) return;
    this.tab = tab;
    this.pendingCheck = diagnose;
    this.ctx.refresh();
    if (this.panel) {
      this.panel.reveal();
      return this.showTab();
    }
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = this.panel = vscode.window.createWebviewPanel('att.training', 'ATT 训练中心',
      vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
    panel.iconPath = vscode.Uri.joinPath(media, 'icon.svg');
    this.session = new WebviewSession(panel, this.ctx, msg => this.receive(msg), () => {
      this.clearPreviews();
      this.review = null;
      this.recommender = null;
      this.filter?.leave();
      this.filter = null;
      this.ctx.cancel();
      this.panel = this.session = null;
      this.ready = this.checking = false;
      this.year = undefined;
    });
    this.review = new ContestReview(this.ctx, this.session);
    panel.webview.html = this.buildHtml(panel.webview, media);
  }

  buildHtml(webview, media) {
    return page(webview, media, {
      title: 'ATT 训练中心', bodyClass: 'training', style: 'training.css',
      script: ['vendor/markdown-it/markdown-it.min.js', 'problem-filter.js', 'recommendations.js', 'training.js'],
    });
  }

  showTab() {
    if (!this.ready) return;
    this.refresh(this.tab);
    if (this.pendingCheck) {
      this.pendingCheck = false;
      return this.check();
    }
  }

  // 计时独立于页面，切到源码或重载窗口后从存储的绝对截止时间恢复。
  syncTimer() {
    const current = activeContest(this.ctx.contests());
    if (!current) {
      clearInterval(this.timer);
      this.timer = null;
      this.bar?.hide();
      return;
    }
    if (!this.bar) {
      this.bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 101);
      this.bar.command = 'att.contest';
      this.bar.tooltip = '打开 ATT 模拟比赛与复盘';
    }
    const tick = () => {
      const left = current.deadline - Date.now();
      if (left <= 0) {
        this.refresh();
        vscode.window.showInformationMessage('ATT 模拟赛已到时，后续练习不计入本场。', '查看复盘').then(pick => {
          if (pick === '查看复盘') this.ensure('contest');
        });
        return;
      }
      this.bar.text = '$(watch) ' + countdown(left);
    };
    clearInterval(this.timer);
    this.timer = setInterval(tick, 1000);
    this.bar.show();
    tick();
  }

  clearPreviews() {
    this.review?.clear();
    this.recommender?.clear();
  }

  refresh(tab) {
    if (this.closed) return;
    if (tab) this.filter?.leave();
    if (tab) this.recommender?.clear(false);
    this.syncTimer();
    if (!this.ready) return;
    const state = this.ctx.state(this.year);
    if (this.review?.preview) this.review.current(this.review.preview);
    state.language = config.templateLanguage();
    this.session.post({ type: 'state', tab, state });
  }

  async check() {
    if (this.checking) return;
    const session = this.session;
    this.checking = true;
    session.post({ type: 'checking' });
    try {
      const rows = await this.ctx.diagnose({
        trusted: vscode.workspace.isTrusted === true, compiler: config.compilerSettings(),
        language: config.templateLanguage(), autoRun: config.testsSettings().autoRunOnSave,
        cph: config.cphSettings(), receiver: this.ctx.receiver(),
      });
      if (session === this.session) await session.post({ type: 'report', rows });
    } catch {
      if (session === this.session) await session.post({ type: 'report', rows: [
        { name: '诊断', ok: false, detail: '未能完成检测，请检查本地目录与工具链后重试。' },
      ] });
    } finally {
      if (session === this.session) this.checking = false;
    }
  }

  async receive(msg) {
    const session = this.session;
    switch (msg.type) {
      case 'previewReview':
      case 'analyzeReview':
      case 'cancelReview':
      case 'saveReview':
      case 'closeReview':
        if (this.ready) return this.review.receive(msg);
        return;
      case 'ready':
        this.ready = true;
        return this.showTab();
      case 'recommend':
        if (!this.ready) return;
        this.recommender ??= new Recommendations(this.ctx, session, () => this.refresh('contest'));
        return this.recommender.receive(msg);
      case 'filter':
        if (!this.ready) return;
        this.filter ??= new ProblemFilter(this.ctx, session, () => this.refresh('contest'));
        return this.filter.receive(msg);
      case 'backToLibrary':
        this.panel?.dispose();
        return vscode.commands.executeCommand('att.problems.focus');
      case 'refresh':
        if (Number.isInteger(msg.year)) this.year = msg.year;
        this.ctx.refresh();
        return this.refresh();
      case 'diagnose':
        return this.check();
      case 'language':
        if (['cpp', 'c', 'python', 'java'].includes(msg.value)) {
          await config.cfg().update('template.language', msg.value, vscode.ConfigurationTarget.Global);
          if (session === this.session) this.refresh();
        }
        return;
      case 'example':
        return this.ctx.example();
      case 'open':
        if (this.filter?.active || this.recommender?.active) return;
        if (Number.isSafeInteger(msg.id) && msg.id > 0) return this.ctx.open(msg.id);
        return;
      case 'start': {
        if (this.filter?.active || this.recommender?.active) return;
        const options = this.ctx.choices();
        if (!options.length) return vscode.window.showInformationMessage('请先把题目加入 ATT 题库，可从使用向导打开入门例题。');
        const current = this.ctx.capture();
        const ids = await selectContest(this.ctx, options, msg.minutes);
        if (!ids || session !== this.session || !current() || !this.ctx.libraryCurrent()) return;
        this.ctx.begin({ name: msg.name, minutes: msg.minutes, ids });
        return this.refresh('contest');
      }
      case 'finish': {
        const pick = await vscode.window.showWarningMessage('提前结束本场模拟赛？', {
          modal: true, detail: '确认后立即结算，后续练习只更新日常统计。',
        }, '结束比赛');
        if (pick !== '结束比赛' || session !== this.session) return;
        this.ctx.finish(msg.id);
        return this.refresh('contest');
      }
      default:
        if (links.has(msg.type)) return vscode.commands.executeCommand(links.get(msg.type));
    }
  }

  dispose() {
    this.closed = true;
    clearInterval(this.timer);
    this.bar?.dispose();
    const panel = this.panel;
    this.session?.dispose();
    panel?.dispose();
  }
}

module.exports = { TrainingPanel, countdown };
