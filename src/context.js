'use strict';

// 扩展核心编排：当前题目解析、运行测试、AI、爬取、Companion、面板状态同步。

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');

const config = require('./config');
const engine = require('./engine');
const statement = require('./core/statement');
const companionCore = require('./core/companion');
const ojCore = require('./core/oj');
const problemOrigin = require('./core/problem-origin');
const workspaceCore = require('./core/workspace');
const judge = require('./core/judge');
const diagnosticsCore = require('./core/diagnostics');
const aiCore = require('./core/ai');
const { Store, sourceGroupOf, cleanTests, withLibraryLock, checkedLibraryPath, readJson, writeJson, MAX_TESTS } = require('./core/store');
const { LibraryController } = require('./library-controller');
const { samePath, includesPath } = require('./core/library');
const { CompanionServer, DEFAULT_PORT } = require('./companion-server');
const { ProblemTreeProvider } = require('./tree');
const { AttPanel } = require('./panel');
const { TestsSidebarProvider } = require('./tests-view');
const { KouhuPanel } = require('./kouhu-panel');
const { SettingsPanel } = require('./settings-panel');
const { FIELDS_BY_KEY, SETTING_DEFAULTS, validateSettingsPayload } = require('./settings-schema');
const { GROUP_OPTIONS, SORT_OPTIONS } = require('./core/problem-list');

const AI_TITLES = {
  hint: 'AI 提示',
  debug: 'AI 找错',
  ask: '问 AI',
  editorial: 'AI 题解',
  translate: 'AI 翻译题面',
  generateTests: 'AI 生成测试数据',
  kouhu: '口胡生成代码',
};

const HINT_LEVEL_LABELS = ['方向', '步骤', '伪代码'];

/** 判断一次提交失败是否属于「登录失效 / 未登录」，需要走重新登录并重试的恢复流程。 */
function isAuthFailure(error, message) {
  if (error && error.auth) return true;
  return /登录已失效|未登录|请先登录|请登录|需要登录|登录状态|not\s+logged\s*in|login\s+required|session\s+(?:expired|invalid)/i.test(
    String(message || ''),
  );
}

function dirHasEntries(dir) {
  try {
    return fs.readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

/** 自底向上删除空目录（含空子目录）；只要目录里有任何文件就保留，不碰用户代码。 */
function removeEmptyDirTree(dir) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) removeEmptyDirTree(path.join(dir, entry.name));
  }
  try {
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {
    /* 忽略：目录可能已不存在或无权限 */
  }
}

class Context {
  /** @param {vscode.ExtensionContext} extContext */
  constructor(extContext) {
    this.ext = extContext;
    this.extensionUri = extContext.extensionUri;
    this.resourceRoot = path.join(this.extensionUri.fsPath, 'resources');

    this.output = vscode.window.createOutputChannel('ATT 算法训练');
    this.diagnostics = vscode.languages.createDiagnosticCollection('att');
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.aiStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);

    this.storageRoot = config.storageRoot();
    this.store = new Store({
      root: this.storageRoot,
      onReadError: (error) => {
        this.log(error.message);
        vscode.window.showErrorMessage(error.message);
      },
    });
    this.library = new LibraryController(this);
    this.treeProvider = new ProblemTreeProvider(this);
    this.treeView = null;
    this.panel = new AttPanel(this);
    this.testsView = new TestsSidebarProvider(this);
    this.kouhuPanel = new KouhuPanel(this);
    this.settingsPanel = new SettingsPanel(this);
    this.version = (extContext.extension && extContext.extension.packageJSON && extContext.extension.packageJSON.version) || '';
    this.lensesChanged = new vscode.EventEmitter();
    this._cphInstalled = config.cphSettings().installed;
    this._receiverOverride = null;
    this.companion = new CompanionServer({
      getPort: () => config.companionSettings().port,
      onProblem: (data) => this.receiveCompanion(data),
      onLog: (message) => this.log(message),
      onChange: () => this.updateCompanionUi(),
    });

