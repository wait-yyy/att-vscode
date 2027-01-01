'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { trackCleanup } = require('./operation');

// 固定引导程序。编译已确认的内存快照，原路径只用作断点、回溯和 __file__。
// 用户输入从父进程的 stdin 管道到达，启动握手单独走私有目录。
const bootstrap = `import os, sys, time, types
libs, filename = sys.argv[1:]
sys.path.insert(0, libs)
import debugpy
with open("source", "r", encoding="utf-8-sig", newline="") as f:
    source = f.read()
debugpy.configure(subProcess=False)
_, port = debugpy.listen(("127.0.0.1", 0))
with open("endpoint.tmp", "w", encoding="ascii") as f:
    f.write(str(port))
os.replace("endpoint.tmp", "endpoint")
debugpy.wait_for_client()
while not os.path.isfile("continue"):
    time.sleep(0.025)
sys.argv = [filename]
sys.path[0] = os.path.dirname(filename)
module = sys.modules["__main__"] = types.ModuleType("__main__")
module.__file__ = filename
exec(compile(source, filename, "exec"), module.__dict__)
`;

async function readDisk(file) {
  const bytes = await fs.readFile(file);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function withDebugDirectory(use) {
  return trackCleanup((async () => {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'att-debug-'));
    try { return await use(cwd); }
    finally { await fs.rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 }); }
  })());
}

async function preparePython(cwd, actual, extensionPath) {
  const libs = path.join(extensionPath, 'bundled', 'libs');
  await fs.access(path.join(libs, 'debugpy', '__init__.py'));
  await fs.writeFile(path.join(cwd, 'source'), actual.sourceCode, { flag: 'wx', mode: 0o600 });
  await fs.writeFile(path.join(cwd, 'start.py'), bootstrap, { flag: 'wx', mode: 0o600 });
  return {
    command: process.platform === 'win32' ? 'python' : 'python3',
    args: ['-I', '-B', '-X', 'utf8', '-X', 'frozen_modules=off', 'start.py', libs, actual.file],
    config: port => ({
      type: 'debugpy', request: 'attach', connect: { host: '127.0.0.1', port },
      justMyCode: true, subProcess: false, redirectOutput: false,
    }),
  };
}

// GDB 附加前保持主线程挂起。继承评测 Job、已连接的 stdin 和两路输出管道。
// 进程号来自 CreateProcessW，未从反例、工作区文件或 Webview 取值。
const suspendedLauncher = String.raw`#include <windows.h>
#include <stdio.h>
int main(void) {
    STARTUPINFOW si = {0};
    PROCESS_INFORMATION pi = {0};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    wchar_t command[] = L"actual.exe";
    if (!CreateProcessW(L".\\actual.exe", command, NULL, NULL, TRUE,
        CREATE_SUSPENDED | CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) return 121;
    FILE *f = fopen("endpoint.tmp", "w");
    if (!f) return 122;
    fprintf(f, "%lu", pi.dwProcessId);
    if (fclose(f) || rename("endpoint.tmp", "endpoint")) return 123;
    while (GetFileAttributesW(L"continue") == INVALID_FILE_ATTRIBUTES) Sleep(25);
    if (ResumeThread(pi.hThread) == (DWORD)-1) return 124;
    CloseHandle(pi.hThread);
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hProcess);
    return (int)code;
}
`;

async function executable(name) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name + '.exe');
    try { if ((await fs.stat(file)).isFile()) return file; }
    catch { /* 继续查找已安装工具 */ }
  }
}

async function prepareNative(cwd, actual, options, compile) {
  const cpp = actual.language === 'cpp';
  const compiler = await executable(cpp ? 'g++' : 'gcc');
  const gdb = await executable('gdb');
  if (!compiler || !gdb) return;
  const program = path.join(cwd, 'actual.exe');
  if ([gdb, program].some(value => value.includes('${'))) throw new Error('无效的调试器路径');
  const source = path.join(cwd, 'src', actual.name);
  await fs.mkdir(path.dirname(source));
  await fs.writeFile(source, actual.sourceCode, { flag: 'wx' });
  await fs.writeFile(path.join(cwd, 'wait.c'), suspendedLauncher, { flag: 'wx' });
  await compile(compiler, ['-x', 'c', 'wait.c', '-o', 'wait.exe']);
  // GCC 在符号表内映射回原文件，配置不接收用户路径表达式。用数组传参，无 shell。
  await compile(compiler, ['-g', '-O0', '-DONLINE_JUDGE', '-std=' + (cpp ? options.cppStandard : options.cStandard),
    ...(options.extraArgs || []), '-fdebug-prefix-map=' + path.dirname(source) + '=' + path.dirname(actual.file),
    '-iquote', path.dirname(actual.file), source, '-o', program]);
  return {
    command: path.join(cwd, 'wait.exe'), args: [],
    config: pid => ({ type: 'cppdbg', request: 'attach', program, processId: String(pid),
      MIMode: 'gdb', miDebuggerPath: gdb }),
  };
}

async function endpoint(cwd, signal) {
  for (;;) {
    signal.throwIfAborted();
    try {
      const value = Number(await fs.readFile(path.join(cwd, 'endpoint'), 'ascii'));
      if (!Number.isSafeInteger(value) || value < 1 || value > 0xffffffff) throw new Error('无效的调试端点');
      return value;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await delay(40, undefined, { signal });
  }
}

function resume(cwd) {
  return fs.writeFile(path.join(cwd, 'continue'), '', { flag: 'wx' });
}

module.exports = { readDisk, withDebugDirectory, preparePython, prepareNative, endpoint, resume };
