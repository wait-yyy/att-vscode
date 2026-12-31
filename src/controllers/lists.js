'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const config = require('../config');
const problemOrigin = require('../core/problem-origin');
const { GROUP_OPTIONS, SORT_OPTIONS } = require('../core/problem-list');

/** 侧边栏题库视图配置（分类方式 / 排序 / 隐藏已通过）。 */
function problemViewConfig(ctx) {
  return config.problemsSettings();
}

/** 快速切换题库分类方式、排序方式与隐藏已通过。 */
async function problemViewOptions(ctx) {
  const settings = ctx.problemViewConfig();
  const items = [];
  items.push({ label: '分类方式', kind: vscode.QuickPickItemKind.Separator });
  for (const [value, label] of GROUP_OPTIONS) {
    items.push({ label: `${settings.groupBy === value ? '$(check)' : '$(list-tree)'} ${label}`, description: settings.groupBy === value ? '当前' : '', group: 'groupBy', value });
  }
  items.push({ label: '排序方式', kind: vscode.QuickPickItemKind.Separator });
  for (const [value, label] of SORT_OPTIONS) {
    items.push({ label: `${settings.sortBy === value ? '$(check)' : '$(sort-precedence)'} ${label}`, description: settings.sortBy === value ? '当前' : '', group: 'sortBy', value });
  }
  items.push({ label: '显示过滤', kind: vscode.QuickPickItemKind.Separator });
  items.push({
    label: `${settings.hideSolved ? '$(check)' : '$(circle-outline)'} 隐藏已通过题目`,
    description: settings.hideSolved ? '当前：已隐藏' : '当前：显示全部',
    group: 'hideSolved',
    value: !settings.hideSolved,
  });
  const pick = await vscode.window.showQuickPick(items, {
    title: 'ATT · 题库分类与排序',
    placeHolder: '选择分类方式 / 排序方式 / 是否隐藏已通过（立即生效）',
  });
  if (!pick || !pick.group) return;
  await config.cfg().update(`problems.${pick.group}`, pick.value, vscode.ConfigurationTarget.Global);
  ctx.refreshTree();
  const labels = { groupBy: '分类方式', sortBy: '排序方式', hideSolved: '隐藏已通过' };
  vscode.window.setStatusBarMessage(`$(check) 已更新题库${labels[pick.group]}`, 2500);
}

/** 设置某道题的自定义分类（题库侧边栏右键「设置分类…」）。 */
async function setProblemCategory(ctx, arg) {
  const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
  const problem = ctx.store.getProblem(id);
  if (!problem) return;
  const current = String(problem.category || '').trim();
  const existing = ctx.store.categories().filter((name) => name !== current);
  const items = [];
  items.push({ label: '$(edit) 输入新的分类名…', description: current ? `当前：${current}` : '例如：DP 专项 / 补题 / 比赛', action: 'input' });
  for (const name of existing) items.push({ label: `$(folder) ${name}`, action: 'set', value: name });
  if (current) items.push({ label: '$(clear-all) 清除分类', description: `移出「${current}」`, action: 'clear' });
  const pick = await vscode.window.showQuickPick(items, {
    title: `设置分类 · ${problem.title}`,
    placeHolder: '选择已有分类、输入新分类，或清除分类（Esc 取消）',
  });
  if (!pick) return;
  let category = '';
  if (pick.action === 'set') category = pick.value;
  else if (pick.action === 'clear') category = '';
  else {
    const input = await vscode.window.showInputBox({
      title: `设置分类 · ${problem.title}`,
      prompt: '自定义分类名（留空并回车 = 清除分类）',
      value: current,
      placeHolder: '例如：DP 专项 / 补题 / 比赛',
      ignoreFocusOut: true,
    });
    if (input === undefined) return;
    category = input.trim();
  }
  ctx.store.updateProblem(id, { category });
  ctx.refreshTree();
  ctx.pushState();
  vscode.window.setStatusBarMessage(category ? `$(folder) 已归入分类「${category}」` : `$(circle-slash) 已清除「${problem.title}」的分类`, 2500);
}

