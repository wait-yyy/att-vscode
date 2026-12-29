'use strict';

// 侧边栏「题库」TreeView：按来源分组展示「我的题目」，已通过打勾。

const vscode = require('vscode');
const statement = require('./core/statement');
const { sourceGroupOf } = require('./core/store');

const GROUP_ORDER = ['Codeforces', '洛谷', 'AtCoder', '牛客', 'QOJ', 'HDU', 'VJudge', 'Companion', '导入', '其他'];
const GROUP_ICONS = {
  Codeforces: 'globe',
  洛谷: 'globe',
  AtCoder: 'globe',
  牛客: 'globe',
  QOJ: 'globe',
  HDU: 'globe',
  VJudge: 'globe',
  Companion: 'plug',
  导入: 'json',
  其他: 'file-code',
};

function escapeMarkdown(text) {
  return String(text == null ? '' : text).replace(/[\\`*_{}[\]()#+\-.!|>]/g, '\\$&');
}

class ProblemTreeProvider {
  /** @param {import('./context').Context} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this._emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._emitter.event;
  }

  refresh() {
    this._emitter.fire();
  }

  getTreeItem(node) {
    if (node.kind === 'group') {
      const item = new vscode.TreeItem(`${node.group} (${node.count})`, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `att-group:${node.group}`;
      item.iconPath = new vscode.ThemeIcon(GROUP_ICONS[node.group] || 'folder');
      item.contextValue = 'att.group';
      return item;
    }

    const problem = node.problem;
    const solved = this.ctx.store.isSolved(problem.id);
    const item = new vscode.TreeItem(problem.title, vscode.TreeItemCollapsibleState.None);
    item.id = `att-problem:${problem.id}`;
    item.description = `${statement.difficultyLabel(problem.difficulty)} · ${problem.tests.length} 例${solved ? ' · 已通过' : ''}`;
    item.iconPath = solved
      ? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'))
      : new vscode.ThemeIcon('circle-outline');
    item.contextValue = solved ? 'att.problem.user.solved' : 'att.problem.user';
    item.command = { command: 'att.openProblemById', title: '打开题目', arguments: [problem.id] };
    item.tooltip = this.tooltipFor(problem, solved);
    return item;
  }

  tooltipFor(problem, solved) {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${escapeMarkdown(problem.title)}**\n\n`);
    md.appendText(`${sourceGroupOf(problem)} · 难度 ${statement.difficultyLabel(problem.difficulty)} · ${problem.time_limit} ms / ${problem.memory_limit} MB\n`);
    md.appendText(`${problem.tests.length} 组测试${solved ? ' · 已通过' : ''}\n`);
    const tags = statement.tagsOf(problem);
    if (tags.length) md.appendText(`标签：${tags.join('、')}\n`);
    if (problem.source_url) {
      md.appendMarkdown(`\n[打开原题](${problem.source_url})`);
    }
    md.appendMarkdown('\n\n点击打开题目（创建 / 打开工作目录中的源文件）');
    return md;
  }

  getChildren(node) {
    if (!node) {
      const problems = this.ctx.store.problems();
      if (!problems.length) return [];
      const counts = new Map();
      for (const problem of problems) {
        const group = sourceGroupOf(problem);
        counts.set(group, (counts.get(group) || 0) + 1);
      }
      return GROUP_ORDER.filter((group) => counts.has(group)).map((group) => ({ kind: 'group', group, count: counts.get(group) }));
    }
    if (node.kind === 'group') {
      return this.ctx.store
        .problems()
        .filter((problem) => sourceGroupOf(problem) === node.group)
        .sort((a, b) => a.id - b.id)
        .map((problem) => ({ kind: 'problem', problem }));
    }
    return [];
  }
}

module.exports = { ProblemTreeProvider, GROUP_ORDER };
