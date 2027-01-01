'use strict';

const { execute } = require('../../infrastructure/process');
const { windowsRunner } = require('../../infrastructure/windows-job');
const { taskSignal, trackCleanup } = require('../../infrastructure/operation');
const { withLimits, ProgramError } = require('./execution-scope');
const { judgeOutput } = require('../../core/output-comparison');
const { spawnSync } = require('node:child_process');
const { isUtf8 } = require('node:buffer');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let TMP_DIR = path.join(os.tmpdir(), 'att-eval');
fs.mkdirSync(TMP_DIR, { recursive: true });

function setTmpDirectory(directory) {
  TMP_DIR = path.resolve(directory);
  fs.mkdirSync(TMP_DIR, { recursive: true });
}

// ===== 语言配置 =====
const IS_WIN = process.platform === 'win32';
const EXE_EXT = IS_WIN ? '.exe' : '.bin';
const PY_CMD = IS_WIN ? 'python' : 'python3';
const CPP_STANDARD = 'c++17';
const C_STANDARD = 'c11';

function binPathOf(srcPath) {
  return srcPath.slice(0, -path.extname(srcPath).length) + EXE_EXT;
}

const LANGUAGES = {
  cpp: {
    filename: 'solution.cpp',
    // att-vscode: 标准与附加编译参数可由调用方覆盖（cppStandard / extraArgs）
    compile: (p, o = {}) => ['g++', ['-O2', `-std=${o.cppStandard || CPP_STANDARD}`, '-o', binPathOf(p), p, '-DONLINE_JUDGE', ...(o.extraArgs || [])]],
    run: (p) => [binPathOf(p), []],
  },
  c: {
    filename: 'solution.c',
    compile: (p, o = {}) => ['gcc', ['-O2', `-std=${o.cStandard || C_STANDARD}`, '-o', binPathOf(p), p, '-DONLINE_JUDGE', ...(o.extraArgs || [])]],
    run: (p) => [binPathOf(p), []],
  },
  python: {
    filename: 'solution.py',
    compile: (p) => [PY_CMD, ['-X', 'utf8', '-m', 'py_compile', p]],
    run: (p) => [PY_CMD, ['-X', 'utf8', p]],
  },
  java: {
    filename: 'Main.java',
    compile: (p) => [
      'javac',
      ['-J-Dstdout.encoding=UTF-8', '-J-Dstderr.encoding=UTF-8', '-encoding', 'UTF-8', '-d', path.dirname(p), p],
    ],
    run: (p) => ['java', ['-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-cp', path.dirname(p), 'Main']],
  },
};

// ===== 资源限制 =====
// 注意：评测器以启动应用的系统账号运行用户代码，不是安全沙箱，无法隔离文件系统与网络访问。
// 这里只做“尽力而为”的资源约束：墙钟超时（全平台）、输出上限（全平台）、CPU 时间与单文件写入上限（POSIX），
// 支持 RLIMIT_AS 的系统（如 Linux）限制虚拟内存；Windows 多轮执行限制 Job 的提交内存。
const DEFAULT_RUN_TIMEOUT_MS = 5000;
const MIN_RUN_TIMEOUT_MS = 200;
const MAX_RUN_TIMEOUT_MS = 15000;
const DEFAULT_MEMORY_LIMIT_MB = 256;
const MIN_MEMORY_LIMIT_MB = 64;
const MAX_MEMORY_LIMIT_MB = 2048;

// 输出上限：单条 stdout / stderr 超过此字节数即截断，避免恶意/异常代码疯狂输出撑爆内存。
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_BATCH_BYTES = 16 * 1024 * 1024;
const MAX_BATCH_MS = 60000;
const COMPILE_MS = 15000;
const ROLES = new Set(['actual', 'reference', 'generator']);
// ulimit -f 的单位是块（bash 为 1024 字节、dash 为 512 字节），131072 块约 64–128 MB，足够普通程序运行。
const MAX_WRITTEN_FILE_BLOCKS = 131072;

let memoryUlimitChecked = null;
function supportsMemoryUlimit() {
  if (memoryUlimitChecked !== null) return memoryUlimitChecked;
  if (IS_WIN) {
    memoryUlimitChecked = false;
    return memoryUlimitChecked;
  }
  try {
    // macOS 不支持通过 sh 设置 RLIMIT_AS（ulimit -v 返回失败），因此启动时探测一次。
    memoryUlimitChecked = spawnSync('/bin/sh', ['-c', 'ulimit -v 65536'], { stdio: 'ignore' }).status === 0;
  } catch {
    memoryUlimitChecked = false;
  }
  return memoryUlimitChecked;
}