/** 题目保存到别的题单（右键「保存到题单…」）：可新建自定义题单，也可保存到已有题单或从额外题单移出。 */
async function saveProblemToList(ctx, arg) {
  const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
  const problem = ctx.store.getProblem(id);
  if (!problem) return;
  const lists = ctx.store.lists();
  const primaryKey = problem.listKey || '';
  const collections = Array.isArray(problem.collections) ? problem.collections : [];
  const items = [];
  items.push({ label: '$(add) 新建题单并保存…', description: '输入新题单名称，创建后把这道题保存进去', action: 'new' });
  for (const list of lists) {
    const isPrimary = list.key === primaryKey;
    const saved = isPrimary || collections.includes(list.key);
    items.push({
      label: `${saved ? '$(check)' : '$(library)'} ${list.name}`,
      description: isPrimary ? '来源题单（爬取时自动归入）' : saved ? '已保存到该题单 · 选择可移出' : `保存到该题单${list.url ? ' · ' + list.url : ''}`,
      action: saved && !isPrimary ? 'remove' : isPrimary ? 'primary' : 'add',
      listKey: list.key,
    });
  }
  if (collections.length) items.push({ label: '$(trash) 移出全部自定义题单', description: `当前额外保存在 ${collections.length} 个题单中`, action: 'clear' });
  const pick = await vscode.window.showQuickPick(items, {
    title: `保存到题单 · ${problem.title}`,
    placeHolder: '选择题单：已保存的可移出，未保存的保存进去；也可新建题单（Esc 取消）',
  });
  if (!pick) return;
  const finish = (list, message) => {
    ctx.refreshTree();
    ctx.pushState();
    const workDir = ctx.store.findWorkDir(problem.id);
    if (workDir) {
      const updated = ctx.store.getProblem(problem.id);
      if (updated) ctx.refreshWorkdirCaches(workDir, updated);
    }
    vscode.window.showInformationMessage(message);
  };
  if (pick.action === 'new') {
    const name = await vscode.window.showInputBox({
      title: `新建题单 · ${problem.title}`,
      prompt: '题单名称（例如：DP 专项 / 补题 / 寒假训练）',
      placeHolder: '题单名称',
      ignoreFocusOut: true,
    });
    if (name === undefined) return;
    const clean = name.trim();
    if (!clean) {
      vscode.window.showWarningMessage('题单名称不能为空');
      return;
    }
    let list;
    try {
      list = ctx.store.createList(clean);
    } catch (error) {
      vscode.window.showErrorMessage(error.message || String(error));
      return;
    }
    ctx.store.addProblemToCollection(problem.id, list.key);
    finish(list, `已保存「${problem.title}」到题单「${list.name}」。`);
    return;
  }
  if (pick.action === 'primary') {
    vscode.window.showInformationMessage(`「${problem.title}」来自题单「${problem.listName || pick.label}」，已默认归入，无需重复保存。`);
    return;
  }
  if (pick.action === 'add') {
    const list = ctx.store.getList(pick.listKey);
    ctx.store.addProblemToCollection(problem.id, pick.listKey);
    finish(list, `已保存「${problem.title}」到题单「${list ? list.name : pick.listKey}」。`);
  } else if (pick.action === 'remove') {
    const list = ctx.store.getList(pick.listKey);
    ctx.store.removeProblemFromCollection(problem.id, pick.listKey);
    finish(list, `已把「${problem.title}」移出题单「${list ? list.name : pick.listKey}」。`);
  } else if (pick.action === 'clear') {
    ctx.store.updateProblem(problem.id, { collections: [] });
    finish(null, `已把「${problem.title}」移出全部自定义题单（来源题单保留）。`);
  }
}

