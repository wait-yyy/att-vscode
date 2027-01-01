'use strict';

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const workspaceCore = require('../core/workspace');
const { cleanTests, MAX_TESTS } = require('../core/problem-record');
const { withLibraryLock, checkedLibraryPath, readJson, writeJson } = require('../infrastructure/storage/files');

function workSnapshot(root, t) {
  const file = checkedLibraryPath(root, path.join(t.workDir, 'problem.json'));
  const snapshot = readJson(file, undefined);
  return snapshot && Number(snapshot.id) === Number(t.problem.id) &&
    (snapshot.source_url || '') === (t.problem.source_url || '') ? snapshot : null;
}

function readTests(root, t) {
  const disk = readJson(checkedLibraryPath(root, t.testsPath), undefined);
  const linked = t.kind !== 'work' && disk?.followCph === true;
  if (disk !== undefined && !linked && !Array.isArray(disk?.tests)) {
    throw new Error('原测试文件格式异常，请先备份修复 ' + t.testsPath);
  }
  return disk;
}

function followCph({ root, resolve }, t, revision) {
  return withLibraryLock(root, () => {
    const current = resolve(t.filePath);
    if (current?.cphSource !== 'override' || current.key !== t.key || current.dataPath !== t.dataPath ||
        workspaceCore.testsRevision(current.tests) !== revision) {
      throw new Error('用例或来源已变化，请刷新后重试');
    }
    const file = checkedLibraryPath(root, t.testsPath);
    const original = readJson(file, undefined);
    if (original !== undefined && !Array.isArray(original?.tests)) throw new Error('原测试文件格式异常，请先备份修复');
    const copy = checkedLibraryPath(root, path.join(root, 'standalone', 'backups',
      `${Date.now()}-${randomUUID()}-${path.basename(file)}`));
    writeJson(copy, original || { filePath: t.filePath, tests: current.tests });
    // 标记也能越过旧版源码旁的覆盖文件，无需修改或删除旧版文件。
    writeJson(file, { filePath: t.filePath, followCph: true });
    return copy;
  });
}

// 不接受来自页面的文件路径。t 是窗口已解析的目标，resolve 在写锁内重新确认外部用例。
function saveTests({ root, resolve, workdirOptions }, t, rawTests, revision) {
  if (!t) throw new Error('没有对应的源文件');
  if (!Array.isArray(rawTests) || rawTests.length > MAX_TESTS) throw new Error(`测试应为数组且最多 ${MAX_TESTS} 组`);
  const tests = cleanTests(rawTests);
  withLibraryLock(root, () => {
    if (t.kind === 'work' && !workSnapshot(root, t)) {
      throw new Error('原题工作目录或题目来源已变动，请重新打开题目');
    }
    const disk = readTests(root, t);
    const standalone = t.kind !== 'work' && resolve(t.filePath);
    if (t.kind !== 'work' && standalone?.key !== t.key) {
      throw new Error('独立文件的题目来源已变化，请重新核对用例。');
    }
    const written = standalone ? JSON.stringify(standalone.tests) : disk && JSON.stringify(cleanTests(disk.tests));
    const changedOnDisk = written !== undefined && written !== JSON.stringify(t.tests);
    const staleEditor = revision && revision !== workspaceCore.testsRevision(t.tests);
    if ((changedOnDisk || staleEditor) && written !== JSON.stringify(tests)) {
      const copy = checkedLibraryPath(root, path.join(root, 'conflicts', `tests-${Date.now()}-${randomUUID()}.json`));
      writeJson(copy, { filePath: t.filePath, tests });
      throw new Error(`另一个窗口已修改测试，本次编辑保存在 ${copy}，请核对后合并`);
    }
    if (t.kind === 'work') {
      workspaceCore.saveWorkdirTests(t.workDir, tests);
      workspaceCore.refreshCphCache(t.workDir, { ...t.problem, tests }, t.filePath, workdirOptions());
    } else {
      workspaceCore.saveStandaloneTests(t.filePath, tests, root);
    }
  });
  return tests;
}

module.exports = { workSnapshot, readTests, followCph, saveTests };
