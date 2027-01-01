'use strict';

// 每个页面只获得所需的读模型与动作。回调在调用时查找，命令与测试仍可替换协作者。
function viewPorts(window, history) {
  const shared = { extensionUri: window.extensionUri, log: message => window.log(message) };
  const store = window.store;
  return {
    statement: {
      ...shared,
      defaultPanelColumn: () => window.defaultPanelColumn(),
      panelLayout: () => window.panelLayout(),
      handleWebviewMessage: message => window.handleWebviewMessage(message),
      close() {
        window.tasks.cancel('ai');
        if (window.aiState?.status === 'start') {
          window.aiState = null;
          window.updateStatusBar();
        }
      },
    },
    tests: {
      ...shared,
      buildTestsViewState: () => window.buildTestsViewState(),
      handleTestsViewMessage: message => window.handleTestsViewMessage(message),
    },
    settings: {
      ...shared,
      buildSettingsState: () => window.buildSettingsState(),
      saveSettings: values => window.saveSettings(values),
      resetSettings: () => window.resetSettings(),
    },
    kouhu: {
      ...shared, history,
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
      overwriteCurrentSource: (code, language) => window.overwriteCurrentSource(code, language),
    },
    tree: {
      resourceRoot: window.resourceRoot,
      problemViewConfig: () => window.problemViewConfig(),
      moveProblemsToFolder: (ids, folder) => window.moveProblemsToFolder(ids, folder),
      moveFoldersTo: (ids, folder) => window.moveFoldersTo(ids, folder),
      store: {
        problems: () => store.problems(),
        getProblem: id => store.getProblem(id),
        loadProgress: () => store.loadProgress(),
        lists: () => store.lists(),
        folders: () => store.folders(),
        isSolved: id => store.isSolved(id),
        folderIdOf: problem => store.folderIdOf(problem),
        folderLabel: id => store.folderLabel(id),
      },
    },
  };
}

module.exports = { viewPorts };