function normalizeRunTimeout(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_RUN_TIMEOUT_MS;
  return Math.min(MAX_RUN_TIMEOUT_MS, Math.max(MIN_RUN_TIMEOUT_MS, Math.round(number)));
}

function normalizeMemoryLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_MEMORY_LIMIT_MB;
  return Math.min(MAX_MEMORY_LIMIT_MB, Math.max(MIN_MEMORY_LIMIT_MB, Math.round(number)));
}

// 题面字段 time_limit（毫秒）/ memory_limit（MB）真正参与评测；也接受 timeoutMs / memoryLimitMB 形式的覆盖值。
function resolveRunLimits(problem = {}, overrides = {}) {
  const timeoutMs =
    overrides.timeoutMs ?? overrides.timeLimitMs ?? problem?.time_limit ?? problem?.timeoutMs ?? problem?.timeLimitMs;
  const memoryLimitMB = overrides.memoryLimitMB ?? problem?.memory_limit ?? problem?.memoryLimitMB;
  return {
    timeoutMs: normalizeRunTimeout(timeoutMs),
    memoryLimitMB: normalizeMemoryLimit(memoryLimitMB),
  };
}

// 把用户程序包进 /bin/sh：先设置 ulimit，再 exec 目标程序，PID 与进程组保持不变，超时仍可整组清理。
function buildLimitedRunInvocation(cmd, args, limits = {}) {
  if (IS_WIN) return { command: cmd, args };
  const timeoutMs = limits.timeoutMs || DEFAULT_RUN_TIMEOUT_MS;
  const cpuSeconds = Math.max(1, Math.ceil(timeoutMs / 1000));
  const statements = [
    `ulimit -t ${cpuSeconds} 2>/dev/null || true`,
    `ulimit -f ${MAX_WRITTEN_FILE_BLOCKS} 2>/dev/null || true`,
  ];
  if (Number(limits.memoryLimitMB) > 0 && supportsMemoryUlimit()) {
    statements.push(`ulimit -v ${Math.round(Number(limits.memoryLimitMB)) * 1024} 2>/dev/null || true`);
  }
  const script = `${statements.join('; ')}; exec "$@"`;
  return { command: '/bin/sh', args: ['-c', script, 'att-runner', cmd, ...args] };
}

// 在解码前按字节截断。几何扩容，不为大量单字节写入长期持有独立片段。
function cappedOutput() {
  let buffer = Buffer.alloc(0);
  let size = 0;
  return {
    append(chunk) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const needed = Math.min(size + bytes.length, MAX_OUTPUT_BYTES);
      if (needed > buffer.length) {
        const next = Buffer.allocUnsafe(Math.min(MAX_OUTPUT_BYTES, Math.max(4096, needed, buffer.length * 2)));
        buffer.copy(next, 0, 0, size);
        buffer = next;
      }
      if (size < needed) bytes.copy(buffer, size, 0, needed - size);
      size += bytes.length;
    },
    text: () => buffer.toString('utf8', 0, Math.min(size, MAX_OUTPUT_BYTES)),
    // 多程序任务须能区分合法的替换字符和解码损坏，避免把损坏的生成器输出送入比较。
    encodingError() {
      const bytes = buffer.subarray(0, Math.min(size, MAX_OUTPUT_BYTES));
      if (!isUtf8(bytes)) return { invalidUtf8Base64: bytes.toString('base64') };
    },
    get byteLength() { return Math.min(size, MAX_OUTPUT_BYTES); },
    get truncated() { return size > MAX_OUTPUT_BYTES; },
  };
}

function startCommand(cmd, args, opts) {
  const invocation = opts.resourceLimits ? buildLimitedRunInvocation(cmd, args, opts.resourceLimits) : { command: cmd, args };
  return execute(invocation.command, invocation.args, opts, cappedOutput);
}

function bounded(value, max) {
  return Number.isFinite(value) && value > 0 ? Math.min(max, Math.ceil(value)) : max;
}

function remove(directory) {
  return fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 75 });
}

// 任务持有唯一的根目录。停用等待进程和目录清理，外部信号与窗口信号同时生效。
function withWorkspace({ signal, timeoutMs, outputBytes }, use) {
  const root = TMP_DIR;
  let directory;
  const work = withLimits({
    stage: 'task', signals: [signal, taskSignal()], timeoutMs, outputBytes,
  }, async task => {
    const runner = await task.exclusive(async () => {
      directory = await fs.promises.mkdtemp(path.join(root, 'run-'));
      if (IS_WIN) return windowsRunner(directory, (cmd, args) =>
        startCommand(cmd, args, { signal: task.signal, cwd: directory, timeout: COMPILE_MS }));
    });
    task.signal.throwIfAborted();
    return use(task, directory, runner);
  });
  return trackCleanup(work.finally(async () => {
    if (!directory) return;
    try { await remove(directory); }
    catch (error) { throw new Error('清理评测目录失败（' + (error.code || 'IO') + '）。'); }
  }));
}

