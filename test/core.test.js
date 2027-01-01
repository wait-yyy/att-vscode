'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const statement = require('../src/core/statement');
const companion = require('../src/core/companion');
const { Store, computeStreak, todayKey, sourceGroupOf } = require('../src/core/store');
const workspace = require('../src/core/workspace');
const diagnostics = require('../src/core/diagnostics');
const judge = require('../src/core/judge');
const ai = require('../src/core/ai');
const llmCore = require('../src/engine/services/llm');
const { extractTestCaseArray } = require('../src/engine/services/test-cases');

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `att-vscode-${prefix}-`));
}

function sampleProblem(overrides = {}) {
  return {
    id: 9001,
    title: 'A+B Problem',
    difficulty: 'easy',
    tags: ['基础', '数学'],
    description: '给定两个整数 a 和 b，求它们的和。',
    input_format: '第一行两个整数 a, b',
    output_format: '一个整数，表示 a+b',
    constraints: '-10^9 <= a, b <= 10^9',
    time_limit: 2000,
    memory_limit: 256,
    tests: [
      { input: '1 2\n', output: '3\n' },
      { input: '-5 10\n', output: '5\n' },
    ],
    ...overrides,
  };
}

test('statement: normalizeOutput 忽略行尾空白与首尾空行', () => {
  assert.equal(statement.normalizeOutput('3   \r\n\r\n'), '3');
  assert.equal(statement.normalizeOutput('\n1 2  \n3\t\n\n'), '1 2\n3');
  assert.equal(statement.normalizeOutput(''), '');
  assert.equal(statement.normalizeOutput(null), '');
});

