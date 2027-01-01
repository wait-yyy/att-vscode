'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

// taskkill /T 找不到已经退出的父进程。让启动器先加入匿名 Job，再启动工具链或程序。
// 唯一的 Job 句柄不继承，正常退出和强制终止都会关闭它，连带结束仍存活的后代。
const launcher = String.raw`
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

class Runner {
    [StructLayout(LayoutKind.Sequential)]
    struct Limits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinSet, MaxSet;
        public uint Active;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }
    [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int type, ref Limits limits, int size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    static int Main(string[] args) {
        var job = CreateJobObject(IntPtr.Zero, null);
        var limits = new Limits { Flags = 0x2000 }; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ulong mb = ulong.Parse(args[1]);
        if (mb > 0) {
            limits.Flags |= 0x200; // JOB_OBJECT_LIMIT_JOB_MEMORY
            limits.JobMemory = (UIntPtr)(mb * 1024 * 1024);
        }
        if (job == IntPtr.Zero || !SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits))
            || !AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle)) {
            Console.Error.Write("无法建立 Windows 评测作业。");
            return 126;
        }
        // 跳过启动器名、目标文件名和内存数值，保留 libuv 为程序参数生成的原始转义。
        var tail = Environment.CommandLine.TrimStart();
        for (int i = 0; i < 3; i++) {
            int end = tail[0] == '"' ? tail.IndexOf('"', 1) + 1 : tail.IndexOf(' ');
            tail = end < 0 ? "" : tail.Substring(end).TrimStart();
        }
        try {
            using (var child = Process.Start(new ProcessStartInfo(args[0], tail) { UseShellExecute = false })) {
                child.WaitForExit();
                return child.ExitCode;
            }
        } catch (System.ComponentModel.Win32Exception) {
            Console.Error.Write("无法启动 " + args[0] + "，请检查 PATH 和工具链。");
            return 127;
        }
    }
}`;

// 每个任务仅构建一次固定的启动器。只使用系统框架，绝不在 PATH / 工作区中搜索 csc。
async function windowsRunner(directory, start) {
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe');
  const source = path.join(directory, 'runner.cs');
  const target = path.join(directory, 'runner.exe');
  await fs.writeFile(source, launcher);
  const system = path.join(path.dirname(compiler), 'System.dll');
  const result = await start(compiler, ['/nologo', '/noconfig', '/r:' + system, '/codepage:65001', '/optimize+', '/out:' + target, source]);
  if (result.code !== 0 || result.timeOut) {
    throw new Error('无法创建 Windows 评测启动器，请检查系统 .NET Framework 4 和临时目录权限。');
  }
  return target;
}

module.exports = { windowsRunner };
