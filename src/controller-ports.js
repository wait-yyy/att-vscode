'use strict';

const config = require('./config');
const engine = require('./engine');
const catalog = require('./platforms/catalog');
const { receiveProblem, importRecords, importCph } = require('./application/imports');
const { saveCrawl, mergeStatement } = require('./application/crawl');
const { recordResult } = require('./application/results');
const { activityHeatmap } = require('./core/activity');
const calibrationService = require('./application/calibration');
const { libraryRoot, samePath } = require('./core/library');
const { mergeTranslation } = require('./application/translation');
const { changeCollection, changeCategory, removeProblem } = require('./application/problem-edits');
const { checkSubmitTarget } = require('./controllers/targets');
const { workTree } = require('./infrastructure/storage/work-tree');
const { readImport, readText } = require('./infrastructure/storage/files');
const workspace = require('./application/workdirs');
const organization = require('./application/organization');
const { watchLibrary } = require('./infrastructure/storage/library-watch');
const { migrationCandidates, importLibraries } = require('./application/library');

function organizationAccess(window, operations) {
  const disk = workTree(window.storageRoot);
  const access = {
    disk, store: window.store,
    move: (from, to) => window.movePathOnDisk(from, to),
    log: message => window.log(message),
  };
  const port = { disk: Object.freeze(Object.fromEntries(operations.map(key => [key, disk[key]]))) };
  return { access, port };
}

// 每个窗口按需创建一次。仅绑定下方声明的成员，执行时查找方法，保留运行时替换能力。
// 不复制可变状态，不把窗口、完整 Store 或 SecretStorage 交给控制器。
function definePort({ read = [], write = [], call = [], settings = [], services = [], provide }) {
  const cache = new WeakMap();
  return window => {
    if (cache.has(window)) return cache.get(window);
    const port = provide ? provide(window) : {};
    const groups = new Set();
    function member(path, kind) {
      const [first, second] = path.split('.');
      const key = second || first;
      const owner = second ? () => window[first] : () => window;
      const target = second ? (port[first] ??= {}) : port;
      if (second) groups.add(target);
      if (kind === 'service') {
        target[key] = (...args) => {
          if (typeof engine[first]?.[key] !== 'function') throw new Error('未注册服务 ' + path);
          return engine[first][key](...args);
        };
      } else if (kind === 'call') target[key] = (...args) => owner()[key](...args);
      else Object.defineProperty(target, key, {
        enumerable: true, get: () => owner()?.[key],
        set: kind === 'write' ? value => { owner()[key] = value; } : undefined,
      });
    }
    for (const key of read) member(key, 'read');
    for (const key of write) member(key, 'write');
    for (const key of call) member(key, 'call');
    for (const key of settings) port[key] = (...args) => config[key](window.ext, ...args);
    for (const key of services) member(key, 'service');
    for (const group of groups) Object.freeze(group);
    cache.set(window, Object.freeze(port));
    return port;
  };
}

const codeLibrary = definePort({
  read: ['codes', 'extensionUri', '_disposed', 'settingsPanel.exists'],
  call: ['log', 'settingsPanel.sendState'],
});

const commands = definePort({
  read: ['currentTarget', 'storageRoot', 'conversations'],
  call: [
    'accountsInteractive', 'browserLoginCommand', 'compileCheck', 'cphSubmit', 'crawlInteractive',
    'createFolderInteractive', 'cyclePanelLayout', 'deleteFolder', 'deleteProblem', 'ensureTargetFor',
    'importProblems', 'importCph', 'training.ensure', 'kouhuPanel.ensure', 'lensesChanged.fire', 'library.choose', 'loginInteractive',
    'manageTemplates', 'moveProblemToFolderInteractive', 'openFolderDisk', 'openKouhuInteractive',
    'openListFolder', 'openProblem', 'openProblemQuickPick', 'openSettingsPanel', 'openTestsView',
    'panel.ensure', 'problemViewOptions', 'pushState', 'randomProblem', 'refetchStatement',
    'refreshActiveFile', 'refreshAiStatus', 'refreshTree', 'renameFolder', 'renameList', 'renameProblem',
    'resetTemplates', 'runAi', 'runTests', 'saveProblemToList', 'setCookiesInteractive',
    'setProblemCategory', 'showCompanionStatus', 'store.ensureRoot', 'store.invalidate', 'submitAuto',
    'submitBrowser', 'syncActive', 'tasks.capture', 'tasks.run', 'toggleCompanion',
  ],
  settings: ['getLLMConfig', 'setApiKey'],
  provide: window => ({
    subscribe: disposable => window.ext.subscriptions.push(disposable),
    heatmap: year => {
      window.library.refresh();
      return activityHeatmap(window.store.loadProgress().activity, year);
    },
    testConnection: cfg => engine.llm.llmTest(cfg),
  }),
});