test('statement: problemToMarkdown 渲染完整题面并处理代码围栏', () => {
  const md = statement.problemToMarkdown(sampleProblem({ description: '输出 ```code``` 原样' }), { maxSamples: 1 });
  assert.match(md, /^# A\+B Problem/);
  assert.match(md, /难度：简单 · 时间限制：2000 ms · 内存限制：256 MB/);
  assert.match(md, /## 题目描述/);
  assert.match(md, /## 样例/);
  assert.match(md, /### 样例 #1/);
  assert.doesNotMatch(md, /### 样例 #2/);
  assert.equal(statement.difficultyLabel('hard'), '困难');
  assert.equal(statement.difficultyLabel(''), '未分级');

  // 面板预览模式：头部已展示难度 / 时限 / 内存 / 原题链接，题面里不重复
  const preview = statement.problemToMarkdown(
    sampleProblem({ id: 2072, source_url: 'https://codeforces.com/contest/2072/problem/A', description: '正文' }),
    { preview: true },
  );
  assert.doesNotMatch(preview, /难度：简单/);
  assert.doesNotMatch(preview, /原题链接/);
  assert.doesNotMatch(preview, /`基础` `数学`/);
  assert.match(preview, /## 题目描述/);
  assert.match(preview, /## 样例/);
  // 完整版（写盘 / 导出 / AI 提示词）仍保留标签与元信息
  const full = statement.problemToMarkdown(sampleProblem({ source_url: 'https://codeforces.com/contest/2072/problem/A' }));
  assert.match(full, /难度：简单/);
  assert.match(full, /`基础` `数学`/);
});

test('companion: hashId 稳定、为正整数', () => {
  const a = companion.hashId('https://codeforces.com/contest/2278/problem/A');
  const b = companion.hashId('https://codeforces.com/contest/2278/problem/A');
  assert.equal(a, b);
  assert.ok(Number.isSafeInteger(a) && a >= 100000);
  assert.notEqual(a, companion.hashId('https://codeforces.com/contest/2278/problem/B'));
});

test('companion: companionToProblem 解析 Companion 载荷', () => {
  const payload = {
    name: 'Yet Another Problem',
    group: 'Codeforces Round 1000 (Div. 2)',
    url: 'https://codeforces.com/contest/2072/problem/A',
    interactive: false,
    memoryLimit: 256,
    timeLimit: 2000,
    tests: [{ input: '1 2', output: '3' }, { input: '3 4', output: '7' }],
  };
  const problem = companion.companionToProblem(payload);
  assert.equal(problem.title, 'Yet Another Problem');
  assert.equal(problem.time_limit, 2000);
  assert.equal(problem.memory_limit, 256);
  assert.equal(problem.tests.length, 2);
  assert.deepEqual(problem.tags, ['Companion', 'Codeforces', 'Codeforces Round 1000 (Div. 2)']);
  assert.equal(problem.source, 'companion');
  assert.equal(problem.id, companion.hashId(payload.url));
  assert.match(problem.description, /Competitive Companion/);

  // 已有真实题面时，重新接收只刷新样例与限制，不覆盖题面
  const existing = { ...problem, id: 500, title: '旧标题', description: '真正的题面内容' };
  const merged = companion.companionToProblem(payload, existing);
  assert.equal(merged.id, 500);
  assert.equal(merged.description, '真正的题面内容');
  assert.equal(merged.tests.length, 2);
});

test('companion: cphCachePayload 生成 CPH 兼容字段', () => {
  const problem = sampleProblem({ id: 2072, title: '2072A. Test', source_url: 'https://codeforces.com/contest/2072/problem/A' });
  const cppPath = path.resolve('/tmp/codeforces/2072/A.cpp');
  const payload = companion.cphCachePayload(problem, cppPath, (p) => crypto.createHash('md5').update(p).digest('hex'));
  assert.equal(payload.name, '2072A. Test');
  assert.equal(payload.url, 'https://codeforces.com/contest/2072/problem/A');
  assert.equal(payload.timeLimit, 2000);
  assert.equal(payload.memoryLimit, 256);
  assert.equal(payload.tests.length, 2);
  assert.equal(payload.testType, 'single');
  assert.equal(companion.cphCacheFileName(cppPath, 'abc'), '.A.cpp_abc.prob');
});

test('companion: problemFromAdhocJson 兼容 pull-contest 与 CPH 两种字段', () => {
  const fromPull = companion.problemFromAdhocJson(
    { title: '2278A', url: 'https://codeforces.com/contest/2278/problem/A', timeLimitMs: 3000, memoryLimitMb: 512, tests: [{ input: '1', output: '2' }] },
    'stem',
  );
  assert.equal(fromPull.time_limit, 3000);
  assert.equal(fromPull.memory_limit, 512);
  assert.equal(fromPull.tests.length, 1);
  const fromCph = companion.problemFromAdhocJson({ name: 'A', timeLimit: 1000, memoryLimit: 1024, tests: [] }, 'A');
  assert.equal(fromCph.title, 'A');
  assert.equal(fromCph.time_limit, 1000);
  assert.equal(fromCph.memory_limit, 1024);
});

test('store: 我的题目 upsert / 合并 / 删除 / 来源分组', () => {
  const root = tmpDir('store');
  const store = new Store({ root });
  assert.equal(store.problems().length, 0);
  assert.equal(store.nextProblemId(), 1);

  const { problem, created } = store.upsertProblem({ id: 2072, title: '爬来的题', source_url: 'https://codeforces.com/contest/2072/problem/A', tests: [{ input: '1', output: '2' }] });
  assert.equal(created, true);
  assert.equal(problem.id, 2072);
  assert.equal(sourceGroupOf(problem), 'Codeforces');

  const updated = store.upsertProblem({ id: 2072, title: '爬来的题（已翻译）', tests: [] });
  assert.equal(updated.created, false);
  assert.equal(updated.problem.title, '爬来的题（已翻译）');
  assert.equal(store.problems().length, 1);

  // 无 id 时自动分配
  const auto = store.upsertProblem({ title: '手动导入题', source: 'import', tests: [] });
  assert.equal(auto.created, true);
  assert.equal(auto.problem.id, 2073);
  assert.equal(sourceGroupOf(auto.problem), '导入');

  // 同 source_url 合并
  const first = store.upsertProblem({ id: 777777, title: 'X', source_url: 'https://www.luogu.com.cn/problem/P1000', tests: [] });
  const second = store.upsertProblem({ id: 888888, title: 'X 新', source_url: 'https://www.luogu.com.cn/problem/P1000', tests: [] });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.problem.id, 777777);
  assert.equal(second.problem.title, 'X 新');
  assert.equal(sourceGroupOf(second.problem), '洛谷');

  assert.equal(store.findBySourceUrl('https://www.luogu.com.cn/problem/P1000').id, 777777);
  assert.equal(store.removeProblem(777777), true);
  assert.equal(store.findBySourceUrl('https://www.luogu.com.cn/problem/P1000'), null);

  // 重新打开后仍能读到
  store.invalidate();
  assert.ok(store.problems().some((p) => p.id === 2072));
});

test('store: 做题记录、连续天数', () => {
  const root = tmpDir('progress');
  const store = new Store({ root });
  store.upsertProblem(sampleProblem({ id: 9001 }));

  const now = new Date();
  let result = store.recordRun({ problemId: 9001, title: 'A+B Problem', verdict: 'WA', passed: 1, total: 2, timeMs: 30, language: 'cpp' });
  assert.equal(result.firstSolve, false);
  assert.equal(store.isSolved(9001), false);

  result = store.recordRun({ problemId: 9001, title: 'A+B Problem', verdict: 'AC', passed: 2, total: 2, timeMs: 20, language: 'cpp' });
  assert.equal(result.firstSolve, true);
  assert.equal(store.isSolved(9001), true);

  // 再次全部通过不重复计 solved
  result = store.recordRun({ problemId: 9001, title: 'A+B Problem', verdict: 'AC', passed: 2, total: 2, timeMs: 20, language: 'cpp' });
  assert.equal(result.firstSolve, false);

  const summary = store.getProgressSummary(now);
  assert.equal(summary.solved, 1);
  assert.equal(summary.total, 1);
  assert.equal(summary.todayRuns, 3);
  assert.equal(summary.todaySolved, 1);
  assert.equal(summary.streakDays, 1);

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  assert.equal(computeStreak({ [todayKey(yesterday)]: { runs: 1 } }, now), 1);
  assert.equal(computeStreak({ [todayKey(yesterday)]: { runs: 1 }, [todayKey(now)]: { runs: 2 } }, now), 2);
});

test('workspace: 工作目录脚手架、CPH 缓存与更新同步', () => {
  const root = tmpDir('work');
  const store = new Store({ root });
  const problem = sampleProblem({ id: 9001 });
  const workDir = store.workDirFor(problem);
  assert.equal(path.basename(workDir), '9001_ab-problem');

  const scaffold = workspace.scaffoldWorkdir(workDir, problem, { language: 'cpp' });
  assert.equal(scaffold.sourcePath, path.join(workDir, 'main.cpp'));
  assert.ok(fs.existsSync(scaffold.sourcePath));
  assert.ok(fs.existsSync(scaffold.problemPath));
  assert.ok(fs.existsSync(scaffold.testsPath));
  assert.ok(fs.existsSync(scaffold.statementPath));
  assert.match(fs.readFileSync(scaffold.statementPath, 'utf8'), /# A\+B Problem/);

  // CPH 缓存：.cph/.main.cpp_<md5>.prob
  const cachePath = workspace.cphCachePathFor(scaffold.sourcePath);
  assert.ok(fs.existsSync(cachePath));
  const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  assert.equal(cache.tests.length, 2);
  assert.equal(cache.testType, 'single');
  assert.equal(cache.name, 'A+B Problem');

  // 修改 tests.json 后读回覆盖
  workspace.saveWorkdirTests(workDir, [{ input: '5 5', output: '10' }]);
  const read = workspace.readWorkdir(workDir);
  assert.equal(read.tests.length, 1);
  assert.equal(read.problem.tests[0].input, '5 5');

  // 用户改过测试后，题目元数据更新不会覆盖自定义测试
  workspace.updateWorkdir(workDir, { ...problem, title: 'A+B (改)' });
  const afterUpdate = workspace.readWorkdir(workDir);
  assert.equal(afterUpdate.problem.title, 'A+B (改)');
  assert.equal(afterUpdate.tests[0].input, '5 5');
  assert.match(fs.readFileSync(scaffold.statementPath, 'utf8'), /A\+B \(改\)/);

  // 用户没改过测试时跟随题目样例同步
  const dir2 = path.join(root, 'work', 'sync');
  workspace.scaffoldWorkdir(dir2, sampleProblem({ id: 9002, tests: [{ input: '1', output: '1' }] }));
  workspace.updateWorkdir(dir2, sampleProblem({ id: 9002, tests: [{ input: '2', output: '2' }, { input: '3', output: '3' }] }));
  assert.equal(workspace.readWorkdir(dir2).tests.length, 2);

  assert.equal(store.findWorkDir(9001), workDir);
});

test('workspace: 独立文件兼容 CPH .cph 缓存与 cph-add-tool 的 <题号>.json/.md', () => {
  const dir = tmpDir('standalone');
  const cpp = path.join(dir, 'A.cpp');
  fs.writeFileSync(cpp, 'int main(){}', 'utf8');

  // CPH 布局：.cph/.A.cpp_<md5>.prob
  const cachePath = workspace.cphCachePathFor(cpp);
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(
    cachePath,
    JSON.stringify({ name: 'Standalone A', group: 'Contest', url: 'https://codeforces.com/contest/1/problem/A', timeLimit: 1500, memoryLimit: 512, tests: [{ input: '1', output: '2' }] }),
    'utf8',
  );
  let ctx = workspace.readStandalone(cpp);
  assert.ok(ctx);
  assert.equal(ctx.problem.title, 'Standalone A');
  assert.equal(ctx.problem.time_limit, 1500);
  assert.equal(ctx.problem.memory_limit, 512);
  assert.equal(ctx.tests.length, 1);
  assert.equal(ctx.statementMarkdown, null);

  // 编辑测试写 .att-tests.json 覆盖
  workspace.saveStandaloneTests(cpp, [{ input: '9', output: '9' }]);
  ctx = workspace.readStandalone(cpp);
  assert.equal(ctx.tests.length, 1);
  assert.equal(ctx.tests[0].input, '9');

  // cph-add-tool 布局：<题号>.json + <题号>.md
  const cpp2 = path.join(dir, 'B.cpp');
  fs.writeFileSync(cpp2, 'int main(){}', 'utf8');
  fs.writeFileSync(path.join(dir, 'B.json'), JSON.stringify({ title: 'B 题', timeLimitMs: 2000, memoryLimitMb: 256, tests: [{ input: 'a', output: 'b' }] }), 'utf8');
  fs.writeFileSync(path.join(dir, 'B.md'), '# B 题\n\n中英对照题面', 'utf8');
  const ctx2 = workspace.readStandalone(cpp2);
  assert.equal(ctx2.problem.title, 'B 题');
  assert.equal(ctx2.statementMarkdown, '# B 题\n\n中英对照题面');
  assert.equal(ctx2.tests.length, 1);

  // 无任何元数据时返回 null
  const plain = path.join(dir, 'plain.cpp');
  fs.writeFileSync(plain, 'int main(){}', 'utf8');
  assert.equal(workspace.readStandalone(plain), null);
});

test('diagnostics: 解析 GCC / Python / javac 编译错误', () => {
  const gcc = diagnostics.parseCompileDiagnostics(
    [
      "solution.cpp: In function 'int main()':",
      "solution.cpp:3:5: error: 'x' was not declared in this scope",
      '    3 |     x = 1;',
      '      |     ^',
      "solution.cpp:5:1: error: expected ';' before '}' token",
    ].join('\n'),
    { language: 'cpp' },
  );
  assert.equal(gcc.length, 2);
  assert.deepEqual(
    gcc.map((d) => [d.line, d.column]),
    [
      [3, 5],
      [5, 1],
    ],
  );
  assert.match(gcc[0].message, /was not declared/);

  const py = diagnostics.parseCompileDiagnostics('  File "solution.py", line 4\n    print(\n          ^\nSyntaxError: unexpected EOF while parsing\n', { language: 'python' });
  assert.equal(py.length, 1);
  assert.equal(py[0].line, 4);
  assert.match(py[0].message, /SyntaxError/);

  const java = diagnostics.parseCompileDiagnostics("Main.java:7: error: ';' expected\n", { language: 'java' });
  assert.equal(java.length, 1);
  assert.equal(java[0].line, 7);
  assert.equal(diagnostics.parseCompileDiagnostics('hello', { language: 'cpp' }).length, 0);
});

test('ai: 提示词包含题面、代码与级别约束', () => {
  const problem = sampleProblem();
  const hint = ai.hintMessages(problem, 'int main() { return 0; }', 3);
  assert.equal(hint.length, 2);
  assert.match(hint[0].content, /绝不直接给出完整可提交代码/);
  assert.match(hint[1].content, /第 3 级「伪代码」/);
  assert.match(hint[1].content, /A\+B Problem/);
  assert.match(hint[1].content, /int main\(\) \{ return 0; \}/);

  const debug = ai.debugMessages(problem, 'code', 'WA on sample 2');
  assert.match(debug[1].content, /WA on sample 2/);
  const ask = ai.askMessages(problem, 'code', '为什么超时？');
  assert.match(ask[1].content, /为什么超时？/);
  assert.match(ai.editorialMessages(problem)[1].content, /参考代码/);

  const gen = ai.generateTestsMessages(problem);
  assert.match(gen[0].content, /A\+B Problem/);
  const parsed = extractTestCaseArray('```json\n[{"input":"1 1","output":"2"},{"input":"2 2","output":"4"}]\n```');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].output, '2');
});

test('ai: 默认不限制输出长度（请求体不写 max_tokens）', async () => {
  let seenMaxTokens = 'unset';
  const stub = {
    llmChat: async (config, messages, maxTokens) => {
      seenMaxTokens = maxTokens;
      return { text: '完整题解', stopReason: 'stop' };
    },
  };
  const text = await ai.chat(stub, { provider: 'openai', apiKey: 'test' }, [{ role: 'user', content: '写题解' }]);
  assert.equal(text, '完整题解');
  assert.equal(seenMaxTokens, undefined);

  const messages = [{ role: 'user', content: 'x' }];
  const cfg = { model: 'deepseek-flash', temperature: 0.7 };
  assert.equal('max_tokens' in llmCore.buildChatBody(cfg, 'chat/completions', messages), false);
  assert.equal('max_output_tokens' in llmCore.buildChatBody(cfg, 'responses', messages), false);
  assert.equal(llmCore.buildChatBody(cfg, 'chat/completions', messages, 8192).max_tokens, 8192);
  assert.equal(llmCore.buildChatBody(cfg, 'responses', messages, 8192).max_output_tokens, 8192);
  assert.ok(llmCore.buildChatBody({ ...cfg, anthropic: true }, 'messages', messages).max_tokens > 0);
});

test('judge: 语言识别与编译选项', () => {
  assert.equal(judge.detectLanguage('a.cpp'), 'cpp');
  assert.equal(judge.detectLanguage('a.PY'), 'python');
  assert.equal(judge.detectLanguage('Main.java'), 'java');
  assert.equal(judge.detectLanguage('a.txt'), null);
  const opts = judge.buildCompileOptions('cpp', { cppStandard: 'gnu++23', stackSizeMb: 256, extraArgs: ['-DDEBUG'] }, 'win32');
  assert.equal(opts.cppStandard, 'gnu++23');
  assert.deepEqual(opts.extraArgs, ['-Wl,--stack=268435456', '-DDEBUG']);
  const linuxOpts = judge.buildCompileOptions('cpp', { cppStandard: 'gnu++23', stackSizeMb: 256, extraArgs: ['-DDEBUG'] }, 'linux');
  assert.equal(linuxOpts.cppStandard, 'gnu++23');
  assert.deepEqual(linuxOpts.extraArgs, ['-DDEBUG']);
  assert.equal(judge.buildCompileOptions('c', { cStandard: 'c11', stackSizeMb: 256 }, 'darwin').extraArgs, undefined);
  assert.deepEqual(judge.buildCompileOptions('python', { cppStandard: 'gnu++23' }), {});
  assert.equal(judge.verdictOf([{ pass: true }]), 'AC');
  assert.equal(judge.verdictOf([{ pass: false, timeOut: true, exitCode: 0 }]), 'TLE');
  assert.equal(judge.verdictOf([{ pass: false, timeOut: false, exitCode: 1 }]), 'RE');
  assert.equal(judge.verdictOf([{ pass: false, timeOut: false, exitCode: 0 }]), 'WA');
  assert.equal(judge.verdictOf([]), 'SKIPPED');
});

function hasCommand(command) {
  try {
    return spawnSync(command, ['--version'], { stdio: 'ignore' }).status === 0;
  } catch {
    return false;
  }
}

test('judge: 真实编译运行 C++（AC / WA / CE / TLE）', { skip: !hasCommand('g++') && '未安装 g++', timeout: 180000 }, async () => {
  const options = judge.buildCompileOptions('cpp', { cppStandard: 'gnu++23', stackSizeMb: 256 });
  const tests = [
    { input: '1 2\n', output: '3\n' },
    { input: '-5 10\n', output: '5\n' },
  ];

  const acCode = '#include <bits/stdc++.h>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}\n';
  const ac = await judge.runTests({ language: 'cpp', sourceCode: acCode, tests, timeLimitMs: 3000, memoryLimitMB: 256, compileOptions: options });
  assert.equal(ac.verdict, 'AC');
  assert.equal(ac.passed, 2);
  assert.equal(ac.cases.length, 2);
  assert.ok(ac.cases.every((c) => c.pass && c.timeMs >= 0));

  const waCode = '#include <bits/stdc++.h>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a-b<<"\\n";}\n';
  const wa = await judge.runTests({ language: 'cpp', sourceCode: waCode, tests, timeLimitMs: 3000, memoryLimitMB: 256, compileOptions: options });
  assert.equal(wa.verdict, 'WA');
  assert.equal(wa.passed, 0);
  assert.equal(wa.cases[1].expected, '5');
  assert.equal(wa.cases[1].actual, '-15');

  const ceCode = 'int main() { this is not c++ }\n';
  const ce = await judge.runTests({ language: 'cpp', sourceCode: ceCode, tests, timeLimitMs: 3000, memoryLimitMB: 256, compileOptions: options });
  assert.equal(ce.verdict, 'CE');
  assert.ok(ce.compileError.length > 0);
  const parsed = diagnostics.parseCompileDiagnostics(ce.compileError, { language: 'cpp' });
  assert.ok(parsed.length >= 1);
  assert.equal(parsed[0].line, 1);

  const tleCode = '#include <bits/stdc++.h>\nint main(){volatile long long x=0;while(true){x++;}}\n';
  const tle = await judge.runTests({ language: 'cpp', sourceCode: tleCode, tests: [tests[0]], timeLimitMs: 300, memoryLimitMB: 256, compileOptions: options });
  assert.equal(tle.verdict, 'TLE');
  assert.equal(tle.cases[0].timeOut, true);

  const compiled = await judge.compileOnly({ language: 'cpp', sourceCode: acCode, compileOptions: options });
  assert.equal(compiled.compiled, true);
});

const PYTHON_BIN = process.platform === 'win32' ? 'python' : 'python3';
test('judge: Python 运行与语法错误', { skip: !hasCommand(PYTHON_BIN) && `未安装 ${PYTHON_BIN}`, timeout: 60000 }, async () => {
  const ok = await judge.runTests({ language: 'python', sourceCode: 'a, b = map(int, input().split())\nprint(a + b)\n', tests: [{ input: '1 2', output: '3' }], timeLimitMs: 3000 });
  assert.equal(ok.verdict, 'AC');

  const bad = await judge.runTests({ language: 'python', sourceCode: 'def f(:\n  pass\n', tests: [{ input: '', output: '' }], timeLimitMs: 3000 });
  assert.equal(bad.verdict, 'CE');
  const parsed = diagnostics.parseCompileDiagnostics(bad.compileError, { language: 'python' });
  assert.ok(parsed.length >= 1);
});

test('judge: 非法 UTF-8 stdout 不得匹配合法替换字符，合法 UTF-8 仍可通过', { skip: !hasCommand(PYTHON_BIN) && `未安装 ${PYTHON_BIN}`, timeout: 60000 }, async () => {
  const expected = '\uFFFD';
  const invalid = await judge.runTests({
    language: 'python',
    sourceCode: 'import sys\nsys.stdout.buffer.write(bytes([255]))\n',
    tests: [{ input: '', output: expected }],
    timeLimitMs: 3000,
  });
  assert.equal(invalid.verdict, 'WA');
  assert.equal(invalid.passed, 0);
  assert.equal(invalid.cases[0].pass, false);
  assert.equal(invalid.cases[0].actual, expected);
  assert.equal(invalid.cases[0].comparison, null);

  const valid = await judge.runTests({
    language: 'python',
    sourceCode: 'import sys\nsys.stdout.buffer.write(bytes([239, 191, 189]))\n',
    tests: [{ input: '', output: expected }],
    timeLimitMs: 3000,
  });
  assert.equal(valid.verdict, 'AC');
  assert.equal(valid.passed, 1);
});
