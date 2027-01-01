'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const workspaceCore = require('./workspace');
const judge = require('./judge');
const { samePath, includesPath } = require('./library');

// 文件可能换题。页面回执和未保存草稿按来源隔离，改名或编辑样例不改变身份。
function targetKey(prefix, file, { problem, dataPath, sourceKey }) {
  const identity = JSON.stringify([problem.id, problem.source_url || '', problem.source_url ? dataPath : sourceKey || dataPath]);
  return prefix + ':' + file + '#' + createHash('sha256').update(identity).digest('hex').slice(0, 24);
}

// 题库、外部样例、独立文件按原顺序识别。工作目录无需读取独立文件设置。
function resolveFile(filename, root, cphSettings, standaloneSettings) {
  const filePath = path.resolve(filename);
  const language = judge.detectLanguage(filePath);
  if (!language) return null;

  const workRoot = path.join(root, 'work');
  const rel = path.relative(workRoot, filePath);
  if (rel && includesPath(workRoot, filePath)) {
    // 工作目录可能是 .att/work/<id>_<slug>/ 或 .att/work/<题单文件夹>/<id>_<slug>/：向上找到含 problem.json 的目录
    let workDir = null;
    let dir = path.dirname(filePath);
    const rootResolved = path.resolve(workRoot);
    for (;;) {
      if (fs.existsSync(path.join(dir, 'problem.json'))) {
        workDir = dir;
        break;
      }
      const current = path.resolve(dir);
      if (samePath(current, rootResolved) || !includesPath(rootResolved, current)) break;
      dir = path.dirname(dir);
    }
    if (!workDir) return null;
    const data = workspaceCore.readWorkdir(workDir);
    if (!data) return null;
    return {
      kind: 'work',
      key: targetKey('work', filePath, data),
      workDir,
      problem: data.problem,
      tests: data.tests,
      statementMarkdown: null,
      testsPath: path.join(workDir, 'tests.json'),
      filePath,
      language,
    };
  }

  // .att/templates 下的模板文件只是普通编辑文件，不进入独立文件模式。
  if (['templates', 'migrations', 'conflicts'].some((dir) => includesPath(path.join(root, dir), filePath))) return null;

  const standalone = workspaceCore.readStandalone(filePath, { ...cphSettings(), root: root });
  if (standalone) {
    return {
      kind: 'standalone',
      key: targetKey('file', filePath, standalone),
      workDir: path.dirname(filePath),
      problem: standalone.problem,
      tests: standalone.tests,
      statementMarkdown: standalone.statementMarkdown,
      testsPath: standalone.testsPath,
      dataPath: standalone.dataPath,
      sourceKey: standalone.sourceKey,
      cphSource: standalone.cphSource,
      filePath,
      language,
    };
  }

  // 独立文件模式：任意源文件（无题面、无题目 json）也可以直接运行与在侧边栏管理测试。
  if (standaloneSettings().enabled) {
    const plain = workspaceCore.readPlainFile(filePath, { root: root });
    return {
      kind: 'plain',
      key: `file:${filePath}`,
      workDir: path.dirname(filePath),
      problem: {
        id: 0,
        title: path.basename(filePath),
        difficulty: '',
        tags: [],
        description: '',
        input_format: '',
        output_format: '',
        constraints: '',
        time_limit: 0,
        memory_limit: 0,
        tests: plain.tests,
      },
      tests: plain.tests,
      statementMarkdown: plain.statementMarkdown,
      testsPath: plain.testsPath,
      filePath,
      language,
    };
  }
  return null;
}

module.exports = { resolveFile };