function runCommand(cmd, args, opts = {}) {
  const timeout = opts.timeout || DEFAULT_RUN_TIMEOUT_MS;
  return withWorkspace({ signal: opts.signal, timeoutMs: timeout + COMPILE_MS, outputBytes: Infinity },
    (task, directory, runner) => task.exclusive(() =>
      startCommand(cmd, args, { ...opts, runner, signal: task.signal, timeout })));
}

function validateSource(language, sourceCode, role) {
  let error;
  if (!Object.hasOwn(LANGUAGES, language)) error = '不支持的语言';
  else if (typeof sourceCode !== 'string') error = '缺少源代码';
  else if (Buffer.byteLength(sourceCode) > MAX_OUTPUT_BYTES) error = '源代码过长（最多 2MB）';
  if (error) throw new ProgramError('compile', 'CE', error, role);
}

function checkRole(role) {
  if (!ROLES.has(role)) throw new TypeError('未知程序角色');
}

function compilerSnapshot(language, options) {
  if (language !== 'cpp' && language !== 'c') return {};
  const extraArgs = Array.from(options.extraArgs || [], String);
  return language === 'cpp' ? { cppStandard: String(options.cppStandard || CPP_STANDARD), extraArgs }
    : { cStandard: String(options.cStandard || C_STANDARD), extraArgs };
}

function programTask(options, use, legacy = false) {
  const limits = resolveRunLimits(options);
  const timeoutMs = legacy ? COMPILE_MS + MAX_BATCH_MS : bounded(options.taskTimeoutMs, MAX_BATCH_MS);
  const outputBytes = legacy ? Infinity : bounded(options.taskOutputBytes, MAX_BATCH_BYTES);
  const roundMs = bounded(options.roundTimeoutMs, 3 * MAX_RUN_TIMEOUT_MS);
  const roundBytes = bounded(options.roundOutputBytes, 6 * MAX_OUTPUT_BYTES);
  return withWorkspace({ signal: options.signal, timeoutMs, outputBytes }, (task, directory, runner) => {
    const programs = new Map();
    task.signal.addEventListener('abort', () => programs.clear(), { once: true });
    function prepare(role, { language, sourceCode, compileOptions = {} }) {
      checkRole(role);
      // 在第一次 await 前固定编译选项。运行预算、信号和回调不属于产物标识。
      const snapshot = compilerSnapshot(language, compileOptions);
      return task.exclusive(async () => {
        const last = programs.get(role);
        const signature = JSON.stringify([language, snapshot]);
        if (last && last.sourceCode === sourceCode && last.signature === signature) return;
        programs.delete(role);
        validateSource(language, sourceCode, role);
        const lang = LANGUAGES[language];
        const cwd = path.join(directory, role);
        // 失败后的重试也必须丢弃上次留下的可执行文件和 Java 类。
        await remove(cwd);
        await fs.promises.mkdir(cwd);
        const file = path.join(cwd, lang.filename);
        await fs.promises.writeFile(file, sourceCode);
        const [cmd, args] = lang.compile(file, snapshot);
        const result = await startCommand(cmd, args, {
          cwd, runner, signal: task.signal, timeout: COMPILE_MS, onBytes: task.count, strictOutput: !legacy,
        });
        if (result.timeOut) throw new ProgramError('compile', 'TLE', '编译超时', role);
        if (result.outputExceeded) throw new ProgramError('compile', 'OLE', '编译输出超限', role);
        if (result.code !== 0) throw new ProgramError('compile', 'CE', result.stderr || result.stdout || '编译失败', role);
        const [program, programArgs] = lang.run(file);
        // JVM 预留的虚拟地址不适合 RLIMIT_AS，改为限制堆。
        if (language === 'java') programArgs.unshift(`-Xmx${limits.memoryLimitMB}m`);
        const resourceLimits = { ...limits, memoryLimitMB: language === 'java' ? 0 : limits.memoryLimitMB };
        programs.set(role, { signature, sourceCode, cwd, program, programArgs, resourceLimits });
      });
    }

    async function run(scope, role, input, remaining = limits.timeoutMs) {
      checkRole(role);
      const entry = programs.get(role);
      if (!entry) throw new Error('请先准备当前程序。');
      const text = String(input ?? '');
      if (!legacy && Buffer.byteLength(text) > MAX_OUTPUT_BYTES) {
        throw new ProgramError('run', 'OLE', '单次输入超过 2 MiB', role);
      }
      const row = await startCommand(entry.program, entry.programArgs, {
        cwd: entry.cwd, runner, resourceLimits: entry.resourceLimits,
        jobMemoryMB: legacy ? 0 : entry.resourceLimits.memoryLimitMB,
        signal: scope.signal, input: text, timeout: Math.min(limits.timeoutMs, remaining),
        strictOutput: !legacy, onBytes(bytes) { task.count(bytes); scope.count(bytes); },
      });
      if (legacy) return row;
      const verdict = row.timeOut ? 'TLE' : row.outputExceeded ? 'OLE' : row.code !== 0 ? 'RE' : 'OK';
      return { ...row, role, verdict };
    }

    function round(callback) {
      return task.exclusive(() => withLimits({
        stage: 'round', signals: [task.signal], timeoutMs: roundMs, outputBytes: legacy ? Infinity : roundBytes,
      }, scope => callback((...args) => scope.exclusive(() => run(scope, ...args)))));
    }
    return use({ prepare, round, signal: task.signal });
  });
}

