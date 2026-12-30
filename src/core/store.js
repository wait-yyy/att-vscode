'use strict';

// 本地数据层：用户自己的题库（Companion / 爬取 / 导入）与做题记录。纯 Node，不依赖 vscode，可单测。
//
// 存储目录（扩展里默认是工作区下的 .att/，无工作区时用全局存储）：
//   problems.json        我的题目
//   progress.json        做题记录（全部样例通过即记一次通过）
//   work/<id>_<slug>/    每道题的工作目录（main.cpp / problem.json / tests.json / statement.md / .cph 缓存）

const fs = require('node:fs');
const path = require('node:path');
const { listFolderForKey, safeDirName, siteScopeDirName, siteLabelOf } = require('./problem-origin');

const MAX_TESTS = 500;
const MAX_RUNS = 500;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isPositiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function slugify(text, fallback = 'problem') {
  const ascii = String(text == null ? '' : text)
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (ascii || fallback).slice(0, 40).replace(/-+$/g, '') || fallback;
}

function cleanTests(tests) {
  return (Array.isArray(tests) ? tests : [])
    .filter((test) => test && typeof test === 'object')
    .map((test) => ({
      input: String(test.input == null ? '' : test.input),
      output: String(test.output == null ? '' : test.output),
    }))
    .slice(0, MAX_TESTS);
}

// 去掉 undefined 等不可序列化字段，并保证基础字段类型正确。
function cleanProblem(problem) {
  const raw = JSON.parse(JSON.stringify(problem || {}));
  const record = {
    ...raw,
    id: Number(raw.id),
    title: String(raw.title == null ? '' : raw.title).trim() || '未命名题目',
    difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : 'medium',
    tags: Array.isArray(raw.tags) ? [...new Set(raw.tags.map((tag) => String(tag).trim()).filter(Boolean))] : [],
    description: String(raw.description == null ? '' : raw.description),
    input_format: String(raw.input_format == null ? '' : raw.input_format),
    output_format: String(raw.output_format == null ? '' : raw.output_format),
    constraints: String(raw.constraints == null ? '' : raw.constraints),
    time_limit: Number(raw.time_limit) > 0 ? Math.round(Number(raw.time_limit)) : 2000,
    memory_limit: Number(raw.memory_limit) > 0 ? Math.round(Number(raw.memory_limit)) : 256,
    tests: cleanTests(raw.tests),
  };
  if (raw.source_url) record.source_url = String(raw.source_url);
  if (raw.source) record.source = String(raw.source);
  for (const key of ['listKey', 'listName', 'listKind', 'listUrl', 'listFolder', 'folderId']) {
    const value = String(raw[key] == null ? '' : raw[key]).trim();
    if (value) record[key] = value;
    else delete record[key];
  }
  const collections = Array.isArray(raw.collections)
    ? [...new Set(raw.collections.map((item) => String(item == null ? '' : item).trim()).filter(Boolean))]
    : [];
  if (collections.length) record.collections = collections;
  else delete record.collections;
  const category = String(raw.category == null ? '' : raw.category).trim();
  if (category) record.category = category;
  else delete record.category;
  const createdAt = Number(raw.createdAt);
  if (Number.isFinite(createdAt) && createdAt > 0) record.createdAt = createdAt;
  else delete record.createdAt;
  return record;
}

// 题目来源分组（侧边栏 / 徽章共用）。
function sourceGroupOf(problem) {
  const source = String((problem && problem.source) || '');
  const url = String((problem && problem.source_url) || '');
  if (source === 'companion') return 'Companion';
  if (source === 'codeforces' || /codeforces\./i.test(url)) return 'Codeforces';
  if (source === 'atcoder' || /atcoder\.jp/i.test(url)) return 'AtCoder';
  if (source === 'luogu' || /luogu\./i.test(url)) return '洛谷';
  if (source === 'nowcoder' || /nowcoder\.com/i.test(url)) return '牛客';
  if (source === 'vjudge' || /vjudge\.net/i.test(url)) return 'VJudge';
  if (source === 'qoj' || /qoj\.ac/i.test(url)) return 'QOJ';
  if (source === 'hdu' || /hdu\.edu\.cn/i.test(url)) return 'HDU';
  if (source === 'import') return '导入';
  return '其他';
}