const calibration = definePort({
  call: ['tasks.capture', 'refreshTree', 'updateStatusBar', 'pushState'],
  provide: window => {
    const store = window.store;
    return {
      currentLibrary: () => {
        if (store !== window.store || store.root !== window.storageRoot) return false;
        try {
          return samePath(store.root, libraryRoot(config.cfg().inspect('storage.path')?.globalValue));
        } catch { return false; }
      },
      preview: name => calibrationService.preview(store, name),
      listBackups: () => calibrationService.listBackups(store),
      failure: error => error instanceof calibrationService.CalibrationError ? error.message :
        '题库读取、写入或版本检查失败，请检查权限和其他窗口的更新后重新预览。',
    };
  },
});

const accounts = definePort({
  read: ['resourceRoot', 'settingsPanel.exists'],
  call: [
    'accountsInteractive', 'browserLoginInteractive', 'cookieForOj', 'loginWithPasswordInteractive',
    'manageAccountForOj', 'pasteCookieInteractive', 'pushState', 'settingsPanel.sendState',
    'showCookieGuide',
  ],
  settings: [
    'getAccounts', 'getAccountsFor', 'getActiveAccount', 'getSubmitCookies', 'removeAccount', 'saveAccount',
    'setActiveAccountId', 'setSubmitCookie',
  ],
  services: ['ojLogin.cookieGuide', 'ojLogin.describeCookieCoverage', 'ojLogin.loginMeta', 'ojLogin.supportsPasswordLogin'],
});

const ai = definePort({
  read: ['currentTarget', '_failedTestSaves', 'lastResult', 'conversations', 'storageRoot'],
  write: ['aiState'],
  call: [
    'appendTests', 'buildState', 'ensureAiReady', 'panel.ensure', 'panel.post', 'panel.showTab', 'pushAi', 'runCandidateStress',
    'readSource', 'refreshActiveFile', 'refreshTree', 'refreshWorkdirCaches', 'tasks.cancel', 'tasks.capture', 'tasks.run', 'toast',
    'resolveTarget', 'sourceViewColumn', 'translateCurrent', 'updateStatusBar',
  ],
  settings: ['getLLMConfig'],
  services: [
    'llm.llmChat', 'testCases.parseCandidates', 'translator.translateProblemFree',
    'translator.translateProblemWithLLM',
  ],
  provide: window => ({
    mergeTranslation: (problem, translation, persist) => mergeTranslation(persist ? window.store : null, problem, translation),
  }),
});

const browserLogin = definePort({
  read: ['_disposed', 'settingsPanel.exists'],
  write: ['_loginBrowser'],
  call: [
    'browserLoginInteractive', 'browserLoginUrlLooksDone', 'log', 'pasteCookieInteractive', 'pushState',
    'settingsPanel.sendState', 'submitBrowser',
  ],
  settings: ['getActiveAccount', 'saveAccount'],
  services: [
    'browserLogin.existingProfileDirFor', 'browserLogin.findBrowserExecutable', 'browserLogin.findProfileBrowserProcesses',
    'browserLogin.launchLoginBrowser', 'browserLogin.waitForLogin', 'browserLogin.withTimeout',
    'ojLogin.cookieGuide', 'ojLogin.describeCookieCoverage', 'ojLogin.loginMeta', 'ojLogin.verifyLogin',
  ],
  provide: window => ({
    get globalStoragePath() { return window.ext.globalStorageUri.fsPath; },
  }),
});