// 只供已确认的本地源码快照使用。调用方逐轮消费结果，任务不保存运行历史。
async function withProgramTask(options, use) {
  if (options?.trusted !== true) throw new Error('仅可在受信任的工作区编译和运行。');
  return programTask(options, use);
}

async function withCompiledProgram(language, sourceCode, execute, options = {}) {
  try {
    validateSource(language, sourceCode, 'actual');
    return await programTask(options, async task => {
      await task.prepare('actual', { language, sourceCode, compileOptions: options });
      if (!execute) return { compiled: true };
      return execute((input, remaining) => task.round(run => run('actual', input, remaining)));
    }, true);
  } catch (error) {
    if (error instanceof ProgramError && error.stage === 'compile') {
      return { error: error.message, stage: 'compile', compiled: false };
    }
    throw error;
  }
}

function handleJudge(problem, language, sourceCode, overrides = {}) {
  if (!Array.isArray(problem.tests) || !problem.tests.length) {
    return { error: '没有可评测的测试用例', stage: 'judge' };
  }
  const tests = problem.tests;
  return handleRunBatch(language, sourceCode, tests.map(tc => tc.input), {
    ...overrides, ...resolveRunLimits(problem, overrides),
  }).then(batch => {
    if (!batch.results) return batch;
    const results = batch.results.map(({ slotIndex: id, ...result }) => ({
      id, ...result, ...judgeOutput(tests[id].output, result, overrides.comparisonMode),
    }));
    return { ...batch, results };
  });
}

// 普通批量调用仍返回已完成的用例，并在超限时保留原来的 stopped 标记。
async function handleRunBatch(language, sourceCode, inputs, options = {}) {
  const results = [];
  try {
    return await withCompiledProgram(language, sourceCode, async run => {
      const deadline = Date.now() + MAX_BATCH_MS;
      let bytes = 0;
      for (const [slotIndex, input] of inputs.entries()) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) return { results, stopped: 'TLE' };
        const { retainedBytes, ...row } = await run(input, remaining);
        if (Date.now() >= deadline) return { results, stopped: 'TLE' };
        // UTF-8 截断会产生替代字符，重新编码字符串不能还原实际保留的字节数。
        bytes += retainedBytes;
        if (bytes > MAX_BATCH_BYTES) return { results, stopped: 'OLE' };
        const result = { slotIndex, ...row };
        results.push(result);
        options.onResult?.(result);
      }
      return { results };
    }, options);
  } catch (error) {
    if (error instanceof ProgramError && error.stage === 'task') return { results, stopped: error.verdict };
    throw error;
  }
}

module.exports = {
  withProgramTask,
  ProgramError,
  LANGUAGES,
  DEFAULT_RUN_TIMEOUT_MS,
  MIN_RUN_TIMEOUT_MS,
  MAX_RUN_TIMEOUT_MS,
  DEFAULT_MEMORY_LIMIT_MB,
  MIN_MEMORY_LIMIT_MB,
  MAX_MEMORY_LIMIT_MB,
  MAX_OUTPUT_BYTES,
  setTmpDirectory,
  normalizeRunTimeout,
  normalizeMemoryLimit,
  resolveRunLimits,
  supportsMemoryUlimit,
  buildLimitedRunInvocation,
  runCommand,
  withCompiledProgram,
  handleJudge,
  handleRunBatch,
};