function computeStreak(activity, now = new Date()) {
  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // 今天还没有记录时从昨天开始算，避免早上打开就把连续天数清零。
  if (!activity[todayKey(cursor)]) cursor.setDate(cursor.getDate() - 1);
  for (;;) {
    const key = todayKey(cursor);
    const day = activity[key];
    if (!day || !(day.runs > 0)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

class Store {
  /**
   * @param {{ root: string }} options
   */
  constructor({ root }) {
    this.root = path.resolve(root);
    this.userFile = path.join(this.root, 'problems.json');
    this.progressFile = path.join(this.root, 'progress.json');
    this.listsFile = path.join(this.root, 'lists.json');
    this.foldersFile = path.join(this.root, 'folders.json');
    this.workRoot = path.join(this.root, 'work');
    this._problems = null;
    this._progress = null;
    this._lists = null;
    this._folders = null;
  }

  ensureRoot() {
    fs.mkdirSync(this.root, { recursive: true });
  }

  // 外部改动（例如用户手动编辑 problems.json）后调用，丢弃内存缓存。
  invalidate() {
    this._problems = null;
    this._progress = null;
    this._lists = null;
    this._folders = null;
  }

  // ===== 我的题目 =====

  problems() {
    if (this._problems) return this._problems;
    const list = readJson(this.userFile, []);
    this._problems = (Array.isArray(list) ? list : [])
      .filter((item) => item && isPositiveId(Number(item.id)))
      .map((item) => cleanProblem({ ...item, source: item.source || 'user' }));
    return this._problems;
  }

  saveProblems(list) {
    this._problems = (Array.isArray(list) ? list : []).map(cleanProblem);
    this.ensureRoot();
    writeJson(this.userFile, this._problems);
    return this._problems;
  }

  getProblem(id) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return null;
    return this.problems().find((p) => p.id === numeric) || null;
  }

  findBySourceUrl(url) {
    const key = String(url || '').trim();
    if (!key) return null;
    return this.problems().find((p) => p.source_url === key) || null;
  }

  nextProblemId() {
    let max = 0;
    for (const problem of this.problems()) max = Math.max(max, problem.id);
    return max + 1;
  }

  /**
   * 新增或更新题目：按 id 优先匹配，其次按 source_url 匹配，否则分配新 id。
   * @returns {{ problem: object, created: boolean }}
   */
  upsertProblem(problem) {
    const list = this.problems().slice();
    const incoming = JSON.parse(JSON.stringify(problem || {}));
    const incomingId = Number(incoming.id);
    let index = -1;

    if (isPositiveId(incomingId)) index = list.findIndex((p) => p.id === incomingId);
    if (index < 0 && incoming.source_url) index = list.findIndex((p) => p.source_url === incoming.source_url);

    if (index < 0) {
      if (!isPositiveId(incomingId)) incoming.id = this.nextProblemId();
      const record = cleanProblem({ ...incoming, source: incoming.source || 'user', createdAt: incoming.createdAt || Date.now() });
      list.push(record);
      this.saveProblems(list);
      return { problem: record, created: true };
    }

    const existing = list[index];
    const merged = cleanProblem({ ...existing, ...incoming, id: existing.id, source: existing.source || incoming.source || 'user', createdAt: existing.createdAt || incoming.createdAt || Date.now() });
    list[index] = merged;
    this.saveProblems(list);
    return { problem: merged, created: false };
  }

  removeProblem(id) {
    const numeric = Number(id);
    const list = this.problems().filter((p) => p.id !== numeric);
    if (list.length === this.problems().length) return false;
    this.saveProblems(list);
    return true;
  }

  // ===== 题单（比赛 / 训练 / 自定义题单） =====

  lists() {
    if (this._lists) return this._lists;
    const raw = readJson(this.listsFile, []);
    const seen = new Set();
    this._lists = (Array.isArray(raw) ? raw : [])
      .filter((item) => item && typeof item === 'object' && String(item.key || '').trim())
      .map((item) => {
        const key = String(item.key).trim();
        return {
          key,
          name: String(item.name == null ? '' : item.name).trim() || key,
          kind: String(item.kind || 'list').trim() || 'list',
          site: String(item.site || '').trim(),
          url: String(item.url || '').trim(),
          folder: String(item.folder || '').trim() || listFolderForKey(key),
          createdAt: Number(item.createdAt) > 0 ? Number(item.createdAt) : Date.now(),
        };
      })
      .filter((item) => {
        if (seen.has(item.key)) return false;
        seen.add(item.key);
        return true;
      });
    return this._lists;
  }

  saveLists(list) {
    this._lists = Array.isArray(list) ? list : [];
    this.ensureRoot();
    writeJson(this.listsFile, this._lists);
    return this._lists;
  }

  getList(key) {
    const k = String(key == null ? '' : key).trim();
    if (!k) return null;
    return this.lists().find((item) => item.key === k) || null;
  }

  findListByName(name) {
    const n = String(name == null ? '' : name).trim();
    if (!n) return null;
    return this.lists().find((item) => item.name === n) || null;
  }

  /** 新增或更新题单（按 key 匹配）。 */
  ensureList(info) {
    const key = String((info && info.key) || '').trim();
    if (!key) return null;
    const list = this.lists().slice();
    const index = list.findIndex((item) => item.key === key);
    const existing = index >= 0 ? list[index] : null;
    const record = {
      key,
      name: String((info && info.name) || (existing && existing.name) || key).trim() || key,
      kind: String((info && info.kind) || (existing && existing.kind) || 'list').trim() || 'list',
      site: String((info && info.site) || (existing && existing.site) || '').trim(),
      url: String((info && info.url) || (existing && existing.url) || '').trim(),
      folder: String((info && info.folder) || (existing && existing.folder) || listFolderForKey(key)).trim() || listFolderForKey(key),
      createdAt: (existing && existing.createdAt) || Number(info && info.createdAt) || Date.now(),
    };
    if (index >= 0) list[index] = record;
    else list.push(record);
    this.saveLists(list);
    return record;
  }

  /** 新建自定义题单；同名题单已存在时直接返回。 */
  createList(name) {
    const clean = String(name == null ? '' : name).trim();
    if (!clean) throw new Error('题单名称不能为空');
    const existing = this.findListByName(clean);
    if (existing) return existing;
    let key = 'custom:' + clean;
    let suffix = 2;
    while (this.getList(key)) key = 'custom:' + clean + '-' + suffix++;
    return this.ensureList({ key, name: clean, kind: 'custom', site: 'custom', folder: listFolderForKey(key) });
  }

  /** 把题目额外保存到某个题单（若就是来源题单则不重复记录）。 */
  addProblemToCollection(problemId, listKey) {
    const problem = this.getProblem(problemId);
    const key = String(listKey == null ? '' : listKey).trim();
    if (!problem || !key) return null;
    if (problem.listKey === key) return problem;
    const collections = [...new Set([...(problem.collections || []), key])];
    return this.upsertProblem({ ...problem, collections }).problem;
  }

  /** 把题目从某个额外题单中移出（不影响来源题单）。 */
  removeProblemFromCollection(problemId, listKey) {
    const problem = this.getProblem(problemId);
    const key = String(listKey == null ? '' : listKey).trim();
    if (!problem || !key) return null;
    const collections = (problem.collections || []).filter((item) => item !== key);
    return this.upsertProblem({ ...problem, collections }).problem;
  }

  // ===== 自定义文件夹（题库侧边栏「按文件夹」分组，可多级嵌套） =====

  folders() {
    if (this._folders) return this._folders;
    const raw = readJson(this.foldersFile, []);
    const list = [];
    const seen = new Set();
    for (const item of Array.isArray(raw) ? raw : []) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      list.push({
        id,
        name: String(item.name == null ? '' : item.name).trim() || '未命名文件夹',
        parentId: String(item.parentId == null ? '' : item.parentId).trim(),
        scope: String(item.scope == null ? '' : item.scope).trim(),
        createdAt: Number(item.createdAt) > 0 ? Number(item.createdAt) : Date.now(),
      });
    }
    // 清理无效父级：父文件夹不存在 / 自引用 / 循环引用 → 视为顶层。
    const byId = new Map(list.map((folder) => [folder.id, folder]));
    for (const folder of list) {
      if (!folder.parentId) continue;
      if (folder.parentId === folder.id || !byId.has(folder.parentId)) {
        folder.parentId = '';
        continue;
      }
      const chain = new Set([folder.id]);
      let cursor = byId.get(folder.parentId);
      while (cursor) {
        if (chain.has(cursor.id)) {
          folder.parentId = '';
          break;
        }
        chain.add(cursor.id);
        cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
      }
    }
    this._folders = list;
    return this._folders;
  }

  saveFolders(list) {
    this._folders = null;
    this.ensureRoot();
    writeJson(this.foldersFile, Array.isArray(list) ? list : []);
    return this.folders();
  }

  getFolder(id) {
    const key = String(id == null ? '' : id).trim();
    if (!key) return null;
    return this.folders().find((folder) => folder.id === key) || null;
  }

  /** 校验文件夹名称（返回空字符串表示可用，否则返回错误提示）。scope：顶层时所属的网站来源（空 = 全局顶层）。 */
  validateFolderName(name, { parentId = '', excludeId = '', scope = '' } = {}) {
    const clean = String(name == null ? '' : name).trim();
    if (!clean) return '文件夹名称不能为空';
    if (/[\\/:*?"<>|]/.test(clean)) return '名称不能包含 \\ / : * ? " < > | 等字符';
    if (clean.length > 60) return '名称不能超过 60 个字符';
    const parent = String(parentId || '').trim();
    const scopeKey = String(scope || '').trim();
    const segment = safeDirName(clean, 'folder');
    const duplicate = this.folders().some(
      (folder) =>
        folder.id !== excludeId &&
        folder.parentId === parent &&
        String(folder.scope || '') === scopeKey &&
        (folder.name === clean || safeDirName(folder.name, 'folder') === segment),
    );
    if (duplicate) return '同一层级下已有同名文件夹';
    return '';
  }

  /** 新建自定义文件夹（parentId 为空 = 顶层；scope：网站来源 id，例如 nowcoder，空 = 全局顶层）。 */
  createFolder(name, parentId = '', scope = '') {
    const parent = String(parentId || '').trim();
    let parentFolder = null;
    if (parent) {
      parentFolder = this.getFolder(parent);
      if (!parentFolder) throw new Error('父文件夹不存在');
    }
    const cleanScope = parentFolder ? String(parentFolder.scope || '').trim() : String(scope || '').trim();
    const error = this.validateFolderName(name, { parentId: parent, scope: cleanScope });
    if (error) throw new Error(error);
    let id = 'f_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    while (this.getFolder(id)) id = 'f_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const record = { id, name: String(name).trim(), parentId: parent, scope: cleanScope, createdAt: Date.now() };
    this.saveFolders([...this.folders(), record]);
    return record;
  }

  /** 重命名文件夹（只改显示名称；磁盘目录由调用方按新旧路径同步改名）。 */
  renameFolder(id, name) {
    const folder = this.getFolder(id);
    if (!folder) throw new Error('没有找到该文件夹（可能已被删除）');
    const error = this.validateFolderName(name, { parentId: folder.parentId, excludeId: folder.id, scope: folder.scope });
    if (error) throw new Error(error);
    const clean = String(name).trim();
    if (clean === folder.name) return folder;
    this.saveFolders(this.folders().map((item) => (item.id === folder.id ? { ...item, name: clean } : item)));
    return this.getFolder(folder.id);
  }

  /** 修改文件夹的父级（拖拽调整层级；parentId 为空 = 移到顶层并清除来源归属）。 */
  setFolderParent(id, parentId = '') {
    const folder = this.getFolder(id);
    if (!folder) throw new Error('没有找到该文件夹（可能已被删除）');
    const parent = String(parentId || '').trim();
    let parentFolder = null;
    if (parent) {
      parentFolder = this.getFolder(parent);
      if (!parentFolder) throw new Error('目标文件夹不存在');
      if (this.folderChain(parent).some((item) => item.id === folder.id)) {
        throw new Error('不能把文件夹移动到它自己或子文件夹里');
      }
    }
    const targetScope = parentFolder ? String(parentFolder.scope || '').trim() : '';
    if (folder.parentId === parent && String(folder.scope || '') === targetScope) return folder;
    const error = this.validateFolderName(folder.name, { parentId: parent, excludeId: folder.id, scope: targetScope });
    if (error) throw new Error(error);
    // 该文件夹及其所有后代一起继承新的来源归属
    const moved = new Set([folder.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const item of this.folders()) {
        if (item.parentId && moved.has(item.parentId) && !moved.has(item.id)) {
          moved.add(item.id);
          changed = true;
        }
      }
    }
    this.saveFolders(
      this.folders().map((item) => {
        if (item.id === folder.id) return { ...item, parentId: parent, scope: targetScope };
        if (moved.has(item.id)) return { ...item, scope: targetScope };
        return item;
      }),
    );
    return this.getFolder(folder.id);
  }

  /** 删除文件夹及其所有子文件夹（题目回到未归档；磁盘上的代码目录保留）。 */
  removeFolder(id) {
    const target = this.getFolder(id);
    if (!target) return null;
    const removed = new Set([target.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of this.folders()) {
        if (folder.parentId && removed.has(folder.parentId) && !removed.has(folder.id)) {
          removed.add(folder.id);
          changed = true;
        }
      }
    }
    this.saveFolders(this.folders().filter((folder) => !removed.has(folder.id)));
    let cleared = 0;
    const problems = this.problems().map((problem) => {
      if (problem.folderId && removed.has(problem.folderId)) {
        cleared += 1;
        const { folderId, ...rest } = problem;
        return cleanProblem(rest);
      }
      return problem;
    });
    if (cleared) this.saveProblems(problems);
    return { removed: [...removed], cleared };
  }

  /** 从顶层到该文件夹的完整链（祖先 → 自身）。 */
  folderChain(id) {
    const chain = [];
    const seen = new Set();
    let cursor = this.getFolder(id);
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      chain.unshift(cursor);
      cursor = cursor.parentId ? this.getFolder(cursor.parentId) : null;
    }
    return chain;
  }

  /** 文件夹在 .att/work 下的磁盘目录分段（按层级）；挂在某个网站来源下的文件夹会加上来源目录前缀（例：牛客/面试高频）。 */
  folderSegments(id) {
    const chain = this.folderChain(id);
    if (!chain.length) return [];
    const parts = [];
    const scope = String(chain[0].scope || '').trim();
    if (scope) parts.push(siteScopeDirName(scope));
    for (const folder of chain) parts.push(safeDirName(folder.name, 'folder'));
    return parts.filter(Boolean);
  }

  /** 文件夹对应的磁盘目录（.att/work/<各层级目录名>）；无效 id 返回空字符串。 */
  folderDiskDir(id) {
    const segments = this.folderSegments(id);
    return segments.length ? path.join(this.workRoot, ...segments) : '';
  }

  /** 文件夹的完整显示路径（网站来源 / 祖先名 / 自身名）。 */
  folderLabel(id) {
    const chain = this.folderChain(id);
    if (!chain.length) return '';
    const scope = String(chain[0].scope || '').trim();
    const names = chain.map((folder) => folder.name).join(' / ');
    return scope ? `${siteLabelOf(scope)} / ${names}` : names;
  }

  /** 文件夹所属的网站来源（顶层 folder 的 scope；无则返回空字符串）。 */
  folderScope(id) {
    const chain = this.folderChain(id);
    return chain.length ? String(chain[0].scope || '').trim() : '';
  }

  /** 题目的有效文件夹归属（无效 / 不存在时返回空字符串）。 */
  folderIdOf(problem) {
    const id = String((problem && problem.folderId) || '').trim();
    return id && this.getFolder(id) ? id : '';
  }

  /** 设置题目所属的自定义文件夹（folderId 为空或无效 = 移出到未归档）。 */
  setProblemFolder(problemId, folderId) {
    const problem = this.getProblem(problemId);
    if (!problem) return null;
    const target = String(folderId == null ? '' : folderId).trim();
    const valid = target && this.getFolder(target) ? target : '';
    return this.upsertProblem({ ...problem, folderId: valid }).problem;
  }

  // ===== 工作目录 =====

  workDirName(problem) {
    return `${problem.id}_${slugify(problem.title)}`;
  }

  /** 题目所属文件夹：爬自题单时放入 .att/work/<题单文件夹>/，否则直接放 .att/work/ 下。 */
  workListFolder(problem) {
    const key = problem && problem.listKey ? String(problem.listKey).trim() : '';
    if (!key) return '';
    return String((problem && problem.listFolder) || '').trim() || listFolderForKey(key);
  }

  workDirFor(problem) {
    // 自定义文件夹优先：放入自定义文件夹后工作目录跟着移动到 .att/work/<文件夹路径>/ 下
    const folderSegments = problem && problem.folderId ? this.folderSegments(problem.folderId) : [];
    if (folderSegments.length) return path.join(this.workRoot, ...folderSegments, this.workDirName(problem));
    const folder = this.workListFolder(problem);
    if (folder) return path.join(this.workRoot, folder, this.workDirName(problem));
    return path.join(this.workRoot, this.workDirName(problem));
  }

  findWorkDir(id) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return null;
    const problem = this.getProblem(numeric);
    if (problem) {
      const exact = this.workDirFor(problem);
      if (fs.existsSync(exact)) return exact;
    }
    const listDir = (dir) => {
      try {
        return fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return [];
      }
    };
    const entries = listDir(this.workRoot);
    const prefix = `${numeric}_`;
    // 先找 .att/work/<题目目录>（未归入题单 / 文件夹）
    const direct = entries.find((entry) => entry.isDirectory() && entry.name.startsWith(prefix));
    if (direct) return path.join(this.workRoot, direct.name);
    // 再广度优先遍历 .att/work 下的各层目录（题单文件夹、自定义文件夹的任意层级）
    const queue = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => path.join(this.workRoot, entry.name));
    let guard = 0;
    while (queue.length && guard < 10000) {
      const dir = queue.shift();
      guard += 1;
      const children = listDir(dir);
      const hit = children.find((child) => child.isDirectory() && child.name.startsWith(prefix));
      if (hit) return path.join(dir, hit.name);
      for (const child of children) {
        if (child.isDirectory() && !child.name.startsWith('.')) queue.push(path.join(dir, child.name));
      }
    }
    return null;
  }

  // ===== 做题记录 =====

  loadProgress() {
    if (this._progress) return this._progress;
    const raw = readJson(this.progressFile, null);
    this._progress = {
      problems: raw && typeof raw.problems === 'object' && raw.problems ? raw.problems : {},
      runs: Array.isArray(raw && raw.runs) ? raw.runs : [],
      activity: raw && typeof raw.activity === 'object' && raw.activity ? raw.activity : {},
    };
    return this._progress;
  }

  saveProgress(progress) {
    this._progress = progress;
    this.ensureRoot();
    writeJson(this.progressFile, progress);
  }

  /**
   * 记录一次「运行全部测试」。全部通过（verdict === 'AC'）时标记该题为已通过。
   */
  recordRun({ problemId, title, verdict, passed, total, timeMs, language }) {
    const progress = this.loadProgress();
    const at = new Date();
    const date = todayKey(at);
    const key = String(problemId == null ? '' : problemId);
    const entry = progress.problems[key] || { solved: false, attempts: 0, solvedAt: null };
    entry.attempts = Number(entry.attempts || 0) + 1;
    entry.lastVerdict = String(verdict || '');
    entry.lastAt = at.toISOString();
    if (title) entry.title = String(title);
    const firstSolve = verdict === 'AC' && !entry.solved;
    if (firstSolve) {
      entry.solved = true;
      entry.solvedAt = at.toISOString();
    }
    progress.problems[key] = entry;

    progress.runs.push({
      problemId: key,
      title: title || entry.title || '',
      verdict: String(verdict || ''),
      passed: Number(passed) || 0,
      total: Number(total) || 0,
      timeMs: Number(timeMs) || 0,
      language: String(language || ''),
      at: at.toISOString(),
    });
    if (progress.runs.length > MAX_RUNS) progress.runs = progress.runs.slice(-MAX_RUNS);

    const day = progress.activity[date] || { runs: 0, solved: 0 };
    day.runs = Number(day.runs || 0) + 1;
    if (firstSolve) day.solved = Number(day.solved || 0) + 1;
    progress.activity[date] = day;

    this.saveProgress(progress);
    return { progress, firstSolve };
  }

  isSolved(id) {
    const entry = this.loadProgress().problems[String(id)];
    return !!(entry && entry.solved);
  }

  /** 记录题目最近打开时间（侧边栏「最近使用」排序使用）。 */
  recordOpened(id) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return;
    const progress = this.loadProgress();
    const key = String(numeric);
    const entry = progress.problems[key] || { solved: false, attempts: 0, solvedAt: null };
    entry.lastOpenedAt = new Date().toISOString();
    progress.problems[key] = entry;
    this.saveProgress(progress);
  }

  lastOpenedAt(id) {
    const entry = this.loadProgress().problems[String(id)];
    if (!entry || !entry.lastOpenedAt) return 0;
    const parsed = Date.parse(entry.lastOpenedAt);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  /** 所有自定义分类（去重、按名称排序）。 */
  categories() {
    const set = new Set();
    for (const problem of this.problems()) {
      const category = String(problem.category || '').trim();
      if (category) set.add(category);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  }

  getProgressSummary(now = new Date()) {
    const progress = this.loadProgress();
    const problems = this.problems();
    const solved = problems.filter((problem) => progress.problems[String(problem.id)] && progress.problems[String(problem.id)].solved).length;
    const today = progress.activity[todayKey(now)] || { runs: 0, solved: 0 };
    return {
      solved,
      total: problems.length,
      todayRuns: Number(today.runs) || 0,
      todaySolved: Number(today.solved) || 0,
      streakDays: computeStreak(progress.activity, now),
    };
  }
}

module.exports = {
  Store,
  readJson,
  writeJson,
  todayKey,
  isPositiveId,
  slugify,
  cleanTests,
  cleanProblem,
  sourceGroupOf,
  computeStreak,
  MAX_TESTS,
};
