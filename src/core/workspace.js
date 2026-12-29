'use strict';

// 工作目录与独立文件（CPH / cph-add-tool 兼容）的读写。纯 Node，不依赖 vscode，可单测。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { problemToMarkdown } = require('./statement');
const { cphCachePayload, problemFromAdhocJson } = require('./companion');
const { cleanTests, isPositiveId } = require('./store');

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
  } catch {
    /* 文件不存在 */
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return true;
}

function writeJson(file, value) {
  writeFileIfChanged(file, JSON.stringify(value, null, 2) + '\n');
}

function cphCachePathFor(sourcePath) {
  const dir = path.resolve(path.dirname(sourcePath));
  return path.join(dir, '.cph', `.${path.basename(sourcePath)}_${md5(path.resolve(sourcePath))}.prob`);
}

function cphPayloadFor(problem, sourcePath) {
  const { cphCacheFile, ...payload } = cphCachePayload(problem, path.resolve(sourcePath), md5);
  return payload;
}

// 样例自测/CPH 兼容：把当前题目的样例写成 .cph 缓存（CPH 与 cph-add-tool 的 cp.ps1 都能读）。
function refreshCphCache(workDir, problem, sourcePath) {
  if (!sourcePath || !Array.isArray(problem.tests) || !problem.tests.length) return false;
  try {
    const target = cphCachePathFor(sourcePath);
    writeJson(target, cphPayloadFor(problem, sourcePath));
    return true;
  } catch {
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
    fs.writeFileSync(sourcePath, template, 'utf8');
    createdSource = true;
  }

  writeFileIfChanged(problemPath, JSON.stringify(problem, null, 2) + '\n');
  writeFileIfChanged(statementPath, problemToMarkdown(problem));

  let createdTests = false;
  const tests = cleanTests(problem.tests);
  if (!fs.existsSync(testsPath)) {
    writeJson(testsPath, { tests });
    createdTests = true;
  }

  if (tests.length) refreshCphCache(workDir, { ...problem, tests }, sourcePath);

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
    return JSON.parse(fs.readFileSync(file, 'utf8'));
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
  const previous = readJsonFile(path.join(workDir, 'problem.json'));
  writeJson(path.join(workDir, 'problem.json'), problem);
  writeFileIfChanged(path.join(workDir, 'statement.md'), problemToMarkdown(problem));

  let effectiveTests = null;
  if (options.syncTests) {
    effectiveTests = cleanTests(problem.tests);
    writeJson(path.join(workDir, 'tests.json'), { tests: effectiveTests });
  } else {
    const record = readJsonFile(path.join(workDir, 'tests.json'));
    effectiveTests = record && Array.isArray(record.tests) ? cleanTests(record.tests) : cleanTests(problem.tests);
    // 用户没有改过 tests.json（与旧快照一致）时，跟随新题面同步样例。
    if (previous && Array.isArray(previous.tests) && JSON.stringify(cleanTests(previous.tests)) === JSON.stringify(effectiveTests)) {
      effectiveTests = cleanTests(problem.tests);
      writeJson(path.join(workDir, 'tests.json'), { tests: effectiveTests });
    }
  }

  // 刷新 .cph 缓存（找到目录里的源文件）
  for (const file of Object.values(SOURCE_FILE_BY_LANGUAGE)) {
    const sourcePath = path.join(workDir, file);
    if (fs.existsSync(sourcePath)) {
      refreshCphCache(workDir, { ...problem, tests: effectiveTests }, sourcePath);
    }
  }
  return true;
}

/**
 * 独立文件（无题面、无 json 的普通源文件）：读取同名 .att-tests.json 与同名 .md（如果存在）。
 * 用于「直接编辑文件不引用题面」模式，测试结果保存在同目录 `<文件名>.att-tests.json`。
 */
function readPlainFile(filePath) {
  const dir = path.dirname(filePath);
  const stem = path.basename(filePath).replace(/\.[^.]+$/, '');
  const testsPath = path.join(dir, `${stem}.att-tests.json`);
  const record = readJsonFile(testsPath);
  const tests = record && Array.isArray(record.tests) ? cleanTests(record.tests) : [];
  let statementMarkdown = null;
  try {
    statementMarkdown = fs.readFileSync(path.join(dir, `${stem}.md`), 'utf8');
  } catch {
    /* 没有同名 md */
  }
  return { tests, testsPath, statementMarkdown };
}

/**
 * 独立文件（不在 .att/work 下）：读取同名 .json / .att-tests.json / .cph 缓存 / 同名 .md 题面。
 * 兼容 CPH 的 `.cph/.<文件名>_<md5>.prob` 与 cph-add-tool 的 `<题号>.json` 布局。
 *
 * @param {string} filePath 源文件绝对路径
 * @returns {null | { kind: 'standalone', problem: object, tests: object[], testsPath: string, statementMarkdown: string|null, dataPath: string }}
 */
function readStandalone(filePath) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const stem = base.replace(/\.[^.]+$/, '');
  const testsOverridePath = path.join(dir, `${stem}.att-tests.json`);
  const jsonPath = path.join(dir, `${stem}.json`);
  const mdPath = path.join(dir, `${stem}.md`);

  const candidates = [];
  if (fs.existsSync(jsonPath)) candidates.push({ file: jsonPath, data: readJsonFile(jsonPath) });

  if (!candidates.length || !candidates[0].data) {
    const cphDir = path.join(dir, '.cph');
    const exact = cphCachePathFor(filePath);
    if (fs.existsSync(exact)) {
      const data = readJsonFile(exact);
      if (data) candidates.push({ file: exact, data });
    } else if (fs.existsSync(cphDir)) {
      const prefix = `.${base}_`;
      const files = fs
        .readdirSync(cphDir)
        .filter((name) => name.startsWith(prefix) && name.endsWith('.prob'))
        .map((name) => {
          const full = path.join(cphDir, name);
          let mtime = 0;
          try {
            mtime = fs.statSync(full).mtimeMs;
          } catch {
            /* ignore */
          }
          return { full, mtime };
        })
        .sort((a, b) => b.mtime - a.mtime);
      for (const item of files) {
        const data = readJsonFile(item.full);
        if (data) {
          candidates.push({ file: item.full, data });
          break;
        }
      }
    }
  }

  const primary = candidates.find((item) => item.data && (Array.isArray(item.data.tests) || item.data.title || item.data.name || item.data.url));
  if (!primary) return null;

  const parsed = problemFromAdhocJson(primary.data, stem);
  const override = readJsonFile(testsOverridePath);
  const tests = override && Array.isArray(override.tests) ? cleanTests(override.tests) : cleanTests(parsed.tests);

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
  };
}

function saveStandaloneTests(filePath, tests) {
  const dir = path.dirname(filePath);
  const stem = path.basename(filePath).replace(/\.[^.]+$/, '');
  const overridePath = path.join(dir, `${stem}.att-tests.json`);
  const list = cleanTests(tests);
  writeJson(overridePath, { tests: list });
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
};
