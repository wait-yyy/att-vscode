'use strict';

// 窗口级组合入口。保留显式原型方法，允许命令、视图与测试替换单个协作者。
const { TaskScope } = require('./application/tasks');
const { redact } = require('./infrastructure/logging');
const { initState, selectTarget } = require('./application/state');
const vscode = require('vscode');
const path = require('node:path');
const config = require('./config');
const ports = require('./controller-ports');
const { viewPorts } = require('./application/view-ports');
const { searchProblems } = require('./application/problem-search');
const { KouhuHistory } = require('./infrastructure/storage/kouhu-history');
const { Store } = require('./core/store');
const { LibraryController } = require('./library-controller');
const { CompanionServer } = require('./companion-server');
const { ProblemTreeProvider } = require('./tree');
const { AttPanel } = require('./panel');
const { TestsSidebarProvider } = require('./tests-view');
const { KouhuPanel } = require('./kouhu-panel');
const { SettingsPanel } = require('./settings-panel');
const { TrainingPanel } = require('./training-panel');
const { StressPanel } = require('./stress-panel');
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

const { CodeLibrary } = require('./application/code-library');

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
    this.codes = new CodeLibrary(this.storageRoot, this.resourceRoot, () => !this._disposed && !this.stressLibraryChanged);
    this.store = new Store({
      root: this.storageRoot,
      onReadError: (error) => {
        this.log(error.message);
        vscode.window.showErrorMessage(error.message);
      },
    });
    const views = viewPorts(this, new KouhuHistory(this.storageRoot, extContext.globalState), ports.ai(this).llm);
    this.library = new LibraryController(ports.library(this));
    this.treeProvider = new ProblemTreeProvider(views.tree);
    this.treeView = null;
    this.panel = new AttPanel(views.statement);
    this.testsView = new TestsSidebarProvider(views.tests);
    this.kouhuPanel = new KouhuPanel(views.kouhu);
    this.settingsPanel = new SettingsPanel(views.settings);
    this.training = new TrainingPanel(views.training);
    this.stressPanel = new StressPanel(views.stress);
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

  get currentTarget() { return this._target; }
  set currentTarget(target) { selectTarget(this, target); }

  refreshActiveFile() { return targets.refreshActiveFile(ports.targets(this)); }

  refreshTree() {
    status.refreshTree(ports.status(this));
    if (!this._disposed) this.training?.refresh();
  }
  updateViewDescription() { return status.updateViewDescription(ports.status(this)); }
  updateStatusBar() { return status.updateStatusBar(ports.status(this)); }
  refreshAiStatus() { return status.refreshAiStatus(ports.status(this)); }

  resolveTarget(uri) { return targets.resolveTarget(ports.targets(this), uri); }
  ensureTargetFor(uri) { return targets.ensureTargetFor(ports.targets(this), uri); }
  syncActive() { return targets.syncActive(ports.targets(this)); }

  buildState() { return views.buildState(ports.views(this)); }
  pushState() { return views.pushState(ports.views(this)); }
  toast(level, message) { return views.toast(ports.views(this), level, message); }
  setSubmitState(t, patch) { return views.setSubmitState(ports.views(this), t, patch); }
  buildTestsViewState() { return views.buildTestsViewState(ports.views(this)); }
  ojLabelOf(url) { return views.ojLabelOf(ports.views(this), url); }

  handleTestsViewMessage(message) { return testCases.handleTestsViewMessage(ports.testCases(this), message); }
  openTestsView() { return testCases.openTestsView(ports.testCases(this)); }

  openSettingsPanel() { return layout.openSettingsPanel(ports.layout(this)); }
  readSource(filePath) { return layout.readSource(ports.layout(this), filePath); }
  readTemplateText(language, options) { return layout.readTemplateText(ports.layout(this), language, options); }
  panelLayout() { return layout.panelLayout(ports.layout(this)); }
  defaultPanelColumn() { return layout.defaultPanelColumn(ports.layout(this)); }
  sourceViewColumn() { return layout.sourceViewColumn(ports.layout(this)); }
  showSourceAndPanel(filePath, options) { return layout.showSourceAndPanel(ports.layout(this), filePath, options); }
  cyclePanelLayout() { return layout.cyclePanelLayout(ports.layout(this)); }

  problemViewConfig() { return lists.problemViewConfig(ports.lists(this)); }
  problemViewOptions() { return lists.problemViewOptions(ports.lists(this)); }
  setProblemCategory(arg) { return lists.setProblemCategory(ports.lists(this), arg); }
  saveProblemToList(arg) { return lists.saveProblemToList(ports.lists(this), arg); }
  openListFolder(listKey) { return lists.openListFolder(ports.lists(this), listKey); }
  selectedProblemIds(arg) { return lists.selectedProblemIds(ports.lists(this), arg); }

  movePathOnDisk(oldPath, newPath) { return workdirs.movePathOnDisk(ports.workdirs(this), oldPath, newPath); }
  cleanupEmptyParents(oldPath, newPath) { return workdirs.cleanupEmptyParents(ports.workdirs(this), oldPath, newPath); }
  workdirOptions() { return workdirs.workdirOptions(ports.workdirs(this)); }
  refreshWorkdirCaches(workDir, problem) { return workdirs.refreshWorkdirCaches(ports.workdirs(this), workDir, problem); }

  folderDiskDirFor(parentId, name, scope) { return folders.folderDiskDirFor(ports.folders(this), parentId, name, scope); }
  folderAndDescendantIds(folderId) { return folders.folderAndDescendantIds(ports.folders(this), folderId); }
  refreshFolderWorkdirCaches(folderIds) { return folders.refreshFolderWorkdirCaches(ports.folders(this), folderIds); }
  createFolderInteractive(arg, options) { return folders.createFolderInteractive(ports.folders(this), arg, options); }
  renameFolder(arg) { return folders.renameFolder(ports.folders(this), arg); }
  deleteFolder(arg) { return folders.deleteFolder(ports.folders(this), arg); }
  openFolderDisk(arg) { return folders.openFolderDisk(ports.folders(this), arg); }

  moveProblemsToFolder(ids, folderId, selection = undefined) { return moves.moveProblemsToFolder(ports.moves(this), ids, folderId, selection); }
  moveProblemToFolderInteractive(arg) { return moves.moveProblemToFolderInteractive(ports.moves(this), arg); }
  moveFoldersTo(folderIds, targetParentId) { return moves.moveFoldersTo(ports.moves(this), folderIds, targetParentId); }

  renameProblem(arg) { return problems.renameProblem(ports.problems(this), arg); }

  renameList(arg) { return lists.renameList(ports.lists(this), arg); }

  prepareProblem(id, index, opened = false) { return problems.prepareProblem(ports.problems(this), id, index, opened); }
  openUntitled(code, language) { return problems.openUntitled(ports.problems(this), code, language); }
  openProblem(id) { return problems.openProblem(ports.problems(this), id); }
  existingSourceLanguage(workDir) { return problems.existingSourceLanguage(ports.problems(this), workDir); }
  searchProblems(query) { return searchProblems(this.store, query); }
  openProblemQuickPick(query) { return problems.openProblemQuickPick(ports.problems(this), query); }
  randomProblem(query) { return problems.randomProblem(ports.problems(this), query); }
  deleteProblem(arg) { return problems.deleteProblem(ports.problems(this), arg); }

  runTests(options) { return this.tasks.run(null, () => judgeActions.runTests(ports.judgeActions(this), options)); }
  compileCheck() { return this.tasks.run('compile', () => judgeActions.compileCheck(ports.judgeActions(this))); }
  applyDiagnostics(target, result, valid) { return judgeActions.applyDiagnostics(ports.judgeActions(this), target, result, valid); }
  clearDiagnosticsIfMatch(doc) { return judgeActions.clearDiagnosticsIfMatch(ports.judgeActions(this), doc); }

  followCphTests() { return testCases.followCphTests(ports.testCases(this)); }
  importCph() { return testCases.importCph(ports.testCases(this)); }
  saveTargetTests(rawTests, t, revision, appendOnly) { return testCases.saveTargetTests(ports.testCases(this), rawTests, t, revision, appendOnly); }
  handleSaveTests(rawTests, announce, t, revision) { return testCases.handleSaveTests(ports.testCases(this), rawTests, announce, t, revision); }
  appendTests(target, newTests, revision) { return testCases.appendTests(ports.testCases(this), target, newTests, revision); }

  handleWebviewMessage(message) { return messages.handleWebviewMessage(ports.messages(this), message); }
  openExternalUrl(rawUrl) { return messages.openExternalUrl(ports.messages(this), rawUrl); }

  pushAi(state) { return ai.pushAi(ports.ai(this), state); }
  markAnalysisStale(document) { return ai.markAnalysisStale(ports.ai(this), document); }
  ensureAiReady() { return ai.ensureAiReady(ports.ai(this)); }
  runAi(action, payload, currentDiff) { return ai.runAi(ports.ai(this), action, payload, currentDiff); }
  translateCurrent(cfg) { return ai.translateCurrent(ports.ai(this), cfg); }

  renderKouhuSummary(result) { return kouhu.renderKouhuSummary(ports.kouhu(this), result); }
  renderKouhuMarkdown(result) { return kouhu.renderKouhuMarkdown(ports.kouhu(this), result); }
  generateKouhu(options) { return this.tasks.run('kouhu', () => kouhu.generateKouhu(ports.kouhu(this), options)); }
  openKouhuInteractive() { return kouhu.openKouhuInteractive(ports.kouhu(this)); }
  runKouhu(narration) { return kouhu.runKouhu(ports.kouhu(this), narration); }
  overwriteCurrentSource(code, language) { return kouhu.overwriteCurrentSource(ports.kouhu(this), code, language); }

  cookieForOj(oj) { return login.cookieForOj(ports.login(this), oj); }

  browserLoginInteractive(oj, options) { return this.tasks.run(null, () => browserLogin.browserLoginInteractive(ports.browserLogin(this), oj, options)); }
  browserLoginUrlLooksDone(session, meta) { return browserLogin.browserLoginUrlLooksDone(ports.browserLogin(this), session, meta); }

  ensureLoggedIn(oj, options) { return login.ensureLoggedIn(ports.login(this), oj, options); }
  showCookieGuide(oj) { return login.showCookieGuide(ports.login(this), oj); }
  browserLoginCommand(preselectedOj) { return login.browserLoginCommand(ports.login(this), preselectedOj); }
  loginWithPasswordInteractive(oj, presetUsername, options) { return login.loginWithPasswordInteractive(ports.login(this), oj, presetUsername, options); }
  pasteCookieInteractive(oj, options) { return login.pasteCookieInteractive(ports.login(this), oj, options); }

  manageAccountForOj(oj) { return accounts.manageAccountForOj(ports.accounts(this), oj); }
  accountsInteractive() { return accounts.accountsInteractive(ports.accounts(this)); }
  setCookiesInteractive(preselectedOj) { return accounts.setCookiesInteractive(ports.accounts(this), preselectedOj); }
  loginInteractive(preselectedOj) { return accounts.loginInteractive(ports.accounts(this), preselectedOj); }

  submitAuto(t) { return this.tasks.run(null, () => submit.submitAuto(ports.submit(this), t)); }

  cphSubmit() { return companion.cphSubmit(ports.companion(this)); }

  submitBrowser(t) { return submit.submitBrowser(ports.submit(this), t); }

  crawlInteractive() { return crawl.crawlInteractive(ports.crawl(this)); }
  crawlTranslateOptions() { return crawl.crawlTranslateOptions(ports.crawl(this)); }
  crawl(rawText) { return this.tasks.run(null, () => crawl.crawl(ports.crawl(this), rawText)); }
  normalizeCrawled(problem) { return normalizeCrawled(problem); }
  importProblems() { return crawl.importProblems(ports.crawl(this)); }

  receiverBlockReason() { return companion.receiverBlockReason(ports.companion(this)); }
  canCphSubmit() { return companion.canCphSubmit(ports.companion(this)); }
  configureCompanion() { return companion.configureCompanion(ports.companion(this)); }
  handleExtensionChange() { return companion.handleExtensionChange(ports.companion(this)); }
  updateCompanionUi() { return companion.updateCompanionUi(ports.companion(this)); }
  companionState() { return companion.companionState(ports.companion(this)); }
  companionStatusText() { return companion.companionStatusText(ports.companion(this)); }
  showCompanionStatus() { return companion.showCompanionStatus(ports.companion(this)); }
  toggleCompanion(enable) { return companion.toggleCompanion(ports.companion(this), enable); }
  receiveCompanion(data) { return companion.receiveCompanion(ports.companion(this), data); }
  afterCompanion(problem) { return companion.afterCompanion(ports.companion(this), problem); }

  refetchStatement() { return crawl.refetchStatement(ports.crawl(this)); }
  enrichProblem(problemId, options) { return this.tasks.run('enrich:' + problemId, () => crawl.enrichProblem(ports.crawl(this), problemId, options)); }

  buildSettingsState() { return settings.buildSettingsState(ports.settings(this)); }
  saveSettings(values) { return settings.saveSettings(ports.settings(this), values); }
  resetSettings() { return settings.resetSettings(ports.settings(this)); }
  manageTemplates() { return settings.manageTemplates(ports.settings(this)); }
  resetTemplates() { return settings.resetTemplates(ports.settings(this)); }

  handleDocumentSaved(doc) { return lifecycle.handleDocumentSaved(ports.lifecycle(this), doc, config.testsSettings().autoRunOnSave); }
  handleWorkspaceFoldersChanged() { return lifecycle.handleWorkspaceFoldersChanged(ports.lifecycle(this)); }
  handleConfigurationChanged(event) {
    return lifecycle.handleConfigurationChanged(ports.lifecycle(this), event, {
      notify: text => vscode.window.showInformationMessage(text),
      hasEditor: !!vscode.window.activeTextEditor,
    });
  }
  dispose() { return this._closing ??= lifecycle.dispose(ports.lifecycle(this)); }
}

module.exports = { Context, AI_TITLES, HINT_LEVEL_LABELS };
