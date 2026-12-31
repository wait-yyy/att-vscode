'use strict';

const path = require('node:path');
const fs = require('node:fs');
const workspaceCore = require('..//core/workspace');
const judge = require('..//core/judge');
const { samePath, includesPath } = require('..//core/library');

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
      key: `work:${filePath}`,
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
      key: `file:${filePath}`,
      workDir: path.dirname(filePath),
      problem: standalone.problem,
      tests: standalone.tests,
      statementMarkdown: standalone.statementMarkdown,
      testsPath: standalone.testsPath,
      dataPath: standalone.dataPath,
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
