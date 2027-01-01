'use strict';

const config = require('./config');
const engine = require('./engine');
const catalog = require('./platforms/catalog');
const { receiveProblem, importRecords } = require('./application/imports');
const { saveCrawl, mergeStatement } = require('./application/crawl');
const { recordResult } = require('./application/results');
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

const commands = definePort({
  read: ['currentTarget', 'storageRoot'],
  call: [
    'accountsInteractive', 'browserLoginCommand', 'compileCheck', 'cphSubmit', 'crawlInteractive',
    'createFolderInteractive', 'cyclePanelLayout', 'deleteFolder', 'deleteProblem', 'ensureTargetFor',
    'importProblems', 'kouhuPanel.ensure', 'lensesChanged.fire', 'library.choose', 'loginInteractive',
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
    testConnection: cfg => engine.llm.llmTest(cfg),
  }),
});

const accounts = definePort({
  read: ['settingsPanel.exists'],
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
  read: ['currentTarget'],
  write: ['aiState'],
  call: [
    'appendTests', 'buildState', 'ensureAiReady', 'panel.ensure', 'panel.post', 'panel.showTab', 'pushAi',
    'readSource', 'refreshTree', 'refreshWorkdirCaches', 'tasks.capture', 'tasks.run', 'toast',
    'translateCurrent', 'updateStatusBar',
  ],
  settings: ['getLLMConfig'],
  services: [
    'llm.llmChat', 'testCases.extractTestCaseArray', 'translator.translateProblemFree',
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

const judgeActions = definePort({
  read: ['_disposed', '_submitBusy', 'currentTarget'],
  write: ['_busyLabel', '_runBusy', 'diagUri', 'lastResult'],
  call: [
    '_failedTestSaves.has', 'applyDiagnostics', 'buildTestsViewState', 'diagnostics.clear', 'diagnostics.set', 'log',
    'openTestsView', 'panel.post', 'readSource', 'refreshActiveFile', 'refreshTree', 'tasks.cancel',
    'tasks.capture', 'testsView.refresh', 'testsView.reveal', 'testsView.update', 'toast', 'updateStatusBar',
  ],
  provide: window => ({
    recordResult: (target, result, tests) => recordResult(window.store, target, result, tests),
  }),
});

const kouhu = definePort({
  read: ['currentTarget', 'resourceRoot'],
  write: ['lastResult', 'lastSubmit'],
  call: [
    'ensureAiReady', 'kouhuPanel.ensure', 'kouhuPanel.generate', 'openUntitled', 'pushState',
    'renderKouhuSummary', 'tasks.capture',
  ],
  services: ['kouhu.createKouhuService', 'llm.llmChat'],
});

const layout = definePort({
  read: ['currentTarget'],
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
  read: ['currentTarget', '_runBusy', 'settingsPanel.exists'],
  write: ['_receiverOverride', '_disposed', '_loginBrowser'],
  call: [
    'configureCompanion', 'lensesChanged.fire', 'library.offerMigration', 'library.refresh', 'log',
    'panel.refreshTheme', 'pushState', 'refreshAiStatus', 'refreshTree', 'runTests',
    'settingsPanel.sendState', 'syncActive', 'testsView.refreshTheme', 'kouhuPanel.refreshTheme', 'updateStatusBar',
    'tasks.dispose', 'panel.dispose', 'settingsPanel.dispose', 'kouhuPanel.dispose', 'testsView.dispose',
    'treeProvider.dispose', 'library.dispose', 'companion.stop', 'lensesChanged.dispose',
    'statusBar.dispose', 'aiStatusBar.dispose', 'output.dispose', 'diagnostics.dispose',
  ],
});

const lists = definePort({
  read: ['_disposed', 'store.workRoot', 'treeView.selection'],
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
  read: ['settingsPanel.exists'],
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
  read: ['_disposed'],
  call: [
    'cleanupEmptyParents', 'existingSourceLanguage', 'log', 'openProblem',
    'prepareProblem', 'pushState', 'readTemplateText', 'refreshTree', 'refreshWorkdirCaches',
    'showSourceAndPanel', 'store.getProblem', 'store.isSolved', 'store.problems',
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
  read: ['aiConfigured', 'settingsPanel.exists', 'storageRoot', 'version'],
  call: ['companionState', 'log', 'settingsPanel.sendState', 'sourceViewColumn'],
  settings: ['getAccounts', 'getActiveAccount', 'getLLMConfig'],
});

const status = definePort({
  read: [
    '_busyLabel', '_disposed', '_runBusy', '_submitBusy', 'aiState', 'aiStatusBar', 'currentTarget',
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
  write: ['currentTarget', 'lastResult'],
  call: ['lensesChanged.fire', 'pushState', 'refreshActiveFile', 'resolveTarget', 'updateStatusBar'],
});

const testCases = definePort({
  read: ['_failedTestSaves', '_recentTargets', 'storageRoot'],
  write: ['currentTarget', 'lastResult'],
  call: [
    'buildTestsViewState', 'followCphTests', 'handleSaveTests', 'lensesChanged.fire', 'log',
    'openExternalUrl', 'panel.ensure', 'panel.showTab', 'pushState', 'refreshActiveFile', 'resolveTarget',
    'runTests', 'saveTargetTests', 'submitAuto', 'submitBrowser', 'tasks.capture', 'testsView.post',
    'testsView.refresh', 'toast', 'workdirOptions',
  ],
});

const views = definePort({
  read: [
    '_busyLabel', '_disposed', '_runBusy', '_submitBusy', 'aiConfigured', 'aiState', 'currentTarget',
    'kouhuPanel.exists', 'lastResult', 'panel.exists', 'statementZoom',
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
  commands, accounts, ai, browserLogin, companion, crawl, folders, judgeActions, kouhu, layout,
  library, lifecycle, lists, login, messages, moves, problems, settings, status, submit, targets, testCases, views, workdirs,
};
