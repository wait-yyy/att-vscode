'use strict';

const { languages } = require('../core/code-library');

function dedent(code) {
  const lines = code.split(/\r?\n/);
  const initial = lines.filter(line => line.trim()).map(line => line.match(/^[ \t]*/)[0]);
  let prefix = initial[0] || '';
  for (const indent of initial) while (!indent.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return lines.map(line => line.startsWith(prefix) ? line.slice(prefix.length) : line).join(code.includes('\r\n') ? '\r\n' : '\n');
}

function prepareInsertion(code, lineBefore, crlf) {
  const indent = lineBefore.match(/^[ \t]*/)[0];
  const lines = code.split(/\r\n?|\n/);
  const text = lines.map((line, index) => index && line ? indent + line : line).join(crlf ? '\r\n' : '\n');
  return text;
}

function capture(editor) {
  const doc = editor?.document;
  if (!doc || doc.isClosed || !languages.includes(doc.languageId)) return null;
  return { editor, doc, version: doc.version, uri: doc.uri.toString(), selection: editor.selection };
}

function valid(target, active, visible) {
  return !!target && (!active || active === target.editor) && visible.includes(target.editor) &&
    target.editor.document === target.doc && !target.doc.isClosed && target.doc.version === target.version &&
    target.doc.uri.toString() === target.uri && target.selection.isEqual(target.editor.selection);
}

function duplicate(text, code) {
  const clean = s => s.trim().replace(/\r\n?/g, '\n');
  const content = clean(code);
  const normalized = text.replace(/\r\n?/g, '\n');
  const same = normalized.indexOf(content);
  if (content && same >= 0) return { reason: '已存在相同代码', line: normalized.slice(0, same).split('\n').length - 1 };
  const declarations = /^\s*(?:(?:class|struct|def)\s+(\w+)|(?:[\w:<>,*&]+\s+)+(\w+)\s*\([^;{}]*\)\s*(?:const\s*)?\{)/gm;
  const names = new Set(Array.from(content.matchAll(declarations), m => m[1] || m[2]));
  for (const match of normalized.matchAll(declarations)) {
    const name = match[1] || match[2];
    if (names.has(name)) return { reason: '发现同名定义 ' + name, line: normalized.slice(0, match.index).split('\n').length - 1 };
  }
  return null;
}

function completionPrefix(line, options) {
  if (!options.enabled) return;
  const word = line.match(/[a-zA-Z_0-9]+$/)?.[0];
  return word?.startsWith(options.prefix) ? word : undefined;
}

module.exports = { capture, valid, prepareInsertion, duplicate, completionPrefix, dedent };