/** 打开某个题单的工作文件夹（.att/work/<题单文件夹>/），不存在时先创建。 */
async function openListFolder(ctx, listKey) {
  let key = typeof listKey === 'string' ? listKey : listKey && (listKey.listKey || listKey.id);
  if (!key) {
    const lists = ctx.store.lists();
    if (!lists.length) {
      vscode.window.showInformationMessage('还没有题单：爬取一个题单 / 比赛，或右键题目「保存到题单…」新建。');
      return;
    }
    const pick = await vscode.window.showQuickPick(
      lists.map((list) => ({ label: `$(library) ${list.name}`, description: `.att/work/${list.folder}/`, key: list.key })),
      { title: '打开题单文件夹', placeHolder: '选择题单' },
    );
    if (!pick) return;
    key = pick.key;
  }
  const list = ctx.store.getList(key);
  if (!list) {
    vscode.window.showWarningMessage('没有找到该题单（可能尚未爬取或已删除）');
    return;
  }
  const dir = path.join(ctx.store.workRoot, list.folder || problemOrigin.listFolderForKey(list.key));
  fs.mkdirSync(dir, { recursive: true });
  await vscode.env.openExternal(vscode.Uri.file(dir));
}

// 文件夹记录存在 .att/folders.json；磁盘目录镜像为 .att/work/<一级>/<二级>/.../<题目工作目录>/。
// 新建 / 重命名 / 拖拽移动都会同步磁盘目录名与其中题目的工作路径；重命名题目与题单同理。