const companion = definePort({
  read: [
    '_disposed', 'companion.lastError', 'companion.port', 'companion.running',
    'companion.starting', 'currentTarget', 'settingsPanel.exists',
  ],
  write: ['_cphInstalled', '_receiverOverride'],
  call: [
    'afterCompanion', 'canCphSubmit', 'companion.clearPendingSubmit', 'companion.setPendingSubmit',
    'companion.start', 'companion.stop', 'companionStatusText', 'configureCompanion', 'enrichProblem',
    'lensesChanged.fire', 'log', 'openProblem', 'openSettingsPanel', 'output.show', 'pushState',
    'readSource', 'receiverBlockReason', 'refreshTree', 'settingsPanel.sendState', 'showCompanionStatus',
    'submitBrowser', 'tasks.capture', 'tasks.defer', 'toggleCompanion', 'updateCompanionUi',
  ],
  provide: window => ({
    get hasPendingSubmit() { return !!window.companion.pendingSubmit; },
    captureReceiver() {
      const server = window.companion.server;
      return () => window.companion.server === server;
    },
    receiveProblem: data => receiveProblem(window.store, data),
    checkSubmitTarget: target => checkSubmitTarget(targets(window), target),
  }),
});

const crawl = definePort({
  read: ['_disposed', 'currentTarget', 'store.workRoot'],
  call: [
    'cookieForOj', 'crawl', 'crawlTranslateOptions', 'enrichProblem', 'log', 'openListFolder', 'openProblem',
    'prepareProblem', 'pushState', 'refreshActiveFile', 'refreshTree', 'refreshWorkdirCaches',
    'store.findWorkDir', 'store.getProblem', 'store.indexWorkDirs', 'store.workDirFor', 'tasks.capture',
  ],
  settings: ['getLLMConfig'],
  services: ['translator.translateCrawledProblemToChinese', 'translator.translateCrawledResultToChinese'],
  provide: window => ({
    fetchPlan: (plan, options) => catalog.crawl(engine, plan, options),
    saveCrawl: (plan, result) => saveCrawl(window.store, plan, result, item => window.normalizeCrawled(item)),
    readImport,
    importRecords: input => importRecords(window.store, input),
    mergeStatement: (problem, data) => mergeStatement(window.store, problem, data),
  }),
});

const folders = definePort({
  read: ['_disposed', 'store.workRoot'],
  call: [
    'folderAndDescendantIds', 'folderDiskDirFor', 'log', 'pushState',
    'refreshFolderWorkdirCaches', 'refreshTree', 'refreshWorkdirCaches',
    'store.findWorkDir', 'store.folderChain', 'store.folderDiskDir', 'store.folderLabel',
    'store.folderSegments', 'store.folders', 'store.getFolder', 'store.getProblem', 'store.indexWorkDirs',
    'store.problems', 'store.validateFolderName',
    'store.workDirFor', 'syncActive',
  ],
  provide(window) {
    const { access, port } = organizationAccess(window, ['exists', 'occupied', 'create', 'prune']);
    return {
      ...port,
      changeFolder: (...args) => organization.changeFolder(access, ...args),
      createFolder: options => organization.createFolder(access, options),
      deletionPlan: id => organization.deletionPlan(access.store, id),
      confirmDeletion: plan => organization.confirmDeletion(access.store, plan),
    };
  },
});

const stress = definePort({
  read: ['currentTarget', 'stressSource', 'storageRoot', 'stressLibraryChanged', '_failedTestSaves'],
  write: ['stressResult'],
  call: ['ensureAiReady', 'runAi', 'readSource', 'refreshActiveFile', 'tasks.capture', 'tasks.run', 'tasks.cancel',
    'stressPanel.ensure', 'stressPanel.update', 'stressPanel.reveal', 'stressPanel.setAi', 'resolveTarget', 'appendTests'],
  settings: ['getLLMConfig'],
  services: ['llm.llmChat'],
  provide: window => ({ subscribe: disposable => window.ext.subscriptions.push(disposable) }),
});

