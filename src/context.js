'use strict';

// 窗口级组合入口。保留显式原型方法，允许命令、视图与测试替换单个协作者。
const { TaskScope } = require('./application/tasks');
const { redact } = require('./infrastructure/logging');
const { initState } = require('./application/state');
const vscode = require('vscode');
const path = require('node:path');
const config = require('./config');
const { Store } = require('./core/store');
const { LibraryController } = require('./library-controller');
const { CompanionServer } = require('./companion-server');
const { ProblemTreeProvider } = require('./tree');
const { AttPanel } = require('./panel');
const { TestsSidebarProvider } = require('./tests-view');
const { KouhuPanel } = require('./kouhu-panel');
const { SettingsPanel } = require('./settings-panel');
const settings = require('./controllers/settings');
const layout = require('./controllers/layout');
const workdirs = require('./controllers/workdirs');
const problems = require('./controllers/problems');
const lists = require('./controllers/lists');
const folders = require('./controllers/folders');
const moves = require('./controllers/moves');
const status = require('./controllers/status');
const targets = require('./controllers/targets');
const views = require('./controllers/views');
const testCases = require('./controllers/testCases');
const messages = require('./controllers/messages');
const companion = require('./controllers/companion');
const judgeActions = require('./controllers/judgeActions');
const ai = require('./controllers/ai');
const kouhu = require('./controllers/kouhu');
const crawl = require('./controllers/crawl');
const { normalizeCrawled } = require('./application/crawl');
const browserLogin = require('./controllers/browserLogin');
const login = require('./controllers/login');
const accounts = require('./controllers/accounts');
const submit = require('./controllers/submit');
const lifecycle = require('./application/lifecycle');