/** 题库当前选中的题目 id（多选时取整组选中项，否则取右键的那一道）。 */
function selectedProblemIds(ctx, arg) {
  const ids = [];
  const push = (value) => {
    const id = Number(value);
    if (Number.isSafeInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
  };
  const isProblemNode = (node) => !!node && node.kind === 'problem' && !!node.problem;
  if (isProblemNode(arg)) {
    const selection = (ctx.treeView && Array.isArray(ctx.treeView.selection) ? ctx.treeView.selection : []).filter(isProblemNode);
    const inSelection = selection.some((node) => node.problem.id === arg.problem.id);
    if (inSelection && selection.length > 1) selection.forEach((node) => push(node.problem.id));
    else push(arg.problem.id);
  } else if (arg && typeof arg === 'object' && arg.problemId !== undefined) {
    push(arg.problemId);
  } else if (typeof arg === 'number') {
    push(arg);
  }
  return ids;
}

/** 重命名题单 / 比赛：改显示名（含「牛客比赛 145137」这类编号），并同步重命名 .att/work 下的题单文件夹与其中题目的工作路径。 */
async function renameList(ctx, arg) {
  const key = typeof arg === 'string' ? arg : arg && (arg.listKey || arg.contestKey || arg.id);
  let list = key ? ctx.store.getList(key) : null;
  // 由题目 URL 推导出来的比赛（例如牛客比赛 145137）可能还没登记在 lists.json：先按当前显示名登记，再改名为自定义名称。
  if (!list && key && arg && arg.kind === 'group' && arg.mode === 'origin' && arg.contestKey) {
    const site = String(arg.site || '');
    list = ctx.store.ensureList({
      key,
      name: arg.group || arg.label || key,
      kind: 'contest',
      site: site === 'other' ? '' : site,
      url: '',
      folder: problemOrigin.listFolderForKey(key),
    });
  }
  if (!list) {
    vscode.window.showWarningMessage('没有找到该题单（可能尚未爬取或已删除）');
    return;
  }
  const name = await vscode.window.showInputBox({
    title: `重命名比赛 / 题单 · ${list.name}`,
    prompt: '新的名称（可把「牛客比赛 145137」这类编号改成好记的名字；同步重命名 .att/work 下的题单文件夹与其中题目的工作目录）',
    value: list.name,
    validateInput: (value) => {
      const clean = String(value || '').trim();
      if (!clean) return '题单名称不能为空';
      if (/[\\/:*?"<>|]/.test(clean)) return '名称不能包含 \\ / : * ? " < > | 等字符';
      if (clean.length > 60) return '名称不能超过 60 个字符';
      const existing = ctx.store.findListByName(clean);
      if (existing && existing.key !== list.key) return '已存在同名题单';
      return '';
    },
    ignoreFocusOut: true,
  });
  if (name === undefined) return;
  const clean = name.trim();
  if (!clean || clean === list.name) return;
  const conflict = ctx.store.findListByName(clean);
  if (conflict && conflict.key !== list.key) {
    vscode.window.showWarningMessage('已存在同名题单');
    return;
  }

  const oldFolder = list.folder || problemOrigin.listFolderForKey(list.key);
  const oldDir = oldFolder ? path.join(ctx.store.workRoot, oldFolder) : '';
  // 新文件夹名：按新名称生成安全目录名，并避开其它题单文件夹与磁盘上已有的非旧目录
  const taken = new Set(ctx.store.lists().filter((item) => item.key !== list.key).map((item) => item.folder));
  const base = problemOrigin.safeDirName(clean, 'list');
  let newFolder = base;
  let suffix = 2;
  const clash = (folder) => {
    const dir = path.join(ctx.store.workRoot, folder);
    const sameAsOld = oldDir && path.resolve(dir) === path.resolve(oldDir);
    return taken.has(folder) || (fs.existsSync(dir) && !sameAsOld);
  };
  while (clash(newFolder)) newFolder = `${base}-${suffix++}`;
  const newDir = path.join(ctx.store.workRoot, newFolder);
  const folderChanged = newFolder !== oldFolder;

  const moving = folderChanged && oldDir && fs.existsSync(oldDir);
  if (moving) {
    try {
      await ctx.movePathOnDisk(oldDir, newDir);
    } catch (error) {
      vscode.window.showErrorMessage('重命名题单文件夹失败：' + (error && error.message ? error.message : error));
      return;
    }
  }
  try {
    ctx.store.transaction(() => {
      const latest = ctx.store.getList(list.key);
      if (!latest || latest.folder !== list.folder || latest.name !== list.name) throw new Error('题单已变化，请刷新后重试');
      const nextLists = ctx.store.lists().map((item) => (item.key === list.key ? { ...item, name: clean, folder: newFolder } : item));
      const problems = ctx.store.problems();
      ctx.store.saveLists(nextLists);
      // 整批只写一次索引，保留其他窗口对题目所做的改动。
      if (problems.some((item) => item.listKey === list.key)) {
        ctx.store.saveProblems(problems.map((item) =>
          item.listKey === list.key ? { ...item, listName: clean, listFolder: newFolder } : item));
      }
    });
  } catch (error) {
    if (moving) {
      try { await ctx.movePathOnDisk(newDir, oldDir); }
      catch (restore) { ctx.log("题单移动回滚失败，请核对 " + newDir + "：" + restore.message); }
    }
    throw error;
  }
  const affected = ctx.store.problems().filter((problem) => {
    if (problem.listKey === list.key) return true;
    if (problem.listKey) return false;
    // 仅从 URL 推导出该比赛（未写入 listKey）的题目：显示名由注册表覆盖，工作目录已随题单文件夹一起移动
    const origin = problemOrigin.originOf(problem);
    return origin.hasContest && origin.contestKey === list.key;
  });
  const index = ctx.store.indexWorkDirs();
  for (const problem of affected) {
    const workDir = ctx.store.findWorkDir(problem.id, { index, problem });
    if (workDir) ctx.refreshWorkdirCaches(workDir, problem);
  }
  ctx.refreshTree();
  ctx.syncActive();
  ctx.pushState();
  vscode.window.setStatusBarMessage(`$(edit) 已重命名比赛 / 题单为「${clean}」`, 3000);
  ctx.log(`重命名比赛 / 题单：${list.name} → ${clean}（${oldFolder} → ${newFolder}，影响 ${affected.length} 题）`);
}

module.exports = {
  problemViewConfig,
  problemViewOptions,
  setProblemCategory,
  saveProblemToList,
  openListFolder,
  selectedProblemIds,
  renameList,
};
