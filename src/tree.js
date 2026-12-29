'use strict';

// 侧边栏「题库」TreeView：按配置的分类方式（来源 / 题单 / 网址分类 / 自定义分类 / 状态 / 难度 / 标签 / 不分组）展示「我的题目」。

const vscode = require('vscode');
const statement = require('./core/statement');
const { sourceGroupOf } = require('./core/store');
const { buildProblemTree, SOURCE_ORDER: GROUP_ORDER } = require('./core/problem-list');
const { listMemberships, originOf } = require('./core/problem-origin');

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

  config() {
    const problems = this.ctx.store.problems();
    const view = this.ctx.problemViewConfig();
    return {
      view,
      groups: buildProblemTree(problems, { ...view, progress: this.ctx.store.loadProgress(), lists: this.ctx.store.lists() }),
      hasProblems: problems.length > 0,
    };
  }

  toGroupNode(group) {
    return {
      kind: 'group',
      group: group.label,
      id: group.id || group.label,
      count: (group.problems || []).length,
      mode: group.mode,
      problems: group.problems || [],
      children: Array.isArray(group.children) ? group.children : undefined,
      listKey: group.listKey || '',
      folder: group.folder || '',
      site: group.site || '',
    };
  }

  getTreeItem(node) {
    if (node.kind === 'group') {
      const item = new vscode.TreeItem(`${node.group} (${node.count})`, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `att-group:${node.mode}:${node.id || node.group}`;
      item.iconPath = new vscode.ThemeIcon(this.groupIcon(node));
      item.contextValue = node.listKey && node.folder ? 'att.group.list' : 'att.group';
      return item;
    }

    const problem = node.problem;
    const solved = this.ctx.store.isSolved(problem.id);
    const item = new vscode.TreeItem(problem.title, vscode.TreeItemCollapsibleState.None);
    item.id = `att-problem:${problem.id}`;
    const view = this.ctx.problemViewConfig();
    const category = String(problem.category || '').trim();
    const categoryPart = category ? `${category} · ` : '';
    const listPart = problem.listName && view.groupBy !== 'list' && view.groupBy !== 'origin' ? `${problem.listName} · ` : '';
    item.description = `${categoryPart}${listPart}${statement.difficultyLabel(problem.difficulty)} · ${problem.tests.length} 例${solved ? ' · 已通过' : ''}`;
    item.iconPath = solved
      ? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'))
      : new vscode.ThemeIcon('circle-outline');
    item.contextValue = solved ? 'att.problem.user.solved' : 'att.problem.user';
    item.command = { command: 'att.openProblemById', title: '打开题目', arguments: [problem.id] };
    item.tooltip = this.tooltipFor(problem, solved);
    return item;
  }

  groupIcon(node) {
    if (node.mode === 'source') return GROUP_ICONS[node.group] || 'folder';
    if (node.mode === 'list') return node.listKey ? 'library' : 'folder';
    if (node.mode === 'origin') {
      if (node.site && (!node.children || !node.children.length) && node.group === '单题') return 'file-code';
      if (node.site) {
        // 网站节点（有 children）或带 site 的站点节点
        if (node.children && node.children.length) return 'globe';
        return 'list-tree';
      }
      return 'list-tree';
    }
    if (node.mode === 'category') return node.group === '未分类' ? 'folder' : 'tag';
    if (node.mode === 'status') return node.group === '已通过' ? 'pass-filled' : 'circle-outline';
    if (node.mode === 'difficulty') return 'dashboard';
    if (node.mode === 'tag') return node.group === '无标签' ? 'circle-slash' : 'tag';
    return 'list-flat';
  }

  tooltipFor(problem, solved) {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${escapeMarkdown(problem.title)}**\n\n`);
    md.appendText(`${sourceGroupOf(problem)} · 难度 ${statement.difficultyLabel(problem.difficulty)} · ${problem.time_limit} ms / ${problem.memory_limit} MB\n`);
    const origin = originOf(problem);
    if (origin.contestLabel && origin.contestLabel !== '单题') md.appendText(`网址分类：${origin.siteLabel} › ${origin.contestLabel}\n`);
    const memberships = listMemberships(problem, this.ctx.store.lists());
    if (memberships.length) {
      md.appendText(`题单：${memberships.map((item) => (item.primary ? item.name : item.name)).join('、')}\n`);
    }
    if (problem.category) md.appendText(`自定义分类：${problem.category}\n`);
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
      const { groups, view } = this.config();
      if (!groups.length) return [];
      if (view.groupBy === 'none') return groups[0].problems.map((problem) => ({ kind: 'problem', problem }));
      return groups.map((group) => this.toGroupNode(group));
    }
    if (node.kind === 'group') {
      if (Array.isArray(node.children)) return node.children.map((group) => this.toGroupNode(group));
      return (node.problems || []).map((problem) => ({ kind: 'problem', problem }));
    }
    return [];
  }
}

module.exports = { ProblemTreeProvider, GROUP_ORDER };
