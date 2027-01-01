'use strict';

const { createHash } = require('node:crypto');
const { conversationKey } = require('../core/ai-conversation');
const { isCoach } = require('../core/idea-coach');

const training = require('./training');
const reviews = require('./contest-review');
const { problemFilters } = require('./problem-filters');
const { recommendations } = require('./recommendations');
const { exampleProblem } = require('./imports');
const { diagnose } = require('./environment');

// 每个页面只获得所需的读模型与动作。回调在调用时查找，命令与测试仍可替换协作者。
function viewPorts(window, history, llm) {
  const shared = { extensionUri: window.extensionUri, log: message => window.log(message) };
  const store = window.store;
  return {
    stress: shared,
    training: {
      ...shared,
      state: year => training.trainingState(store, year),
      contests: () => store.loadProgress().contests,
      choices: query => training.contestChoices(store, query),
      begin: (options, filter) => training.begin(store, options, filter),
      filters: () => problemFilters(store),
      recommendations: () => {
        const service = recommendations(store, { llm, ready: () => window.ensureAiReady() });
        return {
          ...service,
          generate: (...args) => window.tasks.run('recommend', () => service.generate(...args)),
          cancel: () => window.tasks.cancel('recommend'),
          refreshList(ids) {
            try {
              window.refreshTree();
              window.pushState();
              const index = store.indexWorkDirs();
              for (const id of ids) {
                const dir = store.findWorkDir(id, { index });
                if (dir) window.refreshWorkdirCaches(dir, store.getProblem(id));
              }
              return '';
            } catch {
              return '部分视图或工作目录缓存未刷新，请手动刷新题库。';
            }
          },
        };
      },
      libraryCurrent: () => !window._disposed && !window.stressLibraryChanged &&
        window.store === store && window.storageRoot === store.root,
      capture: () => window.tasks.capture(),
      finish: id => training.finish(store, id),
      review: id => reviews.openReview(store, id),
      currentReview: review => reviews.currentReview(store, review),
      analyzeReview: review => window.tasks.run('contestReview', () => reviews.analyzeReview({
        llm, ready: () => window.ensureAiReady(), active: window.tasks.capture(),
      }, review)),
      cancelReview: () => window.tasks.cancel('contestReview'),
      saveReview: reviews.saveReview,
      refresh: () => window.library.refresh(),
      example: () => window.openProblem(exampleProblem(store)),
      open: id => window.openProblem(id),
      receiver: () => window.companionState(),
      diagnose: options => window.tasks.run('diagnose', () => diagnose({
        ...options, root: store.root, healthy: !store.repository.errors.size,
      })),
      cancel: () => window.tasks.cancel('diagnose'),
    },
    statement: {
      ...shared,
      defaultPanelColumn: () => window.defaultPanelColumn(),
      panelLayout: () => window.panelLayout(),
      handleWebviewMessage: message => window.handleWebviewMessage(message),
      close() {
        window.conversations?.invalidate();
        window.tasks.cancel('chat');
        window.tasks.cancel('ai');
        window.tasks.cancel('diffDebug');
        if (window.aiState?.status === 'start' || isCoach(window.aiState?.action) || ['generateTests', 'complexity', 'review'].includes(window.aiState?.action)) {
          window.aiState = null;
        }
        window.updateStatusBar();
      },
    },
    tests: {
      ...shared,
      buildTestsViewState: () => window.buildTestsViewState(),
      handleTestsViewMessage: message => window.handleTestsViewMessage(message),
      close: () => window.tasks.cancel('diffDebug'),
    },
    settings: {
      ...shared,
      buildSettingsState: () => window.buildSettingsState(),
      saveSettings: values => window.saveSettings(values),
      resetSettings: () => window.resetSettings(),
    },
    kouhu: {
      ...shared, history,
      get libraryCurrent() { return !window._disposed && !window.stressLibraryChanged && window.store === store && window.storageRoot === store.root; },
      get generation() { return window.tasks.generation; },
      get scope() {
        const topic = conversationKey(window.storageRoot, window.currentTarget);
        return topic && createHash('sha256').update(topic).digest('hex');
      },
      get currentTarget() {
        const t = window.currentTarget;
        if (!t) return null;
        const { title, source_url } = t.problem;
        return { key: t.key, language: t.language, problem: { title, source_url } };
      },
      get aiConfigured() { return window.aiConfigured; },
      capture: () => window.tasks.capture(),
      cancel: () => window.tasks.cancel('kouhu'),
      generateKouhu: options => window.generateKouhu(options),
      openUntitled: (code, language) => window.openUntitled(code, language),
    },
    tree: {
      resourceRoot: window.resourceRoot,
      problemViewConfig: () => window.problemViewConfig(),
      searchProblems: query => window.searchProblems(query),
      moveProblemsToFolder: (ids, folder) => window.moveProblemsToFolder(ids, folder),
      moveFoldersTo: (ids, folder) => window.moveFoldersTo(ids, folder),
      store: {
        getProblem: id => store.getProblem(id),
        loadProgress: () => store.loadProgress(),
        listRegistry: () => store.listRegistry(),
        folders: () => store.folders(),
        isSolved: id => store.isSolved(id),
        folderIdOf: problem => store.folderIdOf(problem),
        folderLabel: id => store.folderLabel(id),
      },
    },
  };
}

module.exports = { viewPorts };