const { AI_TITLES, HINT_LEVEL_LABELS } = ai;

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

    initState(this, extContext);
  }

  get tasks() { return this._tasks ??= new TaskScope(); }

  log(message) {
    if (this._disposed) return;
    const now = new Date();
    const stamp = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    this.output.appendLine(`[${stamp}] ${redact(message)}`);
  }

  // webview 的最后一次防抖保存可能晚于编辑器切换。仅允许写回宿主曾解析过的目标。
  get currentTarget() {
    return this._target;
  }

  set currentTarget(target) {
    const old = this._target;
    if (target?.key !== old?.key || target?.problem?.source_url !== old?.problem?.source_url) {
      this.tasks.changeTarget();
      if (this.aiState?.status === 'start') this.aiState = null;
    }
    if (target) {
      this._recentTargets.delete(target.key);
      this._recentTargets.set(target.key, target);
      if (this._recentTargets.size > 6) this._recentTargets.delete(this._recentTargets.keys().next().value);
    }
    this._target = target;
  }

  refreshActiveFile() { return targets.refreshActiveFile(this); }

  refreshTree() { return status.refreshTree(this); }
  updateViewDescription() { return status.updateViewDescription(this); }
  updateStatusBar() { return status.updateStatusBar(this); }
  refreshAiStatus() { return status.refreshAiStatus(this); }

  resolveTarget(uri) { return targets.resolveTarget(this, uri); }
  ensureTargetFor(uri) { return targets.ensureTargetFor(this, uri); }
  syncActive() { return targets.syncActive(this); }

  buildState() { return views.buildState(this); }
  pushState() { return views.pushState(this); }
  toast(level, message) { return views.toast(this, level, message); }
  setSubmitState(t, patch) { return views.setSubmitState(this, t, patch); }
  buildTestsViewState() { return views.buildTestsViewState(this); }
  ojLabelOf(url) { return views.ojLabelOf(this, url); }

  handleTestsViewMessage(message) { return testCases.handleTestsViewMessage(this, message); }
  openTestsView() { return testCases.openTestsView(this); }

  openSettingsPanel() { return layout.openSettingsPanel(this); }
  readSource(filePath) { return layout.readSource(this, filePath); }
  readTemplateText(language) { return layout.readTemplateText(this, language); }
  panelLayout() { return layout.panelLayout(this); }
  defaultPanelColumn() { return layout.defaultPanelColumn(this); }
  sourceViewColumn() { return layout.sourceViewColumn(this); }
  showSourceAndPanel(filePath, options) { return layout.showSourceAndPanel(this, filePath, options); }
  cyclePanelLayout() { return layout.cyclePanelLayout(this); }

  problemViewConfig() { return lists.problemViewConfig(this); }
  problemViewOptions() { return lists.problemViewOptions(this); }
  setProblemCategory(arg) { return lists.setProblemCategory(this, arg); }
  saveProblemToList(arg) { return lists.saveProblemToList(this, arg); }
  openListFolder(listKey) { return lists.openListFolder(this, listKey); }
  selectedProblemIds(arg) { return lists.selectedProblemIds(this, arg); }

  movePathOnDisk(oldPath, newPath) { return workdirs.movePathOnDisk(this, oldPath, newPath); }
  cleanupEmptyParents(oldPath, newPath) { return workdirs.cleanupEmptyParents(this, oldPath, newPath); }
  workdirOptions() { return workdirs.workdirOptions(this); }
  refreshWorkdirCaches(workDir, problem) { return workdirs.refreshWorkdirCaches(this, workDir, problem); }

  folderDiskDirFor(parentId, name, scope) { return folders.folderDiskDirFor(this, parentId, name, scope); }
  folderAndDescendantIds(folderId) { return folders.folderAndDescendantIds(this, folderId); }
  refreshFolderWorkdirCaches(folderIds) { return folders.refreshFolderWorkdirCaches(this, folderIds); }
  createFolderInteractive(arg, options) { return folders.createFolderInteractive(this, arg, options); }
  renameFolder(arg) { return folders.renameFolder(this, arg); }
  deleteFolder(arg) { return folders.deleteFolder(this, arg); }
  openFolderDisk(arg) { return folders.openFolderDisk(this, arg); }

  moveProblemsToFolder(ids, folderId) { return moves.moveProblemsToFolder(this, ids, folderId); }
  moveProblemToFolderInteractive(arg) { return moves.moveProblemToFolderInteractive(this, arg); }
  moveFoldersTo(folderIds, targetParentId) { return moves.moveFoldersTo(this, folderIds, targetParentId); }

  renameProblem(arg) { return problems.renameProblem(this, arg); }

  renameList(arg) { return lists.renameList(this, arg); }

  prepareProblem(id, index) { return problems.prepareProblem(this, id, index); }
  openUntitled(code, language) { return problems.openUntitled(this, code, language); }
  openProblem(id) { return problems.openProblem(this, id); }
  existingSourceLanguage(workDir) { return problems.existingSourceLanguage(this, workDir); }
  openProblemQuickPick() { return problems.openProblemQuickPick(this); }
  randomProblem() { return problems.randomProblem(this); }
  deleteProblem(arg) { return problems.deleteProblem(this, arg); }

  runTests(options) { return this.tasks.run(null, () => judgeActions.runTests(this, options)); }
  compileCheck() { return this.tasks.run('compile', () => judgeActions.compileCheck(this)); }
  applyDiagnostics(target, result) { return judgeActions.applyDiagnostics(this, target, result); }
  clearDiagnosticsIfMatch(doc) { return judgeActions.clearDiagnosticsIfMatch(this, doc); }

  followCphTests() { return testCases.followCphTests(this); }
  saveTargetTests(rawTests, t, revision) { return testCases.saveTargetTests(this, rawTests, t, revision); }
  handleSaveTests(rawTests, announce, t, revision) { return testCases.handleSaveTests(this, rawTests, announce, t, revision); }
  appendTests(target, newTests) { return testCases.appendTests(this, target, newTests); }

  handleWebviewMessage(message) { return messages.handleWebviewMessage(this, message); }
  openExternalUrl(rawUrl) { return messages.openExternalUrl(this, rawUrl); }

  pushAi(state) { return ai.pushAi(this, state); }
  ensureAiReady() { return ai.ensureAiReady(this); }
  runAi(action, payload) { return ai.runAi(this, action, payload); }
  translateCurrent(cfg) { return ai.translateCurrent(this, cfg); }

  renderKouhuSummary(result) { return kouhu.renderKouhuSummary(this, result); }
  renderKouhuMarkdown(result) { return kouhu.renderKouhuMarkdown(this, result); }
  generateKouhu(options) { return this.tasks.run('kouhu', () => kouhu.generateKouhu(this, options)); }
  openKouhuInteractive() { return kouhu.openKouhuInteractive(this); }
  runKouhu(narration) { return kouhu.runKouhu(this, narration); }
  overwriteCurrentSource(code, language) { return kouhu.overwriteCurrentSource(this, code, language); }

  cookieForOj(oj) { return login.cookieForOj(this, oj); }

  browserLoginInteractive(oj, options) { return this.tasks.run(null, () => browserLogin.browserLoginInteractive(this, oj, options)); }
  browserLoginUrlLooksDone(session, meta) { return browserLogin.browserLoginUrlLooksDone(this, session, meta); }

  ensureLoggedIn(oj, options) { return login.ensureLoggedIn(this, oj, options); }
  showCookieGuide(oj) { return login.showCookieGuide(this, oj); }
  browserLoginCommand(preselectedOj) { return login.browserLoginCommand(this, preselectedOj); }
  loginWithPasswordInteractive(oj, presetUsername, options) { return login.loginWithPasswordInteractive(this, oj, presetUsername, options); }
  pasteCookieInteractive(oj, options) { return login.pasteCookieInteractive(this, oj, options); }

  manageAccountForOj(oj) { return accounts.manageAccountForOj(this, oj); }
  accountsInteractive() { return accounts.accountsInteractive(this); }
  setCookiesInteractive(preselectedOj) { return accounts.setCookiesInteractive(this, preselectedOj); }
  loginInteractive(preselectedOj) { return accounts.loginInteractive(this, preselectedOj); }

  submitAuto(t) { return this.tasks.run(null, () => submit.submitAuto(this, t)); }

  cphSubmit() { return companion.cphSubmit(this); }

  submitBrowser(t) { return submit.submitBrowser(this, t); }

  crawlInteractive() { return crawl.crawlInteractive(this); }
  crawlTranslateOptions() { return crawl.crawlTranslateOptions(this); }
  crawl(rawText) { return this.tasks.run(null, () => crawl.crawl(this, rawText)); }
  normalizeCrawled(problem) { return normalizeCrawled(problem); }
  importProblems() { return crawl.importProblems(this); }

  receiverBlockReason() { return companion.receiverBlockReason(this); }
  canCphSubmit() { return companion.canCphSubmit(this); }
  configureCompanion() { return companion.configureCompanion(this); }
  handleExtensionChange() { return companion.handleExtensionChange(this); }
  updateCompanionUi() { return companion.updateCompanionUi(this); }
  companionState() { return companion.companionState(this); }
  companionStatusText() { return companion.companionStatusText(this); }
  showCompanionStatus() { return companion.showCompanionStatus(this); }
  toggleCompanion(enable) { return companion.toggleCompanion(this, enable); }
  receiveCompanion(data) { return companion.receiveCompanion(this, data); }
  afterCompanion(problem) { return companion.afterCompanion(this, problem); }

  refetchStatement() { return crawl.refetchStatement(this); }
  enrichProblem(problemId, options) { return this.tasks.run('enrich:' + problemId, () => crawl.enrichProblem(this, problemId, options)); }

  buildSettingsState() { return settings.buildSettingsState(this); }
  saveSettings(values) { return settings.saveSettings(this, values); }
  resetSettings() { return settings.resetSettings(this); }
  manageTemplates() { return settings.manageTemplates(this); }
  resetTemplates() { return settings.resetTemplates(this); }

  handleDocumentSaved(doc) { return lifecycle.handleDocumentSaved(this, doc); }
  handleWorkspaceFoldersChanged() { return lifecycle.handleWorkspaceFoldersChanged(this); }
  handleConfigurationChanged(event) { return lifecycle.handleConfigurationChanged(this, event); }
  dispose() { return lifecycle.dispose(this); }
}

module.exports = { Context, AI_TITLES, HINT_LEVEL_LABELS };
