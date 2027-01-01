'use strict';

// 侧边栏「题库」TreeView：按配置的分类方式（来源 / 题单 / 自定义文件夹 / 网址分类 / 自定义分类 / 状态 / 难度 / 标签 / 不分组）展示「我的题目」。
// 同时实现 TreeDragAndDropController：可把题目拖进自定义文件夹（也支持把文件夹拖到另一个文件夹里调整层级）。

const { createHash } = require('node:crypto');
const vscode = require('vscode');
const { siteIcons, siteByLabel } = require('./ui/site-icons');
const statement = require('./core/statement');
const { sourceGroupOf } = require('./core/problem-record');
const { buildProblemTree, SOURCE_ORDER: GROUP_ORDER } = require('./core/problem-list');
const { listMemberships, originOf, SITE_ORDER, siteLabelOf } = require('./core/problem-origin');

const DRAG_MIME = 'application/vnd.code.tree.att.problems';

// 拖放可跨窗口，传递短摘要以识别拖动开始后换题、改名或改归属的条目。
function dragRevision(problem) {
  return createHash('sha256').update(JSON.stringify([
    problem.id, problem.source_url, problem.title, problem.folderId,
  ])).digest('hex').slice(0, 24);
}

const GROUP_ICONS = {
  ...Object.fromEntries(SITE_ORDER.map(id => [siteLabelOf(id), 'globe'])),
  Companion: 'plug',
  CPH: 'extensions',
  'ATT 入门': 'mortar-board',
  导入: 'json',
  其他: 'file-code',
};

