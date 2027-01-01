'use strict';

const fs = require('node:fs');
const judge = require('../core/judge');

// 只运行内置的小程序。报告使用固定描述，避免把路径、编译器输出或配置值带进页面。
const samples = [
  ['cpp', 'g++', '#include <cstdio>\nint main(){std::puts("42");}'],
  ['c', 'gcc', '#include <stdio.h>\nint main(void){puts("42");return 0;}'],
  ['python', process.platform === 'win32' ? 'python' : 'python3', 'print(42)'],
  ['java', 'javac / java', 'public class Main { public static void main(String[] args){ System.out.println(42); } }'],
];

async function diagnose({ trusted, root, healthy, language, compiler, cph, receiver, autoRun }) {
  const rows = [];
  const check = (name, ok, detail) => rows.push({ name, ok, detail });
  check('工作区信任', trusted, trusted ? '只运行你信任的源文件。' : '请先检查工作区信任设置，已跳过编译和运行。');
  let writable = false;
  try {
    writable = fs.statSync(root).isDirectory();
    fs.accessSync(root, fs.constants.R_OK | fs.constants.W_OK);
  } catch { writable = false; }
  check('全局题库', writable && healthy, !writable ? '检查全局数据目录是否存在并可读写。' :
    healthy ? '目录可读写，题库和进度已加载。' : '索引读取异常，请备份并检查题库或进度文件。');
  check('保存时运行', !autoRun, autoRun ? '已启用。若经常查看外部源码，建议在设置中关闭。' : '已关闭，需手动运行测试。');
  check('CPH 共存', true, cph.installed ? '检测到 CPH，ATT 只读外部样例。' : '未检测到 CPH，ATT 可独立运行。');
  const shared = cph.installed && receiver.port === 27121 && !receiver.running;
  check('Companion', shared || receiver.running, shared ? 'ATT 已让出 27121。打开 CPH 源文件即可读取样例。' :
    receiver.running ? `ATT 正在监听 ${receiver.port}。${receiver.port === 27121 ? '' : '请同步设置浏览器 Custom ports。'}` :
    receiver.port == null ? '端口无效，请在设置中改为 1024 至 65535。' : 'ATT 未监听，请检查接收器开关与端口占用。');
  if (trusted) {
    const settings = { ...compiler, extraArgs: [] };
    const results = await Promise.all(samples.map(async ([lang, tools, sourceCode]) => {
      let result;
      try {
        result = await judge.runTests({
          language: lang, sourceCode, tests: [{ input: '', output: '42' }],
          timeLimitMs: 5000, compileOptions: judge.buildCompileOptions(lang, settings),
        });
      } catch { /* 使用下方固定建议，不展示原始错误 */ }
      const ok = result?.verdict === 'AC';
      const name = judge.languageLabel(lang) + (lang === language ? ' · 默认' : '');
      return { name, ok, detail: ok ? tools + ' 编译与运行通过。' :
        `请检查 ${tools} 安装、PATH 和语言标准，确认后重启 VS Code。其他语言仍可使用。` };
    }));
    rows.push(...results);
  }
  return rows;
}

module.exports = { diagnose };
