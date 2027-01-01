'use strict';

// 独立「口胡通道」面板：口述思路 → 按口述生成代码 → 独立审查，带历史记录。
// 与主题目面板（题面/结果/AI）分离，可通过命令或主面板 AI 标签的入口打开。

const { page, WebviewSession, siteResourceRoots } = require('./ui/webview');
const vscode = require('vscode');
const { randomUUID } = require('node:crypto');
const { CandidateError } = require('./core/test-candidates');
const { analysisFailure } = require('./application/code-analysis');
const config = require('./config');
const judge = require('./core/judge');
const ojCore = require('./core/oj');
const { buildThemeCss } = require('./ui-theme');

const LANGUAGES = [
  { id: 'auto', label: '跟随当前题目' },
  { id: 'cpp', label: 'C++' },
  { id: 'c', label: 'C' },
  { id: 'python', label: 'Python' },
  { id: 'java', label: 'Java' },
];

class KouhuPanel {
  /** @param {ReturnType<typeof import('./application/view-ports').viewPorts>['kouhu']} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.panel = null;
    this.busy = false;
    this.revision = 0;
  }

  get exists() {
    return !!this.panel;
  }

  get historyFile() { return this.ctx.history.historyFile; }
  get history() { return this.ctx.history.history; }

  async updateHistory(change, legacy = false) {
    const session = this.session;
    const valid = this.ctx.capture();
    await this.ctx.history.update(change);
    if (valid() && session === this.session && this.ctx.libraryCurrent) {
      session?.post({ type: 'history', history: this.list(legacy), legacy });
    }
  }

  context() {
    const t = this.ctx.currentTarget;
    let ojLabel = '';
    if (t && t.problem.source_url) {
      const ref = ojCore.parseProblemUrl(String(t.problem.source_url));
      if (ref) ojLabel = ojCore.ojLabel(ref.oj);
    }
    return {
      key: t?.key, revision: this.revision, generation: this.ctx.generation, libraryCurrent: this.ctx.libraryCurrent,
      problem: t
        ? {
            title: t.problem.title,
            ojLabel,
            language: t.language,
            languageLabel: judge.languageLabel(t.language),
          }
        : null,
      languages: LANGUAGES,
      defaultLanguage: config.kouhuSettings().language,
      aiConfigured: !!this.ctx.aiConfigured,
    };
  }

  // 不把其他题、旧版未归属记录或整份重放输入一起推给页面。
  records(legacy = false) {
    if (!this.ctx.libraryCurrent) return [];
    const scope = this.ctx.scope;
    return this.history.filter(item => legacy ? !item.scope : scope && item.scope === scope);
  }

  list(legacy = false) {
    return this.records(legacy).map(({ id, ts, title, kind, languageLabel, decisions, samples, stress, ready }) =>
      ({ id, ts, title, kind, languageLabel, count: decisions?.length, sample: samples?.verdict, stress: stress?.verdict, ready }));
  }

  detail(item) {
    if (!item) return null;
    const { replay, previousCode, scope, baseline, problemVersion, ...view } = item;
    if (replay) {
      view.replayReference = replay.reference?.slice(0, 10);
      view.savedReference = replay.savedReference;
    }
    return { ...view, legacy: !scope, hasPrevious: !!previousCode, hasReplay: !!replay };
  }

  buildState() {
    return { context: this.context(), history: this.list(), entry: this.detail(this.records()[0]) };
  }

  // 只读文档使用独立 URI，差异与确认展示的都是这一刻的原文。
  async preview(title, text, active, candidate) {
    const session = this.session;
    const valid = () => session === this.session && active();
    if (!valid()) return;
    if (!this.provider) {
      this.documents = new Map();
      this.provider = vscode.workspace.registerTextDocumentContentProvider('att-kouhu', {
        provideTextDocumentContent: uri => this.documents.get(uri.path),
      });
    }
    const documents = this.documents;
    const uri = name => vscode.Uri.from({ scheme: 'att-kouhu', path: '/' + randomUUID() + '/' + name + '.txt' });
    const left = uri(title);
    const right = uri('候选代码');
    documents.set(left.path, text);
    try {
      const options = { preview: false, viewColumn: this.panel.viewColumn === vscode.ViewColumn.One ?
        vscode.ViewColumn.Beside : vscode.ViewColumn.One };
      if (candidate !== undefined) {
        documents.set(right.path, candidate);
        await vscode.commands.executeCommand('vscode.diff', left, right, title + ' ↔ 口胡候选', options);
        return;
      }
      const doc = await vscode.workspace.openTextDocument(left);
      if (!valid()) return;
      await vscode.window.showTextDocument(doc, options);
      if (valid()) return doc;
    } finally {
      documents.delete(left.path);
      documents.delete(right.path);
    }
  }

  ensure(preserveFocus = true, viewColumn = vscode.ViewColumn.Beside) {
    if (this.panel) {
      this.panel.reveal(undefined, preserveFocus);
      this.sendInit();
      return;
    }
    const mediaRoot = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('att.kouhu', 'ATT 口胡通道', { viewColumn, preserveFocus }, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: siteResourceRoots(mediaRoot) });
    panel.iconPath = vscode.Uri.joinPath(mediaRoot, 'icon.svg');
    this.panel = panel;
    this.session = new WebviewSession(panel, this.ctx, message => this.handleMessage(message), () => {
      this.panel = null;
      this.invalidate();
      this.provider?.dispose();
      this.provider = null;
    });
    panel.webview.html = this.buildHtml(panel.webview, mediaRoot);
  }

  post(message) {
    return this.session?.post(message);
  }

  dispose() {
    const panel = this.panel;
    this.session?.dispose();
    panel?.dispose();
  }

  toast(level, message) {
    this.post({ type: 'toast', level, message });
  }

  contextSignature() {
    const { revision, ...context } = this.context();
    return JSON.stringify(context);
  }

  sendInit() {
    if (!this.panel) return;
    const state = this.buildState();
    this.signature = this.contextSignature();
    this.post({ type: 'init', state });
  }

  syncContext() {
    if (!this.panel || this.signature === this.contextSignature()) return;
    this.invalidate();
    this.sendInit();
  }

  invalidate() {
    this.revision++;
    this.ctx.cancel();
    this.job = null;
    this.busy = false;
  }

  refreshTheme() {
    this.post({ type: 'theme', css: buildThemeCss(config.uiSettings()) });
  }

  async addHistory(entry) {
    await this.updateHistory(list => [entry, ...list.filter(item => item.id !== entry.id)]);
  }

  async handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (!this.panel && this.session) return;
    if (message.type === 'ready') return this.sendInit();
    if (message.type === 'command' && ['att.openProblem', 'att.settings.open', 'att.ai.setApiKey',
      'att.openPanel', 'att.accounts'].includes(message.name)) return vscode.commands.executeCommand(message.name);
    if (!this.ctx.libraryCurrent) return this.toast('warn', '题库已切换，请重载窗口。');
    // 未挂载页面时仅保留旧版历史管理接口。
    if (this.panel && (message.key !== this.ctx.currentTarget?.key || message.revision !== this.revision ||
        message.generation !== this.ctx.generation)) return;
    if (message.type === 'cancel') {
      if (this.busy) {
        this.invalidate();
        this.post({ type: 'cancelled', revision: this.revision });
      }
      return;
    }
    if (this.busy) return;
    const legacy = message.legacy === true || !this.panel;
    if (message.type === 'historyList') {
      this.post({ type: 'history', legacy, history: this.list(legacy) });
      return;
    }
    if (message.type === 'historyClear' || message.type === 'historyDelete') {
      const scope = this.ctx.scope;
      const matches = item => (legacy ? !item.scope : scope && item.scope === scope) &&
        (message.type === 'historyClear' || item.id === message.id);
      return this.updateHistory(list => list.filter(item => !matches(item)), legacy);
    }
    if (message.type === 'historyOpen') {
      const item = this.records(legacy).find(row => row.id === message.id);
      if (item) this.post({ type: 'result', entry: this.detail(item), revision: ++this.revision });
      return;
    }
    if (message.type === 'copy' && typeof message.text === 'string' && message.text.length <= 100000) {
      await vscode.env.clipboard.writeText(message.text);
      return this.toast('ok', '已复制到剪贴板');
    }
    if (message.type === 'applyCode' && typeof message.code === 'string' && message.code.length <= 100000 &&
        judge.isSupportedLanguage(message.language)) return this.ctx.openUntitled(message.code, message.language);
    if (legacy || !this.panel || !['check', 'generate', 'select', 'draft', 'save', 'diff', 'samples',
      'stress', 'replay', 'write'].includes(message.type)) return;
    const parent = message.id && this.records().find(item => item.id === message.id);
    if (message.id && !parent) return this.post({ type: 'error', message: '版本已删除或超出历史容量，请重新打开。' });
    const { narration, language, type, code, decision, withEvidence, side, role, drafts, options } = message;
    if (!LANGUAGES.some(item => item.id === language) || (narration != null && typeof narration !== 'string')) return;
    return this.generate(narration, language, { parent, action: type, code, decision, withEvidence: withEvidence === true,
      side, role, drafts, options, keepReference: message.keepReference === true });
  }

  async generate(narration, languageChoice, options = { action: 'check' }) {
    if (this.busy) return this.toast('warn', '请先取消当前操作。');
    if (!this.ctx.currentTarget || !this.ctx.libraryCurrent) {
      return this.post({ type: 'error', message: '请先打开本题源文件，切库后请重载窗口。' });
    }
    const session = this.session;
    const captured = this.ctx.capture();
    const scope = this.ctx.scope;
    const job = this.job = {};
    const live = () => this.job === job && captured() && this.ctx.libraryCurrent && session === this.session && !!this.panel;
    this.busy = true;
    this.post({ type: 'progress', message: '正在准备…' });
    let response = { type: 'cancelled' };
    try {
      const result = await this.ctx.generateKouhu({
        ...options, narration, languageChoice, live,
        onProgress: ({ message }) => live() && this.post({ type: 'progress', message }),
      });
      if (!live() || !result) return;
      if (result.draft) response = { type: 'draft', draft: result.draft };
      else if (result.viewed) response = { type: 'viewed' };
      else {
        const entry = { ...result, scope };
        await this.addHistory(entry);
        if (live()) response = { type: 'result', entry: this.detail(entry) };
      }
    } catch (error) {
      response = { type: 'error', message: error instanceof CandidateError || error instanceof RangeError ?
        error.message : analysisFailure(error) };
    } finally {
      if (this.job === job && session === this.session) {
        this.job = null;
        this.busy = false;
        this.revision++;
        session?.post({ ...(captured() && this.ctx.libraryCurrent ? response : { type: 'cancelled' }), revision: this.revision });
      }
    }
  }

  buildHtml(webview, mediaRoot) {
    return page(webview, mediaRoot, {
      siteIcons: true,
      title: 'ATT 口胡通道', bodyClass: 'kp-body', style: 'kouhu.css', script: 'kouhu.js', rich: true,
    });
  }
}

module.exports = { KouhuPanel, LANGUAGES };
