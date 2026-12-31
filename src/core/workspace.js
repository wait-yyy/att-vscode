'use strict';

// 工作目录与独立文件（CPH / cph-add-tool 兼容）的读写。纯 Node，不依赖 vscode，可单测。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { problemToMarkdown } = require('./statement');
const { cphCachePayload, problemFromAdhocJson } = require('./companion');
const { cleanTests } = require('./problem-record');
const { checkedLibraryPath, replaceFile } = require('../infrastructure/storage/files');

const SOURCE_FILE_BY_LANGUAGE = {
  cpp: 'main.cpp',
  c: 'main.c',
  python: 'main.py',
  java: 'Main.java',
};

const DEFAULT_TEMPLATES = {
  cpp: [
    '#include <bits/stdc++.h>',
    'using namespace std;',
    '',
    'void solve() {',
    '}',
    '',
    'int main() {',
    '    ios::sync_with_stdio(false);',
    '    cin.tie(nullptr);',
    '    int T = 1;',
    '    // cin >> T;',
    '    while (T--) solve();',
    '    return 0;',
    '}',
    '',
  ].join('\n'),
  c: ['#include <stdio.h>', '', 'int main(void) {', '    return 0;', '}', ''].join('\n'),
  python: ['import sys', '', '', 'def solve():', '    pass', '', '', 'if __name__ == "__main__":', '    solve()', ''].join('\n'),
  java: [
    'import java.util.*;',
    'import java.io.*;',
    '',
    'public class Main {',
    '    public static void main(String[] args) {',
    '        Scanner sc = new Scanner(System.in);',
    '    }',
    '}',
    '',
  ].join('\n'),
};

function md5(text) {
  return crypto.createHash('md5').update(String(text)).digest('hex');
}

function writeFileIfChanged(file, content) {
  try {
    if (fs.readFileSync(file, 'utf8') === content) return false;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  replaceFile(file, content);
  return true;
}

function writeJson(file, value, snapshot) {
  const rendered = JSON.stringify(value, null, 2) + '\n';
  if (!snapshot) return writeFileIfChanged(file, rendered);
  if (snapshot.text !== rendered) replaceFile(file, rendered);
}

// 更新工作目录时必须区分文件不存在与文件损坏。保留已读文本供写前比较。
function readSnapshot(file, validate) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    const value = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!validate(value)) throw new Error('快照格式异常');
    return { text, value };
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('无法读取快照，已保留原文件。请备份后修复 ' + file, { cause: error });
  }
}

function cphCachePathFor(sourcePath) {
  const dir = path.resolve(path.dirname(sourcePath));
  return path.join(dir, '.cph', `.${path.basename(sourcePath)}_${md5(path.resolve(sourcePath))}.prob`);
}

function cphPayloadFor(problem, sourcePath) {
  const { cphCacheFile, ...payload } = cphCachePayload(problem, path.resolve(sourcePath), md5);
  return payload;
}

