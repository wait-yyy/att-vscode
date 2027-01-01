'use strict';

// 变量用于注释。截断跨行、块注释结束、行续接和 Java Unicode 转义。
function safe(value) {
  return String(value ?? '').replace(/[\x00-\x1f\u2028\u2029]+/g, ' ')
    .replaceAll('*/', '* /').replaceAll('/*', '/ *').replaceAll('\\', '＼').replaceAll('??/', '? ?/');
}

function renderTemplate(item, problem = {}, fileName = '', date = new Date()) {
  if (!item.variables) return { text: item.code };
  const pad = n => String(n).padStart(2, '0');
  const variables = {
    problemId: problem.id, problemTitle: problem.title, problemUrl: problem.source_url, oj: problem.oj || problem.source,
    date: [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-'),
    time: [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':'),
    language: item.language, fileName,
  };
  let text = '', offset = 0, cursor;
  for (const match of item.code.matchAll(/\{\{(\w+)\}\}/g)) {
    const [raw, key] = match;
    text += item.code.slice(offset, match.index);
    if (key === 'cursor') {
      const lines = text.split(/\r\n?|\n/);
      cursor ??= { line: lines.length - 1, character: lines.at(-1).length };
    } else text += Object.hasOwn(variables, key) ? safe(variables[key]) : raw;
    offset = match.index + raw.length;
  }
  return { text: text + item.code.slice(offset), cursor };
}

module.exports = { renderTemplate };