function escapeMarkdown(text) {
  return String(text == null ? '' : text).replace(/[\\`*_{}[\]()#+\-.!|>]/g, '\\$&');
}

class ProblemTreeProvider {
  /** @param {ReturnType<typeof import('./application/view-ports').viewPorts>['tree']} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this._emitter = new vscode.EventEmitter();
    this._rootRead = false;
    this.onDidChangeTreeData = this._emitter.event;
    this.dragMimeTypes = [DRAG_MIME];
    this.dropMimeTypes = [DRAG_MIME];
    this.siteIcons = siteIcons(ctx.resourceRoot);
  }

  refresh() {
    // 首次加载前和根节点已失效时，下一次 getChildren 都会读取最新数据。
    // 不重复清空宿主的节点映射，避免打断正在展开的分组。
    if (!this._rootRead || this._disposed) return;
    // VS Code 逐层异步请求已展开的分组。此时清空根节点会使在途的子节点 ID 失效。
    if (this._grouped) {
      if (!this._pendingRefresh) this.deferRefresh();
      return;
    }
    this._rootRead = false;
    this._emitter.fire();
  }

  deferRefresh() {
    clearTimeout(this._pendingRefresh);
    this._pendingRefresh = setTimeout(() => {
      this._pendingRefresh = undefined;
      if (this._disposed || !this._rootRead) return;
      this._rootRead = false;
      this._emitter.fire();
    }, 200);
  }

  dispose() {
    this._disposed = true;
    clearTimeout(this._pendingRefresh);
    this._pendingRefresh = undefined;
    this._emitter.dispose();
  }

  config() {
    const view = this.ctx.problemViewConfig();
    const result = this.ctx.searchProblems(view.query ?? (view.hideSolved ? { solved: false } : {}));
    const problems = result.items.map(item => item.problem);
    return {
      view,
      groups: buildProblemTree(problems, {
        ...view,
        progress: this.ctx.store.loadProgress(),
        lists: this.ctx.store.listRegistry(),
        folders: this.ctx.store.folders(),
      }),
      hasProblems: result.total > 0,
    };
  }

  toGroupNode(group) {
    return {
      kind: 'group',
      group: group.label,
      id: group.id || group.label,
      count: typeof group.count === 'number' ? group.count : (group.problems || []).length,
      mode: group.mode,
      problems: group.problems || [],
      children: Array.isArray(group.children) ? group.children : undefined,
      listKey: group.listKey || '',
      contestKey: group.contestKey || '',
      folder: group.folder || '',
      site: group.site || '',
      scope: group.scope || '',
      folderId: group.folderId || '',
    };
  }

  getTreeItem(node) {
    if (node.kind === 'group') {
      const hasFolderChildren = node.mode === 'folder' && ((node.children && node.children.length) || (node.problems && node.problems.length));
      const state = node.mode === 'folder' ? (hasFolderChildren ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None) : vscode.TreeItemCollapsibleState.Expanded;
      const item = new vscode.TreeItem(`${node.group} (${node.count})`, state);
      item.id = `att-group:${node.mode}:${node.id || node.group}`;
      const iconUri = this.siteIconFor(node);
      item.iconPath = iconUri || new vscode.ThemeIcon(this.groupIcon(node));
      if (node.mode === 'folder') {
        item.contextValue = node.folderId ? 'att.group.folder' : 'att.group.folder.unfiled';
      } else if (node.mode === 'origin') {
        if (node.contestKey) {
          item.contextValue = node.listKey ? (node.folder ? 'att.group.list' : 'att.group.contest') : 'att.group.origin';
        } else {
          item.contextValue = 'att.group.site';
        }
      } else {
        item.contextValue = node.listKey && node.folder ? 'att.group.list' : 'att.group';
      }
      return item;
    }

    const problem = node.problem;
    const solved = this.ctx.store.isSolved(problem.id);
    const item = new vscode.TreeItem(problem.title, vscode.TreeItemCollapsibleState.None);
    item.id = `att-problem:${node.groupId || 'root'}:${problem.id}`;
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

  /** 网站、平台和已登记来源的题单使用站点标识，网站下的比赛和文件夹仍显示类型。 */
  siteIconFor(node) {
    if (node?.kind !== 'group') return null;
    let site = '';
    if ((node.mode === 'origin' && !node.contestKey) || node.mode === 'list') site = node.site;
    else if (node.mode === 'source') site = siteByLabel.get(node.group);
    return site ? this.siteIcons.get(site) || null : null;
  }

  groupIcon(node) {
    if (node.mode === 'source') return GROUP_ICONS[node.group] || 'folder';
    if (node.mode === 'list') return node.listKey ? 'library' : 'folder';
    if (node.mode === 'folder') return node.folderId ? 'folder' : 'archive';
    if (node.mode === 'origin') {
      if (node.contestKey) return node.listKey ? 'list-tree' : 'file-code';
      if (node.site === 'companion') return 'plug';
      if (node.site === 'import') return 'json';
      if (node.site === 'other') return 'file-code';
      return 'globe';
    }
    if (node.mode === 'category') return node.group === '未分类' ? 'folder' : 'bookmark';
    if (node.mode === 'status') return node.group === '已通过' ? 'pass-filled' : 'circle-outline';
    if (node.mode === 'difficulty') return 'dashboard';
    if (node.mode === 'tag') return node.group === '无标签' ? 'circle-slash' : 'tag';
    return 'list-flat';
  }

  tooltipFor(problem, solved) {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${escapeMarkdown(problem.title)}**\n\n`);
    md.appendText(`${sourceGroupOf(problem)} · 难度 ${statement.difficultyLabel(problem.difficulty)} · ${problem.time_limit} ms / ${problem.memory_limit} MB\n`);
    const registry = this.ctx.store.listRegistry();
    const origin = originOf(problem, registry);
    if (origin.contestLabel && origin.contestLabel !== '单题') md.appendText(`网址分类：${origin.siteLabel} › ${origin.contestLabel}\n`);
    const memberships = listMemberships(problem, registry);
    if (memberships.length) {
      md.appendText(`题单：${memberships.map((item) => item.name).join('、')}\n`);
    }
    if (problem.category) md.appendText(`自定义分类：${problem.category}\n`);
    const folderId = this.ctx.store.folderIdOf(problem);
    if (folderId) md.appendText(`文件夹：${this.ctx.store.folderLabel(folderId)}\n`);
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
      clearTimeout(this._pendingRefresh);
      this._pendingRefresh = undefined;
      this._rootRead = true;
      const { groups, view } = this.config();
      this._grouped = groups.length > 0 && view.groupBy !== 'none';
      if (!groups.length) return [];
      if (view.groupBy === 'none') return groups[0].problems.map((problem) => ({ kind: 'problem', problem }));
      return groups.map((group) => this.toGroupNode(group));
    }
    if (node.kind === 'group') {
      if (this._pendingRefresh) this.deferRefresh();
      if (node.mode === 'folder') {
        // 自定义文件夹：先列子文件夹，再列直属题目
        const out = (node.children || []).map((group) => this.toGroupNode(group));
        for (const problem of node.problems || []) out.push({ kind: 'problem', problem, groupId: node.id });
        return out;
      }
      if (Array.isArray(node.children)) return node.children.map((group) => this.toGroupNode(group));
      return (node.problems || []).map((problem) => ({ kind: 'problem', problem, groupId: node.id }));
    }
    return [];
  }

  // ===== 拖拽：题目 / 文件夹拖到文件夹节点 =====

  handleDrag(source, dataTransfer) {
    const payload = [];
    for (const node of source || []) {
      if (!node) continue;
      if (node.kind === 'problem' && node.problem) payload.push({ type: 'problem', id: node.problem.id, revision: dragRevision(node.problem) });
      else if (node.kind === 'group' && node.mode === 'folder' && node.folderId) payload.push({ type: 'folder', id: node.folderId });
    }
    if (!payload.length) return;
    dataTransfer.set(DRAG_MIME, new vscode.DataTransferItem(JSON.stringify(payload)));
  }

  async handleDrop(target, dataTransfer) {
    const item = dataTransfer.get(DRAG_MIME);
    if (!item) return;
    let payload = [];
    try {
      const text = typeof item.asString === 'function' ? await item.asString() : String(item.value || '');
      payload = JSON.parse(text);
    } catch {
      return;
    }
    if (!Array.isArray(payload) || !payload.length) return;
    // 目标：自定义文件夹节点（含「未归档」）或网站来源节点（拖上去 = 移出文件夹，回到网站来源分类）
    const isFolderTarget = !!(target && target.kind === 'group' && target.mode === 'folder');
    const isSiteTarget = !!(target && target.kind === 'group' && target.mode === 'origin' && !target.contestKey && target.site);
    if (!isFolderTarget && !isSiteTarget) return;
    const targetFolderId = isFolderTarget ? target.folderId || '' : '';
    const problemIds = [];
    for (const entry of payload) {
      if (entry?.type !== 'problem') continue;
      const current = this.ctx.store.getProblem(Number(entry.id));
      if (current && (!entry.revision || entry.revision === dragRevision(current))) problemIds.push(current.id);
      else vscode.window.showWarningMessage('拖动的题目已变动，请刷新后重试。');
    }
    const folderIds = payload.filter((entry) => entry && entry.type === 'folder').map((entry) => String(entry.id || '')).filter(Boolean);
    if (problemIds.length) await this.ctx.moveProblemsToFolder(problemIds, targetFolderId);
    if (isFolderTarget && folderIds.length) await this.ctx.moveFoldersTo(folderIds, targetFolderId);
  }
}

module.exports = { ProblemTreeProvider, GROUP_ORDER };
