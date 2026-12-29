'use strict';

// 编译 / 语法错误输出 → 结构化诊断（行、列、信息），供 VS Code Diagnostics 使用。纯函数。

const GCC_LINE = /^(.*?):(\d+)(?::(\d+))?:\s*(fatal error|error):\s*(.*)$/;
const PY_FILE_LINE = /File "([^"]+)", line (\d+)/g;
const PY_MESSAGE = /^(\w*(?:Error|Exception)):\s*(.*)$/m;

function basenameOf(file) {
  return String(file || '').replace(/\\/g, '/').split('/').pop();
}

/**
 * @param {string} output 编译器 / 解释器原始输出
 * @param {{ language?: string, sourceNames?: string[] }} options
 *        sourceNames：临时源文件名（如 solution.cpp / solution.c / solution.py / Main.java），
 *        只保留指向这些文件的诊断，保证行号能映射回用户代码。
 * @returns {{ line: number, column: number, message: string, severity: 'error' }[]} line 从 1 开始
 */
function parseCompileDiagnostics(output, options = {}) {
  const text = String(output || '');
  const language = String(options.language || '');
  const sourceNames = new Set((options.sourceNames || defaultSourceNames(language)).map((n) => n.toLowerCase()));
  const seen = new Set();
  const items = [];

  const push = (line, column, message) => {
    const ln = Number(line);
    if (!Number.isFinite(ln) || ln < 1) return;
    const col = Number.isFinite(Number(column)) && Number(column) > 0 ? Number(column) : 1;
    const msg = String(message || '').trim() || '编译错误';
    const key = `${ln}:${col}:${msg}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ line: ln, column: col, message: msg, severity: 'error' });
  };

  if (language === 'python') {
    const exception = text.match(PY_MESSAGE);
    const message = exception ? `${exception[1]}: ${exception[2]}`.trim() : 'Python 语法错误';
    let match;
    PY_FILE_LINE.lastIndex = 0;
    while ((match = PY_FILE_LINE.exec(text))) {
      const name = basenameOf(match[1]).toLowerCase();
      if (sourceNames.size && !sourceNames.has(name)) continue;
      push(match[2], 1, message);
    }
    return items;
  }

  // GCC / G++ / javac 通用：file:line[:col]: error: message
  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim();
    const match = line.match(GCC_LINE);
    if (!match) continue;
    const name = basenameOf(match[1]).toLowerCase();
    if (sourceNames.size && !sourceNames.has(name)) continue;
    push(match[2], match[3], match[5]);
  }
  return items;
}

function defaultSourceNames(language) {
  switch (language) {
    case 'cpp':
      return ['solution.cpp'];
    case 'c':
      return ['solution.c'];
    case 'python':
      return ['solution.py'];
    case 'java':
      return ['Main.java'];
    default:
      return [];
  }
}

module.exports = { parseCompileDiagnostics, defaultSourceNames };