const judgeActions = definePort({
  read: ['_disposed', '_submitBusy', 'currentTarget', 'conversations'],
  write: ['_busyLabel', '_runBusy', 'diagUri', 'lastResult'],
  call: [
    '_failedTestSaves.has', 'applyDiagnostics', 'buildTestsViewState', 'diagnostics.clear', 'diagnostics.set', 'log',
    'openTestsView', 'panel.post', 'readSource', 'refreshActiveFile', 'refreshTree', 'tasks.cancel',
    'tasks.capture', 'tasks.captureTestRun', 'testsView.refresh', 'testsView.reveal', 'testsView.update', 'toast', 'updateStatusBar',
  ],
  provide: window => ({
    recordResult: (target, result, tests, valid) => recordResult(window.store, target, result, tests, valid),
  }),
});

const kouhu = definePort({
  read: ['currentTarget', 'resourceRoot', 'stressLibraryChanged', '_failedTestSaves'],
  provide: () => ({ readText }),
  write: ['lastResult', 'lastSubmit', 'kouhuSave'],
  call: [
    'ensureAiReady', 'kouhuPanel.ensure', 'kouhuPanel.generate', 'openUntitled', 'pushState',
    'renderKouhuSummary', 'tasks.capture', 'resolveTarget', 'readSource', 'kouhuPanel.preview',
  ],
  services: ['kouhu.createKouhuService', 'llm.llmChat'],
});

const layout = definePort({
  read: ['currentTarget', 'codes'],
  provide: () => ({ readText }),
  call: [
    'log', 'panel.ensure', 'panel.showTab', 'pushState', 'settingsPanel.ensure', 'showSourceAndPanel',
    'syncActive',
  ],
});

const library = definePort({
  read: ['storageRoot'],
  call: [
    'store.ensureRoot', 'store.refreshIfChanged', 'store.invalidate', 'refreshTree', 'updateStatusBar',
    'pushState', 'refreshActiveFile', 'log',
  ],
  provide: window => ({
    watch: (refresh, onError) => watchLibrary(window.storageRoot, refresh, onError),
    migrationCandidates: (folders, offered) =>
      migrationCandidates(window.storageRoot, window.ext.globalStorageUri?.fsPath, folders, offered),
    importLibraries: (sources, active, onSource) => importLibraries(window.storageRoot, sources, {
      active, onSource, workdirOptions: () => window.workdirOptions(), log: message => window.log(message),
    }),
  }),
});

const lifecycle = definePort({
  provide: window => ({ closeCodes: () => { window.codeUI?.dispose(); window.codes?.dispose(); }, clearTrainingPreviews: () => window.training?.clearPreviews() }),
  read: ['currentTarget', '_runBusy', 'settingsPanel.exists', 'aiState', 'conversations'],
  write: ['_receiverOverride', '_disposed', '_loginBrowser', 'stressResult', 'stressLibraryChanged', 'kouhuSave'],
  call: [
    'configureCompanion', 'lensesChanged.fire', 'library.offerMigration', 'library.refresh', 'log',
    'panel.refreshTheme', 'pushAi', 'pushState', 'refreshAiStatus', 'refreshTree', 'runTests',
    'settingsPanel.sendState', 'syncActive', 'testsView.refreshTheme', 'kouhuPanel.refreshTheme', 'updateStatusBar',
    'tasks.cancel', 'tasks.dispose', 'panel.dispose', 'training.dispose', 'settingsPanel.dispose', 'kouhuPanel.dispose', 'testsView.dispose',
    'stressPanel.reset', 'stressPanel.dispose',
    'treeProvider.dispose', 'library.dispose', 'companion.stop', 'lensesChanged.dispose',
    'statusBar.dispose', 'aiStatusBar.dispose', 'output.dispose', 'diagnostics.dispose',
  ],
});

