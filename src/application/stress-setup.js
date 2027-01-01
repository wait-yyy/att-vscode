'use strict';

const { detectLanguage, languageLabel } = require('../core/judge');
const { samePath } = require('../core/library');
const { CandidateError } = require('../core/test-candidates');
const { stressConfig, roundParameters } = require('../core/stress');
const { createText, sourceIdentity } = require('../infrastructure/storage/files');
const { redact } = require('../infrastructure/logging');

const roles = ['actual', 'reference', 'generator'];
const labels = { generator: '生成器', reference: '参考解', actual: '待测解', compare: '比较',
  compile: '编译', task: '任务', round: '单轮', run: '执行' };

function settingsFor(message) {
  const { rounds, seed, size, sizes, timeoutMs, mode, stopOnFailure } = message.config || {};
  const config = stressConfig({ rounds, seed, size, sizes, timeoutMs, mode, stopOnFailure });
  const round = message.type === 'replay' ? roundParameters(config, message.round).round : undefined;
  return { config, round };
}

function describeFiles(files) {
  return Object.fromEntries(roles.map(role => {
    const file = files[role];
    if (file && typeof file === 'object') return [role, { file: String(file.file || ''), language: file.language ? languageLabel(file.language) : '' }];
    return [role, file ? { file, language: languageLabel(detectLanguage(file)) } : null];
  }));
}

function checkChoice(files, role, file) {
  if (!roles.includes(role) || !detectLanguage(file)) {
    throw new CandidateError('请选择本地 C、C++、Python 或 Java 源文件。');
  }
  const other = roles.find(key => key !== role && files[key] && samePath(files[key], file));
  if (other) throw new CandidateError('该文件已用作' + labels[other] + '，请为三个角色选择不同的文件。');
}

async function chooseSource(files, role, file) {
  checkChoice(files, role, file);
  try { await sourceIdentity(file); }
  catch { throw new CandidateError('源文件不存在、不可读或超过 2 MiB，请重新选择。'); }
  return { ...files, [role]: file };
}

// 三份示例遵循同一 stdin 协议，便于从全通过开始修改。
function templateFor(role, language) {
  const generator = role === 'generator';
  const actual = role === 'actual';
  const header = labels[role] + ' · 生成器从标准输入读一行：主种子 轮次 规模 本轮种子（轮次从 1 开始）\n';
  const task = generator ? '输出一组数据给两个解答程序，诊断请写到标准错误。' : '从标准输入读取生成器给出的两个整数，输出它们的和。';
  const prefix = language === 'python' ? '# ' : '// ';
  const comment = prefix + header + prefix + task + '\n';
  const body = {
    python: generator ? 'seed, r, size, s = map(int, input().split())\nprint(r, s % size)' :
      actual ? 'a, b = map(int, input().split())\nprint(a + b)' : 'print(sum(map(int, input().split())))',
    cpp: '#include <iostream>\nint main() {\n    ' + (generator ?
      'long long seed, r, size, s;\n    std::cin >> seed >> r >> size >> s;\n    std::cout << r << " " << s % size' :
      actual ? 'long long a, b;\n    std::cin >> a >> b;\n    std::cout << a + b' :
        'long long x, sum = 0;\n    while (std::cin >> x) sum += x;\n    std::cout << sum') + " << '\\n';\n}",
    c: '#include <stdio.h>\nint main(void) {\n    ' + (generator ?
      'long long seed, r, size, s;\n    scanf("%lld%lld%lld%lld", &seed, &r, &size, &s);\n    printf("%lld %lld\\n", r, s % size);' :
      actual ? 'long long a, b;\n    scanf("%lld%lld", &a, &b);\n    printf("%lld\\n", a + b);' :
        'long long x, sum = 0;\n    while (scanf("%lld", &x) == 1) sum += x;\n    printf("%lld\\n", sum);') + '\n    return 0;\n}',
    java: 'import java.util.Scanner;\nclass Main {\n    public static void main(String[] args) {\n' +
      '        Scanner in = new Scanner(System.in);\n        ' + (generator ?
        'long seed = in.nextLong(), r = in.nextLong(), size = in.nextLong(), s = in.nextLong();\n        System.out.println(r + " " + s % size);' :
        actual ? 'long a = in.nextLong(), b = in.nextLong();\n        System.out.println(a + b);' :
          'long sum = 0;\n        while (in.hasNextLong()) sum += in.nextLong();\n        System.out.println(sum);') + '\n    }\n}',
  };
  if (!roles.includes(role) || !Object.hasOwn(body, language)) throw new CandidateError('请选择支持的模板。');
  return comment + body[language] + '\n';
}

function createTemplate(file, source) {
  try { createText(file, source); }
  catch (error) {
    throw new CandidateError(error.code === 'EEXIST' ? '同名文件已存在，未覆盖。请换一个文件名。' :
      '无法新建模板，请检查目录和写入权限。');
  }
}

// Webview 不接收原始输入、源码、完整输出或调度内部对象。
function progressFor(event) {
  const { state, round, roundSeed, completed, total, passed, failed, timeMs, recent, terminal } = event;
  const row = terminal || recent || event.firstFailure;
  const stage = row && (labels[row.role] || '') + (labels[row.stage] || '');
  const error = redact(row?.error || '');
  return {
    state, round, roundSeed, completed, total, passed, failed, timeMs,
    size: event.size, performance: event.performance,
    preparing: ['start', 'replay'].includes(event.type),
    actualMs: recent?.actualMs, referenceMs: recent?.referenceMs,
    latest: row ? (row.round ? '第 ' + row.round + ' 轮 · ' : '') + stage + ' ' + row.verdict : '',
    error: error.length > 2048 ? error.slice(0, 2048) + '…（已截断）' : error,
    first: event.firstFailure?.params.round,
  };
}
module.exports = { roles, labels, settingsFor, describeFiles, checkChoice, chooseSource, templateFor, createTemplate, progressFor };