// 仅更新 ATT 自己写入且内容未变的快照。CPH 可额外保存 checker、测试 id 等字段。
function snapshotOf(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function refreshCphCache(workDir, problem, sourcePath, options = {}) {
  if (!sourcePath || options.writeCphCache === false || !Array.isArray(problem.tests)) return false;
  try {
    const target = checkedLibraryPath(workDir, cphCachePathFor(sourcePath));
    const snapshot = readSnapshot(target, value => value && typeof value === 'object');
    if (snapshot.value) {
      const previous = snapshot.value;
      const { attSnapshot, ...payload } = previous;
      if (!attSnapshot || attSnapshot !== snapshotOf(payload)) return false;
    } else if (!problem.tests.length) {
      return false;
    }
    const payload = cphPayloadFor(problem, sourcePath);
    writeJson(target, { ...payload, attSnapshot: snapshotOf(payload) }, snapshot);
    return true;
  } catch (error) {
    options.onWarning?.(`写入 CPH 缓存失败：${error.message}`);
    return false;
  }
}

/**
 * 为一道题准备工作目录：main.*（按模板，已存在则不覆盖）、problem.json、tests.json、statement.md、.cph 缓存。
 * @param {string} workDir
 * @param {object} problem
 * @param {{ language?: string, templateText?: string }} [options]
 */
function scaffoldWorkdir(workDir, problem, options = {}) {
  const language = SOURCE_FILE_BY_LANGUAGE[options.language] ? options.language : 'cpp';
  const sourceFile = SOURCE_FILE_BY_LANGUAGE[language];
  const sourcePath = path.join(workDir, sourceFile);
  const problemPath = path.join(workDir, 'problem.json');
  const testsPath = path.join(workDir, 'tests.json');
  const statementPath = path.join(workDir, 'statement.md');

  fs.mkdirSync(workDir, { recursive: true });

  let createdSource = false;
  if (!fs.existsSync(sourcePath)) {
    const template = typeof options.templateText === 'string' && options.templateText.length ? options.templateText : DEFAULT_TEMPLATES[language];
    fs.writeFileSync(sourcePath, template, { encoding: 'utf8', flag: 'wx' });
    createdSource = true;
  }

  const createdTests = !fs.existsSync(testsPath);
  // 先比较旧题面快照再刷新。否则重开会让 .prob 与用户编辑过的 tests.json 脱节。
  updateWorkdir(workDir, problem, options);

  return {
    workDir,
    language,
    sourcePath,
    problemPath,
    testsPath,
    statementPath,
    createdSource,
    createdTests,
    created: createdSource || createdTests,
  };
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * 读取工作目录：problem.json + tests.json（优先）。tests.json 的测试列表覆盖 problem.json 的 tests。
 */
function readWorkdir(workDir) {
  const problem = readJsonFile(path.join(workDir, 'problem.json'));
  if (!problem || typeof problem !== 'object') return null;
  const testsRecord = readJsonFile(path.join(workDir, 'tests.json'));
  const hasTestsFile = testsRecord && Array.isArray(testsRecord.tests);
  const tests = cleanTests(hasTestsFile ? testsRecord.tests : problem.tests);
  return {
    workDir,
    problem: { ...problem, tests },
    tests,
    hasTestsFile,
    statementPath: path.join(workDir, 'statement.md'),
  };
}

function saveWorkdirTests(workDir, tests) {
  const list = cleanTests(tests);
  writeJson(path.join(workDir, 'tests.json'), { tests: list });
  return list;
}

/** 题目元数据更新后刷新工作目录（problem.json / statement.md；可选同步 tests.json 与 .cph 缓存）。 */
function updateWorkdir(workDir, problem, options = {}) {
  if (!fs.existsSync(workDir)) return false;
  const problemPath = path.join(workDir, 'problem.json');
  const testsPath = path.join(workDir, 'tests.json');
  checkedLibraryPath(workDir, problemPath);
  checkedLibraryPath(workDir, testsPath);
  const problemSnapshot = readSnapshot(problemPath, value => value && typeof value === 'object' && !Array.isArray(value));
  const testsSnapshot = readSnapshot(testsPath, value => Array.isArray(value?.tests));
  const previous = problemSnapshot.value;
  const record = testsSnapshot.value;
  const hasTests = !!record;
  const unedited = hasTests && Array.isArray(previous?.tests)
    && JSON.stringify(cleanTests(previous.tests)) === JSON.stringify(cleanTests(record.tests));
  let effectiveTests = cleanTests(hasTests ? record.tests : problem.tests);
  if (options.syncTests || unedited || !hasTests) {
    effectiveTests = cleanTests(problem.tests);
    writeJson(testsPath, { tests: effectiveTests }, testsSnapshot);
  }
  writeJson(problemPath, problem, problemSnapshot);
  writeFileIfChanged(checkedLibraryPath(workDir, path.join(workDir, 'statement.md')), problemToMarkdown(problem));

  // 刷新 .cph 缓存（找到目录里的源文件）
  for (const file of Object.values(SOURCE_FILE_BY_LANGUAGE)) {
    const sourcePath = path.join(workDir, file);
    if (fs.existsSync(sourcePath)) {
      refreshCphCache(workDir, { ...problem, tests: effectiveTests }, sourcePath, options);
    }
  }
  return true;
}

// 编辑器保留开始编辑时的版本，切回窗口时可识别其他窗口已写入的测试。
function testsRevision(tests) {
  return crypto.createHash('sha256').update(JSON.stringify(cleanTests(tests))).digest('hex').slice(0, 24);
}

function standaloneTestsPath(filePath, root) {
  if (root) {
    const absolute = path.resolve(filePath);
    const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
    const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 24);
    return path.join(root, 'standalone', `${path.basename(filePath).slice(0, 64)}-${hash}.json`);
  }
  const parsed = path.parse(filePath);
  return path.join(parsed.dir, `${parsed.name}.att-tests.json`);
}

function standaloneRecord(filePath, root) {
  const testsPath = standaloneTestsPath(filePath, root);
  // 原先放在源码旁的覆盖文件仅读取，首次保存后以全局副本为准。
  const legacy = standaloneTestsPath(filePath);
  const record = readJsonFile(fs.existsSync(testsPath) ? testsPath : legacy);
  return { record, testsPath };
}

function readPlainFile(filePath, { root } = {}) {
  const dir = path.dirname(filePath);
  const stem = path.basename(filePath).replace(/\.[^.]+$/, '');
  const { testsPath, record } = standaloneRecord(filePath, root);
  const tests = record && Array.isArray(record.tests) ? cleanTests(record.tests) : [];
  let statementMarkdown = null;
  try {
    statementMarkdown = fs.readFileSync(path.join(dir, `${stem}.md`), 'utf8');
  } catch {
    /* 没有同名 md */
  }
  return { tests, testsPath, statementMarkdown };
}

function findCphRecord(filePath, cacheDir) {
  const exact = cphCachePathFor(filePath);
  const local = path.dirname(exact);
  const names = [path.basename(exact)];
  if (process.platform === 'win32' && /^[a-z]:/i.test(filePath)) {
    // VS Code fsPath 和 Explorer 传入的盘符大小写可能不同，CPH 对原始字符串求哈希。
    const letter = filePath[0];
    const other = letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase();
    names.push(path.basename(cphCachePathFor(other + filePath.slice(1))));
  }
  const read = (file) => {
    const data = readJsonFile(file);
    return Array.isArray(data?.tests) ? { file, data } : null;
  };
  // 集中存储时只按绝对路径精确匹配，不把其他项目的同名 main.cpp 当作本题。
  for (const dir of new Set([cacheDir, local].filter(Boolean))) {
    for (const name of names) {
      const match = read(path.join(dir, name));
      if (match) return match;
    }
  }
  // 项目搬迁后仅在源文件旁查找；多个旧候选时不按时间猜测。
  try {
    const prefix = `.${path.basename(filePath)}_`;
    const candidates = fs.readdirSync(local).filter((name) => name.startsWith(prefix) && name.endsWith('.prob'));
    return candidates.length === 1 ? read(path.join(local, candidates[0])) : null;
  } catch {
    return null;
  }
}

/**
 * 独立文件（不在 .att/work 下）：读取同名 .json / .att-tests.json / .cph 缓存 / 同名 .md 题面。
 * 兼容 CPH 的 `.cph/.<文件名>_<md5>.prob` 与 cph-add-tool 的 `<题号>.json` 布局。
 *
 * @param {string} filePath 源文件绝对路径
 * @returns {null | { kind: 'standalone', problem: object, tests: object[], testsPath: string, statementMarkdown: string|null, dataPath: string }}
 */
function readStandalone(filePath, { cacheDir, root } = {}) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const stem = base.replace(/\.[^.]+$/, '');
  const { testsPath: testsOverridePath, record: override } = standaloneRecord(filePath, root);
  const jsonPath = path.join(dir, `${stem}.json`);
  const mdPath = path.join(dir, `${stem}.md`);

  // 同名 JSON 也可能只是构建配置，不能阻断 CPH 识别。
  const json = readJsonFile(jsonPath);
  const localJson = { file: jsonPath, data: json };
  const primary = Array.isArray(json?.tests) ? localJson : findCphRecord(filePath, cacheDir) ||
    (json && (json.title || json.url || json.source_url || (json.name && json.group)) ? localJson : null);
  if (!primary) return null;

  const parsed = problemFromAdhocJson(primary.data, stem);
  const hasOverride = Array.isArray(override?.tests);
  const tests = cleanTests(hasOverride ? override.tests : parsed.tests);

  let statementMarkdown = null;
  try {
    statementMarkdown = fs.readFileSync(mdPath, 'utf8');
  } catch {
    /* 没有同名 md */
  }

  const problem = {
    id: 0,
    title: parsed.title,
    difficulty: parsed.difficulty,
    tags: parsed.tags,
    description: '',
    input_format: '',
    output_format: '',
    constraints: '',
    time_limit: parsed.time_limit,
    memory_limit: parsed.memory_limit,
    source_url: parsed.source_url,
    tests,
  };

  return {
    kind: 'standalone',
    problem,
    tests,
    testsPath: testsOverridePath,
    statementMarkdown,
    dataPath: primary.file,
    cphSource: primary !== localJson ? (hasOverride ? 'override' : 'linked') : '',
  };
}

function saveStandaloneTests(filePath, tests, root) {
  const overridePath = standaloneTestsPath(filePath, root);
  const list = cleanTests(tests);
  writeJson(overridePath, root ? { filePath: path.resolve(filePath), tests: list } : { tests: list });
  return { testsPath: overridePath, tests: list };
}

module.exports = {
  SOURCE_FILE_BY_LANGUAGE,
  DEFAULT_TEMPLATES,
  md5,
  cphCachePathFor,
  cphPayloadFor,
  refreshCphCache,
  scaffoldWorkdir,
  readWorkdir,
  saveWorkdirTests,
  updateWorkdir,
  readStandalone,
  readPlainFile,
  saveStandaloneTests,
  standaloneTestsPath,
  testsRevision,
};
