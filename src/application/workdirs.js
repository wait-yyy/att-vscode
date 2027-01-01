'use strict';

const path = require('node:path');
const workspace = require('../core/workspace');
const { checkedLibraryPath, ensureText } = require('../infrastructure/storage/files');

function ensureTemplate(root, language, configured) {
  const file = workspace.SOURCE_FILE_BY_LANGUAGE[language];
  if (!file) throw new Error('无法识别模板语言');
  const target = configured || checkedLibraryPath(root, path.join(root, 'templates', file));
  return ensureText(target, workspace.DEFAULT_TEMPLATES[language]);
}

function existingLanguage(disk, dir) {
  for (const [language, file] of Object.entries(workspace.SOURCE_FILE_BY_LANGUAGE)) {
    if (disk.exists(path.join(dir, file))) return language;
  }
  return null;
}

function prepare(store, id, index, optionsFor, opened = false) {
  return store.transaction(() => {
    const problem = store.getProblem(id);
    if (!problem) return null;
    const workDir = store.findWorkDir(id, { index, problem }) || store.workDirFor(problem);
    const options = optionsFor(workDir, problem);
    const scaffold = workspace.scaffoldWorkdir(workDir, problem, options);
    if (scaffold.createdSource) {
      scaffold.cursor = options.cursor;
      options.used?.();
    }
    if (opened) store.recordOpened(id);
    return scaffold;
  });
}

function refresh(store, workDir, problem, options) {
  return store.transaction(() => {
    const current = store.getProblem(problem.id);
    if (!current || current.source_url !== problem.source_url) return false;
    return workspace.updateWorkdir(checkedLibraryPath(store.root, workDir), current, options);
  });
}

module.exports = { ensureTemplate, existingLanguage, prepare, refresh };
