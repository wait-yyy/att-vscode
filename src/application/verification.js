'use strict';

const path = require('node:path');
const { createHash } = require('node:crypto');
const judge = require('../core/judge');
const { samePath } = require('../core/library');
const { compareOutputs } = require('../core/output-comparison');
const { CandidateError, limits } = require('../core/test-candidates');
const { sourceIdentity } = require('../infrastructure/storage/files');

const digest = text => createHash('sha256').update(text).digest('hex');
// 只规范化用于识别副本的文本，展示、版本摘要和执行仍使用完整原文。
const comparable = text => text.replace(/^\uFEFF/, '').split(/\r\n?|\n/).map(line => line.trimEnd()).join('\n').trimEnd();

async function snapshot(file, readSource) {
  const language = judge.detectLanguage(file);
  if (!language) throw new CandidateError('仅支持本地 C、C++、Python 和 Java 源文件。');
  const identity = await sourceIdentity(file);
  const sourceCode = await readSource(file);
  if (!sourceCode.trim() || Buffer.byteLength(sourceCode) > 2 * 1024 * 1024) {
    throw new CandidateError('源码不能为空或超过 2 MiB。');
  }
  return { ...identity, file, language, sourceCode, name: path.basename(file), version: digest(sourceCode) };
}

function sameSourceFile(actual, reference) {
  const left = actual.real || actual.file;
  const right = reference.real || reference.file;
  return (left && right && samePath(left, right)) || (actual.inode && actual.inode === reference.inode);
}

function independent(actual, reference, generator) {
  if (generator && [actual, reference].some(program => program && (sameSourceFile(program, generator) ||
      comparable(program.sourceCode) === comparable(generator.sourceCode)))) {
    throw new CandidateError('生成器与解答程序冲突，请分别选用不同文件和源码。');
  }
  if (!reference) return;
  if (sameSourceFile(actual, reference)) {
    throw new CandidateError('参考解和待测源指向同一文件，请选择独立实现。');
  }
  if (comparable(actual.sourceCode) === comparable(reference.sourceCode)) {
    throw new CandidateError('参考解与待测源码相同，无法独立核验。');
  }
}

// 使用编辑器内的当前内容，真实路径和 inode 另行核对，防止别名、硬链接或未保存缓冲区绕过检查。
async function preparePrograms(readSource, file, other, generatorFile) {
  const actual = await snapshot(file, readSource);
  const reference = other ? await snapshot(other, readSource) : null;
  const programs = { actual, reference };
  if (generatorFile) programs.generator = await snapshot(generatorFile, readSource);
  independent(actual, reference, programs.generator);
  return programs;
}

async function checkPrograms(readSource, file, programs) {
  const latest = await preparePrograms(readSource, file, programs.reference?.file, programs.generator?.file);
  for (const role of ['actual', 'reference', 'generator']) {
    const before = programs[role];
    const after = latest[role];
    if (before && (before.version !== after.version || before.inode !== after.inode ||
        before.file !== after.file || before.real !== after.real)) {
      throw new CandidateError('源码版本或文件已变化，请重新预览后确认。');
    }
  }
}

function outcome(row) {
  if (row.timeOut) return { error: '运行超时', timeOut: true };
  if (row.outputExceeded || row.truncated) return { error: '输出超限或截断' };
  if (row.code !== 0 || row.signal) return { error: '异常退出（' + (row.signal || row.code) + '）' };
  if (row.invalidUtf8Base64) return { error: '输出不是有效的 UTF-8 文本' };
  if (typeof row.stdout !== 'string') return { error: '缺少运行结果' };
  return { output: row.stdout, timeMs: row.time };
}

function difference(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return null;
  const { equal, firstDifference } = compareOutputs(left, right);
  return { equal, firstDifference };
}

function summarize(result, program) {
  if (!program) return null;
  const { name, version } = program;
  if (!result) return { name, version, error: '已取消' };
  // 先比较完整输出，再限制传给预览的数据量。展示片段不能被采纳。
  if (result.output !== undefined && Buffer.byteLength(result.output) > limits.outputBytes) {
    return { name, version, preview: result.output.slice(0, 4096), timeMs: result.timeMs };
  }
  return { name, version, ...result };
}

function assessment(row, programs, reliable) {
  const { expected, actual, reference } = row;
  const ref = reference?.output;
  const candidateDiff = difference(expected, ref);
  const actualDiff = difference(programs.reference ? ref : expected, actual?.output);
  const status = !actual || (programs.reference && !reference) ? 'cancelled' :
    actual.error || reference?.error ? 'failed' :
    !reliable ? 'unverified' : candidateDiff?.equal ? 'verified' : 'conflict';
  return {
    status, reliable, candidateDiff, actualDiff,
    reference: summarize(reference, programs.reference),
    actual: summarize(actual, programs.actual),
  };
}

// 无 Store、无成绩、无持久化。调用方先展示并确认程序快照，只有明确认可的独立解才传入 trustedReference。
// 一个程序只编译一次。按原下标归并，取消后保留已完成的单侧结果，未执行项不冒充空输出。
async function verifyInputs({ programs, cases, trustedReference = false, problem, settings, signal, onProgress, run = judge.runProgram }) {
  independent(programs.actual, programs.reference);
  const reliable = !!programs.reference && !programs.reference.draft && trustedReference === true;
  const rows = cases.map(item => ({ expected: item.output }));
  const inputs = cases.map(item => item.input);
  const roles = programs.reference ? ['reference', 'actual'] : ['actual'];
  const total = rows.length * roles.length;
  let completed = 0;
  for (const role of roles) {
    if (signal?.aborted) break;
    onProgress?.({ completed, total, role });
    const onResult = result => {
      const row = rows[result.slotIndex];
      if (!row || row[role] || signal?.aborted) return;
      row[role] = outcome(result);
      onProgress?.({ completed: ++completed, total, role });
    };
    let error, timeOut = false;
    try {
      const batch = await run(programs[role], inputs, { problem, settings, signal, onResult });
      for (const item of batch.results || []) onResult(item);
      timeOut = batch.stopped === 'TLE';
      error = timeOut ? '整组超时' : batch.stopped === 'OLE' ? '整组输出超限' :
        batch.error ? '编译失败，请检查源码和工具链' : '缺少运行结果';
    } catch {
      error = '运行失败，请检查本地环境';
    }
    if (signal?.aborted) break;
    for (const row of rows) {
      if (!row[role]) {
        row[role] = timeOut ? { error, timeOut } : { error };
        completed++;
      }
    }
    onProgress?.({ completed, total, role });
  }
  return { completed, total, cancelled: !!signal?.aborted, results: rows.map(row => assessment(row, programs, reliable)) };
}

module.exports = { snapshot, preparePrograms, checkPrograms, independent, verifyInputs };
