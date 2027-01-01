'use strict';

// 本地数据层：用户自己的题库（Companion / 爬取 / 导入）与做题记录。纯 Node，不依赖 vscode，可单测。
//
// 全局数据目录（默认 ~/.att/，与当前工作区无关）：
//   problems.json        我的题目
//   progress.json        做题记录（全部样例通过即记一次通过）
//   work/<id>_<slug>/    每道题的工作目录（main.cpp / problem.json / tests.json / statement.md / .cph 缓存）

const fs = require('node:fs');
const path = require('node:path');
const { listRegistry, listFolderForKey, safeDirName, siteScopeDirName, siteLabelOf } = require('./problem-origin');
const { readJson, writeJson, checkedLibraryPath, withLibraryLock } = require('../infrastructure/storage/files');
const { JsonRepository } = require('../infrastructure/storage/json-repository');
const { validProblems, cleanProblem, normalizeRecord, cleanTests, slugify, sourceGroupOf, isPositiveId, MAX_TESTS } = require('./problem-record');
const { validProgress, todayKey, computeStreak, recordRun, MAX_RUNS } = require('./progress');
const { normalizeFolders, descendantIds } = require('./folders');
const { indexWorkDirs } = require('./work-index');

function listFolder(value, key) {
  const name = String(value || '').trim();
  if (!name || name === '.' || name === '..' || /[\\/:*?"<>|]/.test(name)) return listFolderForKey(key);
  return name;
}

class Store {
  /**
   * @param {{ root: string }} options
   */
  constructor({ root, onReadError, repository }) {
    this.root = path.resolve(root);
    this.userFile = path.join(this.root, 'problems.json');
    this.progressFile = path.join(this.root, 'progress.json');
    this.listsFile = path.join(this.root, 'lists.json');
    this.foldersFile = path.join(this.root, 'folders.json');
    this.workRoot = path.join(this.root, 'work');
    this.repository = repository || new JsonRepository(this.root, onReadError);
    this.invalidate();
  }
  _read(file, fallback, validate) {
    // 统一由仓储校验版本，领域模型仅管理规范化缓存。
    return this.repository.read(file, fallback, validate);
  }

  _write(file, value) {
    try {
      this.repository.write(file, value);
    } catch (error) {
      this.invalidate();
      throw error;
    }
  }

  refreshIfChanged({ work = true } = {}) {
    // 工作目录不在四份 JSON 仓储中。切回窗口或显式刷新时由检索按文件版本复核。
    if (work) this.workRevision = (this.workRevision || 0) + 1;
    const changed = this.repository.changed();
    for (const file of changed) this.invalidate(file);
    return changed.length > 0;
  }

  transaction(operation) {
    try {
      return this.repository.transaction(() => {
        this.refreshIfChanged({ work: false });
        return operation();
      });
    } catch (error) {
      this.invalidate();
      throw error;
    }
  }

  ensureRoot() {
    fs.mkdirSync(this.root, { recursive: true });
  }

  invalidate(file) {
    this.repository.invalidate(file);
    if (!file || file === this.userFile) {
      this._problems = null;
      this._index = null;
    }
    if (!file || file === this.progressFile) this._progress = null;
    if (!file || file === this.listsFile) this._lists = null;
    if (!file || file === this.foldersFile) this._folders = null;
  }

  // 写入会替换数组。按数组身份懒建索引，沿用旧 find 对重复 URL 取首项的语义。
  problemIndex() {
    const list = this.problems();
    if (this._index?.list !== list) {
      const ids = new Map(), urls = new Map();
      for (const item of list) {
        ids.set(item.id, item);
        if (item.source_url && !urls.has(item.source_url)) urls.set(item.source_url, item);
      }
      this._index = { list, ids, urls };
    }
    return this._index;
  }

  // ===== 我的题目 =====

  problems() {
    if (this._problems) return this._problems;
    const list = this._read(this.userFile, [], validProblems);
    this._problems = list.map(item => {
      const record = normalizeRecord(item);
      if (!record.source) record.source = 'user';
      return record;
    });
    return this._problems;
  }

  saveProblems(list) {
    if (!Array.isArray(list) || !validProblems(list)) throw new Error('题目编号无效或重复，原题库已保留。');
    const cleaned = list.map(cleanProblem);
    this._write(this.userFile, cleaned);
    this._index = null;
    this._problems = cleaned;
    return cleaned;
  }

  getProblem(id) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return null;
    return this.problemIndex().ids.get(numeric) || null;
  }

  findBySourceUrl(url) {
    const key = String(url || '').trim();
    if (!key) return null;
    return this.problemIndex().urls.get(key) || null;
  }

  nextProblemId() {
    let max = 0;
    const ids = this.reservedProblemIds();
    for (const problem of this.problems()) {
      ids.add(problem.id);
      if (problem.id < Number.MAX_SAFE_INTEGER) max = Math.max(max, problem.id);
    }
    let next = max + 1;
    while (ids.has(next)) next = next === Number.MAX_SAFE_INTEGER ? 1 : next + 1;
    return next;
  }

  // 移除题目不会删除历史和代码。保留旧编号，避免无关新题继承旧代码或通过状态。
  reservedProblemIds(workDirs) {
    const progress = this.loadProgress();
    if (this.repository.errors.has(this.progressFile)) throw this.repository.errors.get(this.progressFile);
    // 目录可能由用户恢复，四份 JSON 的版本无法代表磁盘目录状态。每批只扫描一次。
    const directories = workDirs || this.indexWorkDirs();
    const contestIds = progress.contests.flatMap(contest => contest.problems.map(p => p.id));
    return new Set([...directories.keys(), ...Object.keys(progress.problems).map(Number), ...contestIds]);
  }

  upsertProblem(problem) {
    return this.upsertProblems([problem])[0];
  }

  // 在等待选择框期间其他窗口可能已更新该题。加锁重读后只合并本次修改的字段。
  updateProblem(id, changes) {
    return this.transaction(() => {
      const list = this.problems().slice();
      const index = list.findIndex((item) => item.id === Number(id));
      const problem = list[index];
      if (!problem) throw new Error(`没有找到题目 #${id}，请刷新题库后重试。`);
      const patch = typeof changes === 'function' ? changes(problem) : changes;
      list[index] = cleanProblem({ ...problem, ...patch, id: problem.id });
      this._write(this.userFile, list);
      this._index = null;
      this._problems = list;
      return list[index];
    });
  }

  // 同一个 URL 保持原编号。不同来源恰好使用相同编号时分配新号，不能串题或覆盖代码。
  upsertProblems(problems, { matchById = true, fromCrawl = false } = {}) {
    if (!problems.length) return [];
    return this.transaction(() => {
      const list = this.problems().slice();
      const ids = new Map();
      const urls = new Map();
      let reserved;
      let next = 1;
      const indexRecord = (item, index) => {
        ids.set(item.id, index);
        if (item.source_url) urls.set(item.source_url, index);
        if (item.id >= next && item.id < Number.MAX_SAFE_INTEGER) next = item.id + 1;
      };
      list.forEach(indexRecord);
      const results = problems.map((raw) => {
        const incoming = { ...raw };
        const id = Number(incoming.id);
        const url = String(incoming.source_url || '').trim();
        let index = url ? urls.get(url) : undefined;
        if (matchById && index === undefined && ids.has(id)) {
          const candidate = list[ids.get(id)];
          if (!url || candidate.source_url === url) index = ids.get(id);
        }
        const existing = list[index];
        if (!existing && incoming.source === 'import' && !incoming.tags) incoming.tags = ['导入'];
        if (existing && fromCrawl) {
          // 一个 URL 可以出现在多份训练题单里。已有工作目录和主归属保持不变。
          if (incoming.listKey && existing.listKey && existing.listKey !== incoming.listKey) {
            incoming.collections = [...new Set([...(existing.collections || []), incoming.listKey])];
            for (const key of ['listKey', 'listName', 'listFolder', 'listKind', 'listUrl']) delete incoming[key];
          }
          if (!incoming.tests?.length) delete incoming.tests;
          if (existing.customTitle) delete incoming.title;
        }
        let assignedId = existing?.id || id;
        if (!existing) reserved ??= this.reservedProblemIds();
        if (!existing && (!isPositiveId(id) || ids.has(id) || reserved.has(id))) {
          while (ids.has(next) || reserved.has(next)) next = next === Number.MAX_SAFE_INTEGER ? 1 : next + 1;
          assignedId = next;
        }
        const record = cleanProblem({
          ...existing, ...incoming, id: assignedId, source: existing?.source || incoming.source || 'user',
          createdAt: existing?.createdAt || incoming.createdAt || Date.now(),
        });
        if (!existing) index = list.length;
        list[index] = record;
        indexRecord(record, index);
        return { problem: record, created: !existing };
      });
      this._write(this.userFile, list);
      this._index = null;
      this._problems = list;
      return results;
    });
  }

  removeProblem(id) {
    return this.transaction(() => {
      const list = this.problems().filter((p) => p.id !== Number(id));
      if (list.length === this.problems().length) return false;
      this.saveProblems(list);
      return true;
    });
  }

  // ===== 题单（比赛 / 训练 / 自定义题单） =====

  lists() {
    if (this._lists) return this._lists;
    const raw = this._read(this.listsFile, []);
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
          folder: listFolder(item.folder, key),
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

  // 题库树、悬停提示和检索共用同一版键名映射。
  listRegistry() {
    const lists = this.lists();
    if (this._registry?.lists !== lists) this._registry = { lists, map: listRegistry(lists) };
    return this._registry.map;
  }

  saveLists(list) {
    this._write(this.listsFile, Array.isArray(list) ? list : []);
    this._lists = Array.isArray(list) ? list.slice() : [];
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
      folder: listFolder(info?.folder || existing?.folder, key),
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
    const key = String(listKey == null ? '' : listKey).trim();
    if (!key || !this.getProblem(problemId)) return null;
    return this.updateProblem(problemId, (problem) => problem.listKey === key ? {} : {
      collections: [...new Set([...(problem.collections || []), key])],
    });
  }

  /** 把题目从某个额外题单中移出（不影响来源题单）。 */
  removeProblemFromCollection(problemId, listKey) {
    const key = String(listKey == null ? '' : listKey).trim();
    if (!key || !this.getProblem(problemId)) return null;
    return this.updateProblem(problemId, (problem) => ({
      collections: (problem.collections || []).filter((item) => item !== key),
    }));
  }

  // ===== 自定义文件夹（题库侧边栏「按文件夹」分组，可多级嵌套） =====

  folders() {
    if (this._folders) return this._folders;
    const raw = this._read(this.foldersFile, []);
    this._folders = normalizeFolders(raw);
    return this._folders;
  }

  saveFolders(list) {
    const normalized = normalizeFolders(list);
    this._write(this.foldersFile, normalized);
    this._folders = normalized;
    return normalized;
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
    const moved = descendantIds(this.folders(), folder.id);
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
    return this.transaction(() => this._removeFolder(id));
  }

  _removeFolder(id) {
    const target = this.getFolder(id);
    if (!target) return null;
    const removed = descendantIds(this.folders(), target.id);
    let cleared = 0;
    const problems = this.problems().map((problem) => {
      if (problem.folderId && removed.has(problem.folderId)) {
        cleared += 1;
        const { folderId, ...rest } = problem;
        return cleanProblem(rest);
      }
      return problem;
    });
    if (this.repository.errors.has(this.userFile)) throw this.repository.errors.get(this.userFile);
    this.saveFolders(this.folders().filter((folder) => !removed.has(folder.id)));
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
    return segments.length ? checkedLibraryPath(this.root, path.join(this.workRoot, ...segments)) : '';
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
    if (!this.getProblem(problemId)) return null;
    const target = String(folderId == null ? '' : folderId).trim();
    return this.updateProblem(problemId, () => ({ folderId: target && this.getFolder(target) ? target : '' }));
  }

  // ===== 工作目录 =====

  workDirName(problem) {
    return `${problem.id}_${slugify(problem.title)}`;
  }

  /** 题目所属文件夹：爬自题单时放入 .att/work/<题单文件夹>/，否则直接放 .att/work/ 下。 */
  workListFolder(problem) {
    const key = problem && problem.listKey ? String(problem.listKey).trim() : '';
    if (!key) return '';
    return listFolder(problem.listFolder, key);
  }

  workDirFor(problem) {
    if (!isPositiveId(Number(problem?.id))) throw new Error('题目编号无效，无法定位工作目录。');
    // 自定义文件夹优先：放入自定义文件夹后工作目录跟着移动到 .att/work/<文件夹路径>/ 下
    const folderSegments = problem && problem.folderId ? this.folderSegments(problem.folderId) : [];
    const parts = folderSegments.length ? folderSegments : [this.workListFolder(problem)];
    return checkedLibraryPath(this.root, path.join(this.workRoot, ...parts, this.workDirName(problem)));
  }

  findWorkDir(id, { index, problem = this.getProblem(id) } = {}) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return null;
    if (problem) {
      const exact = this.workDirFor(problem);
      if (fs.existsSync(exact)) return exact;
    }
    return (index || this.indexWorkDirs(numeric)).get(numeric) || null;
  }
  indexWorkDirs(stopAt) { return indexWorkDirs(this.root, this.workRoot, stopAt); }

  // ===== 做题记录 =====

  progressSnapshot() {
    return this.repository.snapshot(this.progressFile);
  }

  writeProgressSnapshot(expected, text) {
    this.repository.writeSnapshot(this.progressFile, expected, text);
    this._progress = null;
  }

  loadProgress() {
    if (this._progress) return this._progress;
    const raw = this._read(this.progressFile, null, validProgress);
    this._progress = {
      ...(raw?.migrations ? { migrations: raw.migrations } : {}),
      problems: raw && typeof raw.problems === 'object' && raw.problems ? raw.problems : {},
      runs: Array.isArray(raw && raw.runs) ? raw.runs : [],
      contests: raw?.contests || [],
      activity: raw && typeof raw.activity === 'object' && raw.activity ? raw.activity : {},
    };
    return this._progress;
  }

  saveProgress(progress) {
    this._write(this.progressFile, progress);
    this._progress = { ...progress };
  }

  /**
   * 记录一次「运行全部测试」。全部通过（verdict === 'AC'）时标记该题为已通过。
   */
  recordRun(input) {
    return this.transaction(() => this._recordRun(input));
  }
  _recordRun(input) {
    const result = recordRun(this.loadProgress(), input);
    this.saveProgress(result.progress);
    return result;
  }

  isSolved(id) {
    const entry = this.loadProgress().problems[String(id)];
    return !!(entry && entry.solved);
  }

  /** 记录题目最近打开时间（侧边栏「最近使用」排序使用）。 */
  recordOpened(id) {
    return this.transaction(() => this._recordOpened(id));
  }

  _recordOpened(id) {
    const numeric = Number(id);
    if (!isPositiveId(numeric)) return;
    const old = this.loadProgress();
    const progress = { ...old, problems: { ...old.problems } };
    const key = String(numeric);
    const entry = { solved: false, attempts: 0, solvedAt: null, ...progress.problems[key] };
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
  withLibraryLock,
  checkedLibraryPath,
  todayKey,
  isPositiveId,
  slugify,
  cleanTests,
  cleanProblem,
  sourceGroupOf,
  computeStreak,
  MAX_TESTS,
  MAX_RUNS,
};
