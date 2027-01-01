'use strict';

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const workspaceCore = require('../core/workspace');
const { cleanTests, MAX_TESTS } = require('../core/problem-record');
const { withLibraryLock, checkedLibraryPath, readJson, writeJson } = require('../infrastructure/storage/files');

class TestVersionError extends Error {}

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
    const file = checkedLibraryPath(root, current.testsPath);
    const original = readJson(file, undefined);
    if (original !== undefined && !Array.isArray(original?.tests)) throw new Error('原测试文件格式异常，请先备份修复');
    const copy = checkedLibraryPath(root, path.join(root, 'standalone', 'backups',
      `${Date.now()}-${randomUUID()}-${path.basename(file)}`));
    writeJson(copy, original || { filePath: t.filePath, tests: current.tests });
    // 标记也能越过旧版源码旁的覆盖文件，无需修改或删除旧版文件。
    writeJson(file, { filePath: t.filePath, sourceKey: current.sourceKey, followCph: true });
    return copy;
  });
}

// 不接受来自页面的文件路径。t 是窗口已解析的目标，resolve 在写锁内重新确认外部用例。
function saveTests({ root, resolve, workdirOptions }, t, rawTests, revision, appendOnly = false) {
  if (!t) throw new Error('没有对应的源文件');
  if (!Array.isArray(rawTests) || rawTests.length > MAX_TESTS) throw new Error(`测试应为数组且最多 ${MAX_TESTS} 组`);
  const tests = cleanTests(rawTests);
  // 编辑消息只能沿用宿主已有且内容未变的核验，不能由页面构造新来源。
  if (!appendOnly) {
    const known = new Set(t.tests.filter(item => item.verified).map(item => JSON.stringify(item)));
    const byContent = new Map(t.tests.filter(item => item.answerSource)
      .map(item => [JSON.stringify([item.input, item.output]), item.answerSource]));
    for (const [index, item] of tests.entries()) {
      if (item.verified && !known.has(JSON.stringify(item))) {
        item.verified = false;
        delete item.reference;
      }
      if (item.verified) continue;
      // 删除前面的用例会改变序号。优先按原文找回来源，仅改输入时保留原答案来源。
      const source = byContent.get(JSON.stringify([item.input, item.output]));
      if (source || ['ai', 'reference'].includes(item.answerSource)) {
        const previous = t.tests[index];
        item.answerSource = source || (previous?.output === item.output && previous.answerSource) || 'manual';
        item.verified = false;
      }
    }
  }
  withLibraryLock(root, () => {
    const snapshot = t.kind === 'work' && workSnapshot(root, t);
    if (t.kind === 'work' && !snapshot) {
      throw new Error('原题工作目录或题目来源已变动，请重新打开题目');
    }
    const standalone = t.kind !== 'work' && resolve(t.filePath);
    if (t.kind !== 'work' && standalone?.key !== t.key) {
      throw new Error('独立文件的题目来源已变化，请重新核对用例。');
    }
    const disk = readTests(root, standalone || t);
    const written = JSON.stringify(standalone ? standalone.tests : cleanTests(disk?.tests ?? snapshot.tests));
    const changedOnDisk = written !== JSON.stringify(t.tests);
    const staleEditor = revision && revision !== workspaceCore.testsRevision(t.tests);
    // 候选仍在预览中，不产生编辑冲突副本。即使另一窗口刚好写了同一批也不能再追加。
    if (appendOnly && (changedOnDisk || staleEditor || (standalone && standalone.cphSource !== t.cphSource))) {
      throw new TestVersionError('测试或样例来源已变化，请重新核对。');
    }
    if ((changedOnDisk || staleEditor) && written !== JSON.stringify(tests)) {
      const copy = checkedLibraryPath(root, path.join(root, 'conflicts', `tests-${Date.now()}-${randomUUID()}.json`));
      writeJson(copy, { filePath: t.filePath, tests });
      throw new Error(`另一个窗口已修改测试，本次编辑保存在 ${copy}，请核对后合并`);
    }
    // 追加只增补尾部，保留旧版 ATT 文件中清洗模型未表示的原始字段。
    const previous = appendOnly && Array.isArray(disk?.tests) && !disk.followCph ? disk : undefined;
    if (previous && previous.tests.length !== t.tests.length) {
      throw new TestVersionError('原测试含无法识别的记录，请先检查测试文件。');
    }
    if (t.kind === 'work') {
      workspaceCore.saveWorkdirTests(t.workDir, tests, previous);
      workspaceCore.refreshCphCache(t.workDir, { ...t.problem, tests }, t.filePath, workdirOptions());
    } else {
      workspaceCore.saveStandaloneTests(t.filePath, tests, root, standalone.sourceKey || 'plain', previous);
    }
  });
  return tests;
}

module.exports = { workSnapshot, readTests, followCph, saveTests, TestVersionError };
