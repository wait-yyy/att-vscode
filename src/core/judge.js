'use strict';

// 判题封装：编译一次、批量运行、输出对比与判定。基于 att-web 的 evaluator（跨平台）。
// 不依赖 vscode，可单测。

const path = require('node:path');
const evaluator = require('../engine/services/evaluator');
const { truncate } = require('./statement');
const { judgeOutput } = require('./output-comparison');

const LANGUAGE_BY_EXT = {
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.c++': 'cpp',
  '.c': 'c',
  '.py': 'python',
  '.java': 'java',
};

const LANGUAGE_LABELS = {
  cpp: 'C++',
  c: 'C',
  python: 'Python',
  java: 'Java',
};

const DEFAULT_CPP_STANDARD = 'gnu++23';
const DEFAULT_C_STANDARD = 'c11';
const DEFAULT_TIME_LIMIT_MS = 2000;
const DEFAULT_MEMORY_LIMIT_MB = 256;

function detectLanguage(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return LANGUAGE_BY_EXT[ext] || null;
}

function languageLabel(language) {
  return LANGUAGE_LABELS[language] || String(language || '未知');
}

function isSupportedLanguage(language) {
  return Object.prototype.hasOwnProperty.call(LANGUAGE_LABELS, language);
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

/**
 * 把扩展设置翻译成 evaluator 的编译选项。
 * @param {string} language
 * @param {{ cppStandard?: string, cStandard?: string, stackSizeMb?: number, extraArgs?: string[] }} settings
 * @param {string} [platform] 目标平台，默认 process.platform（仅 Windows 支持 -Wl,--stack）
 */
function buildCompileOptions(language, settings = {}, platform = process.platform) {
  const opts = {};
  const extraArgs = [];
  if (language === 'cpp') opts.cppStandard = String(settings.cppStandard || DEFAULT_CPP_STANDARD).trim() || DEFAULT_CPP_STANDARD;
  if (language === 'c') opts.cStandard = String(settings.cStandard || DEFAULT_C_STANDARD).trim() || DEFAULT_C_STANDARD;
  if (language === 'cpp' || language === 'c') {
    const stackMb = Number(settings.stackSizeMb);
    // -Wl,--stack 仅为 Windows 链接器（PE）选项，Linux / macOS 传入会导致 ld 报错
    if (platform === 'win32' && Number.isFinite(stackMb) && stackMb > 0) {
      extraArgs.push(`-Wl,--stack=${Math.round(stackMb * 1024 * 1024)}`);
    }
    for (const arg of Array.isArray(settings.extraArgs) ? settings.extraArgs : []) {
      const text = String(arg == null ? '' : arg).trim();
      if (text) extraArgs.push(text);
    }
  }
  if (extraArgs.length) opts.extraArgs = extraArgs;
  return opts;
}

function verdictOf(cases) {
  if (!cases.length) return 'SKIPPED';
  if (cases.every((item) => item.pass)) return 'AC';
  const firstFail = cases.find((item) => !item.pass);
  if (firstFail.timeOut) return 'TLE';
  if (firstFail.outputExceeded) return 'OLE';
  if (firstFail.exitCode !== 0) return 'RE';
  return 'WA';
}

// 临时运行不提供期望，也不生成判题成绩。调用方按 slotIndex 接收已完成的整项。
function runProgram(program, inputs, { problem, settings, signal, onResult } = {}) {
  return evaluator.handleRunBatch(program.language, program.sourceCode, inputs, {
    ...buildCompileOptions(program.language, settings),
    timeoutMs: clampNumber(problem?.time_limit, 200, 15000, DEFAULT_TIME_LIMIT_MS),
    memoryLimitMB: clampNumber(problem?.memory_limit, 64, 2048, DEFAULT_MEMORY_LIMIT_MB),
    signal, onResult,
  });
}

/**
 * 编译并跑一组件测试（CPH 的 Run All / Run Single）：编译一次，逐例对比输出并给出 AC/WA/TLE/RE/CE 判定。
 *
 * @param {object} input
 * @param {string} input.language cpp | c | python | java
 * @param {string} input.sourceCode
 * @param {{input: string, output: string}[]} input.tests
 * @param {'cph'|'strict'} [input.comparisonMode] 默认 cph
 * @param {number} [input.timeLimitMs]
 * @param {number} [input.memoryLimitMB]
 * @param {object} [input.compileOptions]
 * @returns {Promise<object>} RunResult
 */
async function runTests(input) {
  const language = input.language;
  const tests = (Array.isArray(input.tests) ? input.tests : []).map((test) => ({
    input: String((test && test.input) == null ? '' : test.input),
    output: String((test && test.output) == null ? '' : test.output),
  }));
  const timeLimitMs = clampNumber(input.timeLimitMs, 200, 15000, DEFAULT_TIME_LIMIT_MS);
  const memoryLimitMB = clampNumber(input.memoryLimitMB, 64, 2048, DEFAULT_MEMORY_LIMIT_MB);
  const base = {
    language,
    verdict: 'CE',
    total: tests.length,
    passed: 0,
    cases: [],
    timeMs: 0,
    timeLimitMs,
    memoryLimitMB,
    compileError: '',
    error: '',
  };

  if (!isSupportedLanguage(language)) {
    return { ...base, compileError: `不支持的语言：${language || '未知'}` };
  }
  if (typeof input.sourceCode !== 'string' || !input.sourceCode.trim()) {
    return { ...base, compileError: '当前文件为空' };
  }
  if (!tests.length) {
    return { ...base, verdict: 'SKIPPED', error: '没有可运行的测试用例' };
  }

  let batch;
  try {
    batch = await evaluator.handleRunBatch(language, input.sourceCode, tests.map((t) => t.input), {
      timeoutMs: timeLimitMs,
      memoryLimitMB,
      ...(input.compileOptions || {}),
    });
  } catch (error) {
    return { ...base, compileError: error && error.message ? error.message : String(error) };
  }
  if (batch.error) {
    return { ...base, compileError: batch.error, stage: batch.stage || 'compile' };
  }

  const cases = (batch.results || []).map((result, index) => {
    const exitCode = typeof result.code === 'number' ? result.code : -1;
    return {
      index,
      input: tests[index].input,
      ...judgeOutput(tests[index].output, result, input.comparisonMode),
      timeMs: Number(result.time) || 0,
      timeOut: !!result.timeOut,
      exitCode,
      signal: result.signal || null,
      stderr: truncate(result.stderr || '', 4000),
      truncated: !!result.truncated,
      outputExceeded: !!result.outputExceeded,
    };
  });
  const passed = cases.filter((item) => item.pass).length;
  return {
    ...base,
    verdict: batch.stopped || verdictOf(cases),
    error: batch.stopped === 'OLE' ? '整组输出超过 16 MiB，已停止并仅展示此前的结果。' :
      batch.stopped === 'TLE' ? '整组运行达到 60 秒上限，已停止。' : '',
    passed,
    cases,
    timeMs: cases.reduce((sum, item) => sum + item.timeMs, 0),
  };
}

/**
 * 只做编译检查（不运行）。
 * @param {{ language: string, sourceCode: string, compileOptions?: object }} input
 */
async function compileOnly(input) {
  if (!isSupportedLanguage(input.language)) {
    return { compiled: false, stage: 'compile', error: `不支持的语言：${input.language || '未知'}` };
  }
  if (typeof input.sourceCode !== 'string' || !input.sourceCode.trim()) {
    return { compiled: false, stage: 'compile', error: '当前文件为空' };
  }
  try {
    const result = await evaluator.withCompiledProgram(input.language, input.sourceCode, null, input.compileOptions || {});
    if (result.error) {
      return { compiled: false, stage: result.stage || 'compile', error: result.error };
    }
    return { compiled: true, stage: 'compile', error: '' };
  } catch (error) {
    return { compiled: false, stage: 'compile', error: error && error.message ? error.message : String(error) };
  }
}

module.exports = {
  LANGUAGE_BY_EXT,
  LANGUAGE_LABELS,
  DEFAULT_CPP_STANDARD,
  DEFAULT_C_STANDARD,
  DEFAULT_TIME_LIMIT_MS,
  DEFAULT_MEMORY_LIMIT_MB,
  detectLanguage,
  languageLabel,
  isSupportedLanguage,
  buildCompileOptions,
  verdictOf,
  withProgramTask: evaluator.withProgramTask,
  runCommand: evaluator.runCommand,
  ProgramError: evaluator.ProgramError,
  runProgram,
  runTests,
  compileOnly,
};