const lists = definePort({
  read: ['resourceRoot', '_disposed', 'store.workRoot', 'treeView.selection'],
  call: [
    'log', 'problemViewConfig', 'pushState', 'refreshTree', 'refreshWorkdirCaches',
    'store.categories', 'store.findListByName', 'store.findWorkDir', 'store.getList',
    'store.getProblem', 'store.indexWorkDirs', 'store.lists', 'syncActive',
  ],
  provide(window) {
    const { access, port } = organizationAccess(window, ['exists', 'create']);
    return {
      ...port,
      changeCategory: (problem, name) => changeCategory(access.store, problem, name),
      changeCollection: (problem, options) => changeCollection(access.store, problem, options),
      commitListRename: options => organization.renameList(access, options),
    };
  },
});

const login = definePort({
  read: ['resourceRoot', 'settingsPanel.exists'],
  call: [
    'browserLoginInteractive', 'log', 'loginWithPasswordInteractive', 'pasteCookieInteractive', 'pushState',
    'settingsPanel.sendState', 'showCookieGuide',
  ],
  settings: ['getAccountsFor', 'getActiveAccount', 'getEffectiveCookie', 'saveAccount', 'setSubmitCookie'],
  services: [
    'ojLogin.cookieGuide', 'ojLogin.formatCookieGuide', 'ojLogin.loginMeta', 'ojLogin.loginWithPassword',
    'ojLogin.missingCookies', 'ojLogin.supportsPasswordLogin', 'ojLogin.verifyLogin',
  ],
});

const messages = definePort({
  read: ['currentTarget'],
  write: ['statementZoom'],
  call: [
    'compileCheck', 'cphSubmit', 'handleSaveTests', 'log', 'openExternalUrl', 'openUntitled', 'pushState',
    'refetchStatement', 'runAi', 'runKouhu', 'runTests', 'sourceViewColumn', 'submitAuto', 'submitBrowser',
    'toast',
  ],
  provide: window => ({
    saveZoom: zoom => window.ext.globalState.update('att.statementZoom', zoom),
  }),
});

const moves = definePort({
  read: ['_disposed'],
  call: [
    'cleanupEmptyParents', 'createFolderInteractive', 'folderDiskDirFor', 'log',
    'moveProblemsToFolder', 'pushState', 'refreshFolderWorkdirCaches', 'refreshTree', 'refreshWorkdirCaches',
    'selectedProblemIds', 'store.folderChain', 'store.folderDiskDir',
    'store.folderLabel', 'store.folders', 'store.getFolder', 'store.getProblem', 'store.indexWorkDirs',
    'syncActive',
  ],
  provide(window) {
    const { access, port } = organizationAccess(window, ['exists']);
    return {
      ...port,
      changeFolder: (...args) => organization.changeFolder(access, ...args),
      moveRecord: (problem, folderId, index) => organization.changeProblem(access, problem, { folderId }, index),
    };
  },
});

const problems = definePort({
  read: ['resourceRoot', '_disposed'],
  call: [
    'cleanupEmptyParents', 'existingSourceLanguage', 'log', 'openProblem',
    'prepareProblem', 'pushState', 'readTemplateText', 'refreshTree', 'refreshWorkdirCaches',
    'showSourceAndPanel', 'store.getProblem', 'searchProblems',
    'syncActive', 'workdirOptions',
  ],
  provide(window) {
    const { access } = organizationAccess(window, []);
    return {
      existingLanguage: dir => workspace.existingLanguage(access.disk, dir),
      prepareWorkdir: (id, index, options, opened) => workspace.prepare(access.store, id, index, options, opened),
      removeProblem: problem => removeProblem(access.store, problem),
      renameRecord: (problem, title) => organization.changeProblem(access, problem, { title, customTitle: true }),
    };
  },
});

