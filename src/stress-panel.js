'use strict';

const vscode = require('vscode');
const { page, WebviewSession } = require('./ui/webview');
const { defaults } = require('./core/stress');
const { CandidateError } = require('./core/test-candidates');
const { roles, settingsFor, describeFiles } = require('./application/stress-setup');
const { difference, detailFor, trialReference } = require('./application/counterexamples');
const { nextSelection, selectionOf, formatDifference } = require('./application/output-diff');

const controls = {
  pause: ['running'], resume: ['paused', 'pausing'], stop: ['review', 'running', 'pausing', 'paused', 'shrinking', 'debugging'],
};

class StressPanel {
  constructor(ctx) {
    this.ctx = ctx;
    this.epoch = 0;
    this.files = {};
    this.run = { phase: 'idle' };
  }

  ensure(actions) {
    if (this.disposed) return;
    if (this.panel) return this.reveal();
    this.actions = actions;
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = this.panel = vscode.window.createWebviewPanel('att.stress', 'ATT 自动对拍',
      vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
    panel.iconPath = vscode.Uri.joinPath(media, 'icon.svg');
    this.session = new WebviewSession(panel, this.ctx, message => this.receive(message), () => {
      this.session = this.panel = null;
      this.ready = false;
      actions.close();
      this.actions = null;
      this.reset(true);
    });
    panel.webview.html = page(panel.webview, media, {
      title: 'ATT 自动对拍', bodyClass: 'stress', script: ['output-diff.js', 'stress-performance.js', 'shrink.js', 'stress.js'], style: 'stress.css',
    });
  }

  reveal() { this.panel?.reveal(); }

  reset(clearFiles = false) {
    this.epoch++;
    this.picking = false;
    this.error = '';
    this.historyFile = this.actions?.current();
    this.loadHistory();
    this.actions?.resetAi?.();
    if (clearFiles) this.files = {};
    if (this.run.phase === 'idle' || !clearFiles) {
      this.run = { phase: this.run.phase === 'stopping' ? 'stopping' : 'idle' };
    }
    this.send();
  }

  update(run) {
    if (this.disposed) return;
    // 进度刷新不使正在点击的控制失效。切题、换文件或状态转换需匹配新代次。
    if (this.run.phase !== run.phase) this.epoch++;
    this.picking = false;
    this.error = '';
    this.run = run;
    if (run.phase === 'idle' && run.actual) {
      this.historyFile = run.actual;
      this.loadHistory();
      if (run.selectId) this.selectRecord(this.history.records.find(row => row.id === run.selectId) || this.record);
    }
    this.send();
  }

  loadHistory() {
    this.history = { records: [] };
    this.sentRecord = null;
    this.item = this.record = null;
    this.feedback = '';
    this.analysis = null;
    if (!this.ready || !vscode.workspace.isTrusted) return;
    try {
      this.history = this.actions.history(this.historyFile);
      this.selectRecord(this.history.records[0]);
    } catch (error) {
      this.history.warning = error instanceof CandidateError ? error.message : '反例读取失败，请检查题库。';
    }
  }

  selectRecord(record) {
    this.record = record;
    this.item = record && difference(record);
    this.feedback = '';
    this.analysis = null;
  }

  historyState() {
    const { records, damaged, warning, unsaved } = this.history;
    // 连续导航与复制只更新游标和反馈，避免重复传输数 MiB 的输入、输出及比较文本。
    if (this.record && this.record === this.sentRecord) {
      return { unchanged: this.record.id, feedback: this.feedback, diff: selectionOf(this.item), analysis: this.analysis };
    }
    this.sentRecord = this.record;
    return {
      file: this.historyFile, warning, damaged, unsaved, feedback: this.feedback,
      list: records.map(row => ({
        id: row.id, kind: row.kind, round: row.params.round, savedAt: row.savedAt,
        verdict: trialReference(row) ? '试跑 · 未验证' : row.verdict,
      })),
      detail: this.record && { ...detailFor(this.record, this.item), analysis: this.analysis },
    };
  }

  async handleHistory({ op, id, field, cursor, options }) {
    const record = this.record;
    if (op === 'refresh') {
      this.loadHistory();
    } else if (op === 'view') {
      const selected = this.history.records.find(row => row.id === id);
      if (!selected) return;
      this.selectRecord(selected);
    } else {
      if (!record || record.id !== id) return;
      if (op === 'next' || (op === 'copy' && field === 'diff')) {
        if (!this.item || selectionOf(this.item).cursor !== cursor) return;
      }
      if (op === 'next') {
        nextSelection(this.item);
        this.feedback = '';
      } else if (op === 'retry' && id === this.history.unsaved) {
        const warning = this.actions.retry(record);
        this.loadHistory();
        this.feedback = warning || '已保存反例。';
      } else if (op === 'debug') {
        try {
          if (id === this.history.unsaved) throw new CandidateError('请先保存反例。');
          return await this.actions.debug(record);
        } catch (error) { this.feedback = error instanceof CandidateError ? error.message : '调试未能启动。'; }
      } else if (op === 'shrink') {
        try {
          if (id === this.history.unsaved) throw new CandidateError('请先保存原始反例。');
          return await this.actions.shrink(record, options);
        } catch (error) { this.feedback = error instanceof CandidateError ? error.message : '缩减未能启动。'; }
      } else if (op === 'analyze') {
        const epoch = ++this.epoch;
        const active = () => this.epoch === epoch && this.ready && vscode.workspace.isTrusted === true;
        this.picking = true;
        this.analysis = { id, status: 'pending' };
        this.send();
        try {
          if (id === this.history.unsaved) throw new CandidateError('请先保存反例。');
          const result = await this.actions.aiAnalyze?.(record, active);
          if (active()) this.analysis = result ? { id: record.id, status: 'done', ...result } : { id: record.id, status: 'error', error: 'AI 未返回分析。' };
        } catch (error) {
          if (active()) this.analysis = { id: record.id, status: 'error', error: error instanceof CandidateError ? error.message : 'AI 分析失败，已保留原反例。' };
        } finally {
          if (this.epoch === epoch) this.picking = false;
        }
        if (!active()) return;
      } else if (op === 'input' || op === 'seed') {
        try { return await this.actions.reproduce(record, op === 'input'); }
        catch (error) { this.feedback = error instanceof CandidateError ? error.message : '重放失败。'; }
      } else if (op === 'append' || op === 'copy') {
        const epoch = ++this.epoch;
        const active = () => this.epoch === epoch && this.ready && vscode.workspace.isTrusted === true;
        this.picking = true;
        try {
          let feedback;
          if (op === 'append') feedback = await this.actions.append(record, active);
          else {
            const text = field === 'diff' ? formatDifference(this.item) : field === 'input' ? record.input :
              ['reference', 'actual'].includes(field) ? record[field].stdout : undefined;
            if (typeof text !== 'string') throw new CandidateError('缺少可复制的原文。');
            await this.actions.copy(text);
            feedback = '已复制。';
          }
          if (active()) this.feedback = feedback;
        } catch (error) {
          if (active()) this.feedback = error instanceof CandidateError ? error.message : '操作失败，请检查权限。';
        } finally {
          if (this.epoch === epoch) this.picking = false;
        }
        if (!active()) return;
      } else return;
    }
    this.epoch++;
    this.send();
  }

  send() {
    if (!this.ready) return;
    const ai = this.actions.aiState?.();
    const analyzing = this.analysis?.status === 'pending';
    const showHistory = this.run.phase === 'idle' && (!this.picking || analyzing);
    if (!showHistory) this.sentRecord = null;
    return this.session.post({
      type: 'state', epoch: this.epoch, files: describeFiles(this.displayFiles(ai)), defaults,
      trusted: vscode.workspace.isTrusted === true, current: this.actions.current(),
      picking: this.picking, error: this.error, run: this.run, ai: this.run.phase === 'idle' ? ai : undefined, analyzing,
      history: showHistory ? this.historyState() : undefined,
    });
  }

  displayFiles(ai) {
    const files = { ...this.files };
    for (const role of ai?.selected || []) {
      const program = ai.programs?.[role];
      if (program) files[role] = { file: 'AI 草稿（' + role + '）', language: program.language };
    }
    return files;
  }

  setAi() {
    this.epoch++;
    this.error = '';
    this.send();
  }

  async receive(message) {
    if (message.type === 'ready') {
      if (!this.picking) this.epoch++;
      if (this.ready) {
        this.sentRecord = null;
        return this.send();
      }
      this.ready = true;
      this.historyFile = this.run.actual || this.actions.current();
      this.loadHistory();
      return this.send();
    }
    if (message.epoch !== this.epoch || this.picking || !this.ready || !vscode.workspace.isTrusted) return;
    const { type, role, method } = message;
    const { phase } = this.run;
    if (Object.hasOwn(controls, type) && controls[type].includes(phase)) return this.actions.control(type);
    if (phase !== 'idle') return;
    const ai = this.actions.aiState?.();
    if (ai?.status === 'generating') {
      if (type === 'ai' && message.op === 'cancel') return this.actions.aiCancel();
      return;
    }
    if (type === 'history') return this.handleHistory(message);
    if (type === 'failure') return this.actions.failure();
    if (type === 'ai') {
      if (!this.actions.aiGenerate || message.revision !== ai?.revision) return;
      try {
        const { op, language, requirements } = message;
        if (op === 'generate' || op === 'regenerate' || op === 'tests') {
          const { config } = settingsFor(message);
          if (op === 'tests') {
            await this.actions.targetedTests(config, requirements);
            return this.send();
          }
          return await this.actions.aiGenerate({ op, role, language, requirements, config, revision: ai?.revision });
        }
        if (op === 'edit' || op === 'use') return this.actions.aiChange(message);
      } catch (error) {
        this.error = error instanceof CandidateError || error instanceof RangeError ? error.message : '请检查 AI 设置和对拍参数。';
        this.send();
      }
      return;
    }
    if (type === 'select' && roles.includes(role) && ['current', 'pick', 'template'].includes(method)) {
      const epoch = ++this.epoch;
      this.picking = true;
      this.error = '';
      this.send();
      const live = () => this.epoch === epoch && this.ready && vscode.workspace.isTrusted === true;
      try {
        const files = await this.actions.select(this.files, role, method, live);
        if (live() && files) {
          this.files = files;
          if (role === 'actual') {
            this.historyFile = files.actual;
            this.loadHistory();
          }
          this.run = { phase: 'idle' };
        }
      } catch (error) {
        if (live()) this.error = error instanceof CandidateError ? error.message : '无法选择源文件，请检查文件和读取权限。';
      } finally {
        if (this.epoch === epoch) {
          this.picking = false;
          this.epoch++;
          this.send();
        }
      }
    } else if (type === 'start' || type === 'replay') {
      if (message.revision !== ai?.revision) return;
      const selectedAi = ai?.selected || [];
      if (roles.some(key => !this.files[key] && !selectedAi.includes(key))) this.error = '请先为三个角色选择源文件或确认 AI 草稿。';
      else {
        let options;
        try { options = settingsFor(message); }
        catch (error) { this.error = error.message; }
        if (options) return this.actions.start({ ...this.files, ...options });
      }
      this.send();
    }
  }

  dispose() {
    this.disposed = true;
    const panel = this.panel;
    this.session?.dispose();
    panel?.dispose();
  }
}

module.exports = { StressPanel };