    this._recentTargets = new Map();
    // 草稿属于侧栏会话。同一文件切题或刷新后会重新解析，不能把失败状态存在临时目标上。
    this._failedTestSaves = new Map();
    this.currentTarget = null;
    this.lastResult = null;
    this.lastSubmit = null;
    this.aiState = null;
    this.aiConfigured = false;
    const savedStatementZoom = Number(extContext.globalState.get('att.statementZoom'));
    this.statementZoom =
      Number.isFinite(savedStatementZoom) && savedStatementZoom >= 0.7 && savedStatementZoom <= 2.2
        ? Math.round(savedStatementZoom * 100) / 100
        : 1;
    this.diagUri = null;
    this._runBusy = false;
    this._submitBusy = false;
    this._busyLabel = '';
    this._loginBrowser = null;
  }

  log(message) {
    const now = new Date();
    const stamp = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    this.output.appendLine(`[${stamp}] ${message}`);
  }

  // webview 的最后一次防抖保存可能晚于编辑器切换。仅允许写回宿主曾解析过的目标。
  get currentTarget() {
    return this._target;
  }

  set currentTarget(target) {
    if (target) {
      this._recentTargets.delete(target.key);
      this._recentTargets.set(target.key, target);
      if (this._recentTargets.size > 6) this._recentTargets.delete(this._recentTargets.keys().next().value);
    }
    this._target = target;
  }

  refreshActiveFile() {
    const current = this.currentTarget;
    if (!current) return;
    const target = this.resolveTarget(vscode.Uri.file(current.filePath));
    if (!target || current.cphSource !== target.cphSource || current.dataPath !== target.dataPath ||
        JSON.stringify([current.problem, current.statementMarkdown]) !== JSON.stringify([target.problem, target.statementMarkdown])) {
      this.currentTarget = target;
      this.lastResult = null;
      if (!target || current.problem.source_url !== target.problem.source_url) {
        this.lastSubmit = null;
        this.aiState = null;
      }
      vscode.commands.executeCommand('setContext', 'att.activeProblem', !!target);
      this.pushState();
      this.lensesChanged.fire();
      this.updateStatusBar();
    }
  }

  // ===== 状态栏 / 侧边栏 =====

  refreshTree() {
    this.treeProvider.refresh();
    this.updateViewDescription();
  }

  updateViewDescription() {
    if (!this.treeView) return;
    const s = this.store.getProgressSummary();
    if (!s.total) {
      this.treeView.description = '还没有题目';
      return;
    }
    const parts = [`已通过 ${s.solved}/${s.total}`];
    if (s.streakDays > 1) parts.push(`连续 ${s.streakDays} 天`);
    this.treeView.description = parts.join(' · ');
  }

  updateStatusBar() {
    if (!config.statusBarVisible()) {
      this.statusBar.hide();
      return;
    }
    this.statusBar.command = 'att.openPanel';
    const aiBusy = !!(this.aiState && this.aiState.status === 'start');
    if (this._runBusy || this._submitBusy || aiBusy) {
      const label = this._runBusy ? this._busyLabel || '运行中…' : this._submitBusy ? this._busyLabel || '提交中…' : this.aiState.title || 'AI 处理中…';
      this.statusBar.text = `$(sync~spin) ${label}`;
      this.statusBar.tooltip = 'ATT 正在处理…';
      this.statusBar.show();
      return;
    }
    const t = this.currentTarget;
    if (!t) {
      this.statusBar.text = '$(book) ATT';
      this.statusBar.tooltip = 'ATT 算法训练：点击打开题目面板';
    } else {
      const solved = t.problem.id > 0 && this.store.isSolved(t.problem.id);
      const title = t.problem.title.length > 22 ? t.problem.title.slice(0, 21) + '…' : t.problem.title;
      this.statusBar.text = `$(beaker) ${solved ? '$(pass-filled) ' : ''}${title}`;
      this.statusBar.tooltip = `${t.problem.title}\n${t.filePath}\n点击打开 / 聚焦题目面板`;
    }
    this.statusBar.show();
  }

  async refreshAiStatus() {
    const cfg = await config.getLLMConfig(this.ext);
    this.aiConfigured = !!(cfg.apiKey || cfg.provider === 'custom');
    if (!config.statusBarVisible()) {
      this.aiStatusBar.hide();
    } else {
      this.aiStatusBar.text = this.aiConfigured ? `$(sparkle) ${cfg.model || 'AI'}` : '$(sparkle) AI 未配置';
      this.aiStatusBar.tooltip = this.aiConfigured
        ? `ATT AI：${cfg.provider} · ${cfg.baseUrl} · ${cfg.model}\n点击修改 API Key`
        : 'ATT AI 尚未配置，点击设置 API Key';
      this.aiStatusBar.command = 'att.ai.setApiKey';
      this.aiStatusBar.show();
    }
    this.kouhuPanel.syncContext();
    if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
    this.pushState();
  }

  // ===== 当前题目解析 =====

  /**
   * @param {vscode.Uri|undefined|null} uri
   * @returns {null | object} 工作目录题目或独立文件题目
   */
  resolveTarget(uri) {
    if (!uri || uri.scheme !== 'file') return null;
    const filePath = path.resolve(uri.fsPath);
    const language = judge.detectLanguage(filePath);
    if (!language) return null;

    const workRoot = path.join(this.storageRoot, 'work');
    const rel = path.relative(workRoot, filePath);
    if (rel && includesPath(workRoot, filePath)) {
      // 工作目录可能是 .att/work/<id>_<slug>/ 或 .att/work/<题单文件夹>/<id>_<slug>/：向上找到含 problem.json 的目录
      let workDir = null;
      let dir = path.dirname(filePath);
      const rootResolved = path.resolve(workRoot);
      for (;;) {
        if (fs.existsSync(path.join(dir, 'problem.json'))) {
          workDir = dir;
          break;
        }
        const current = path.resolve(dir);
        if (samePath(current, rootResolved) || !includesPath(rootResolved, current)) break;
        dir = path.dirname(dir);
      }
      if (!workDir) return null;
      const data = workspaceCore.readWorkdir(workDir);
      if (!data) return null;
      return {
        kind: 'work',
        key: `work:${filePath}`,
        workDir,
        problem: data.problem,
        tests: data.tests,
        statementMarkdown: null,
        testsPath: path.join(workDir, 'tests.json'),
        filePath,
        language,
      };
    }

    // .att/templates 下的模板文件只是普通编辑文件，不进入独立文件模式。
    if (['templates', 'migrations', 'conflicts'].some((dir) => includesPath(path.join(this.storageRoot, dir), filePath))) return null;

    const standalone = workspaceCore.readStandalone(filePath, { ...config.cphSettings(), root: this.storageRoot });
    if (standalone) {
      return {
        kind: 'standalone',
        key: `file:${filePath}`,
        workDir: path.dirname(filePath),
        problem: standalone.problem,
        tests: standalone.tests,
        statementMarkdown: standalone.statementMarkdown,
        testsPath: standalone.testsPath,
        dataPath: standalone.dataPath,
        cphSource: standalone.cphSource,
        filePath,
        language,
      };
    }

    // 独立文件模式：任意源文件（无题面、无题目 json）也可以直接运行与在侧边栏管理测试。
    if (config.standaloneSettings().enabled) {
      const plain = workspaceCore.readPlainFile(filePath, { root: this.storageRoot });
      return {
        kind: 'plain',
        key: `file:${filePath}`,
        workDir: path.dirname(filePath),
        problem: {
          id: 0,
          title: path.basename(filePath),
          difficulty: '',
          tags: [],
          description: '',
          input_format: '',
          output_format: '',
          constraints: '',
          time_limit: 0,
          memory_limit: 0,
          tests: plain.tests,
        },
        tests: plain.tests,
        statementMarkdown: plain.statementMarkdown,
        testsPath: plain.testsPath,
        filePath,
        language,
      };
    }
    return null;
  }

  // CodeLens 传入的是 document.uri；确保运行 / 提交作用在点击的那个文件上。
  ensureTargetFor(uri) {
    if (!uri || !uri.fsPath) return this.currentTarget;
    const current = this.currentTarget;
    if (current && samePath(current.filePath, uri.fsPath)) return current;
    const target = this.resolveTarget(uri);
    if (!target) return null;
    this.currentTarget = target;
    this.lastResult = null;
    this.lastSubmit = null;
    this.aiState = null;
    vscode.commands.executeCommand('setContext', 'att.activeProblem', true);
    this.pushState();
    this.updateStatusBar();
    return target;
  }

  syncActive() {
    const editor = vscode.window.activeTextEditor;
    const uri = editor && editor.document ? editor.document.uri : null;
    const target = this.resolveTarget(uri);
    const newKey = target ? target.key : null;
    const oldKey = this.currentTarget ? this.currentTarget.key : null;
    if (newKey !== oldKey || target?.problem.source_url !== this.currentTarget?.problem.source_url) {
      this.lastResult = null;
      this.lastSubmit = null;
      this.aiState = null;
    } else if (target && workspaceCore.testsRevision(target.tests) !== workspaceCore.testsRevision(this.currentTarget.tests)) {
      this.lastResult = null;
    }
    this.currentTarget = target;
    vscode.commands.executeCommand('setContext', 'att.activeProblem', !!target);
    this.pushState();
    this.updateStatusBar();
  }

  // ===== 面板状态 =====

  buildState() {
    const summary = this.store.getProgressSummary();
    const base = {
      stats: summary,
      aiConfigured: this.aiConfigured,
      companion: this.companionState(),
      busy: this._runBusy ? this._busyLabel || '运行中…' : '',
    };
    const t = this.currentTarget;
    if (!t) return { ...base, empty: true };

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
      canCphSubmit: oj === 'codeforces' && this.canCphSubmit(),
      group: isPlain ? '' : sourceGroupOf(t.problem),
      statementMarkdown: markdown,
      statementZoom: this.statementZoom,
      tests: t.tests,
      language: t.language,
      languageLabel: judge.languageLabel(t.language),
      fileName: path.basename(t.filePath),
      filePath: t.filePath,
      panelLayout: config.panelSettings().layout,
      solved: t.problem.id > 0 ? this.store.isSolved(t.problem.id) : false,
      ai: this.aiState,
    };
  }

  pushState() {
    this.testsView.update(this.buildTestsViewState());
    if (this.kouhuPanel.exists) this.kouhuPanel.syncContext();
    if (!this.panel.exists) return;
    this.panel.post({ type: 'state', state: this.buildState() });
  }

  toast(level, message) {
    this.panel.post({ type: 'toast', level, message });
    this.testsView.post({ type: 'toast', level, message });
  }

  /** 更新最近一次 OJ 提交状态并推送到侧边栏「测试」视图。 */
  setSubmitState(t, patch) {
    if (!t || t.key !== this.currentTarget?.key) return;
    const prev = this.lastSubmit && this.lastSubmit.key === t.key ? this.lastSubmit : {};
    this.lastSubmit = { ...prev, key: t.key, ...patch };
    this.testsView.update(this.buildTestsViewState());
  }

  /** 侧边栏「测试」视图状态：当前题目 + 测试 + 完整运行结果 + OJ 提交结果 + 提交入口信息。 */
  buildTestsViewState() {
    const t = this.currentTarget;
    if (!t) return { empty: true, key: '__empty__' };
    const result = this.lastResult && this.lastResult.key === t.key ? this.lastResult : null;
    const submission = this.lastSubmit && this.lastSubmit.key === t.key ? this.lastSubmit : null;
    const ref = t.problem.source_url ? ojCore.parseProblemUrl(String(t.problem.source_url)) : null;
    const oj = ref ? ref.oj : '';
    const busy = this._runBusy ? this._busyLabel || '运行中…' : this._submitBusy ? this._busyLabel || '提交中…' : '';
    return {
      empty: false,
      key: t.key,
      title: t.problem.title,
      testsFile: t.kind === 'work' ? 'tests.json' : '全局目录 standalone/',
      cphSource: t.cphSource,
      revision: workspaceCore.testsRevision(t.tests),
      languageLabel: judge.languageLabel(t.language),
      oj,
      ojLabel: oj ? ojCore.ojLabel(oj) : '',
      canSubmit: !!oj,
      autoSubmit: !!(oj && ojCore.supportsAutoSubmit(oj)),
      submitBusy: this._submitBusy,
      tests: t.tests,
      result: result
        ? {
            ...result,
            cases: (Array.isArray(result.cases) ? result.cases : []).map((item) => ({ ...item })),
          }
        : null,
      submission: submission ? { ...submission } : null,
      busy,
    };
  }

  ojLabelOf(url) {
    const ref = url ? ojCore.parseProblemUrl(String(url)) : null;
    return ref ? ojCore.ojLabel(ref.oj) : '';
  }

  async handleTestsViewMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'save') {
      const target = this._recentTargets.get(message.key);
      if (!target) {
        this._failedTestSaves.set(message.key, message.seq);
        this.testsView.post({ type: 'saved', key: message.key, seq: message.seq, ok: false });
        return this.toast('warn', '原题已关闭，未写入其他题目的测试。');
      }
      const ownPrevious = message.previous && target.lastSaveSeq === message.previous;
      const revision = ownPrevious ? target.lastSaveRevision : message.revision;
      const ok = this.handleSaveTests(message.tests, false, target, revision);
      if (ok) {
        this._failedTestSaves.delete(target.key);
        target.lastSaveSeq = message.seq;
        target.lastSaveRevision = workspaceCore.testsRevision(target.tests);
      } else {
        this._failedTestSaves.set(target.key, message.seq);
      }
      // 失败时重试仍以本次编辑的起点为准，不认可其他窗口刚写入的版本。
      this.testsView.post({ type: 'saved', key: message.key, ok, seq: message.seq, revision: ok ? target.lastSaveRevision : revision });
      if (ok && target === this.currentTarget) this.pushState();
      return;
    }
    if (['run', 'runIndex', 'submit', 'followCph'].includes(message.type) &&
        (message.key !== this.currentTarget?.key || this._failedTestSaves.has(message.key))) return;
    switch (message.type) {
      case 'ready':
        this._failedTestSaves.clear();
        this.testsView.refresh();
        break;
      case 'run':
        await this.runTests({});
        break;
      case 'followCph':
        await this.followCphTests();
        break;
      case 'reloadTests': {
        const t = this.currentTarget;
        if (!t || message.key !== t.key || !this._failedTestSaves.has(t.key)) return;
        const failedSeq = this._failedTestSaves.get(t.key);
        const pick = await vscode.window.showWarningMessage('放弃侧栏未保存的编辑并读取磁盘版本？', {
          modal: true, detail: '请先复制需要保留的内容。已有的冲突副本会保留。\n' + t.filePath,
        }, '读取磁盘版本');
        if (pick !== '读取磁盘版本' || this.currentTarget?.key !== t.key ||
            !this._failedTestSaves.has(t.key) || this._failedTestSaves.get(t.key) !== failedSeq) return;
        try {
          const disk = readJson(t.testsPath, undefined);
          if (disk !== undefined && !Array.isArray(disk?.tests) && !(t.kind !== 'work' && disk?.followCph === true)) {
            throw new Error('测试文件格式异常，请备份并修复 ' + t.testsPath);
          }
          const target = this.resolveTarget(vscode.Uri.file(t.filePath));
          if (target?.key !== t.key) throw new Error('原文件已变动，请重新打开题目');
          this.currentTarget = target;
          this.lastResult = null;
          this.testsView.post({ type: 'reloaded', seq: message.seq, state: this.buildTestsViewState() });
          this.lensesChanged.fire();
          this.pushState();
        } catch (error) {
          vscode.window.showWarningMessage('读取失败：' + error.message);
        }
        break;
      }
      case 'reloadApplied':
        // 确认对话框期间可能继续编辑或切题。只有侧栏已接收磁盘版本，才允许快捷键使用它。
        if (this._failedTestSaves.get(message.key) === message.seq) this._failedTestSaves.delete(message.key);
        break;
      case 'runIndex': {
        const index = Number(message.index);
        if (Number.isInteger(index) && index >= 0) await this.runTests({ singleIndex: index });
        break;
      }
      case 'submit':
        if (message.method === 'browser') await this.submitBrowser();
        else await this.submitAuto();
        break;
      case 'openPanel':
        this.panel.ensure(true);
        if (message.tab) this.panel.showTab(message.tab);
        break;
      case 'openExternal':
        await this.openExternalUrl(message.url);
        break;
      case 'command':
        if (['att.openProblem', 'att.crawl', 'att.openPanel', 'att.settings.open', 'att.tests.open'].includes(message.name)) {
          await vscode.commands.executeCommand(message.name);
        }
        break;
      default:
        break;
    }
  }

  async openTestsView() {
    try {
      await vscode.commands.executeCommand('workbench.view.extension.att');
      await vscode.commands.executeCommand('att.tests.focus');
    } catch (error) {
      this.log('打开测试侧边栏失败：' + (error && error.message ? error.message : error));
    }
    this.testsView.refresh();
  }

  openSettingsPanel() {
    this.settingsPanel.ensure(false);
  }

  // ===== 文件读写 =====

  async readSource(filePath) {
    const open = vscode.workspace.textDocuments.find((doc) => doc.uri.scheme === 'file' && samePath(doc.uri.fsPath, filePath));
    if (open) return open.getText();
    return fs.promises.readFile(filePath, 'utf8');
  }

  readTemplateText(language) {
    return config.templateText(language);
  }

  /** 当前题面布局（供面板与设置面板使用）。 */
  panelLayout() {
    return config.panelSettings().layout;
  }

  /** 默认把题面面板放在哪一列（新建面板时用）。 */
  defaultPanelColumn() {
    const layout = config.panelSettings().layout;
    if (layout === 'same') return vscode.ViewColumn.Active;
    if (layout === 'left') return vscode.ViewColumn.One;
    return vscode.ViewColumn.Beside;
  }

  /** 根据布局返回当前源文件应在的列。 */
  sourceViewColumn() {
    return config.panelSettings().layout === 'left' ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
  }

  /** 打开源文件并按 att.panel.layout 排列题面与代码（right：代码左/题面右；left：题面左/代码右；same：同一标签组）。 */
  async showSourceAndPanel(filePath, { tab = 'statement' } = {}) {
    const layout = config.panelSettings().layout;
    const autoOpen = config.autoOpenPanel();
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
    if (layout === 'left' && autoOpen) {
      this.panel.ensure(true, vscode.ViewColumn.One);
      await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Two, preserveFocus: false });
    } else if (layout === 'same' && autoOpen) {
      await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
      this.panel.ensure(true, vscode.ViewColumn.One);
    } else {
      await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
      if (autoOpen) this.panel.ensure(true, vscode.ViewColumn.Two);
    }
    if (autoOpen) this.panel.showTab(tab);
  }

  /** 循环切换题面与代码的左右排列（右侧 → 左侧 → 同标签组）。 */
  async cyclePanelLayout() {
    const order = ['right', 'left', 'same'];
    const current = config.panelSettings().layout;
    const next = order[(order.indexOf(current) + 1) % order.length];
    await config.cfg().update('panel.layout', next, vscode.ConfigurationTarget.Global);
    const labels = { right: '代码在左、题面在右', left: '题面在左、代码在右', same: '题面与代码同一标签组' };
    this.log(`题面布局切换为：${labels[next]}`);
    if (this.currentTarget) {
      try {
        await this.showSourceAndPanel(this.currentTarget.filePath, { tab: 'statement' });
      } catch (error) {
        this.log('应用题面布局失败：' + (error && error.message ? error.message : error));
      }
      this.syncActive();
    } else {
      this.panel.ensure(true);
    }
    this.pushState();
    vscode.window.setStatusBarMessage(`$(layout) 题面布局：${labels[next]}`, 3000);
  }

  /** 侧边栏题库视图配置（分类方式 / 排序 / 隐藏已通过）。 */
  problemViewConfig() {
    return config.problemsSettings();
  }

  /** 快速切换题库分类方式、排序方式与隐藏已通过。 */
  async problemViewOptions() {
    const settings = this.problemViewConfig();
    const items = [];
    items.push({ label: '分类方式', kind: vscode.QuickPickItemKind.Separator });
    for (const [value, label] of GROUP_OPTIONS) {
      items.push({ label: `${settings.groupBy === value ? '$(check)' : '$(list-tree)'} ${label}`, description: settings.groupBy === value ? '当前' : '', group: 'groupBy', value });
    }
    items.push({ label: '排序方式', kind: vscode.QuickPickItemKind.Separator });
    for (const [value, label] of SORT_OPTIONS) {
      items.push({ label: `${settings.sortBy === value ? '$(check)' : '$(sort-precedence)'} ${label}`, description: settings.sortBy === value ? '当前' : '', group: 'sortBy', value });
    }
    items.push({ label: '显示过滤', kind: vscode.QuickPickItemKind.Separator });
    items.push({
      label: `${settings.hideSolved ? '$(check)' : '$(circle-outline)'} 隐藏已通过题目`,
      description: settings.hideSolved ? '当前：已隐藏' : '当前：显示全部',
      group: 'hideSolved',
      value: !settings.hideSolved,
    });
    const pick = await vscode.window.showQuickPick(items, {
      title: 'ATT · 题库分类与排序',
      placeHolder: '选择分类方式 / 排序方式 / 是否隐藏已通过（立即生效）',
    });
    if (!pick || !pick.group) return;
    await config.cfg().update(`problems.${pick.group}`, pick.value, vscode.ConfigurationTarget.Global);
    this.refreshTree();
    const labels = { groupBy: '分类方式', sortBy: '排序方式', hideSolved: '隐藏已通过' };
    vscode.window.setStatusBarMessage(`$(check) 已更新题库${labels[pick.group]}`, 2500);
  }

  /** 设置某道题的自定义分类（题库侧边栏右键「设置分类…」）。 */
  async setProblemCategory(arg) {
    const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
    const problem = this.store.getProblem(id);
    if (!problem) return;
    const current = String(problem.category || '').trim();
    const existing = this.store.categories().filter((name) => name !== current);
    const items = [];
    items.push({ label: '$(edit) 输入新的分类名…', description: current ? `当前：${current}` : '例如：DP 专项 / 补题 / 比赛', action: 'input' });
    for (const name of existing) items.push({ label: `$(folder) ${name}`, action: 'set', value: name });
    if (current) items.push({ label: '$(clear-all) 清除分类', description: `移出「${current}」`, action: 'clear' });
    const pick = await vscode.window.showQuickPick(items, {
      title: `设置分类 · ${problem.title}`,
      placeHolder: '选择已有分类、输入新分类，或清除分类（Esc 取消）',
    });
    if (!pick) return;
    let category = '';
    if (pick.action === 'set') category = pick.value;
    else if (pick.action === 'clear') category = '';
    else {
      const input = await vscode.window.showInputBox({
        title: `设置分类 · ${problem.title}`,
        prompt: '自定义分类名（留空并回车 = 清除分类）',
        value: current,
        placeHolder: '例如：DP 专项 / 补题 / 比赛',
        ignoreFocusOut: true,
      });
      if (input === undefined) return;
      category = input.trim();
    }
    this.store.updateProblem(id, { category });
    this.refreshTree();
    this.pushState();
    vscode.window.setStatusBarMessage(category ? `$(folder) 已归入分类「${category}」` : `$(circle-slash) 已清除「${problem.title}」的分类`, 2500);
  }

  /** 题目保存到别的题单（右键「保存到题单…」）：可新建自定义题单，也可保存到已有题单或从额外题单移出。 */
  async saveProblemToList(arg) {
    const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
    const problem = this.store.getProblem(id);
    if (!problem) return;
    const lists = this.store.lists();
    const primaryKey = problem.listKey || '';
    const collections = Array.isArray(problem.collections) ? problem.collections : [];
    const items = [];
    items.push({ label: '$(add) 新建题单并保存…', description: '输入新题单名称，创建后把这道题保存进去', action: 'new' });
    for (const list of lists) {
      const isPrimary = list.key === primaryKey;
      const saved = isPrimary || collections.includes(list.key);
      items.push({
        label: `${saved ? '$(check)' : '$(library)'} ${list.name}`,
        description: isPrimary ? '来源题单（爬取时自动归入）' : saved ? '已保存到该题单 · 选择可移出' : `保存到该题单${list.url ? ' · ' + list.url : ''}`,
        action: saved && !isPrimary ? 'remove' : isPrimary ? 'primary' : 'add',
        listKey: list.key,
      });
    }
    if (collections.length) items.push({ label: '$(trash) 移出全部自定义题单', description: `当前额外保存在 ${collections.length} 个题单中`, action: 'clear' });
    const pick = await vscode.window.showQuickPick(items, {
      title: `保存到题单 · ${problem.title}`,
      placeHolder: '选择题单：已保存的可移出，未保存的保存进去；也可新建题单（Esc 取消）',
    });
    if (!pick) return;
    const finish = (list, message) => {
      this.refreshTree();
      this.pushState();
      const workDir = this.store.findWorkDir(problem.id);
      if (workDir) {
        const updated = this.store.getProblem(problem.id);
        if (updated) this.refreshWorkdirCaches(workDir, updated);
      }
      vscode.window.showInformationMessage(message);
    };
    if (pick.action === 'new') {
      const name = await vscode.window.showInputBox({
        title: `新建题单 · ${problem.title}`,
        prompt: '题单名称（例如：DP 专项 / 补题 / 寒假训练）',
        placeHolder: '题单名称',
        ignoreFocusOut: true,
      });
      if (name === undefined) return;
      const clean = name.trim();
      if (!clean) {
        vscode.window.showWarningMessage('题单名称不能为空');
        return;
      }
      let list;
      try {
        list = this.store.createList(clean);
      } catch (error) {
        vscode.window.showErrorMessage(error.message || String(error));
        return;
      }
      this.store.addProblemToCollection(problem.id, list.key);
      finish(list, `已保存「${problem.title}」到题单「${list.name}」。`);
      return;
    }
    if (pick.action === 'primary') {
      vscode.window.showInformationMessage(`「${problem.title}」来自题单「${problem.listName || pick.label}」，已默认归入，无需重复保存。`);
      return;
    }
    if (pick.action === 'add') {
      const list = this.store.getList(pick.listKey);
      this.store.addProblemToCollection(problem.id, pick.listKey);
      finish(list, `已保存「${problem.title}」到题单「${list ? list.name : pick.listKey}」。`);
    } else if (pick.action === 'remove') {
      const list = this.store.getList(pick.listKey);
      this.store.removeProblemFromCollection(problem.id, pick.listKey);
      finish(list, `已把「${problem.title}」移出题单「${list ? list.name : pick.listKey}」。`);
    } else if (pick.action === 'clear') {
      this.store.updateProblem(problem.id, { collections: [] });
      finish(null, `已把「${problem.title}」移出全部自定义题单（来源题单保留）。`);
    }
  }

  /** 打开某个题单的工作文件夹（.att/work/<题单文件夹>/），不存在时先创建。 */
  async openListFolder(listKey) {
    let key = typeof listKey === 'string' ? listKey : listKey && (listKey.listKey || listKey.id);
    if (!key) {
      const lists = this.store.lists();
      if (!lists.length) {
        vscode.window.showInformationMessage('还没有题单：爬取一个题单 / 比赛，或右键题目「保存到题单…」新建。');
        return;
      }
      const pick = await vscode.window.showQuickPick(
        lists.map((list) => ({ label: `$(library) ${list.name}`, description: `.att/work/${list.folder}/`, key: list.key })),
        { title: '打开题单文件夹', placeHolder: '选择题单' },
      );
      if (!pick) return;
      key = pick.key;
    }
    const list = this.store.getList(key);
    if (!list) {
      vscode.window.showWarningMessage('没有找到该题单（可能尚未爬取或已删除）');
      return;
    }
    const dir = path.join(this.store.workRoot, list.folder || problemOrigin.listFolderForKey(list.key));
    fs.mkdirSync(dir, { recursive: true });
    await vscode.env.openExternal(vscode.Uri.file(dir));
  }

  // ===== 自定义文件夹（题库侧边栏「按文件夹」分组） =====
  // 文件夹记录存在 .att/folders.json；磁盘目录镜像为 .att/work/<一级>/<二级>/.../<题目工作目录>/。
  // 新建 / 重命名 / 拖拽移动都会同步磁盘目录名与其中题目的工作路径；重命名题目与题单同理。

  /** 题库当前选中的题目 id（多选时取整组选中项，否则取右键的那一道）。 */
  selectedProblemIds(arg) {
    const ids = [];
    const push = (value) => {
      const id = Number(value);
      if (Number.isSafeInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
    };
    const isProblemNode = (node) => !!node && node.kind === 'problem' && !!node.problem;
    if (isProblemNode(arg)) {
      const selection = (this.treeView && Array.isArray(this.treeView.selection) ? this.treeView.selection : []).filter(isProblemNode);
      const inSelection = selection.some((node) => node.problem.id === arg.problem.id);
      if (inSelection && selection.length > 1) selection.forEach((node) => push(node.problem.id));
      else push(arg.problem.id);
    } else if (arg && typeof arg === 'object' && arg.problemId !== undefined) {
      push(arg.problemId);
    } else if (typeof arg === 'number') {
      push(arg);
    }
    return ids;
  }

  /** 把路径移动到新位置：优先用 WorkspaceEdit（VS Code 会同步更新已打开的编辑器标签），失败回退到 fs.renameSync。 */
  async movePathOnDisk(oldPath, newPath) {
    if (!oldPath || !newPath || path.resolve(oldPath) === path.resolve(newPath)) return;
    fs.mkdirSync(path.dirname(newPath), { recursive: true });
    try {
      const edit = new vscode.WorkspaceEdit();
      edit.renameFile(vscode.Uri.file(oldPath), vscode.Uri.file(newPath));
      const applied = await vscode.workspace.applyEdit(edit);
      if (!applied) throw new Error('applyEdit 返回 false');
    } catch (error) {
      if (fs.existsSync(oldPath)) fs.renameSync(oldPath, newPath);
      else throw error;
    }
  }

  /** 工作目录移走后，向上清理 .att/work 内变空的旧父目录（只删空目录，不碰任何文件与 workRoot 本身）。 */
  cleanupEmptyParents(oldPath, newPath) {
    if (!oldPath || !newPath) return;
    const workRoot = path.resolve(this.store.workRoot);
    const newParent = path.resolve(path.dirname(newPath));
    let dir = path.resolve(path.dirname(oldPath));
    while (dir !== workRoot && dir.startsWith(workRoot + path.sep) && dir !== newParent) {
      try {
        if (fs.readdirSync(dir).length > 0) break;
        fs.rmdirSync(dir);
      } catch {
        break;
      }
      dir = path.dirname(dir);
    }
  }

  workdirOptions() {
    return { writeCphCache: config.cphSettings().writeCphCache, onWarning: (message) => this.log(message) };
  }

  // 移动后仅按新路径重建 ATT 快照；旧 .prob 与用户文件保留在原目录中。
  refreshWorkdirCaches(workDir, problem) {
    if (!workDir || !fs.existsSync(workDir)) return;
    this.store.transaction(() => {
      const current = this.store.getProblem(problem.id);
      if (current) workspaceCore.updateWorkdir(checkedLibraryPath(this.storageRoot, workDir), current, this.workdirOptions());
    });
  }

  /** 某个父文件夹下（或某个网站来源 / 顶层下）、使用指定名称时对应的磁盘目录（不保证存在）。 */
  folderDiskDirFor(parentId, name, scope = '') {
    const parent = String(parentId || '').trim();
    const parts = parent ? this.store.folderSegments(parent) : scope ? [problemOrigin.siteScopeDirName(scope)] : [];
    return path.join(this.store.workRoot, ...parts, problemOrigin.safeDirName(name, 'folder'));
  }

  folderAndDescendantIds(folderId) {
    const ids = new Set([folderId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of this.store.folders()) {
        if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
          ids.add(folder.id);
          changed = true;
        }
      }
    }
    return [...ids];
  }

  /** 文件夹重命名 / 移动后，刷新归属其中题目的 .cph 缓存（路径变了）。 */
  refreshFolderWorkdirCaches(folderIds) {
    const ids = new Set(Array.isArray(folderIds) ? folderIds : [folderIds]);
    if (!ids.size) return;
    for (const problem of this.store.problems()) {
      if (!problem.folderId) continue;
      if (!this.store.folderChain(problem.folderId).some((folder) => ids.has(folder.id))) continue;
      const saved = this.store.getProblem(problem.id);
      if (!saved) continue;
      const workDir = this.store.findWorkDir(saved.id) || this.store.workDirFor(saved);
      this.refreshWorkdirCaches(workDir, saved);
    }
  }

  /**
   * 新建文件夹。
   * arg 为文件夹节点 / folderId 字符串时在其下建子文件夹；
   * arg 为网站来源节点（如「牛客」）时在该来源下建专属文件夹；
   * 不传（或 options.topLevel）则在最外层建顶层文件夹。
   * 新建不会改变当前的分类方式（默认仍按网站来源分类）。
   */
  async createFolderInteractive(arg, options = {}) {
    let parentId = '';
    let scope = '';
    let siteLabel = '';
    if (!options.topLevel) {
      if (typeof arg === 'string') parentId = arg;
      else if (arg && typeof arg === 'object') {
        if (arg.folderId) parentId = arg.folderId;
        else if (arg.mode === 'origin' && arg.site && !arg.contestKey) {
          scope = String(arg.site);
          siteLabel = arg.group || problemOrigin.siteLabelOf(scope);
        }
      }
    }
    const parent = parentId ? this.store.getFolder(parentId) : null;
    if (parentId && !parent) {
      vscode.window.showWarningMessage('父文件夹不存在（可能已被删除）');
      return null;
    }
    if (parent) scope = String(parent.scope || '');
    const scopeLabel = scope ? siteLabel || problemOrigin.siteLabelOf(scope) : '';
    const title = parent ? `新建子文件夹 · ${this.store.folderLabel(parent.id)}` : scope ? `新建文件夹 · ${scopeLabel}` : '新建文件夹';
    const prompt = parent
      ? '子文件夹名称（同步在 .att/work 下创建同名目录，可随时重命名）'
      : scope
        ? `文件夹名称（显示在「${scopeLabel}」下来存题目，同步在 .att/work/${problemOrigin.siteScopeDirName(scope)}/ 下创建目录）`
        : '文件夹名称（显示在题库最外层，同步在 .att/work 下创建同名目录，可随时重命名）';
    const name = await vscode.window.showInputBox({
      title,
      prompt,
      placeHolder: scope ? '例如：面试高频 / 补题' : '例如：DP 专项 / 图论 / 补题',
      validateInput: (value) => {
        const base = this.store.validateFolderName(value, { parentId, scope });
        if (base) return base;
        const diskDir = this.folderDiskDirFor(parentId, value, scope);
        if (fs.existsSync(diskDir) && dirHasEntries(diskDir)) return '.att/work 下已存在同名非空文件夹';
        return '';
      },
      ignoreFocusOut: true,
    });
    if (name === undefined) return null;
    const clean = name.trim();
    const error = this.store.validateFolderName(clean, { parentId, scope });
    if (error) {
      vscode.window.showWarningMessage(error);
      return null;
    }
    const diskDir = this.folderDiskDirFor(parentId, clean, scope);
    if (fs.existsSync(diskDir) && dirHasEntries(diskDir)) {
      vscode.window.showErrorMessage(`.att/work 下已存在非空文件夹「${path.relative(this.store.workRoot, diskDir)}」，请换一个名称。`);
      return null;
    }
    let created;
    try {
      created = this.store.createFolder(clean, parentId, scope);
    } catch (err) {
      vscode.window.showErrorMessage(err.message || String(err));
      return null;
    }
    const dir = this.store.folderDiskDir(created.id);
    if (dir) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch (err) {
        this.log(`创建文件夹目录失败（${dir}）：${err && err.message ? err.message : err}`);
      }
    }
    this.refreshTree();
    this.pushState();
    vscode.window.setStatusBarMessage(`$(new-folder) 已新建文件夹「${this.store.folderLabel(created.id)}」`, 3000);
    this.log(`新建文件夹：${this.store.folderLabel(created.id)}（${dir || ''}）`);
    return created;
  }

  /** 重命名自定义文件夹（任意层级）：同步改名 .att/work 下的目录与其中题目的工作路径。 */
  async renameFolder(arg) {
    const folderId = typeof arg === 'string' ? arg : arg && arg.folderId;
    const folder = folderId ? this.store.getFolder(folderId) : null;
    if (!folder) {
      vscode.window.showWarningMessage('没有找到该文件夹（可能已被删除）');
      return;
    }
    const oldLabel = this.store.folderLabel(folder.id);
    const oldDir = this.store.folderDiskDir(folder.id);
    const name = await vscode.window.showInputBox({
      title: `重命名文件夹 · ${oldLabel}`,
      prompt: '新的文件夹名称（同步重命名 .att/work 下的目录与其中题目的工作目录）',
      value: folder.name,
      validateInput: (value) => {
        const base = this.store.validateFolderName(value, { parentId: folder.parentId, excludeId: folder.id, scope: folder.scope });
        if (base) return base;
        if (String(value || '').trim() === folder.name) return '';
        const diskDir = this.folderDiskDirFor(folder.parentId, value, folder.scope);
        if (diskDir && path.resolve(diskDir) !== path.resolve(oldDir) && fs.existsSync(diskDir) && dirHasEntries(diskDir)) {
          return '.att/work 下已存在同名非空文件夹';
        }
        return '';
      },
      ignoreFocusOut: true,
    });
    if (name === undefined) return;
    const clean = name.trim();
    const error = this.store.validateFolderName(clean, { parentId: folder.parentId, excludeId: folder.id, scope: folder.scope });
    if (error) {
      vscode.window.showWarningMessage(error);
      return;
    }
    if (clean === folder.name) return;

    const newDir = this.folderDiskDirFor(folder.parentId, clean, folder.scope);
    const diskChanged = path.resolve(oldDir) !== path.resolve(newDir);
    if (diskChanged && fs.existsSync(newDir)) {
      if (dirHasEntries(newDir)) {
        vscode.window.showErrorMessage(`.att/work 下已存在非空文件夹，无法重命名：${path.relative(this.store.workRoot, newDir)}`);
        return;
      }
      try {
        fs.rmdirSync(newDir);
      } catch {
        /* 忽略 */
      }
    }
    try {
      this.store.renameFolder(folder.id, clean);
    } catch (err) {
      vscode.window.showErrorMessage(err.message || String(err));
      return;
    }
    if (diskChanged && fs.existsSync(oldDir)) {
      try {
        await this.movePathOnDisk(oldDir, newDir);
      } catch (err) {
        try {
          this.store.renameFolder(folder.id, folder.name);
        } catch {
          /* 忽略回滚失败 */
        }
        vscode.window.showErrorMessage('重命名文件夹目录失败：' + (err && err.message ? err.message : err));
        return;
      }
    }
    this.refreshFolderWorkdirCaches(this.folderAndDescendantIds(folder.id));
    this.refreshTree();
    this.syncActive();
    this.pushState();
    vscode.window.setStatusBarMessage(`$(edit) 已重命名文件夹为「${this.store.folderLabel(folder.id)}」`, 3000);
    this.log(`重命名文件夹：${oldLabel} → ${this.store.folderLabel(folder.id)}（${oldDir} → ${newDir}）`);
  }

  /** 删除自定义文件夹（及子文件夹）：题目回到未归档；磁盘上的代码保留，仅清理空目录。 */
  async deleteFolder(arg) {
    const folderId = typeof arg === 'string' ? arg : arg && arg.folderId;
    const folder = folderId ? this.store.getFolder(folderId) : null;
    if (!folder) {
      vscode.window.showWarningMessage('没有找到该文件夹（可能已被删除）');
      return;
    }
    const label = this.store.folderLabel(folder.id);
    const allIds = this.folderAndDescendantIds(folder.id);
    const problemCount = this.store.problems().filter((problem) => problem.folderId && allIds.includes(problem.folderId)).length;
    const diskDir = this.store.folderDiskDir(folder.id);
    const pick = await vscode.window.showWarningMessage(
      `删除文件夹「${label}」？`,
      {
        modal: true,
        detail: `将移除该文件夹及其中 ${allIds.length - 1} 个子文件夹的整理结构${problemCount ? `，${problemCount} 道题回到「未归档」` : ''}；.att/work 下的代码文件不会删除${diskDir ? '（空目录会一并清理）' : ''}。`,
      },
      '删除',
    );
    if (pick !== '删除') return;
    const result = this.store.removeFolder(folder.id);
    if (!result) return;
    if (diskDir) removeEmptyDirTree(diskDir);
    this.refreshTree();
    this.pushState();
    vscode.window.setStatusBarMessage(`$(trash) 已删除文件夹「${label}」${result.cleared ? `（${result.cleared} 道题回到未归档）` : ''}`, 3000);
    this.log(`删除文件夹：${label}（子文件夹 ${result.removed.length - 1} 个，题目回到未归档 ${result.cleared} 道）`);
  }

  /** 在文件管理器中打开某个自定义文件夹对应的 .att/work 目录（不存在时创建）。 */
  async openFolderDisk(arg) {
    const folderId = typeof arg === 'string' ? arg : arg && arg.folderId;
    const folder = folderId ? this.store.getFolder(folderId) : null;
    if (!folder) {
      vscode.window.showInformationMessage('没有找到该文件夹（可能已被删除）');
      return;
    }
    const dir = this.store.folderDiskDir(folder.id);
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    await vscode.env.openExternal(vscode.Uri.file(dir));
  }

  /** 把题目移动到某个自定义文件夹（folderId 为空 = 移出到未归档），同步移动 .att/work 下的工作目录。 */
  async moveProblemsToFolder(ids, folderId) {
    const targetId = folderId && this.store.getFolder(folderId) ? folderId : '';
    const targetLabel = targetId ? this.store.folderLabel(targetId) : '未归档';
    const uniqueIds = [...new Set((Array.isArray(ids) ? ids : [ids]).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
    if (!uniqueIds.length) return;
    const moved = [];
    const skipped = [];
    for (const id of uniqueIds) {
      const problem = this.store.getProblem(id);
      if (!problem) continue;
      if ((problem.folderId || '') === targetId) continue;
      const oldDir = this.store.findWorkDir(problem.id);
      const candidate = { ...problem, folderId: targetId };
      const newDir = this.store.workDirFor(candidate);
      const needsMove = !!oldDir && path.resolve(oldDir) !== path.resolve(newDir);
      if (needsMove && fs.existsSync(newDir)) {
        skipped.push(problem.title);
        continue;
      }
      if (needsMove) {
        try {
          await this.movePathOnDisk(oldDir, newDir);
        } catch (error) {
          skipped.push(problem.title);
          this.log(`移动工作目录失败（${problem.title}）：${error && error.message ? error.message : error}`);
          continue;
        }
        this.cleanupEmptyParents(oldDir, newDir);
      }
      const updated = this.store.setProblemFolder(problem.id, targetId);
      if (!updated) continue;
      const workDir = this.store.findWorkDir(problem.id) || newDir;
      if (needsMove) this.refreshWorkdirCaches(workDir, updated);
      moved.push(problem.title);
    }
    this.refreshTree();
    this.syncActive();
    this.pushState();
    if (moved.length) {
      vscode.window.setStatusBarMessage(`$(folder) 已把 ${moved.length} 道题移动到「${targetLabel}」`, 3000);
      this.log(`题目移动到「${targetLabel}」：${moved.length} 道${skipped.length ? `，跳过 ${skipped.length} 道` : ''}`);
    }
    if (skipped.length) {
      vscode.window.showWarningMessage(
        `有 ${skipped.length} 道题未能移动（目标文件夹里已有同名工作目录或移动失败）：${skipped.slice(0, 3).join('、')}${skipped.length > 3 ? ' 等' : ''}`,
      );
    }
  }

  /** 右键题目「移动到文件夹…」：选择目标文件夹（可现场新建，或移出到未归档），支持多选批量移动。 */
  async moveProblemToFolderInteractive(arg) {
    const ids = this.selectedProblemIds(arg);
    if (!ids.length) {
      vscode.window.showWarningMessage('请先在左侧「题库」中右键一道题目（可多选），再选择「移动到文件夹…」。');
      return;
    }
    const folders = this.store.folders();
    const items = [{ label: '$(new-folder) 新建文件夹并移入…', description: '输入新文件夹名称后把题目放进去', action: 'new' }];
    const walk = (parentId, depth) => {
      for (const folder of folders.filter((item) => (item.parentId || '') === parentId)) {
        items.push({
          label: `${'  '.repeat(depth)}$(folder) ${folder.name}`,
          description: this.store.folderLabel(folder.id),
          action: 'move',
          folderId: folder.id,
        });
        walk(folder.id, depth + 1);
      }
    };
    walk('', 0);
    items.push({ label: '$(archive) 未归档', description: '移出文件夹（工作目录回到题单文件夹或 .att/work 根目录）', action: 'move', folderId: '' });
    const pick = await vscode.window.showQuickPick(items, {
      title: `移动到文件夹 · ${ids.length > 1 ? `${ids.length} 道题` : '题目 #' + ids[0]}`,
      placeHolder: '选择目标文件夹（Esc 取消）',
    });
    if (!pick) return;
    if (pick.action === 'new') {
      const created = await this.createFolderInteractive('');
      if (!created) return;
      await this.moveProblemsToFolder(ids, created.id);
      return;
    }
    await this.moveProblemsToFolder(ids, pick.folderId || '');
  }

  /** 移动文件夹到另一个文件夹下（拖拽调整层级；targetParentId 为空 = 移到顶层）。 */
  async moveFoldersTo(folderIds, targetParentId) {
    const ids = [...new Set((Array.isArray(folderIds) ? folderIds : [folderIds]).map(String).filter(Boolean))];
    if (!ids.length) return;
    const targetId = targetParentId && this.store.getFolder(targetParentId) ? targetParentId : '';
    const movedIds = [];
    const failed = [];
    for (const id of ids) {
      const folder = this.store.getFolder(id);
      if (!folder) continue;
      if (folder.id === targetId || (folder.parentId || '') === targetId) continue;
      if (targetId && this.store.folderChain(targetId).some((item) => item.id === folder.id)) {
        failed.push(`${folder.name}（不能移动到它自己或子文件夹里）`);
        continue;
      }
      const oldDir = this.store.folderDiskDir(folder.id);
      const newDir = this.folderDiskDirFor(targetId, folder.name);
      if (fs.existsSync(newDir) && path.resolve(newDir) !== path.resolve(oldDir)) {
        failed.push(`${folder.name}（.att/work 下已存在同名文件夹）`);
        continue;
      }
      try {
        this.store.setFolderParent(folder.id, targetId);
      } catch (err) {
        failed.push(`${folder.name}（${err && err.message ? err.message : err}）`);
        continue;
      }
      if (oldDir && fs.existsSync(oldDir) && path.resolve(oldDir) !== path.resolve(newDir)) {
        try {
          await this.movePathOnDisk(oldDir, newDir);
          this.cleanupEmptyParents(oldDir, newDir);
        } catch (err) {
          try {
            this.store.setFolderParent(folder.id, folder.parentId || '');
          } catch {
            /* 忽略回滚失败 */
          }
          failed.push(`${folder.name}（移动目录失败）`);
          continue;
        }
      }
      movedIds.push(folder.id);
    }
    if (movedIds.length) this.refreshFolderWorkdirCaches(movedIds);
    this.refreshTree();
    this.syncActive();
    this.pushState();
    if (movedIds.length) {
      vscode.window.setStatusBarMessage(`$(folder) 已移动 ${movedIds.length} 个文件夹`, 3000);
      this.log(`拖拽移动文件夹：${movedIds.map((id) => this.store.folderLabel(id)).join('、')} → ${targetId ? this.store.folderLabel(targetId) : '顶层'}`);
    }
    if (failed.length) {
      vscode.window.showWarningMessage(`有 ${failed.length} 个文件夹未能移动：${failed.slice(0, 3).join('；')}${failed.length > 3 ? ' 等' : ''}`);
    }
  }

  /** 重命名题目：改标题，并同步重命名 .att/work 下的 <编号>_<标题> 工作目录。 */
  async renameProblem(arg) {
    const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
    const problem = this.store.getProblem(id);
    if (!problem) {
      vscode.window.showWarningMessage('没有找到该题目（可能已被移除）');
      return;
    }
    const title = await vscode.window.showInputBox({
      title: '重命名题目',
      prompt: '新的题目标题（同步更新工作目录 <编号>_<标题> 的目录名与题目面板）',
      value: problem.title,
      validateInput: (value) => (String(value || '').trim() ? '' : '标题不能为空'),
      ignoreFocusOut: true,
    });
    if (title === undefined) return;
    const newTitle = title.trim();
    if (!newTitle || newTitle === problem.title) return;

    this.store.refreshIfChanged();
    const latest = this.store.getProblem(id);
    if (!latest || latest.title !== problem.title) {
      vscode.window.showWarningMessage('题目已经被移除或改名，请刷新后重试。');
      return;
    }
    const oldDir = this.store.findWorkDir(id);
    const newDir = this.store.workDirFor({ ...latest, title: newTitle });
    const needsMove = !!oldDir && path.resolve(oldDir) !== path.resolve(newDir);
    if (needsMove && fs.existsSync(newDir)) {
      vscode.window.showErrorMessage(`无法重命名：目标工作目录已存在（${newDir}）`);
      return;
    }
    this.store.updateProblem(id, { title: newTitle, customTitle: true });
    if (needsMove && fs.existsSync(oldDir)) {
      try {
        await this.movePathOnDisk(oldDir, newDir);
        this.cleanupEmptyParents(oldDir, newDir);
      } catch (error) {
        this.store.transaction(() => {
          if (this.store.getProblem(id)?.title === newTitle) this.store.updateProblem(id, { title: problem.title, customTitle: problem.customTitle });
        });
        vscode.window.showErrorMessage('重命名失败：' + (error && error.message ? error.message : error));
        return;
      }
    }
    this.store.refreshIfChanged();
    const updated = this.store.getProblem(id);
    if (updated) this.refreshWorkdirCaches(this.store.findWorkDir(id) || newDir, updated);
    this.refreshTree();
    this.syncActive();
    this.pushState();
    vscode.window.setStatusBarMessage(`$(edit) 已重命名为「${newTitle}」`, 3000);
    this.log(`重命名题目：${problem.title} → ${newTitle}${needsMove ? `（${path.basename(oldDir)} → ${path.basename(newDir)}）` : ''}`);
  }

  /** 重命名题单 / 比赛：改显示名（含「牛客比赛 145137」这类编号），并同步重命名 .att/work 下的题单文件夹与其中题目的工作路径。 */
  async renameList(arg) {
    const key = typeof arg === 'string' ? arg : arg && (arg.listKey || arg.contestKey || arg.id);
    let list = key ? this.store.getList(key) : null;
    // 由题目 URL 推导出来的比赛（例如牛客比赛 145137）可能还没登记在 lists.json：先按当前显示名登记，再改名为自定义名称。
    if (!list && key && arg && arg.kind === 'group' && arg.mode === 'origin' && arg.contestKey) {
      const site = String(arg.site || '');
      list = this.store.ensureList({
        key,
        name: arg.group || arg.label || key,
        kind: 'contest',
        site: site === 'other' ? '' : site,
        url: '',
        folder: problemOrigin.listFolderForKey(key),
      });
    }
    if (!list) {
      vscode.window.showWarningMessage('没有找到该题单（可能尚未爬取或已删除）');
      return;
    }
    const name = await vscode.window.showInputBox({
      title: `重命名比赛 / 题单 · ${list.name}`,
      prompt: '新的名称（可把「牛客比赛 145137」这类编号改成好记的名字；同步重命名 .att/work 下的题单文件夹与其中题目的工作目录）',
      value: list.name,
      validateInput: (value) => {
        const clean = String(value || '').trim();
        if (!clean) return '题单名称不能为空';
        if (/[\\/:*?"<>|]/.test(clean)) return '名称不能包含 \\ / : * ? " < > | 等字符';
        if (clean.length > 60) return '名称不能超过 60 个字符';
        const existing = this.store.findListByName(clean);
        if (existing && existing.key !== list.key) return '已存在同名题单';
        return '';
      },
      ignoreFocusOut: true,
    });
    if (name === undefined) return;
    const clean = name.trim();
    if (!clean || clean === list.name) return;
    const conflict = this.store.findListByName(clean);
    if (conflict && conflict.key !== list.key) {
      vscode.window.showWarningMessage('已存在同名题单');
      return;
    }

    const oldFolder = list.folder || problemOrigin.listFolderForKey(list.key);
    const oldDir = oldFolder ? path.join(this.store.workRoot, oldFolder) : '';
    // 新文件夹名：按新名称生成安全目录名，并避开其它题单文件夹与磁盘上已有的非旧目录
    const taken = new Set(this.store.lists().filter((item) => item.key !== list.key).map((item) => item.folder));
    const base = problemOrigin.safeDirName(clean, 'list');
    let newFolder = base;
    let suffix = 2;
    const clash = (folder) => {
      const dir = path.join(this.store.workRoot, folder);
      const sameAsOld = oldDir && path.resolve(dir) === path.resolve(oldDir);
      return taken.has(folder) || (fs.existsSync(dir) && !sameAsOld);
    };
    while (clash(newFolder)) newFolder = `${base}-${suffix++}`;
    const newDir = path.join(this.store.workRoot, newFolder);
    const folderChanged = newFolder !== oldFolder;

    if (folderChanged && oldDir && fs.existsSync(oldDir)) {
      try {
        await this.movePathOnDisk(oldDir, newDir);
      } catch (error) {
        vscode.window.showErrorMessage('重命名题单文件夹失败：' + (error && error.message ? error.message : error));
        return;
      }
    }
    this.store.transaction(() => {
      const nextLists = this.store.lists().map((item) => (item.key === list.key ? { ...item, name: clean, folder: newFolder } : item));
      const problems = this.store.problems();
      this.store.saveLists(nextLists);
      // 整批只写一次索引，保留其他窗口对题目所做的改动。
      if (problems.some((item) => item.listKey === list.key)) {
        this.store.saveProblems(problems.map((item) =>
          item.listKey === list.key ? { ...item, listName: clean, listFolder: newFolder } : item));
      }
    });
    const affected = this.store.problems().filter((problem) => {
      if (problem.listKey === list.key) return true;
      if (problem.listKey) return false;
      // 仅从 URL 推导出该比赛（未写入 listKey）的题目：显示名由注册表覆盖，工作目录已随题单文件夹一起移动
      const origin = problemOrigin.originOf(problem);
      return origin.hasContest && origin.contestKey === list.key;
    });
    const index = this.store.indexWorkDirs();
    for (const problem of affected) {
      const workDir = this.store.findWorkDir(problem.id, { index, problem });
      if (workDir) this.refreshWorkdirCaches(workDir, problem);
    }
    this.refreshTree();
    this.syncActive();
    this.pushState();
    vscode.window.setStatusBarMessage(`$(edit) 已重命名比赛 / 题单为「${clean}」`, 3000);
    this.log(`重命名比赛 / 题单：${list.name} → ${clean}（${oldFolder} → ${newFolder}，影响 ${affected.length} 题）`);
  }

  /** 为题目准备工作目录（.att/work/...），按当前语言模板生成源文件与题面；不打开编辑器。 */
  prepareProblem(id, index) {
    return this.store.transaction(() => {
      const problem = this.store.getProblem(id);
      if (!problem) return null;
      const workDir = this.store.findWorkDir(id, { index, problem }) || this.store.workDirFor(problem);
      const existing = this.existingSourceLanguage(workDir);
      const language = existing || config.templateLanguage();
      return workspaceCore.scaffoldWorkdir(workDir, problem, {
        ...this.workdirOptions(), language, templateText: existing ? undefined : this.readTemplateText(language),
      });
    });
  }

  async openUntitled(code, language) {
    const doc = await vscode.workspace.openTextDocument({ language: language || 'cpp', content: String(code || '') });
    await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
  }

  // ===== 打开题目 =====

  async openProblem(id) {
    const scaffold = this.prepareProblem(id);
    if (!scaffold) {
      vscode.window.showWarningMessage(`没有找到题目 #${id}（可能已从「我的题目」移除）`);
      return;
    }
    this.store.recordOpened(id);
    await this.showSourceAndPanel(scaffold.sourcePath, { tab: 'statement' });
    this.syncActive();
    this.refreshTree();
  }

  existingSourceLanguage(workDir) {
    for (const [language, file] of Object.entries(workspaceCore.SOURCE_FILE_BY_LANGUAGE)) {
      if (fs.existsSync(path.join(workDir, file))) return language;
    }
    return null;
  }

  async openProblemQuickPick() {
    const problems = this.store.problems();
    if (!problems.length) {
      const pick = await vscode.window.showInformationMessage('还没有题目。可以爬取一道题、导入 JSON，或在浏览器用 Competitive Companion 发送题目。', '爬取题目', '导入 JSON', 'Companion 状态');
      if (pick === '爬取题目') vscode.commands.executeCommand('att.crawl');
      else if (pick === '导入 JSON') vscode.commands.executeCommand('att.importProblems');
      else if (pick === 'Companion 状态') vscode.commands.executeCommand('att.companion');
      return;
    }
    const items = problems
      .slice()
      .sort((a, b) => sourceGroupOf(a).localeCompare(sourceGroupOf(b)) || b.id - a.id)
      .map((problem) => ({
        label: `${this.store.isSolved(problem.id) ? '$(pass-filled) ' : '$(file-code) '}${problem.title}`,
        description: `${problem.category ? problem.category + ' · ' : ''}${sourceGroupOf(problem)} · ${statement.difficultyLabel(problem.difficulty)} · ${problem.tests.length} 例`,
        detail: problem.source_url || `#${problem.id}`,
        id: problem.id,
      }));
    const pick = await vscode.window.showQuickPick(items, {
      title: 'ATT · 打开题目',
      placeHolder: '输入关键词过滤，回车打开（会在 .att/work 下准备源文件与题面面板）',
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (pick) await this.openProblem(pick.id);
  }

  async randomProblem() {
    const problems = this.store.problems();
    if (!problems.length) {
      const pick = await vscode.window.showInformationMessage('「我的题目」还是空的：先爬取 / Companion / 导入一道题吧。', '爬取题目', '导入 JSON');
      if (pick === '爬取题目') vscode.commands.executeCommand('att.crawl');
      else if (pick === '导入 JSON') vscode.commands.executeCommand('att.importProblems');
      return;
    }
    let candidates = problems.filter((p) => !this.store.isSolved(p.id));
    if (!candidates.length) candidates = problems;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    await this.openProblem(chosen.id);
  }

  async deleteProblem(arg) {
    const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
    const problem = this.store.getProblem(id);
    if (!problem) return;
    const pick = await vscode.window.showWarningMessage(`从「我的题目」中移除「${problem.title}」？`, { modal: true, detail: '只移除题目记录（problems.json）；.att/work 下的代码目录会保留。' }, '移除');
    if (pick !== '移除') return;
    this.store.removeProblem(problem.id);
    this.refreshTree();
    this.pushState();
    vscode.window.showInformationMessage(`已移除：${problem.title}`);
  }

  // ===== 运行测试 / 编译 =====

  async runTests({ singleIndex = null } = {}) {
    if (this._failedTestSaves.has(this.currentTarget?.key)) {
      vscode.window.showWarningMessage('测试尚未保存成功，请在「测试」侧栏重试保存或读取磁盘版本。');
      return;
    }
    // CPH 或另一窗口可能刚在同一文件下改了测试，当前编辑器没有切换事件。
    if (this.currentTarget && !this._runBusy && !this._submitBusy) {
      const previous = this.currentTarget;
      this.refreshActiveFile();
      if (singleIndex != null && previous !== this.currentTarget) {
        vscode.window.showWarningMessage('题目或测试已更新，请核对后重新选择要运行的用例。');
        return;
      }
    }
    const t = this.currentTarget;
    if (!t) {
      vscode.window.showWarningMessage('当前文件没有题目数据：请从侧边栏打开题目、使用爬取 / Companion / 导入，或打开任意 .cpp/.c/.py/.java 源文件（独立文件模式，可直接运行测试）。');
      return;
    }
    if (this._runBusy || this._submitBusy) {
      vscode.window.showInformationMessage('正在运行或提交，请稍候…');
      return;
    }
    const tests = singleIndex == null ? t.tests : [t.tests[singleIndex]].filter(Boolean);
    if (!tests.length) {
      this.toast('warn', '没有测试用例：请在侧边栏「测试」视图添加，或用 Companion / 爬取补充样例。');
      await this.openTestsView();
      return;
    }

    this._runBusy = true;
    this._busyLabel = singleIndex == null ? '正在编译并运行测试…' : `正在运行测试 #${singleIndex + 1}…`;
    this.panel.post({ type: 'busy', busy: this._busyLabel });
    this.testsView.update(this.buildTestsViewState());
    this.updateStatusBar();

    let result;
    try {
      const code = await this.readSource(t.filePath);
      const compileOptions = judge.buildCompileOptions(t.language, config.compilerSettings());
      result = await judge.runTests({
        language: t.language,
        sourceCode: code,
        tests,
        timeLimitMs: t.problem.time_limit,
        memoryLimitMB: t.problem.memory_limit,
        compileOptions,
      });
    } catch (error) {
      result = { language: t.language, verdict: 'CE', total: tests.length, passed: 0, cases: [], timeMs: 0, compileError: error.message || String(error), error: '' };
    }

    if (singleIndex != null) {
      result = {
        ...result,
        total: 1,
        cases: result.cases.map((item) => ({ ...item, index: singleIndex })),
        passed: result.cases.filter((item) => item.pass).length,
      };
    }

    const payload = { key: t.key, ts: Date.now(), singleIndex, ...result };
    const current = this.currentTarget?.key === t.key;
    const unchanged = current && JSON.stringify(singleIndex == null ? this.currentTarget.tests : [this.currentTarget.tests[singleIndex]]) === JSON.stringify(tests);
    if (unchanged) {
      this.lastResult = payload;
      try {
        await this.applyDiagnostics(t, result);
      } catch (error) {
        this.log('无法标注编译诊断：' + error.message);
      }
    }
    this._runBusy = false;
    this._busyLabel = '';

    if (singleIndex == null && t.problem.id > 0 && (!current || unchanged)) {
      try {
        this.store.recordRun({
          problemId: t.problem.id,
          title: t.problem.title,
          verdict: result.verdict,
          passed: result.passed,
          total: result.total,
          timeMs: result.timeMs,
          language: t.language,
        });
      } catch (error) {
        this.log('记录运行结果失败：' + error.message);
      }
    }

    this.panel.post({ type: 'busy', busy: '' });
    this.testsView.update(this.buildTestsViewState());
    if (unchanged) this.testsView.reveal(true);
    this.refreshTree();
    this.updateStatusBar();
  }

  async compileCheck() {
    const t = this.currentTarget;
    if (!t) {
      vscode.window.showWarningMessage('当前文件没有可编译的数据。');
      return;
    }
    const code = await this.readSource(t.filePath);
    const result = await judge.compileOnly({
      language: t.language,
      sourceCode: code,
      compileOptions: judge.buildCompileOptions(t.language, config.compilerSettings()),
    });
    if (this.currentTarget?.key !== t.key) return;
    if (result.compiled) {
      this.lastResult = null;
      this.testsView.refresh();
      this.diagnostics.clear();
      this.diagUri = null;
      vscode.window.showInformationMessage(`编译通过（${judge.languageLabel(t.language)}）。`);
      return;
    }
    const payload = { key: t.key, ts: Date.now(), kind: 'compile', singleIndex: null, language: t.language, verdict: 'CE', total: 0, passed: 0, cases: [], timeMs: 0, compileError: result.error || '编译失败', error: '', timeLimitMs: t.problem.time_limit, memoryLimitMB: t.problem.memory_limit };
    this.lastResult = payload;
    await this.applyDiagnostics(t, payload);
    this.testsView.update(this.buildTestsViewState());
    this.testsView.reveal(true);
    vscode.window.showErrorMessage('编译失败：已把错误标注到编辑器和「问题」面板，完整信息见侧边栏「测试」。');
  }

  async applyDiagnostics(target, result) {
    this.diagnostics.clear();
    this.diagUri = null;
    const output = result.compileError || (target.language === 'python' && result.cases?.find((item) => item.exitCode !== 0)?.stderr);
    if (!output) return;
    const parsed = diagnosticsCore.parseCompileDiagnostics(output, { language: target.language });
    if (!parsed.length) return;
    const uri = vscode.Uri.file(target.filePath);
    let doc = null;
    try {
      doc = await vscode.workspace.openTextDocument(uri);
    } catch {
      return;
    }
    const list = parsed.map((item) => {
      const line = Math.min(Math.max(item.line - 1, 0), Math.max(doc.lineCount - 1, 0));
      const lineText = doc.lineAt(line).text;
      const column = Math.min(Math.max(item.column - 1, 0), lineText.length);
      const diagnostic = new vscode.Diagnostic(new vscode.Range(line, column, line, lineText.length), item.message, vscode.DiagnosticSeverity.Error);
      diagnostic.source = 'ATT';
      return diagnostic;
    });
    this.diagnostics.set(uri, list);
    this.diagUri = uri.fsPath.toLowerCase();
  }

  clearDiagnosticsIfMatch(doc) {
    if (!doc || !doc.uri || doc.uri.scheme !== 'file') return;
    if (this.diagUri && path.resolve(doc.uri.fsPath).toLowerCase() === this.diagUri) {
      this.diagnostics.clear();
      this.diagUri = null;
    }
  }

  // ===== 测试用例 =====

  async followCphTests() {
    const t = this.currentTarget;
    if (t?.cphSource !== 'override') return;
    const revision = workspaceCore.testsRevision(t.tests);
    const pick = await vscode.window.showWarningMessage('重新跟随 CPH 的样例？', {
      modal: true, detail: `当前 ${t.tests.length} 组 ATT 用例会备份到全局目录 standalone/backups/。CPH 原文件保持不变。\n${t.filePath}`,
    }, '备份并跟随');
    if (pick !== '备份并跟随' || this.currentTarget?.key !== t.key) return;
    try {
      const backup = withLibraryLock(this.storageRoot, () => {
        const current = this.resolveTarget(vscode.Uri.file(t.filePath));
        if (current?.cphSource !== 'override' || current.dataPath !== t.dataPath ||
            workspaceCore.testsRevision(current.tests) !== revision) {
          throw new Error('用例或来源已变化，请刷新后重试');
        }
        const file = checkedLibraryPath(this.storageRoot, t.testsPath);
        const original = readJson(file, undefined);
        if (original !== undefined && !Array.isArray(original?.tests)) throw new Error('原测试文件格式异常，请先备份修复');
        const copy = checkedLibraryPath(this.storageRoot, path.join(this.storageRoot, 'standalone', 'backups',
          `${Date.now()}-${process.pid}-${path.basename(file)}`));
        writeJson(copy, original || { filePath: t.filePath, tests: current.tests });
        // 标记也能越过旧版源码旁的覆盖文件，无需修改或删除旧版文件。
        writeJson(file, { filePath: t.filePath, followCph: true });
        return copy;
      });
      this.refreshActiveFile();
      vscode.window.showInformationMessage('已跟随 CPH 样例，原 ATT 用例备份在 ' + backup);
    } catch (error) {
      vscode.window.showWarningMessage('无法切换到 CPH 样例：' + error.message);
    }
  }

  saveTargetTests(rawTests, t = this.currentTarget, revision) {
    if (!t) throw new Error('没有对应的源文件');
    if (!Array.isArray(rawTests) || rawTests.length > MAX_TESTS) throw new Error(`测试应为数组且最多 ${MAX_TESTS} 组`);
    const tests = cleanTests(rawTests);
    withLibraryLock(this.storageRoot, () => {
      if (t.kind === 'work' && !fs.existsSync(path.join(t.workDir, 'problem.json'))) {
        throw new Error('原题工作目录已变动，请重新打开题目');
      }
      const disk = readJson(checkedLibraryPath(this.storageRoot, t.testsPath), undefined);
      const linked = t.kind !== 'work' && disk?.followCph === true;
      if (disk !== undefined && !linked && !Array.isArray(disk?.tests)) throw new Error('原测试文件格式异常，请先备份修复');
      const standalone = t.kind !== 'work' && this.resolveTarget(vscode.Uri.file(t.filePath));
      const written = standalone ? JSON.stringify(standalone.tests) : disk && JSON.stringify(cleanTests(disk.tests));
      const changedOnDisk = written !== undefined && written !== JSON.stringify(t.tests);
      const staleEditor = revision && revision !== workspaceCore.testsRevision(t.tests);
      if ((changedOnDisk || staleEditor) && written !== JSON.stringify(tests)) {
        const copy = checkedLibraryPath(this.storageRoot, path.join(this.storageRoot, 'conflicts', `tests-${Date.now()}-${process.pid}.json`));
        writeJson(copy, { filePath: t.filePath, tests });
        throw new Error(`另一个窗口已修改测试，本次编辑保存在 ${copy}，请核对后合并`);
      }
      if (t.kind === 'work') {
        workspaceCore.saveWorkdirTests(t.workDir, tests);
        workspaceCore.refreshCphCache(t.workDir, { ...t.problem, tests }, t.filePath, this.workdirOptions());
      } else {
        workspaceCore.saveStandaloneTests(t.filePath, tests, this.storageRoot);
        if (t.cphSource) t.cphSource = 'override';
      }
    });
    t.tests = tests;
    t.problem = { ...t.problem, tests };
    if (this.lastResult?.key === t.key) this.lastResult = null;
    this.lensesChanged.fire();
    return tests;
  }

  handleSaveTests(rawTests, announce, t = this.currentTarget, revision) {
    if (!t) return false;
    try {
      const tests = this.saveTargetTests(rawTests, t, revision);
      if (announce) this.toast('ok', `已保存 ${tests.length} 组测试`);
      this.log(`保存测试：${t.problem.title}（${tests.length} 组${announce ? '，手动' : '，自动'}）`);
      return true;
    } catch (error) {
      this.log(`保存测试失败：${error.message}`);
      this.toast('error', `保存测试失败：${error.message}`);
      vscode.window.showWarningMessage(`保存测试失败：${error.message}`);
      return false;
    }
  }

  appendTests(target, newTests) {
    const appended = cleanTests(newTests);
    if (!appended.length) return 0;
    this.saveTargetTests([...target.tests, ...appended], target);
    if (target === this.currentTarget) this.pushState();
    return appended.length;
  }

  // ===== 面板消息 =====

  async handleWebviewMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (['run', 'compile', 'saveTests', 'submit', 'ai', 'kouhu', 'refetch', 'openFile'].includes(message.type) &&
        message.key !== this.currentTarget?.key) return;
    switch (message.type) {
      case 'ready':
        this.pushState();
        break;
      case 'run':
        await this.runTests({ singleIndex: Number.isInteger(message.index) ? message.index : null });
        break;
      case 'compile':
        await this.compileCheck();
        break;
      case 'saveTests':
        this.handleSaveTests(message.tests, !!message.announce);
        break;
      case 'openFile':
        if (this.currentTarget) {
          const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(this.currentTarget.filePath));
          await vscode.window.showTextDocument(doc, { preview: false, viewColumn: this.sourceViewColumn() });
        }
        break;
      case 'openExternal':
        await this.openExternalUrl(message.url);
        break;
      case 'statementZoom': {
        const zoom = Number(message.zoom);
        if (Number.isFinite(zoom)) {
          this.statementZoom = Math.round(Math.min(2.2, Math.max(0.7, zoom)) * 100) / 100;
          await this.ext.globalState.update('att.statementZoom', this.statementZoom);
        }
        break;
      }
      case 'command':
        if (
          [
            'att.randomProblem',
            'att.openProblem',
            'att.crawl',
            'att.importProblems',
            'att.companion',
            'att.ai.setApiKey',
            'att.ai.settings',
            'att.setCookies',
            'att.accounts',
            'att.account.login',
            'att.login.nowcoder',
            'att.refetchStatement',
            'att.tests.open',
            'att.kouhu.open',
            'att.settings.open',
            'att.panel.cycleLayout',
            'att.problems.view',
          ].includes(message.name)
        ) {
          const oj = message.oj ? String(message.oj) : '';
          await vscode.commands.executeCommand(message.name, ...(oj ? [oj] : []));
        }
        break;
      case 'ai':
        await this.runAi(message.action, message.payload || {});
        break;
      case 'kouhu':
        await this.runKouhu(message.narration || '');
        break;
      case 'applyCode':
        await this.openUntitled(message.code || '', message.language || (this.currentTarget ? this.currentTarget.language : 'cpp'));
        break;
      case 'submit':
        if (message.method === 'browser') await this.submitBrowser();
        else if (message.method === 'auto') await this.submitAuto();
        else await this.cphSubmit();
        break;
      case 'refetch':
        await this.refetchStatement();
        break;
      case 'copy':
        await vscode.env.clipboard.writeText(String(message.text || ''));
        this.toast('ok', '已复制到剪贴板');
        break;
      default:
        break;
    }
  }

  async openExternalUrl(rawUrl) {
    const url = String(rawUrl || '');
    if (!/^https?:\/\//i.test(url)) return;
    try {
      await vscode.env.openExternal(vscode.Uri.parse(url));
    } catch (error) {
      this.log('打开链接失败：' + error.message);
    }
  }

  // ===== AI =====

  pushAi(state) {
    this.aiState = { ...state, ts: Date.now() };
    this.panel.post({ type: 'ai', ai: this.aiState });
    this.updateStatusBar();
  }

  async ensureAiReady() {
    const cfg = await config.getLLMConfig(this.ext);
    if (cfg.apiKey || cfg.provider === 'custom') return cfg;
    const pick = await vscode.window.showWarningMessage('尚未配置 AI API Key。', '设置 API Key', '打开设置面板');
    if (pick === '设置 API Key') await vscode.commands.executeCommand('att.ai.setApiKey');
    else if (pick === '打开设置面板') await vscode.commands.executeCommand('att.settings.open');
    return null;
  }

  async runAi(action, payload = {}) {
    const t = this.currentTarget;
    if (!t) {
      vscode.window.showWarningMessage('请先打开一道题的源文件。');
      return;
    }
    if (t.kind === 'plain' && ['hint', 'editorial', 'translate', 'generateTests'].includes(action)) {
      vscode.window.showWarningMessage('当前是「独立文件」（没有关联题面）：AI 题解 / 提示 / 翻译 / 造测试需要题面。请在「我的题目」中打开题目，或先用「爬取题目」关联题面；「问 AI」「AI 找错」仍可直接使用当前代码。');
      return;
    }
    if (this.aiState?.status === 'start') {
      this.toast('warn', '上一次 AI 请求还在处理，请稍候');
      return;
    }
    const cfg = await this.ensureAiReady();
    if (!cfg || this.currentTarget?.key !== t.key) return;

    const title = action === 'hint' ? `${AI_TITLES.hint}（${HINT_LEVEL_LABELS[Math.min(3, Math.max(1, Number(payload.level) || 1)) - 1]}）` : AI_TITLES[action] || 'AI';
    if (action === 'ask' && !String(payload.question || '').trim()) {
      this.toast('warn', '请先输入要问的问题');
      this.panel.showTab('ai');
      return;
    }

    const code = await this.readSource(t.filePath);
    if (this.currentTarget?.key !== t.key || this.aiState?.status === 'start') return;
    const problem = { ...t.problem };
    this.panel.ensure(true);
    this.panel.post({ type: 'showTab', tab: 'ai' });
    this.pushAi({ action, status: 'start', title, markdown: '', error: '', code: null });
    const request = this.aiState;

    try {
      let markdown = '';
      let codeOut = null;
      if (action === 'hint') {
        const level = Math.min(3, Math.max(1, Number(payload.level) || 1));
        markdown = await aiCore.chat(engine.llm, cfg, aiCore.hintMessages(problem, code, level));
      } else if (action === 'debug') {
        markdown = await aiCore.chat(engine.llm, cfg, aiCore.debugMessages(problem, code, payload.symptom || ''));
      } else if (action === 'ask') {
        markdown = await aiCore.chat(engine.llm, cfg, aiCore.askMessages(problem, code, payload.question));
      } else if (action === 'editorial') {
        markdown = await aiCore.chat(engine.llm, cfg, aiCore.editorialMessages(problem));
      } else if (action === 'translate') {
        markdown = await this.translateCurrent(cfg);
      } else if (action === 'generateTests') {
        const text = await aiCore.chat(engine.llm, cfg, aiCore.generateTestsMessages(problem));
        const cases = engine.testCases.extractTestCaseArray(text);
        if (!cases.length) throw new Error('模型没有返回可解析的测试用例 JSON，请重试或更换模型');
        if (this.aiState !== request || this.currentTarget?.key !== t.key) return;
        const base = this.currentTarget.tests.length;
        const added = this.appendTests(this.currentTarget, cases);
        markdown = [
          `已追加 **${added}** 组测试并保存到侧边栏「测试」。请自行核对期望输出（模型生成，可能有误）。`,
          '',
          ...cases.map((item, index) => `**#${base + index + 1}**\n\n输入：\n${statement.codeFence(item.input)}\n\n输出：\n${statement.codeFence(item.output)}`),
        ].join('\n\n');
      } else {
        throw new Error('未知的 AI 操作：' + action);
      }
      if (this.aiState !== request || this.currentTarget?.key !== t.key) return;
      this.pushAi({ action, status: 'done', title, markdown, error: '', code: codeOut });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      if (this.aiState !== request || this.currentTarget?.key !== t.key) return;
      this.pushAi({ action, status: 'error', title, markdown: '', error: message, code: null });
      vscode.window.showErrorMessage(`${title} 失败：${message}`);
    }
  }

  async translateCurrent(cfg) {
    const t = this.currentTarget;
    let result;
    if (cfg.apiKey || cfg.provider === 'custom') {
      result = await engine.translator.translateProblemWithLLM(cfg, t.problem, 'zh-CN');
    } else {
      result = await engine.translator.translateProblemFree(t.problem, 'zh-CN');
    }
    if (this.currentTarget?.key !== t.key) return '';
    const translation = (result && result.translation) || {};
    const translatedFields = (current) => {
      const patch = {};
      for (const key of ['title', 'description', 'input_format', 'output_format', 'constraints']) {
        if (key === 'title' && current.customTitle) continue;
        if (current[key] === t.problem[key] && typeof translation[key] === 'string' && translation[key].trim()) patch[key] = translation[key];
      }
      return patch;
    };
    let merged;
    let persisted = false;
    if (t.kind === 'work' && t.problem.id > 0) {
      merged = this.store.updateProblem(t.problem.id, translatedFields);
      this.refreshWorkdirCaches(t.workDir, merged);
      this.currentTarget.problem = { ...merged, tests: this.currentTarget.tests };
      persisted = true;
      this.refreshTree();
    } else {
      merged = { ...t.problem, ...translatedFields(t.problem) };
      this.currentTarget.problem = merged;
    }
    this.updateStatusBar();
    this.panel.post({ type: 'state', state: this.buildState() });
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

  renderKouhuSummary(result) {
    const lines = [];
    const passed = !!(result.audit && result.audit.passed);
    lines.push(`**审查结果**：${passed ? '✅ 通过（代码忠实实现了你的口述步骤）' : '⚠️ 未通过（代码做了口述里没有的算法决策，请检查）'}`);
    const steps = Array.isArray(result.explicitSteps) ? result.explicitSteps : [];
    if (steps.length) {
      lines.push('', '### 识别到的口述步骤');
      for (const step of steps) lines.push(`- **${step.id}** ${step.text}`);
    }
    const violations = result.audit && Array.isArray(result.audit.violations) ? result.audit.violations : [];
    if (violations.length) {
      lines.push('', '### 审查发现的问题');
      for (const item of violations) lines.push(`- \`${item.kind || 'violation'}\`：${item.reason || ''}${item.evidence ? `（\`${item.evidence}\`）` : ''}`);
    }
    const pending = Array.isArray(result.pendingDecisions) ? result.pendingDecisions : [];
    if (pending.length) {
      lines.push('', '### 口述里没定、需要你补充的决策');
      for (const item of pending) lines.push(`- **${item.topic || ''}**：${item.reason || ''}`);
    }
    const omissions = Array.isArray(result.omissions) ? result.omissions : [];
    if (omissions.length) {
      lines.push('', '### 口述中缺失的步骤');
      for (const item of omissions) lines.push(`- **${item.topic || ''}**：${item.problemReference || ''}`);
    }
    return lines.join('\n');
  }

  renderKouhuMarkdown(result) {
    return [this.renderKouhuSummary(result), '', '### 生成的代码', '', statement.codeFence(result.code || '')].join('\n');
  }

  /** 口胡生成核心：结合当前题目与口述思路生成代码并独立审查（口胡通道面板 / 命令共用）。 */
  async generateKouhu({ narration, languageChoice, onProgress } = {}) {
    const t = this.currentTarget;
    if (!t) throw new Error('请先打开一道题的源文件（口胡生成会结合当前题面与语言）。');
    const text = String(narration || '').trim();
    if (!text) throw new Error('请先写下你的口述思路。');
    const cfg = await this.ensureAiReady();
    if (!cfg) return null;
    const allowed = ['cpp', 'c', 'python', 'java'];
    let language = languageChoice && languageChoice !== 'auto' ? String(languageChoice) : config.kouhuSettings().language;
    if (!language || language === 'auto' || !allowed.includes(language)) language = allowed.includes(t.language) ? t.language : 'cpp';
    const kouhu = engine.kouhu.createKouhuService({
      llmChat: engine.llm.llmChat,
      skillPath: path.join(this.resourceRoot, 'kouhu', 'SKILL.md'),
    });
    const problem = { ...t.problem, id: t.problem.id > 0 ? t.problem.id : 1 };
    const result = await kouhu.generate({
      config: cfg,
      problem,
      language,
      narration: text,
      onProgress: (progress) => {
        if (typeof onProgress === 'function') onProgress(progress || {});
      },
    });
    return {
      result,
      language,
      languageLabel: judge.languageLabel(language),
      markdown: this.renderKouhuSummary(result),
    };
  }

  async openKouhuInteractive() {
    const t = this.currentTarget;
    if (!t) {
      vscode.window.showWarningMessage('请先把光标放在一道题的源文件里，再打开口胡通道。');
      return;
    }
    const narration = await vscode.window.showInputBox({
      title: '口胡通道 · 口述思路生成代码',
      prompt: '用一段话口述你的完整思路（会在独立的口胡通道面板中生成代码并独立审查）',
      placeHolder: '例：读入 n 和一个长度为 n 的数组，排序后从 1 到 n 枚举，维护前缀最大值……',
      ignoreFocusOut: true,
    });
    if (narration === undefined) return;
    this.kouhuPanel.ensure(true);
    if (narration.trim()) await this.kouhuPanel.generate(narration, 'auto');
  }

  /** 兼容旧入口：在独立口胡通道面板中生成。 */
  async runKouhu(narration) {
    if (!this.currentTarget) {
      vscode.window.showWarningMessage('请先打开一道题的源文件。');
      return;
    }
    this.kouhuPanel.ensure(true);
    await this.kouhuPanel.generate(narration, 'auto');
  }

  /** 把口胡生成的代码写回当前题目的源文件（会二次确认）。 */
  async overwriteCurrentSource(code, language) {
    const t = this.currentTarget;
    if (!t) {
      vscode.window.showWarningMessage('当前没有打开的题目源文件。');
      return false;
    }
    const targetLang = language && language !== 'auto' && ['cpp', 'c', 'python', 'java'].includes(language) ? language : t.language;
    if (targetLang !== t.language) {
      const label = judge.languageLabel(targetLang);
      await this.openUntitled(String(code || ''), targetLang);
      vscode.window.showInformationMessage(`生成代码是 ${label}，与当前题目源文件语言（${judge.languageLabel(t.language)}）不同，已在新文件中打开，未覆盖原文件。`);
      return true;
    }
    const pick = await vscode.window.showWarningMessage('用生成的代码覆盖当前源文件？', { modal: true, detail: `${t.filePath}\n原内容会被替换（可撤销），保存后可直接运行测试。` }, '覆盖');
    if (pick !== '覆盖') return false;
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(t.filePath));
      const edit = new vscode.WorkspaceEdit();
      edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), String(code || ''));
      const applied = await vscode.workspace.applyEdit(edit);
      if (!applied) throw new Error('编辑器拒绝了修改');
      await doc.save();
      await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
      this.lastResult = null;
      this.lastSubmit = null;
      this.pushState();
      return true;
    } catch (error) {
      vscode.window.showErrorMessage('写入源文件失败：' + (error && error.message ? error.message : error));
      return false;
    }
  }

  // ===== 提交到 OJ =====

  // ===== 账号与登录 =====

  /** 当前 OJ 有效 Cookie：本地当前账号 → 旧版单 Cookie；缺失且允许自动登录时用保存的账号密码刷新。 */
  async cookieForOj(oj) {
    let cookie = await config.getEffectiveCookie(this.ext, oj);
    if (cookie) return cookie;
    if (!config.submitSettings().autoLogin) return '';
    if (!engine.ojLogin.supportsPasswordLogin(oj)) return '';
    const account = await config.getActiveAccount(this.ext, oj);
    if (!account || !account.username || !account.password) return '';
    try {
      this.log(`使用已保存账号自动登录 ${ojCore.ojLabel(oj)}：${account.username}`);
      const res = await engine.ojLogin.loginWithPassword(oj, account.username, account.password, { log: (message) => this.log(message) });
      if (res && res.cookie) {
        await config.saveAccount(this.ext, oj, { id: account.id, username: account.username, cookie: res.cookie });
        if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
        return res.cookie;
      }
    } catch (error) {
      this.log(`自动登录 ${ojCore.ojLabel(oj)} 失败：${error && error.message ? error.message : error}`);
    }
    return '';
  }

  /** 浏览器登录（通解）：打开本机 Edge/Chrome 独立窗口，用户手动登录后自动抓取并保存完整 Cookie。 */
  async browserLoginInteractive(oj, options = {}) {
    const label = ojCore.ojLabel(oj);
    const meta = engine.ojLogin.loginMeta(oj);
    const browserLogin = engine.browserLogin;
    const settings = config.loginSettings();
    const silent = !!options.silent;
    const executablePath = browserLogin.findBrowserExecutable({ browserPath: settings.browserPath });
    if (!executablePath) {
      const message = '未找到可用的浏览器（Edge / Chrome / Chromium）。可在设置中填写 att.login.browserPath，或改用手动粘贴 Cookie。';
      this.log(message);
      if (!silent) {
        const pick = await vscode.window.showErrorMessage(message, '粘贴 Cookie');
        if (pick === '粘贴 Cookie') return this.pasteCookieInteractive(oj);
      }
      return false;
    }
    if (this._loginBrowser) {
      try {
        await this._loginBrowser.close();
      } catch (_) {}
      this._loginBrowser = null;
    }
    let profileDir = path.join(this.ext.globalStorageUri.fsPath, 'browser-login-profile');
    let preserveExisting = false;
    if (settings.useDefaultProfile) {
      const defaultDir = browserLogin.defaultProfileDirFor(executablePath);
      if (defaultDir && fs.existsSync(defaultDir)) {
        // 绝不自动结束日常浏览器进程：占用时先提示用户自己关闭，避免丢失标签页
        const busy = browserLogin.findProfileBrowserProcesses(defaultDir);
        if (busy.length) {
          if (silent) {
            this.log('日常浏览器正在运行，跳过复用日常配置');
          } else {
            const pick = await vscode.window.showWarningMessage(
              '检测到日常浏览器正在运行。为避免影响你当前的标签页，扩展不会自动关闭它；请先关闭浏览器后再继续，或改用扩展专用登录窗口。',
              '我已关闭，继续',
              '改用专用窗口',
            );
            if (!pick) return false;
            if (pick === '我已关闭，继续') {
              if (browserLogin.findProfileBrowserProcesses(defaultDir).length) {
                vscode.window.showWarningMessage('仍检测到日常浏览器进程，请先完全关闭浏览器再试。');
                return false;
              }
              profileDir = defaultDir;
              preserveExisting = true;
            }
          }
        } else {
          profileDir = defaultDir;
          preserveExisting = true;
        }
      } else {
        this.log(`未找到日常浏览器配置目录（${defaultDir || '未知'}），改用扩展专用登录窗口`);
      }
    }
    const loginUrl = options.url || meta.browserUrl || meta.loginUrl;
    const timeoutMs = Math.max(30, Number(settings.timeoutSec) || 300) * 1000;
    this.log(`打开浏览器登录 ${label}：${loginUrl}（${preserveExisting ? '复用日常浏览器配置' : '扩展专用登录窗口'}）`);
    let session = null;
    try {
      session = await browserLogin.launchLoginBrowser({ executablePath, profileDir, url: loginUrl, waitMs: 20000, preserveExisting });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      this.log(`启动登录浏览器失败：${message}`);
      if (error && error.code === 'BROWSER_LAUNCH_FAILED' && !options._cleanupRetried) {
        this.log('已清理残留浏览器进程，自动重试一次打开登录窗口…');
        return this.browserLoginInteractive(oj, Object.assign({}, options, { _cleanupRetried: true }));
      }
      if (silent) return false;
      const pick = await vscode.window.showErrorMessage(`无法启动浏览器登录：${message}`, '重试', '粘贴 Cookie');
      if (pick === '重试') return this.browserLoginInteractive(oj, options);
      if (pick === '粘贴 Cookie') return this.pasteCookieInteractive(oj);
      return false;
    }
    this._loginBrowser = session;
    const totalSec = Math.max(1, Math.round(timeoutMs / 1000));
    let result = null;
    try {
      result = await browserLogin.withTimeout(
        vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: `请在打开的浏览器窗口登录 ${label}`, cancellable: true },
          async (progress, token) => {
            progress.report({ message: `登录成功后自动保存 Cookie；${totalSec} 秒内未完成会自动退出；关闭浏览器窗口或点「取消」立即中止` });
            return browserLogin.waitForLogin(session, {
              domain: meta.cookieDomain || meta.domain || '',
              timeoutMs,
              intervalMs: 1200,
              verifyEveryMs: 2400,
              isCancelled: () => token.isCancellationRequested,
              // 牛客登录页常自动跳回首页（URL 不含 /login），此时可能仍是访客态：
              // 禁用「离开登录页即推断成功」，必须经服务端登录态校验。
              urlCheck: oj === 'nowcoder' ? null : (active) => this.browserLoginUrlLooksDone(active, meta),
              verify: (cookie) => engine.ojLogin.verifyLogin(oj, cookie, { timeoutMs: 12000 }),
              onTick: (tick) => {
                if (token.isCancellationRequested) return;
                const elapsed = Math.max(0, Math.round((tick && tick.elapsedMs ? tick.elapsedMs : 0) / 1000));
                const left = Math.max(0, totalSec - elapsed);
                progress.report({ message: `等待登录完成…已等待 ${elapsed}s / 剩余 ${left}s（关闭窗口或点「取消」可中止）` });
              },
            });
          },
        ),
        timeoutMs + 25000,
        { ok: false, timeout: true, message: `等待登录超时（已超过 ${totalSec} 秒）` },
      );
    } finally {
      this._loginBrowser = null;
      if (session) {
        try {
          await session.close();
        } catch (_) {}
      }
    }
    if (!result || !result.ok) {
      const reason =
        result && result.cancelled
          ? '已取消浏览器登录'
          : result && result.closed
            ? '浏览器窗口已关闭，未检测到登录完成'
            : result && result.timeout
              ? `等待登录超时（已超过 ${totalSec} 秒），登录窗口已自动关闭`
              : '未获取到有效登录状态';
      this.log(`${label} 浏览器登录未完成：${reason}`);
      if (silent) return false;
      const pick = await vscode.window.showWarningMessage(`${label} 浏览器登录未完成：${reason}。`, '再试一次', '粘贴 Cookie', '浏览器提交');
      if (pick === '再试一次') return this.browserLoginInteractive(oj, options);
      if (pick === '粘贴 Cookie') return this.pasteCookieInteractive(oj);
      if (pick === '浏览器提交') {
        await this.submitBrowser();
        return false;
      }
      return false;
    }
    // 牛客最终强校验：登录页跳回首页时可能仍是访客态，绝不能保存访客 Cookie
    if (oj === 'nowcoder') {
      const finalCheck = await engine.ojLogin.verifyLogin(oj, result.cookie, { timeoutMs: 12000 });
      if (finalCheck.ok !== true) {
        this.log(`牛客登录保存前校验未通过，拒绝保存访客 Cookie：${finalCheck.message || '未登录'}`);
        if (silent) return false;
        const pick = await vscode.window.showWarningMessage(
          `牛客尚未真正登录（${finalCheck.message || '仍是访客态'}），未保存 Cookie。请在浏览器窗口完成登录后重试。`,
          '再试一次',
          '粘贴 Cookie',
        );
        if (pick === '再试一次') return this.browserLoginInteractive(oj, options);
        if (pick === '粘贴 Cookie') return this.pasteCookieInteractive(oj);
        return false;
      }
      result.verify = finalCheck;
    }
    const verify = result.verify || {};
    const active = await config.getActiveAccount(this.ext, oj);
    const username = String((active && active.username) || verify.username || '浏览器登录').trim();
    const account = await config.saveAccount(this.ext, oj, { id: active ? active.id : undefined, username, cookie: result.cookie });
    if (oj === 'hdu' && verify.username && !config.submitSettings().hduUsername) {
      try {
        await config.cfg().update('submit.hduUsername', verify.username, vscode.ConfigurationTarget.Global);
      } catch (error) {
        this.log('保存 HDU 用户名设置失败：' + (error && error.message ? error.message : error));
      }
    }
    const coverage = engine.ojLogin.describeCookieCoverage(oj, result.cookie);
    const guide = engine.ojLogin.cookieGuide(oj);
    const keyNote = guide.required.length
      ? coverage.missing.length
        ? `；但缺少关键 Cookie：${coverage.missing.join('、')}（可能导致提交失败，可重新浏览器登录）`
        : `；关键 Cookie 已齐全（${coverage.present.join('、')}）`
      : '';
    this.log(`浏览器登录 ${label} 成功，已保存账号「${account.username}」的 Cookie：共 ${coverage.total} 个${keyNote}（${verify.inferred ? '根据页面跳转推断' : '已校验'}）`);
    const doneMessage = `已通过浏览器登录 ${label}${verify.username ? '（' + verify.username + '）' : ''}，已保存 ${coverage.total} 个 Cookie 到账号「${account.username}」${keyNote}。`;
    if (coverage.missing.length) vscode.window.showWarningMessage(doneMessage);
    else vscode.window.showInformationMessage(doneMessage);
    this.pushState();
    if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
    return true;
  }

  /** 根据浏览器页面 URL 判断是否已离开登录页（风控拦截导致无法校验 Cookie 时的兜底判断）。 */
  async browserLoginUrlLooksDone(session, meta) {
    try {
      const pages = await session.listPageUrls();
      const domain = String((meta && (meta.cookieDomain || meta.domain)) || '').replace(/^\./, '').toLowerCase();
      return pages.some((page) => {
        const url = String((page && page.url) || '').toLowerCase();
        if (!url.startsWith('http')) return false;
        if (domain && !url.includes(domain)) return false;
        if (/\/login|\/signin|\/sign-in|\/enter|\/auth\/|userloginex|\/register/.test(url)) return false;
        return true;
      });
    } catch (_) {
      return false;
    }
  }

  /** 统一登录流程：浏览器登录（通解）/ 账号密码 / 粘贴 Cookie / 浏览器提交兜底；失败后循环重选，不会卡死。 */
  async ensureLoggedIn(oj, options = {}) {
    const label = ojCore.ojLabel(oj);
    const meta = engine.ojLogin.loginMeta(oj);
    const guide = engine.ojLogin.cookieGuide(oj);
    const requiredText = guide.required.length ? guide.required.join('、') : '完整 Cookie';
    const waitSec = Math.max(30, Number(config.loginSettings().timeoutSec) || 300);
    let reason = options.reason || `需要登录 ${label} 才能继续自动提交`;
    for (let round = 0; round < 10; round++) {
      const items = [
        {
          label: '$(globe) 浏览器登录（自动获取 Cookie，推荐）',
          description: `打开独立浏览器窗口，扫码 / 验证码 / 密码登录均可；自动获取全部 Cookie（含 HttpOnly），${waitSec} 秒内未完成会自动退出`,
          value: 'browser',
        },
      ];
      if (engine.ojLogin.supportsPasswordLogin(oj)) {
        items.push({ label: '$(sign-in) 账号密码登录', description: meta.hint, value: 'password' });
      }
      items.push({
        label: '$(key) 粘贴浏览器 Cookie',
        description: `手动复制整段 Cookie（必需：${requiredText}），粘贴后立即校验`,
        value: 'paste',
      });
      items.push({
        label: '$(question) 查看需要哪些 Cookie / 如何获取',
        description: `${label}：必需 ${requiredText}${guide.optional.length ? '；可选 ' + guide.optional.join('、') : ''}`,
        value: 'help',
      });
      items.push({ label: '$(link-external) 浏览器提交（跳过登录）', description: '复制代码并打开 OJ 提交页，手动粘贴提交', value: 'browserSubmit' });
      const pick = await vscode.window.showQuickPick(items, { title: `${label} · 登录`, placeHolder: reason, ignoreFocusOut: true });
      if (!pick) return { cancelled: true };
      if (pick.value === 'browserSubmit') return { browserSubmit: true };
      if (pick.value === 'help') {
        await this.showCookieGuide(oj);
        reason = `已查看 ${label} 的 Cookie 说明，请选择登录方式`;
        continue;
      }
      let ok = false;
      if (pick.value === 'browser') ok = await this.browserLoginInteractive(oj, { silent: true });
      else if (pick.value === 'password') ok = await this.loginWithPasswordInteractive(oj, '', { silent: true });
      else if (pick.value === 'paste') ok = await this.pasteCookieInteractive(oj, { silent: true });
      if (ok) {
        const cookie = await config.getEffectiveCookie(this.ext, oj);
        if (cookie) return { cookie };
      }
      reason = `${label} 还没有可用的登录状态，请换一种方式重试（按 Esc 取消后可改用浏览器提交）`;
      const next = await vscode.window.showWarningMessage(`${label} 登录未完成，没有可用 Cookie。`, '换一种登录方式', '浏览器提交（跳过登录）');
      if (next === '浏览器提交（跳过登录）') return { browserSubmit: true };
      if (next !== '换一种登录方式') return { cancelled: true };
    }
    return { cancelled: true };
  }

  /** 展示某平台需要的 Cookie 名称与手动获取步骤（弹窗 + 输出日志）。 */
  async showCookieGuide(oj) {
    const guide = engine.ojLogin.cookieGuide(oj);
    const detail = engine.ojLogin.formatCookieGuide(oj);
    this.log(`【${guide.label} Cookie 说明】\n${detail}`);
    const pick = await vscode.window.showInformationMessage(
      `${guide.label} 需要的 Cookie 与获取方法`,
      { modal: true, detail },
      '浏览器登录（推荐）',
      '粘贴 Cookie',
    );
    if (pick === '浏览器登录（推荐）') return this.browserLoginInteractive(oj);
    if (pick === '粘贴 Cookie') return this.pasteCookieInteractive(oj);
    return false;
  }

  /** 命令入口：浏览器登录 OJ（可先选平台）。 */
  async browserLoginCommand(preselectedOj) {
    let oj = preselectedOj && ojCore.OJ_META[preselectedOj] ? preselectedOj : '';
    if (!oj) {
      const pick = await vscode.window.showQuickPick(
        ojCore.OJ_ORDER.map((id) => {
          const g = engine.ojLogin.cookieGuide(id);
          return {
            label: ojCore.ojLabel(id),
            description: `必需 Cookie：${g.required.length ? g.required.join('、') : '完整 Cookie'}（浏览器登录自动获取）`,
            oj: id,
          };
        }),
        { title: 'ATT · 浏览器登录 OJ', placeHolder: '选择要登录的平台：打开独立浏览器窗口完成登录后自动保存 Cookie' },
      );
      if (!pick) return;
      oj = pick.oj;
    }
    await this.browserLoginInteractive(oj);
  }

  /** 账号密码登录 OJ（成功后保存账号与 Cookie 到本机安全存储，并设为当前账号）。 */
  async loginWithPasswordInteractive(oj, presetUsername = '', options = {}) {
    const label = ojCore.ojLabel(oj);
    const meta = engine.ojLogin.loginMeta(oj);
    const silent = !!options.silent;
    if (!engine.ojLogin.supportsPasswordLogin(oj)) {
      if (silent) return false;
      const pick = await vscode.window.showInformationMessage(`${label} 不支持账号密码接口登录：${meta.hint}`, '浏览器登录', '粘贴 Cookie');
      if (pick === '浏览器登录') return this.browserLoginInteractive(oj);
      if (pick === '粘贴 Cookie') return this.pasteCookieInteractive(oj);
      return false;
    }
    const accounts = await config.getAccountsFor(this.ext, oj);
    const active = await config.getActiveAccount(this.ext, oj);
    const username = presetUsername
      ? presetUsername
      : await vscode.window.showInputBox({
          title: `${label} 账号登录`,
          prompt: `输入 ${label} 账号（${meta.hint}）${accounts.length ? `；已保存 ${accounts.length} 个账号` : ''}`,
          value: active ? active.username : '',
          placeHolder: '用户名 / 邮箱',
          ignoreFocusOut: true,
          validateInput: (value) => (String(value || '').trim() ? null : '请输入账号'),
        });
    if (!username) return false;
    const trimmedUser = String(username).trim();
    const saved = accounts.find((item) => item.username.toLowerCase() === trimmedUser.toLowerCase());
    const password = await vscode.window.showInputBox({
      title: `${label} 账号登录`,
      prompt: saved && saved.password ? `已保存账号「${saved.username}」的密码；直接回车沿用已保存密码，或输入新密码` : '输入密码（仅保存在本机 VS Code 安全存储，不写入 settings.json）',
      password: true,
      ignoreFocusOut: true,
      validateInput: (value) => (value || (saved && saved.password) ? null : '请输入密码'),
    });
    if (password === undefined) return false;
    const finalPassword = password || (saved ? saved.password : '');
    if (!finalPassword) return false;

    let res;
    try {
      res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `正在登录 ${label}…`, cancellable: false }, () =>
        engine.ojLogin.loginWithPassword(oj, trimmedUser, finalPassword, { log: (message) => this.log(message) }),
      );
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      this.log(`登录 ${label} 失败：${message}`);
      if (silent) return false;
      const pick = await vscode.window.showErrorMessage(`登录 ${label} 失败：${message}`, '重试', '浏览器登录', '粘贴 Cookie');
      if (pick === '重试') return this.loginWithPasswordInteractive(oj, presetUsername);
      if (pick === '浏览器登录') return this.browserLoginInteractive(oj);
      if (pick === '粘贴 Cookie') return this.pasteCookieInteractive(oj);
      return false;
    }
    const keepPassword = config.accountSettings().rememberPassword;
    await config.saveAccount(this.ext, oj, { username: trimmedUser, password: keepPassword ? finalPassword : '', cookie: res.cookie });
    if (oj === 'hdu' && !config.submitSettings().hduUsername) {
      try {
        await config.cfg().update('submit.hduUsername', trimmedUser, vscode.ConfigurationTarget.Global);
      } catch (error) {
        this.log('保存 HDU 用户名设置失败：' + error.message);
      }
    }
    this.log(`已保存 ${label} 账号：${res.username}`);
    vscode.window.showInformationMessage(`已登录 ${label} 并保存账号「${res.username}」（${keepPassword ? 'Cookie 与密码' : '仅 Cookie'}保存在 VS Code 安全存储），已设为当前账号。`);
    this.pushState();
    if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
    return true;
  }

  /** 粘贴浏览器 Cookie 并保存为本地账号（支持多个账号，默认设为当前账号；会先校验是否有效）。 */
  async pasteCookieInteractive(oj, options = {}) {
    const label = ojCore.ojLabel(oj);
    const silent = !!options.silent;
    const guide = engine.ojLogin.cookieGuide(oj);
    const requiredText = guide.required.length ? guide.required.join('、') : '完整 Cookie';
    const accounts = await config.getAccountsFor(this.ext, oj);
    const active = await config.getActiveAccount(this.ext, oj);
    const value = await vscode.window.showInputBox({
      title: `粘贴 ${label} 登录 Cookie（必需：${requiredText}）`,
      prompt: `打开 ${guide.domain || label} 后按 F12 → Network → 任意请求 → Request Headers → 复制 Cookie 整行（需含 ${requiredText}）；推荐直接用「浏览器登录」自动获取。留空并回车可清除当前账号 Cookie。`,
      placeHolder: `例如：${guide.required.length ? guide.required.map((name) => name + '=...').join('; ') : 'name1=value1; name2=value2'}`,
      password: true,
      ignoreFocusOut: true,
    });
    if (value === undefined) return false;
    const cookie = String(value || '').trim();
    if (!cookie) {
      if (active) {
        await config.saveAccount(this.ext, oj, { id: active.id, username: active.username, cookie: '' });
        vscode.window.showInformationMessage(`已清除 ${label} 账号「${active.username || active.id}」的 Cookie。`);
      } else {
        await config.setSubmitCookie(this.ext, oj, '');
        vscode.window.showInformationMessage(`已清除 ${label} Cookie。`);
      }
      this.pushState();
      if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
      return false;
    }

    let verified = null;
    try {
      verified = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `正在校验 ${label} Cookie…`, cancellable: false }, () =>
        engine.ojLogin.verifyLogin(oj, cookie, { timeoutMs: 12000 }),
      );
    } catch (_) {
      verified = null;
    }
    const missing = verified && Array.isArray(verified.missing) ? verified.missing : engine.ojLogin.missingCookies(oj, cookie);
    const verifyNote = !verified
      ? '未校验'
      : verified.ok === true
        ? '有效'
        : verified.ok === false
          ? '无效：' + (verified.message || '不是登录态')
          : (verified.timeout ? '校验超时：' : '无法判定：') + (verified.message || '站点风控拦截');
    this.log(`校验 ${label} Cookie：${verifyNote}${missing.length ? `（缺少关键 Cookie：${missing.join('、')}）` : ''}`);

    if (verified && verified.ok === false) {
      if (silent) return false;
      const pick = await vscode.window.showWarningMessage(
        `粘贴的 ${label} Cookie 校验未通过：${verified.message || '不是有效登录态'}`,
        '重新粘贴',
        '查看需要哪些 Cookie',
        '浏览器登录',
        '仍然保存',
      );
      if (pick === '重新粘贴') return this.pasteCookieInteractive(oj, options);
      if (pick === '查看需要哪些 Cookie') return this.showCookieGuide(oj);
      if (pick === '浏览器登录') return this.browserLoginInteractive(oj);
      if (pick !== '仍然保存') return false;
    }

    let remark = options.remark;
    if (remark === undefined && !silent) {
      remark = await vscode.window.showInputBox({
        title: `保存 ${label} 登录 Cookie`,
        prompt: accounts.length
          ? `给这个账号起个名字（留空沿用当前账号「${(active && (active.username || active.id)) || '默认账号'}」）`
          : '给这个账号起个名字，便于在多个账号之间切换（留空记为「默认账号」）',
        placeHolder: '用户名 / 备注',
        value: '',
        ignoreFocusOut: true,
      });
      if (remark === undefined) return false;
    }
    const remarkText = String(remark || '').trim();
    const username = remarkText || (verified && verified.username) || (active && active.username) || '默认账号';
    const account = await config.saveAccount(this.ext, oj, { id: active && !remarkText ? active.id : undefined, username, cookie });
    if (oj === 'hdu' && verified && verified.username && !config.submitSettings().hduUsername) {
      try {
        await config.cfg().update('submit.hduUsername', verified.username, vscode.ConfigurationTarget.Global);
      } catch (_) {}
    }
    const note =
      verified && verified.ok === true
        ? '（已校验有效）'
        : verified && verified.ok === null
          ? verified.timeout
            ? '（校验超时，暂时无法判定）'
            : '（站点风控拦截，暂时无法校验）'
          : '';
    const missingNote = missing.length
      ? `；注意：缺少关键 Cookie ${missing.join('、')}，提交可能失败（请重新登录或使用「浏览器登录」）`
      : '';
    this.log(`已保存 ${label} Cookie 到账号「${account.username}」${note}${missingNote}`);
    const savedMessage = `已保存 ${label} Cookie 到账号「${account.username}」并设为当前账号${note}${missingNote}（仅存于 VS Code 安全存储）。`;
    if (missing.length && !(verified && verified.ok === false)) {
      const pick = await vscode.window.showWarningMessage(savedMessage, '查看需要哪些 Cookie', '浏览器登录');
      if (pick === '查看需要哪些 Cookie') return this.showCookieGuide(oj);
      if (pick === '浏览器登录') return this.browserLoginInteractive(oj);
    } else {
      vscode.window.showInformationMessage(savedMessage);
    }
    if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
    this.pushState();
    return true;
  }

  /** 单个 OJ 的账号管理：登录 / 粘贴 Cookie / 切换已保存账号 / 删除 / 清除 Cookie。 */
  async manageAccountForOj(oj) {
    const label = ojCore.ojLabel(oj);
    const accounts = await config.getAccountsFor(this.ext, oj);
    const active = await config.getActiveAccount(this.ext, oj);
    const legacyCookie = (await config.getSubmitCookies(this.ext))[oj] || '';
    const items = [];
    const guide = engine.ojLogin.cookieGuide(oj);
    const requiredText = guide.required.length ? guide.required.join('、') : '完整 Cookie';
    const coverage = active && active.cookie ? engine.ojLogin.describeCookieCoverage(oj, active.cookie) : null;
    const cookieStatus = coverage
      ? coverage.missing.length
        ? `已保存 ${coverage.total} 个 Cookie，但缺少关键项：${coverage.missing.join('、')}`
        : `已保存 ${coverage.total} 个 Cookie（关键项齐全：${coverage.present.join('、') || '完整 Cookie'}）`
      : '当前账号无 Cookie';
    items.push({ label: '$(globe) 浏览器登录（自动获取 Cookie，推荐）', description: `打开本机浏览器登录 ${label}，自动抓取全部 Cookie（含 HttpOnly），无需手动复制`, action: 'browserLogin' });
    if (engine.ojLogin.supportsPasswordLogin(oj)) {
      items.push({ label: '$(sign-in) 账号密码登录', description: engine.ojLogin.loginMeta(oj).hint, action: 'login' });
    } else {
      items.push({ label: '$(info) 该平台不支持账号密码直连', description: engine.ojLogin.loginMeta(oj).hint, action: 'hint' });
    }
    items.push({
      label: '$(key) 粘贴浏览器 Cookie',
      description: `必需：${requiredText}；当前账号「${active ? active.username || active.id : '无'}」${cookieStatus}（可替换或清除）`,
      action: 'paste',
    });
    items.push({
      label: '$(question) 需要哪些 Cookie / 如何获取',
      description: `查看 ${label} 的必需 / 可选 Cookie 名称与手动复制步骤（推荐浏览器登录自动获取）`,
      action: 'cookieHelp',
    });
    if (accounts.length) {
      items.push({ label: `$(account) 切换已保存账号（${accounts.length}）`, description: active ? `当前：${active.username || active.id}` : '选择要使用的账号', action: 'switch' });
      if (active) items.push({ label: '$(circle-slash) 清除当前账号 Cookie', description: active.username || active.id, action: 'clear' });
      items.push({ label: '$(trash) 删除已保存账号', description: '从本地安全存储移除账号（可多选）', action: 'delete' });
    }
    if (legacyCookie && !accounts.length) items.push({ label: '$(trash) 清除旧版 Cookie', description: '之前通过「设置 Cookie」保存的 Cookie', action: 'clearLegacy' });
    const pick = await vscode.window.showQuickPick(items, { title: `${label} · 账号与登录`, placeHolder: accounts.length ? `已保存 ${accounts.length} 个账号` : '还没有保存的账号' });
    if (!pick) return;
    if (pick.action === 'browserLogin') {
      await this.browserLoginInteractive(oj);
      return;
    }
    if (pick.action === 'cookieHelp') {
      await this.showCookieGuide(oj);
      return;
    }
    if (pick.action === 'hint') {
      const again = await vscode.window.showInformationMessage(engine.ojLogin.loginMeta(oj).hint, '查看需要哪些 Cookie', '浏览器登录', '粘贴 Cookie');
      if (again === '查看需要哪些 Cookie') await this.showCookieGuide(oj);
      else if (again === '浏览器登录') await this.browserLoginInteractive(oj);
      else if (again === '粘贴 Cookie') await this.pasteCookieInteractive(oj);
      return;
    }
    if (pick.action === 'login') {
      await this.loginWithPasswordInteractive(oj);
      return;
    }
    if (pick.action === 'paste') {
      await this.pasteCookieInteractive(oj);
      return;
    }
    if (pick.action === 'clear') {
      if (!active) return;
      await config.saveAccount(this.ext, oj, { id: active.id, username: active.username, cookie: '' });
      vscode.window.showInformationMessage(`已清除 ${label} 账号「${active.username || active.id}」的 Cookie。`);
      this.pushState();
      return;
    }
    if (pick.action === 'clearLegacy') {
      await config.setSubmitCookie(this.ext, oj, '');
      vscode.window.showInformationMessage(`已清除 ${label} 旧版 Cookie。`);
      return;
    }
    if (pick.action === 'switch') {
      const chosen = await vscode.window.showQuickPick(
        accounts.map((item) => ({ label: `${active && active.id === item.id ? '$(check) ' : ''}${item.username || item.id}`, description: `${item.cookie ? '已保存 Cookie' : '没有 Cookie'}${item.password ? ' · 已保存密码' : ''}${active && active.id === item.id ? ' · 当前' : ''}`, id: item.id })),
        { title: `${label} · 切换账号` },
      );
      if (!chosen) return;
      await config.setActiveAccountId(this.ext, oj, chosen.id);
      if (!chosen.description.startsWith('已保存 Cookie')) await this.cookieForOj(oj);
      const now = await config.getActiveAccount(this.ext, oj);
      vscode.window.showInformationMessage(`已将 ${label} 当前账号切换为「${now ? now.username || now.id : chosen.id}」。`);
      this.pushState();
      if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
      return;
    }
    if (pick.action === 'delete') {
      const chosen = await vscode.window.showQuickPick(
        accounts.map((item) => ({ label: `${item.username || item.id}`, description: `${item.cookie ? '有 Cookie' : '无 Cookie'}${item.password ? ' · 有密码' : ''}`, picked: false, id: item.id })),
        { title: `${label} · 删除账号（可多选）`, canPickMany: true },
      );
      if (!chosen || !chosen.length) return;
      const ok = await vscode.window.showWarningMessage(`删除 ${label} 的 ${chosen.length} 个本地账号？`, { modal: true, detail: chosen.map((item) => item.label).join('、') }, '删除');
      if (ok !== '删除') return;
      for (const item of chosen) await config.removeAccount(this.ext, oj, item.id);
      vscode.window.showInformationMessage(`已删除 ${chosen.length} 个 ${label} 账号。`);
      this.pushState();
      if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
    }
  }

  /** 账号与登录管理入口：选择 OJ → 管理该平台的多个本地账号。 */
  async accountsInteractive() {
    const accounts = await config.getAccounts(this.ext);
    const items = [];
    for (const id of ojCore.OJ_ORDER) {
      const list = accounts[id] || [];
      const active = list.length ? await config.getActiveAccount(this.ext, id) : null;
      const activeCoverage = active && active.cookie ? engine.ojLogin.describeCookieCoverage(id, active.cookie) : null;
      const activeNote = activeCoverage
        ? activeCoverage.missing.length
          ? `当前 Cookie 缺少 ${activeCoverage.missing.join('、')}`
          : '当前 Cookie 有效'
        : '当前账号无 Cookie';
      items.push({
        label: `${ojCore.ojLabel(id)}${active ? ` · ${active.username || active.id}` : ''}`,
        description: list.length
          ? `${list.length} 个账号 · ${activeNote}`
          : engine.ojLogin.supportsPasswordLogin(id)
            ? '未保存账号 · 可用浏览器登录 / 账号密码 / 粘贴 Cookie'
            : '未保存账号 · 用浏览器登录自动获取 Cookie，或粘贴 Cookie',
        oj: id,
      });
    }
    const pick = await vscode.window.showQuickPick(items, {
      title: 'ATT · 账号与登录管理',
      placeHolder: '选择平台：浏览器登录自动获取 Cookie / 粘贴 Cookie / 切换或删除已保存账号（均保存于本机 VS Code 安全存储）',
    });
    if (pick) await this.manageAccountForOj(pick.oj);
  }

  /** 兼容旧命令：设置 / 管理各 OJ 的登录 Cookie（已升级为多账号管理）。 */
  async setCookiesInteractive(preselectedOj) {
    const oj = preselectedOj && ojCore.OJ_META[preselectedOj] ? preselectedOj : '';
    if (!oj) {
      await this.accountsInteractive();
      return;
    }
    await this.manageAccountForOj(oj);
  }

  /** 登录 OJ 账号入口（命令面板）：先选平台，再账号密码登录或粘贴 Cookie。 */
  async loginInteractive(preselectedOj) {
    let oj = preselectedOj && ojCore.OJ_META[preselectedOj] ? preselectedOj : '';
    if (!oj) {
      const pick = await vscode.window.showQuickPick(
        ojCore.OJ_ORDER.map((id) => ({
          label: ojCore.ojLabel(id),
          description: engine.ojLogin.supportsPasswordLogin(id) ? '浏览器登录（推荐）/ 账号密码 / 粘贴 Cookie' : '浏览器登录自动获取 Cookie（推荐）/ 粘贴 Cookie',
          oj: id,
        })),
        { title: 'ATT · 登录 OJ 账号', placeHolder: '选择要登录的平台（保存后可自动用于爬题与提交）' },
      );
      if (!pick) return;
      oj = pick.oj;
    }
    await this.manageAccountForOj(oj);
  }

  /** Cookie 自动提交当前题并轮询判题结果；不支持的平台回退到浏览器提交。 */
  async submitAuto(t = this.currentTarget) {
    if (t && t.key !== this.currentTarget?.key) return;
    if (!t) {
      vscode.window.showWarningMessage('请先打开一道题的源文件。');
      return;
    }
    const url = String(t.problem.source_url || '');
    const ref = ojCore.parseProblemUrl(url);
    if (!ref) {
      const pick = await vscode.window.showWarningMessage('当前题目没有可识别的 OJ 链接，无法自动提交。', '浏览器提交（复制代码）');
      if (pick) await this.submitBrowser(t);
      return;
    }
    const label = ojCore.ojLabel(ref.oj);
    if (!ojCore.supportsAutoSubmit(ref.oj)) {
      const pick = await vscode.window.showInformationMessage(`${label} 暂不支持 Cookie 自动提交（题面/提交由前端脚本加载），可以复制代码并打开提交页手动提交。`, '浏览器提交');
      if (pick) await this.submitBrowser(t);
      return;
    }
    if (this._submitBusy || this._runBusy) {
      vscode.window.showInformationMessage('上一次提交或运行还没结束，请稍候…');
      return;
    }
    const spec = ojCore.languageSpecFor(ref.oj, t.language);
    if (!spec) {
      const pick = await vscode.window.showWarningMessage(`${label} 自动提交不支持当前语言（${judge.languageLabel(t.language)}）。`, '浏览器提交');
      if (pick) await this.submitBrowser(t);
      return;
    }
    let cookie = await this.cookieForOj(ref.oj);
    if (!cookie) {
      const login = await this.ensureLoggedIn(ref.oj, { reason: `尚未登录 ${label}（没有可用 Cookie），无法自动提交` });
      if (login.browserSubmit) {
        await this.submitBrowser(t);
        return;
      }
      if (!login.cookie) return;
      cookie = login.cookie;
    }
    const code = await this.readSource(t.filePath);
    const settings = config.submitSettings();

    const runSubmit = async (activeCookie) => {
      if (this._submitBusy || this._runBusy || this.currentTarget?.key !== t.key) {
        vscode.window.showWarningMessage('当前文件已切换或其他操作正在执行，本次未提交。');
        return null;
      }
      if (!code.trim()) throw new Error('当前文件为空，未提交');
      this._submitBusy = true;
      this._busyLabel = `正在提交到 ${label}…`;
      this.updateStatusBar();
      this.setSubmitState(t, {
        ts: Date.now(),
        oj: ref.oj,
        ojLabel: label,
        languageLabel: judge.languageLabel(t.language),
        phase: 'submitting',
        done: false,
        timeout: false,
        verdict: 'PENDING',
        verdictText: '正在提交代码…',
        resultName: '',
        id: '',
        url: '',
        submissionUrl: '',
        compileError: '',
        timeMs: 0,
        error: '',
      });
      this.testsView.reveal(true);
      this.panel.post({ type: 'busy', busy: this._busyLabel });
      this.log(`提交到 ${label}：${t.problem.title}（${spec.label}）`);
      try {
        return await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `提交到 ${label}…`, cancellable: false }, async (progress) => {
          progress.report({ message: '正在提交代码…' });
          return engine.ojSubmit.submitAndPoll({
            ref,
            language: t.language,
            code,
            cookie: activeCookie,
            options: { hduUsername: settings.hduUsername },
            pollTimeoutMs: settings.pollTimeoutMs,
            pollIntervalMs: settings.pollIntervalMs,
            onUpdate: (event) => {
              if (event.phase === 'submitted') {
                this.log(`已提交到 ${label}${event.id ? '：#' + event.id : ''}${event.url ? '（' + event.url + '）' : ''}`);
                progress.report({ message: `已提交${event.id ? ' #' + event.id : ''}，等待评测…` });
                this._busyLabel = `${label} 评测中${event.id ? ' #' + event.id : ''}…`;
                this.updateStatusBar();
                this.setSubmitState(t, {
                  phase: 'polling',
                  done: false,
                  verdict: 'PENDING',
                  verdictText: '已提交，等待评测…',
                  id: event.id != null ? String(event.id) : '',
                  url: event.url || '',
                  submissionUrl: event.url || '',
                });
              } else if (event.phase === 'polling') {
                if (event.status && event.status.verdictText) {
                  progress.report({ message: `评测中… ${event.status.verdictText}` });
                  this.setSubmitState(t, { verdictText: String(event.status.verdictText) });
                } else if (event.error) {
                  this.setSubmitState(t, { verdictText: '轮询异常，重试中：' + event.error });
                }
              }
            },
          });
        });
      } finally {
        this._submitBusy = false;
        this._busyLabel = '';
        this.updateStatusBar();
        this.testsView.update(this.buildTestsViewState());
        this.panel.post({ type: 'busy', busy: '' });
      }
    };

    let outcome = null;
    let failure = null;
    try {
      outcome = await runSubmit(cookie);
    } catch (error) {
      failure = error;
    }
    if (failure) {
      const message = failure && failure.message ? failure.message : String(failure);
      this.setSubmitState(t, { phase: 'error', done: false, timeout: false, verdict: 'ERROR', verdictText: message, error: message, resultName: '提交失败' });
      const retryAfterLogin = async () => {
        const login = await this.ensureLoggedIn(ref.oj, { reason: `${label} 登录已失效（${message}），请重新登录` });
        if (login.browserSubmit) {
          await this.submitBrowser(t);
          return;
        }
        if (!login.cookie) return;
        try {
          outcome = await runSubmit(login.cookie);
          failure = null;
        } catch (error) {
          failure = error;
        }
        if (!failure) return;
        const again = failure && failure.message ? failure.message : String(failure);
        this.setSubmitState(t, { phase: 'error', done: false, timeout: false, verdict: 'ERROR', verdictText: again, error: again, resultName: '提交失败' });
        this.log(`重新登录后提交仍失败（${label}）：${again}`);
        const next = await vscode.window.showWarningMessage(`重新登录后提交仍失败：${again}`, '重试', '浏览器提交');
        if (next === '重试') {
          failure = null;
          outcome = null;
          await this.submitAuto(t);
        } else if (next === '浏览器提交') {
          failure = null;
          await this.submitBrowser(t);
        }
      };
      if (isAuthFailure(failure, message)) {
        this.log(`提交到 ${label} 时登录状态失效：${message}`);
        const pick = await vscode.window.showWarningMessage(`${label} 登录已失效：${message}`, '重新登录并重试', '浏览器提交', '取消');
        if (pick === '重新登录并重试') {
          await retryAfterLogin();
          if (!outcome || failure) return;
        } else if (pick === '浏览器提交') {
          await this.submitBrowser(t);
          return;
        } else {
          return;
        }
      } else {
        this.log(`提交失败（${label}）：${message}`);
        const action = await vscode.window.showErrorMessage(`提交到 ${label} 失败：${message}`, '重试', '重新登录', '浏览器提交');
        if (action === '重试') return this.submitAuto(t);
        if (action === '重新登录') {
          const login = await this.ensureLoggedIn(ref.oj, { reason: `提交到 ${label} 失败：${message}` });
          if (login.cookie) return this.submitAuto(t);
          if (login.browserSubmit) await this.submitBrowser(t);
          return;
        }
        if (action === '浏览器提交') await this.submitBrowser(t);
        return;
      }
    }
    if (!outcome) return;

    const verdictNames = { AC: 'Accepted（通过）', WA: 'Wrong Answer（WA）', TLE: 'Time Limit Exceeded', MLE: 'Memory Limit Exceeded', RE: 'Runtime Error', CE: 'Compile Error', OLE: 'Output Limit Exceeded', PE: 'Presentation Error', OTHERS: '其他错误', PENDING: '仍在评测' };
    const resultName = outcome.done ? verdictNames[outcome.verdict] || outcome.verdictText || outcome.verdict : `还在评测中（${outcome.verdictText || '超时'}）`;
    this.log(`判题结果（${label}${outcome.id ? ' #' + outcome.id : ''}）：${resultName}${outcome.submissionUrl ? ' ' + outcome.submissionUrl : ''}`);
    if (outcome.compileError) this.log('编译诊断：\n' + outcome.compileError);

    this.setSubmitState(t, {
      ts: Date.now(),
      oj: ref.oj,
      ojLabel: label,
      languageLabel: judge.languageLabel(t.language),
      phase: 'done',
      done: !!outcome.done && !outcome.timeout,
      timeout: !!outcome.timeout,
      verdict: outcome.timeout ? 'PENDING' : String(outcome.verdict || 'OTHERS'),
      verdictText: outcome.verdictText || '',
      resultName,
      id: outcome.id != null ? String(outcome.id) : '',
      url: outcome.url || '',
      submissionUrl: outcome.submissionUrl || outcome.url || '',
      compileError: outcome.compileError || '',
      timeMs: Number(outcome.timeMs) || 0,
      error: '',
    });
    this.testsView.reveal(true);

    if (outcome.done && t.problem.id > 0) {
      try {
        this.store.recordRun({
          problemId: t.problem.id,
          title: t.problem.title,
          verdict: outcome.verdict || 'OTHERS',
          passed: outcome.verdict === 'AC' ? 1 : 0,
          total: 1,
          timeMs: Number(outcome.timeMs) || 0,
          language: t.language,
        });
        this.refreshTree();
      } catch (error) {
        this.log('记录 OJ 提交结果失败：' + error.message);
      }
    }
    const linkHint = outcome.url || outcome.submissionUrl ? '（提交链接已写入输出面板）' : '';
    if (outcome.timeout) {
      vscode.window.showInformationMessage(`已提交到 ${label}${outcome.id ? '（#' + outcome.id + '）' : ''}，但等待评测超时：请稍后到 OJ 查看结果。`);
      this.toast('warn', `已提交，等待评测超时：${outcome.verdictText || ''}`);
    } else if (outcome.verdict === 'AC') {
      vscode.window.showInformationMessage(`${label} 判题结果：Accepted（通过）🎉`);
      this.toast('ok', `${label}：Accepted`);
    } else {
      vscode.window.showWarningMessage(`${label} 判题结果：${resultName}${outcome.compileError || outcome.verdict === 'CE' ? '（编译信息见输出面板）' : ''}${linkHint}`);
      this.toast('warn', `${label}：${resultName}`);
    }
  }

  async cphSubmit() {
    const t = this.currentTarget;
    if (!t) {
      vscode.window.showWarningMessage('请先打开一道题的源文件。');
      return;
    }
    const url = String(t.problem.source_url || '');
    const ref = ojCore.parseProblemUrl(url);
    if (ref?.oj !== 'codeforces') {
      vscode.window.showWarningMessage('CPH 提交只支持可识别的 Codeforces 题目，其他平台请用「浏览器提交」。');
      return;
    }
    if (!this.canCphSubmit()) {
      const pick = await vscode.window.showWarningMessage(
        `cph-submit 只轮询 27121。ATT 接收器${this.companionStatusText()}。请使用 CPH 自身的提交命令或 ATT 浏览器提交。`,
        '接收器状态', '浏览器提交',
      );
      if (pick === '接收器状态') await this.showCompanionStatus();
      if (pick === '浏览器提交' && this.currentTarget?.key === t.key) await this.submitBrowser();
      return;
    }
    const receiver = this.companion.server;
    const languageId = config.cphSubmitLanguageId(t.language);
    const confirm = await vscode.window.showWarningMessage(
      `将 ${ref.contestId}${ref.index}（${judge.languageLabel(t.language)}，语言 ID ${languageId}）交给 cph-submit？`,
      { modal: true, detail: '浏览器扩展可能直接点击提交。请先核对题号、源文件和语言。\n' + t.filePath },
      '交给 cph-submit',
    );
    if (confirm !== '交给 cph-submit') return;
    const sourceCode = await this.readSource(t.filePath);
    if (this.currentTarget?.key !== t.key || receiver !== this.companion.server || !this.canCphSubmit()) {
      vscode.window.showWarningMessage('文件或接收器已经切换，请确认当前题目后重新提交。');
      return;
    }
    if (!sourceCode.trim()) {
      vscode.window.showWarningMessage('当前文件为空，未准备提交。');
      return;
    }
    const payload = { empty: false, problemName: ref.contestId + ref.index, languageId, sourceCode, url: ref.url };
    if (!this.companion.setPendingSubmit(payload)) {
      vscode.window.showWarningMessage('上一份代码仍在等待浏览器取走，请稍后重试，或在「Companion 接收器状态」取消等待。');
      return;
    }
    vscode.window.showInformationMessage(
      `已准备 ${payload.problemName}（语言 ID ${payload.languageId}），等待 cph-submit 取走代码，60 秒后失效。请在浏览器核对提交状态。`,
    );
  }

  async submitBrowser(t = this.currentTarget) {
    if (t && t.key !== this.currentTarget?.key) return;
    if (!t) {
      vscode.window.showWarningMessage('请先打开一道题的源文件。');
      return;
    }
    const code = await this.readSource(t.filePath);
    if (this.currentTarget?.key !== t.key) return;
    await vscode.env.clipboard.writeText(code);
    const url = String(t.problem.source_url || '');
    const ref = ojCore.parseProblemUrl(url);
    const submitUrl = ref ? ojCore.submitPageUrl(ref) : url;
    if (/^https?:\/\//i.test(submitUrl)) {
      await vscode.env.openExternal(vscode.Uri.parse(submitUrl));
      vscode.window.showInformationMessage('代码已复制到剪贴板，并已打开提交页：粘贴代码、选择语言后提交。');
    } else {
      vscode.window.showInformationMessage('代码已复制到剪贴板。当前题目缺少原题链接，请手动打开对应 OJ 提交页。');
    }
  }

  // ===== 爬取 / 导入 =====

  async crawlInteractive() {
    const input = await vscode.window.showInputBox({
      title: 'ATT · 爬取题目 / 题单',
      prompt: '粘贴题目或题单链接（自动识别单题 / 题单）：CF(contest/gym/group)、洛谷(problem / training / problemSet)、AtCoder(contest)、牛客(problem / contest)、QOJ(problem / contest)、HDU(pid / listproblem?vol=)、VJudge(problem / contest)。简写：cf:2278、ps:123、at:abc402、nc:5657/A、ncc:16692、qoj:9、qojc:123、hdu:1000、hdu:vol:1、vjc:123、vj:CodeForces-1A',
      placeHolder: '例：https://codeforces.com/contest/2278 ｜ https://www.luogu.com.cn/training/123 ｜ https://ac.nowcoder.com/acm/contest/5657 ｜ hdu:1000',
      ignoreFocusOut: true,
      validateInput: (value) => (ojCore.parseCrawlInput(value) ? null : '无法识别：支持 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge 的题目或题单链接，以及 cf:/ps:/P1000/at:/nc:/ncc:/qoj:/qojc:/hdu:/hdu:vol:/vj:/vjc: 简写'),
    });
    if (!input) return;
    await this.crawl(input);
  }

  /** 爬取题目时的自动翻译配置：开启翻译时优先走 AI 翻译，否则回退免费翻译。 */
  async crawlTranslateOptions() {
    if (!config.crawlSettings().translate) return null;
    if (config.crawlSettings().useAI) {
      try {
        const cfg = await config.getLLMConfig(this.ext);
        if (cfg.apiKey || cfg.provider === 'custom') return { llmConfig: cfg, label: `AI（${cfg.model || cfg.provider}）` };
      } catch (error) {
        this.log('读取 AI 配置失败，改用免费翻译：' + error.message);
      }
    }
    return { label: '免费翻译' };
  }

  async crawl(rawText) {
    const plan = ojCore.parseCrawlInput(rawText);
    if (!plan) {
      vscode.window.showWarningMessage('无法识别输入：支持 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge 的题目或题单链接，以及 cf:比赛ID、ps:题单ID、P1000、at:abc402、nc:16692、ncc:16692、qoj:9、qojc:123、hdu:1000、hdu:vol:1、vjc:123、vj:CodeForces-1A 等简写。');
      return;
    }
    let localized;
    let translateError = '';
    const translateOptions = await this.crawlTranslateOptions();
    const cookieOj = ojCore.planOj(plan);
    try {
      localized = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: ojCore.describeCrawlPlan(plan), cancellable: false }, async (progress) => {
        const cookie = cookieOj ? await this.cookieForOj(cookieOj) : '';
        let raw;
        if (plan.target === 'cf-single') raw = await engine.codeforces.crawlCodeforcesSingle(plan.url, { cookie });
        else if (plan.target === 'cf-contest' || plan.target === 'cf-group-contest') {
          raw = await engine.codeforces.crawlCodeforcesContest(plan.contestId, { cookie, gym: plan.gym, groupId: plan.groupId });
        } else if (plan.target === 'lg-single') raw = await engine.luogu.crawlLuoguSingle(plan.pid, { cookie });
        else if (plan.target === 'lg-set') raw = await engine.luogu.crawlLuoguProblemSet(plan.psId, { kind: plan.kind, cookie });
        else if (plan.target === 'atcoder-single') raw = await engine.ojCrawlers.crawlAtCoderSingle(plan, { cookie });
        else if (plan.target === 'atcoder-contest') raw = await engine.ojCrawlers.crawlAtCoderContest(plan.contest, { cookie });
        else if (plan.target === 'nc-single') raw = await engine.ojCrawlers.crawlNowcoderSingle(plan.url, { cookie });
        else if (plan.target === 'nc-contest') raw = await engine.ojCrawlers.crawlNowcoderContest(plan.contestId, { cookie });
        else if (plan.target === 'vj-single') raw = await engine.ojCrawlers.crawlVjudgeSingle(plan.handle, { cookie });
        else if (plan.target === 'vj-contest') raw = await engine.ojCrawlers.crawlVjudgeContest(plan.contestId, { cookie });
        else if (plan.target === 'qoj-single') raw = await engine.ojCrawlers.crawlQojSingle(plan.problemId, { cookie });
        else if (plan.target === 'qoj-contest') raw = await engine.ojCrawlers.crawlQojContest(plan.contestId, { cookie });
        else if (plan.target === 'hdu-single') raw = await engine.ojCrawlers.crawlHduSingle(plan.pid, { cookie });
        else if (plan.target === 'hdu-volume') raw = await engine.ojCrawlers.crawlHduVolume(plan.vol, { cookie });
        else throw new Error('不支持的抓取类型：' + plan.target);

        let result = raw;
        if (translateOptions) {
          progress.report({ message: `正在用${translateOptions.label}转换为简体中文…` });
          try {
            result = await engine.translator.translateCrawledResultToChinese(
              raw,
              (done, total, item) => {
                progress.report({ message: `中文题面 ${done}/${total}：${(item && item.title) || ''}` });
              },
              translateOptions,
            );
            if (result.translationErrors?.length) {
              translateError = `${result.translationErrors.length} 道题未翻译，已保留原文`;
              this.log(translateError + '：' + result.translationErrors.slice(0, 3).join('；'));
            } else this.log(`自动翻译（${translateOptions.label}）完成：${raw && raw.title ? raw.title : plan.target}`);
          } catch (error) {
            translateError = error.message || String(error);
            this.log('自动翻译失败，保留原文：' + translateError);
          }
        }
        return result;
      });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      this.log('爬取失败：' + message);
      vscode.window.showErrorMessage('爬取失败：' + message);
      return;
    }

    const openAfterCrawl = config.crawlSettings().openAfterCrawl;
    const listMode = ojCore.isListPlan(plan);
    try {
      if (localized && Array.isArray(localized.problems)) {
        const proposed = listMode ? problemOrigin.listInfoForPlan(plan, { name: localized.title || localized.contestName }) : null;
        // 重新抓取沿用用户改过的题单名和目录。
        const listInfo = proposed && this.store.transaction(() => this.store.getList(proposed.key) || this.store.ensureList(proposed));
        const records = localized.problems.map((item) => {
          const normalized = this.normalizeCrawled(item);
          if (listInfo) {
            Object.assign(normalized, {
              listKey: listInfo.key,
              listName: listInfo.name,
              listKind: listInfo.kind,
              listUrl: listInfo.url,
              listFolder: listInfo.folder,
            });
          }
          return normalized;
        });
        const added = this.store.upsertProblems(records, { matchById: false, fromCrawl: true }).map((item) => item.problem);
        let folderCount = 0;
        if (listInfo && config.crawlSettings().createListFolder) {
          const index = this.store.indexWorkDirs();
          for (const problem of added) {
            try {
              if (this.prepareProblem(problem.id, index)) folderCount += 1;
            } catch (error) {
              this.log(`生成题目文件夹失败（${problem.title}）：${error && error.message ? error.message : error}`);
            }
          }
        }
        this.refreshTree();
        this.pushState();
        const partial = Number(localized.total) > added.length;
        const notes = [];
        if (partial) notes.push(`题单共 ${localized.total} 题，本次获取 ${added.length} 题，${localized.truncated ? '已达到批量抓取上限' : '部分题面未能获取'}，可单独爬取缺少的题目`);
        if (translateError) notes.push('自动翻译提示：' + translateError);
        if (listInfo && config.crawlSettings().createListFolder && folderCount < added.length) {
          notes.push(`${added.length - folderCount} 个工作目录未能生成，请查看 ATT 输出日志`);
        }
        const folderNote = listInfo
          ? folderCount > 0
            ? `已生成 ${folderCount} 个题目文件夹：.att/work/${listInfo.folder}/`
            : `题单文件夹：.att/work/${listInfo.folder}/`
          : '';
        if (notes.length) vscode.window.showWarningMessage(`已入库 ${added.length} 道题。` + notes.join('；'));
        else {
          const parts = [];
          parts.push(listInfo ? `已爬取题单「${listInfo.name}」：${added.length} 道题` : `已添加 ${added.length} 道题到「我的题目」`);
          if (folderNote) parts.push(folderNote);
          vscode.window.showInformationMessage(parts.join('；') + '。');
        }
        this.log(
          `爬取完成（${plan.target}）：${added.length} 道题${listInfo ? `，题单「${listInfo.name}」（${listInfo.key}），文件夹 .att/work/${listInfo.folder}/` : ''}`,
        );
        if (!openAfterCrawl) return;
        if (added.length === 1) {
          await this.openProblem(added[0].id);
          return;
        }
        const items = [];
        if (listInfo) {
          items.push({
            label: `$(folder-opened) 打开题单文件夹（.att/work/${listInfo.folder}/）`,
            description: path.join(this.store.workRoot, listInfo.folder),
            action: 'folder',
            listKey: listInfo.key,
          });
        }
        items.push(
          ...added.map((problem) => ({
            label: `$(file-code) ${problem.title}`,
            description: `${problem.tests.length} 组样例 · ${problem.time_limit} ms`,
            action: 'open',
            id: problem.id,
          })),
        );
        const pick = await vscode.window.showQuickPick(items, {
          title: listInfo ? `题单「${listInfo.name}」· 选择一道题打开` : '选择一道题打开',
          placeHolder: '选择要打开的题目（Esc 跳过）',
        });
        if (pick && pick.action === 'folder') await this.openListFolder(pick.listKey);
        else if (pick && pick.action === 'open') await this.openProblem(pick.id);
      } else {
        const [{ problem }] = this.store.upsertProblems([this.normalizeCrawled(localized)], { matchById: false, fromCrawl: true });
        this.refreshTree();
        this.pushState();
        if (translateError) vscode.window.showWarningMessage(`题目已添加，但自动翻译失败（保留原文）：${translateError}`);
        if (openAfterCrawl) {
          // 与旧版 ATT / CPH 一致：爬完立即创建并打开模板源文件 + 题面面板
          await this.openProblem(problem.id);
        } else {
          vscode.window.showInformationMessage(`已添加「${problem.title}」（${problem.tests.length} 组样例）。可在「我的题目」中打开。`);
        }
      }
    } catch (error) {
      vscode.window.showErrorMessage('保存题目失败：' + (error.message || error));
    }
  }

  normalizeCrawled(problem) {
    const { _cfInfo, _lgInfo, _ojInfo, descriptionIsNote, ...rest } = problem || {};
    const id = Number(rest.id);
    return { ...rest, id: Number.isSafeInteger(id) && id > 0 ? id : undefined };
  }

  async importProblems() {
    const uris = await vscode.window.showOpenDialog({ canSelectMany: true, filters: { '题目 JSON': ['json'] }, title: '选择要导入的题目 JSON（数组，或 { problems: [...] }）' });
    if (!uris || !uris.length) return;
    let added = 0;
    const errors = [];
    for (const uri of uris) {
      try {
        const parsed = JSON.parse((await fs.promises.readFile(uri.fsPath, 'utf8')).replace(/^\uFEFF/, ''));
        const records = [];
        const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.problems) ? parsed.problems : [parsed];
        for (const raw of list) {
          if (!raw || typeof raw !== 'object' || !(raw.title || raw.name)) {
            errors.push(`${path.basename(uri.fsPath)}：有一项缺少 title`);
            continue;
          }
          records.push(companionCore.problemFromImport(raw));
        }
        added += this.store.upsertProblems(records, { matchById: false }).length;
      } catch (error) {
        errors.push(`${path.basename(uri.fsPath)}：${error.message}`);
      }
    }
    this.refreshTree();
    this.pushState();
    if (added) vscode.window.showInformationMessage(`已导入 ${added} 道题到「我的题目」。${errors.length ? `（${errors.length} 项被跳过）` : ''}`);
    if (errors.length) vscode.window.showWarningMessage('部分内容未导入：' + errors.slice(0, 3).join('；'));
  }

  // ===== Companion =====

  receiverBlockReason() {
    const { port } = config.companionSettings();
    if (port === null) return '端口设置无效，请输入 1024 至 65535 的整数';
    if (this._cphInstalled && port === DEFAULT_PORT) {
      return '检测到 CPH，ATT 已让出 27121。请打开 CPH 生成的源文件读取样例，或在此工作区禁用 CPH 后重载窗口';
    }
    return '';
  }

  canCphSubmit() {
    return this.companion.running && this.companion.port === DEFAULT_PORT && !this.receiverBlockReason();
  }

  configureCompanion() {
    const { enabled, port } = config.companionSettings();
    const blocked = this.receiverBlockReason();
    if (!(this._receiverOverride ?? enabled) || blocked) {
      this.companion.stop();
      if (blocked) this.log('[Companion] ' + blocked);
    } else if (!this.companion.running || this.companion.port !== port) {
      this.companion.stop();
      this.companion.start();
    }
    this.updateCompanionUi();
  }

  handleExtensionChange() {
    const { installed } = config.cphSettings();
    if (installed === this._cphInstalled) return;
    this._cphInstalled = installed;
    this.configureCompanion();
  }

  updateCompanionUi() {
    this.lensesChanged.fire();
    this.pushState();
    if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
  }

  companionState() {
    return {
      running: this.companion.running,
      port: this.companion.port || config.companionSettings().port,
      error: this.companion.lastError,
      status: this.companionStatusText(),
    };
  }

  companionStatusText() {
    if (this.companion.running) {
      const note = this.companion.port === DEFAULT_PORT ? '' : ' · 请将端口添加到浏览器 Custom ports，默认端口仍会收题';
      return `运行中 · http://127.0.0.1:${this.companion.port}/${note}`;
    }
    if (this.companion.starting) return '正在启动';
    if (this.companion.lastError) return this.companion.lastError;
    return this.receiverBlockReason() || '未启动';
  }

  async showCompanionStatus() {
    const actions = ['打开设置', '打开日志'];
    if (this.companion.running) actions.unshift('复制地址', '停用');
    else if (!this.receiverBlockReason()) actions.unshift(this.companion.starting ? '停用' : '启用');
    if (this.companion.pendingSubmit) actions.unshift('取消待提交');
    const pick = await vscode.window.showInformationMessage(
      `ATT · Competitive Companion 接收器：${this.companionStatusText()}。cph-submit 只轮询 27121。`,
      ...actions,
    );
    if (pick === '复制地址' && this.companion.running) await vscode.env.clipboard.writeText(`http://127.0.0.1:${this.companion.port}/`);
    else if (pick === '停用' || pick === '启用') await this.toggleCompanion(pick === '启用');
    else if (pick === '打开设置') this.openSettingsPanel();
    else if (pick === '打开日志') this.output.show(true);
    else if (pick === '取消待提交') this.companion.clearPendingSubmit();
  }

  async toggleCompanion(enable = !this.companion.running && !this.companion.starting) {
    if (enable && this.receiverBlockReason()) return this.showCompanionStatus();
    this._receiverOverride = enable;
    if (!enable) {
      this.companion.stop();
      this.updateCompanionUi();
      vscode.window.showInformationMessage('已停用 ATT 接收器（仅本次会话）。');
      return;
    }
    const started = await this.companion.start();
    if (started && this.companion.running) vscode.window.showInformationMessage('ATT 接收器' + this.companionStatusText());
    else if (this.companion.lastError) vscode.window.showWarningMessage(this.companion.lastError);
  }

  /**
   * Companion POST 处理入口：同步保存并返回结果，打开文件与补全题面放到下一拍异步执行。
   */
  receiveCompanion(data) {
    const payload = data && typeof data === 'object' ? data : {};
    const url = String(payload.url || '').trim();
    const { problem: saved, created } = this.store.transaction(() => {
      const existing = url ? this.store.findBySourceUrl(url) : null;
      const problem = companionCore.companionToProblem(payload, existing);
      // 无链接的载荷使用推导出的编号，不能据此覆盖已有的导入题或手动题。
      if (!url) {
        const previous = this.store.problems().find((item) =>
          !item.source_url && item.source === 'companion' && item.title === problem.title &&
          item.companionGroup === problem.companionGroup);
        if (previous) return this.store.upsertProblem(companionCore.companionToProblem(payload, previous));
      }
      return this.store.upsertProblems([problem], { matchById: false })[0];
    });
    this.log(`[Companion] ${created ? '新增' : '更新'}题目：${saved.title}（${saved.tests.length} 组样例）`);
    setTimeout(() => {
      if (this._disposed) return;
      this.afterCompanion(saved).catch((error) => this.log('[Companion] 打开题目失败：' + (error && error.message ? error.message : error)));
    }, 60);
    return { title: saved.title, tests: saved.tests.length, created };
  }

  async afterCompanion(problem) {
    this.refreshTree();
    if (config.companionSettings().autoOpen) {
      await this.openProblem(problem.id);
      vscode.window.setStatusBarMessage(`$(check) 已接收题目：${problem.title}（${problem.tests.length} 组样例）`, 5000);
    } else {
      vscode.window.showInformationMessage(`已接收题目：${problem.title}（${problem.tests.length} 组样例）`, '打开')
        .then((pick) => { if (pick === '打开' && !this._disposed) return this.openProblem(problem.id); })
        .catch((error) => this.log('[Companion] 打开失败：' + error.message));
    }
    const url = String(problem.source_url || '');
    if (ojCore.parseProblemUrl(url)) {
      this.enrichProblem(problem.id, { notify: false })
        .then((ok) => {
          if (ok) this.log(`[Companion] 已自动补全题面：${problem.title}`);
        })
        .catch((error) => this.log(`[Companion] 后台补全题面失败（${problem.title}）：${error.message}`));
    }
  }

  async refetchStatement() {
    const t = this.currentTarget;
    if (!t) {
      vscode.window.showWarningMessage('请先打开一道题的源文件。');
      return;
    }
    if (t.kind === 'work' && t.problem.id > 0) {
      try {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '正在重新抓取题面…', cancellable: false }, async () => {
          await this.enrichProblem(t.problem.id, { notify: true });
        });
      } catch (error) {
        vscode.window.showErrorMessage('重新抓取题面失败：' + (error.message || error));
      }
      return;
    }
    vscode.window.showWarningMessage('独立文件没有题库记录，无法自动重新抓取；请在「我的题目」中打开题目后重试。');
  }

  /**
   * 用爬虫补全 / 刷新题目题面（Codeforces / 洛谷），自动翻译并同步工作目录与面板。
   * @returns {Promise<boolean>}
   */
  async enrichProblem(problemId, { notify = true } = {}) {
    const problem = this.store.getProblem(problemId);
    if (!problem) throw new Error('题目不存在');
    const url = String(problem.source_url || '');
    if (!url) throw new Error('该题没有原题链接');
    const ref = ojCore.parseProblemUrl(url);
    if (!ref) throw new Error('无法识别原题链接（支持 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge）：' + url);
    const cookie = await this.cookieForOj(ref.oj);
    let crawled;
    if (ref.oj === 'codeforces') {
      crawled = await engine.codeforces.crawlCodeforcesSingle(ref.url, { cookie });
    } else if (ref.oj === 'luogu') {
      crawled = await engine.luogu.crawlLuoguSingle(ref.pid, { cookie });
    } else {
      crawled = await engine.ojCrawlers.crawlUrl(ref.url, { cookie });
    }

    let localized = crawled;
    const translateOptions = await this.crawlTranslateOptions();
    if (translateOptions) {
      try {
        localized = await engine.translator.translateCrawledProblemToChinese(crawled, translateOptions);
        this.log(`题面自动翻译（${translateOptions.label}）完成：${localized.title}`);
      } catch (error) {
        this.log('题面自动翻译失败（保留原文）：' + error.message);
      }
    }

    // 网络请求期间其他窗口可能已改名、翻译、更新样例或移除题目。
    const saved = this.store.transaction(() => {
      const latest = this.store.getProblem(problemId);
      if (!latest || latest.source_url !== url) return null;
      const patch = { tags: [...new Set([...statement.tagsOf(latest), ...statement.tagsOf(localized)])] };
      for (const key of ['title', 'difficulty', 'description', 'input_format', 'output_format', 'constraints']) {
        if (key === 'title' && latest.customTitle) continue;
        if (latest[key] === problem[key] && localized[key]) patch[key] = localized[key];
      }
      for (const key of ['time_limit', 'memory_limit']) {
        if (latest[key] === problem[key] && Number(localized[key]) > 0) patch[key] = localized[key];
      }
      if (Array.isArray(localized.tests) && localized.tests.length && JSON.stringify(latest.tests) === JSON.stringify(problem.tests)) {
        patch.tests = localized.tests;
      }
      return this.store.updateProblem(problemId, patch);
    });
    if (!saved) return false;
    const workDir = this.store.findWorkDir(saved.id) || this.store.workDirFor(saved);
    this.refreshWorkdirCaches(workDir, saved);

    // 当前正在编辑这道题：刷新面板
    if (this.currentTarget?.kind === 'work' && samePath(this.currentTarget.workDir, workDir)) this.refreshActiveFile();
    this.refreshTree();
    if (notify) vscode.window.showInformationMessage(`题面已更新：${saved.title}`);
    return true;
  }

  // ===== 设置面板 =====

  async buildSettingsState() {
    const c = config.cfg();
    const values = {};
    for (const [key] of FIELDS_BY_KEY) {
      const fallback = SETTING_DEFAULTS[key] !== undefined ? SETTING_DEFAULTS[key] : '';
      values[key] = c.get(key, fallback);
    }
    const accounts = await config.getAccounts(this.ext);
    const accountList = [];
    for (const id of ojCore.OJ_ORDER) {
      const list = accounts[id] || [];
      if (!list.length) continue;
      const active = await config.getActiveAccount(this.ext, id);
      for (const item of list) {
        accountList.push({
          oj: id,
          label: ojCore.ojLabel(id),
          username: item.username || '',
          active: !!(active && active.id === item.id),
          hasCookie: !!item.cookie,
          hasPassword: !!item.password,
        });
      }
    }
    let aiModel = '';
    try {
      aiModel = (await config.getLLMConfig(this.ext)).model || '';
    } catch {
      aiModel = '';
    }
    return {
      values,
      meta: {
        version: this.version,
        aiConfigured: !!this.aiConfigured,
        aiModel,
        accounts: accountList,
        hduUsername: config.submitSettings().hduUsername,
        dataDir: this.storageRoot,
        templates: config.templateInfo(),
        layout: config.panelSettings().layout,
        companion: this.companionState(),
      },
    };
  }

  async saveSettings(values) {
    const { updates, errors } = validateSettingsPayload(values);
    if (errors.length) return { saved: [], errors };
    const c = config.cfg();
    const saved = [];
    for (const [key, value] of Object.entries(updates)) {
      const current = c.get(key);
      if (JSON.stringify(current) === JSON.stringify(value)) continue;
      await c.update(key, value, vscode.ConfigurationTarget.Global);
      saved.push(key);
    }
    this.log(`保存设置：${saved.length ? saved.join(', ') : '无变化'}`);
    return { saved, errors: [] };
  }

  async resetSettings() {
    const c = config.cfg();
    for (const key of FIELDS_BY_KEY.keys()) {
      try {
        await c.update(key, undefined, vscode.ConfigurationTarget.Global);
      } catch (error) {
        this.log(`重置设置项失败 ${key}：${error.message}`);
      }
    }
    this.log('已恢复 ATT 默认设置');
  }

  // ===== 代码模板 =====

  /** 创建 / 打开指定语言的自定义模板文件并启用（设置面板与命令共用）。 */
  async manageTemplates() {
    const items = [
      { label: 'C++ 模板', description: config.templateInfo().find((x) => x.language === 'cpp').path || '内置模板', language: 'cpp' },
      { label: 'C 模板', description: config.templateInfo().find((x) => x.language === 'c').path || '内置模板', language: 'c' },
      { label: 'Python 模板', description: config.templateInfo().find((x) => x.language === 'python').path || '内置模板', language: 'python' },
      { label: 'Java 模板', description: config.templateInfo().find((x) => x.language === 'java').path || '内置模板', language: 'java' },
    ];
    const pick = await vscode.window.showQuickPick(items, {
      title: 'ATT · 自定义代码模板',
      placeHolder: '选择要创建 / 编辑的模板文件（会自动启用；新建题目或未指定语言的独立模板时使用）',
    });
    if (!pick) return;
    const lang = pick.language;
    const fileNames = { cpp: 'main.cpp', c: 'main.c', python: 'main.py', java: 'Main.java' };
    const key = config.TEMPLATE_PATH_KEYS[lang];
    const configured = String(config.cfg().get(key, '') || '').trim();
    let target = configured ? config.resolveTemplatePath(configured) : null;
    if (!target) {
      const dir = path.join(this.storageRoot, 'templates');
      target = path.join(dir, fileNames[lang]);
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (!fs.existsSync(target)) fs.writeFileSync(target, workspaceCore.DEFAULT_TEMPLATES[lang], { encoding: 'utf8', flag: 'wx' });
    } catch (error) {
      vscode.window.showErrorMessage('创建模板文件失败：' + (error && error.message ? error.message : error));
      return;
    }
    const stored = target;
    await config.cfg().update(key, stored, vscode.ConfigurationTarget.Global);
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(target));
    await vscode.window.showTextDocument(doc, { preview: false, viewColumn: this.sourceViewColumn() });
    this.log(`已启用 ${config.TEMPLATE_LABELS[lang]} 模板：${stored}`);
    vscode.window.showInformationMessage(`已启用 ${config.TEMPLATE_LABELS[lang]} 模板：${stored}（编辑保存后，新建题目会直接使用该模板）`);
    if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
  }

  /** 清除所有按语言的自定义模板，恢复内置模板。 */
  async resetTemplates() {
    const keys = [...Object.values(config.TEMPLATE_PATH_KEYS), 'template.path'];
    for (const key of keys) {
      try {
        await config.cfg().update(key, undefined, vscode.ConfigurationTarget.Global);
      } catch (error) {
        this.log(`重置模板设置失败 ${key}：${error.message}`);
      }
    }
    vscode.window.showInformationMessage('已恢复全部内置代码模板（自定义模板文件仍保留在磁盘上，可再次启用）。');
    if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
  }

  /** 保存源文件后自动运行测试（att.tests.autoRunOnSave 开启时）。 */
  async handleDocumentSaved(doc) {
    if (!config.testsSettings().autoRunOnSave) return;
    const t = this.currentTarget;
    if (!t || !doc || doc.uri.scheme !== 'file') return;
    if (this._runBusy) return;
    if (!samePath(doc.uri.fsPath, t.filePath)) return;
    this.log(`保存后自动运行测试：${t.problem.title}`);
    await this.runTests({});
  }

  // ===== 工作区 / 配置变化 =====

  handleWorkspaceFoldersChanged() {
    this.library.offerMigration();
    this.library.refresh(true);
  }

  async handleConfigurationChanged(event) {
    if (event.affectsConfiguration('att.storage.path')) {
      vscode.window.showInformationMessage('全局数据目录设置已更改。请重载全部 VS Code 窗口后生效，旧题库可用「迁移旧题库到全局目录」复制。');
    }
    if (event.affectsConfiguration('att.companion.enabled')) this._receiverOverride = null;
    if (event.affectsConfiguration('att.companion.port') || event.affectsConfiguration('att.companion.enabled')) this.configureCompanion();
    if (event.affectsConfiguration('att.editor.codeLens') || event.affectsConfiguration('att.standalone') ||
        event.affectsConfiguration('cph.general.saveLocation')) {
      this.lensesChanged.fire();
      if (vscode.window.activeTextEditor) this.syncActive();
    }
    if (event.affectsConfiguration('att')) {
      this.panel.refreshTheme();
      this.testsView.refreshTheme();
      this.kouhuPanel.refreshTheme();
      if (this.settingsPanel.exists) this.settingsPanel.sendState().catch(() => {});
    }
    if (event.affectsConfiguration('att.problems')) this.refreshTree();
    if (event.affectsConfiguration('att.ai') || event.affectsConfiguration('att.statusBar')) await this.refreshAiStatus();
    this.updateStatusBar();
    this.pushState();
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.library.dispose();
    this.companion.stop();
    this.lensesChanged.dispose();
    this.statusBar.dispose();
    this.aiStatusBar.dispose();
    this.output.dispose();
    this.diagnostics.dispose();
  }
}

module.exports = { Context, AI_TITLES, HINT_LEVEL_LABELS };