const settings = definePort({
  provide: window => ({
    ensureTemplate: (lang, configured) => workspace.ensureTemplate(window.storageRoot, lang, configured),
  }),
  read: ['aiConfigured', 'settingsPanel.exists', 'storageRoot', 'version', 'codes'],
  call: ['companionState', 'log', 'settingsPanel.sendState', 'sourceViewColumn'],
  settings: ['getAccounts', 'getActiveAccount', 'getLLMConfig'],
});

const status = definePort({
  read: [
    '_busyLabel', '_disposed', '_runBusy', '_submitBusy', 'aiState', 'aiStatusBar', 'currentTarget', 'conversations',
    'settingsPanel.exists', 'statusBar', 'treeView',
  ],
  write: ['_statusRequest', 'aiConfigured'],
  call: [
    'pushState', 'settingsPanel.refresh', 'store.getProgressSummary', 'store.isSolved',
    'treeProvider.refresh', 'updateViewDescription',
  ],
  settings: ['getLLMConfig'],
});

const submit = definePort({
  read: ['_disposed', '_runBusy', 'currentTarget'],
  write: ['_busyLabel', '_submitBusy'],
  call: [
    'buildTestsViewState', 'cookieForOj', 'ensureLoggedIn', 'log', 'panel.post', 'readSource', 'refreshTree',
    'setSubmitState', 'submitAuto', 'submitBrowser', 'tasks.capture', 'testsView.reveal', 'testsView.update',
    'toast', 'updateStatusBar',
  ],
  services: ['ojSubmit.submitAndPoll'],
  provide: window => ({
    checkSubmitTarget: target => checkSubmitTarget(targets(window), target),
    recordResult: (target, result) => recordResult(window.store, target, result),
  }),
});

const targets = definePort({
  read: ['_disposed', 'storageRoot'],
  write: ['currentTarget', 'lastResult', 'stressSource', 'stressResult'],
  call: ['lensesChanged.fire', 'pushState', 'refreshActiveFile', 'resolveTarget', 'updateStatusBar',
    'tasks.cancel', 'stressPanel.reset'],
});

const testCases = definePort({
  provide: window => ({ importCphSnapshot: target => importCph(window.store, target) }),
  read: ['_failedTestSaves', '_recentTargets', 'storageRoot'],
  write: ['currentTarget', 'lastResult'],
  call: [
    'buildTestsViewState', 'followCphTests', 'importCph', 'openProblem', 'refreshTree', 'handleSaveTests', 'lensesChanged.fire', 'log',
    'openExternalUrl', 'panel.ensure', 'panel.showTab', 'pushState', 'refreshActiveFile', 'resolveTarget',
    'runAi', 'runTests', 'saveTargetTests', 'submitAuto', 'submitBrowser', 'tasks.cancel', 'tasks.capture', 'tasks.invalidateTests', 'testsView.post',
    'testsView.refresh', 'toast', 'workdirOptions',
  ],
});

const views = definePort({
  read: [
    '_busyLabel', '_disposed', '_runBusy', '_submitBusy', 'aiConfigured', 'aiState', 'currentTarget',
    'kouhuPanel.exists', 'lastResult', 'panel.exists', 'statementZoom', 'conversations',
  ],
  write: ['lastSubmit'],
  call: [
    'buildState', 'buildTestsViewState', 'canCphSubmit', 'companionState', 'kouhuPanel.syncContext',
    'panel.post', 'store.getProgressSummary', 'store.isSolved', 'testsView.post', 'testsView.update',
  ],
});

const workdirs = definePort({
  call: ['log', 'workdirOptions'],
  provide: window => ({
    ...organizationAccess(window, ['exists', 'move', 'cleanup']).port,
    refreshSnapshot: (dir, problem, options) => workspace.refresh(window.store, dir, problem, options),
  }),
});

module.exports = {
  commands, accounts, ai, browserLogin, calibration, companion, crawl, folders, judgeActions, kouhu, layout, stress,
  codeLibrary, library, lifecycle, lists, login, messages, moves, problems, settings, status, submit, targets, testCases, views, workdirs,
};
