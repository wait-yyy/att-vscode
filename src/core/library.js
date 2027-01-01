'use strict';

// 同一系统用户共用一份 ATT 数据。旧库只读，完整工作目录快照与合并记录可追溯。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { Store, readJson, writeJson, withLibraryLock, checkedLibraryPath, MAX_RUNS } = require('./store');
const { updateWorkdir } = require('./workspace');

const INDEX_FILES = ['problems.json', 'progress.json', 'lists.json', 'folders.json'];

function libraryRoot(configured, home = os.homedir()) {
  const raw = String(configured || '').trim();
  if (!raw) return path.join(home, '.att');
  if (!path.isAbsolute(raw)) throw new Error('att.storage.path 需要绝对路径，留空使用用户主目录下的 .att。');
  return path.resolve(raw);
}

function samePath(a, b) {
  return path.relative(path.resolve(a), path.resolve(b)) === '';
}

function includesPath(root, file) {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

// 新库可能还不存在。先解析已有父目录的联接，避免将快照递归复制进旧库。
function canonicalDestination(destination) {
  const absolute = path.resolve(destination);
  let existing = absolute;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) throw new Error(`找不到题库所在磁盘：${absolute}`);
    existing = parent;
  }
  return path.resolve(fs.realpathSync(existing), path.relative(existing, absolute));
}

function migrationDirectory(destination, source) {
  const full = path.resolve(source);
  const id = crypto.createHash('sha256').update(process.platform === 'win32' ? full.toLowerCase() : full).digest('hex').slice(0, 16);
  return path.join(destination, 'migrations', id);
}

function migrationReport(destination, source) {
  return path.join(migrationDirectory(destination, source), 'report.json');
}

function pendingMigration(root, dir) {
  if (samePath(dir, root) || !fs.existsSync(path.join(dir, 'problems.json'))) return false;
  const source = fs.realpathSync(dir);
  return !samePath(source, root) && !fs.existsSync(migrationReport(root, source));
}

function legacyRoot(selected) {
  const root = path.resolve(selected);
  for (const candidate of [root, path.join(root, '.att')]) {
    if (fs.existsSync(path.join(candidate, 'problems.json'))) return candidate;
  }
  return null;
}

// 不跟随符号链接、目录联接，也不覆盖目标已有文件。
function copyFiles(source, target, { skipCache = false, skipped = [] } = {}) {
  const stat = fs.lstatSync(source, { throwIfNoEntry: false });
  if (!stat) return;
  const occupied = fs.lstatSync(target, { throwIfNoEntry: false });
  if (occupied && (!stat.isDirectory() || !occupied.isDirectory())) {
    // 也不沿目标库中的链接或目录联接写入其他位置。
    skipped.push(source);
    return;
  }
  if (stat.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const name of fs.readdirSync(source)) {
      if (skipCache && name === '.cph') continue;
      copyFiles(path.join(source, name), path.join(target, name), { skipCache, skipped });
    }
  } else if (stat.isFile()) {
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  } else {
    skipped.push(source);
  }
}

function mergeProgress(target, source, mapping) {
  for (const [oldId, id] of mapping) {
    const entry = source.problems[oldId];
    if (!entry) continue;
    const current = target.problems[id] || {};
    const latest = (entry.lastAt || '') > (current.lastAt || '') ? entry : current;
    target.problems[id] = {
      ...current, ...entry, ...latest,
      solved: !!(entry.solved || current.solved),
      solvedAt: [entry.solvedAt, current.solvedAt].filter(Boolean).sort()[0] || null,
      attempts: Number(entry.attempts || 0) + Number(current.attempts || 0),
      lastOpenedAt: [entry.lastOpenedAt, current.lastOpenedAt].filter(Boolean).sort().pop(),
    };
  }
  const runs = source.runs.filter((run) => mapping.has(Number(run.problemId)))
    .map((run) => ({ ...run, problemId: String(mapping.get(Number(run.problemId))) }));
  target.runs = [...target.runs, ...runs].sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-MAX_RUNS);
  for (const [date, day] of Object.entries(source.activity)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) continue;
    const current = target.activity[date] || {};
    target.activity[date] = {
      runs: Number(current.runs || 0) + Number(day.runs || 0),
      solved: Number(current.solved || 0) + Number(day.solved || 0),
    };
  }
  return target;
}

function mergeFolders(store, old) {
  const ids = new Map();
  for (const folder of old.folders()) {
    for (const part of old.folderChain(folder.id)) {
      if (ids.has(part.id)) continue;
      const parent = ids.get(part.parentId) || '';
      const match = store.folders().find((f) => f.parentId === parent && f.scope === part.scope && f.name === part.name);
      const saved = match || store.createFolder(part.name, parent, part.scope);
      ids.set(part.id, saved.id);
    }
  }
  return ids;
}

function mergeProblems(store, old, report, options, key) {
  const oldDirs = old.indexWorkDirs();
  const targetDirs = store.indexWorkDirs();
  const usedIds = store.reservedProblemIds(targetDirs);
  const urls = new Map();
  const manual = new Map();
  for (const problem of store.problems()) {
    usedIds.add(problem.id);
    if (problem.source_url) urls.set(problem.source_url, problem);
    if (problem.migrationOrigin) manual.set(problem.migrationOrigin, problem);
  }
  const occupied = new Set(usedIds);
  for (const problem of old.problems()) usedIds.add(problem.id);
  for (const list of old.lists()) {
    if (!store.getList(list.key)) store.ensureList(list);
  }
  const folders = mergeFolders(store, old);
  let nextId = 1;
  const incoming = old.problems().map((problem) => {
    const list = store.getList(problem.listKey);
    // 仅在同一来源重试时复用无 URL 的手动题，不能按标题合并用户的两份不同题目。
    const origin = `${key}:${problem.id}`;
    const existing = problem.source_url ? urls.get(problem.source_url) : manual.get(origin);
    if (existing) {
      const extra = [...(existing.collections || []), ...(problem.collections || []), problem.listKey]
        .filter((key) => key && key !== existing.listKey);
      const merged = { ...existing, collections: [...new Set(extra)] };
      if (problem.source_url) urls.set(problem.source_url, merged);
      return merged;
    }
    const record = { ...problem, folderId: folders.get(problem.folderId), listFolder: list?.folder || problem.listFolder };
    // 无 URL 也不能让两个工作区的同号手动题相互覆盖。
    if (occupied.has(problem.id)) {
      while (usedIds.has(nextId)) nextId++;
      record.id = nextId++;
    }
    if (problem.source_url) urls.set(problem.source_url, record);
    else record.migrationOrigin = origin;
    return record;
  });

  const saved = store.upsertProblems(incoming);
  const mapping = new Map();
  saved.forEach(({ problem, created }, index) => {
    const source = old.problems()[index];
    mapping.set(source.id, problem.id);
    if (created) report.added++;
    else report.merged++;
    const dir = old.findWorkDir(source.id, { index: oldDirs, problem: source });
    if (!dir) return;
    const target = store.workDirFor(problem);
    if (fs.existsSync(target) || (!created && targetDirs.has(problem.id))) {
      report.preserved.push({ id: source.id, directory: path.relative(old.root, dir) });
      return;
    }
    // 复制中断时不留下半份可打开的题目。快照中的原始代码始终保留。
    const staging = fs.mkdtempSync(path.join(path.dirname(old.root), 'work-'));
    copyFiles(dir, staging, { skipCache: true, skipped: report.skipped });
    updateWorkdir(staging, problem, { ...options, writeCphCache: false });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(staging, target);
    targetDirs.set(problem.id, target);
    if (options.writeCphCache !== false) updateWorkdir(target, problem, options);
    report.copied++;
  });
  report.ids = Object.fromEntries(mapping);
  return mapping;
}

/**
 * 复制旧库并按 URL 合并。一次迁移以旧目录的规范路径为标识，重复运行不重复累计进度。
 * 先备份源文件与已有索引，进度与来源标记同一次落盘，失败可重试。
 */
function migrateLibrary(destination, source, options = {}) {
  const root = canonicalDestination(destination);
  const from = fs.realpathSync(source);
  if (includesPath(from, root) || includesPath(root, from)) throw new Error('新旧题库目录相同或相互包含，已跳过。');
  const reportPath = checkedLibraryPath(root, migrationReport(root, from));
  const previous = readJson(reportPath, null);
  if (previous) return { ...previous, repeated: true };
  if (!fs.existsSync(path.join(from, 'problems.json'))) throw new Error('没有找到旧题库的 problems.json。');
  const dir = path.dirname(reportPath);
  const snapshot = path.join(dir, 'original');
  const report = { source: from, at: new Date().toISOString(), added: 0, merged: 0, copied: 0, preserved: [], skipped: [] };
  return withLibraryLock(root, () => {
    const done = readJson(reportPath, null);
    if (done) return { ...done, repeated: true };
    const store = new Store({ root });
    const progress = store.loadProgress();
    const key = path.basename(dir);
    if (progress.migrations?.[key]) {
      const saved = progress.migrations[key];
      writeJson(reportPath, saved);
      return { ...saved, repeated: true };
    }
    store.problems();
    store.lists();
    store.folders();
    checkedLibraryPath(root, snapshot);
    fs.mkdirSync(snapshot, { recursive: true });
    const before = checkedLibraryPath(root, path.join(dir, 'before'));
    fs.mkdirSync(before, { recursive: true });
    for (const name of INDEX_FILES) copyFiles(path.join(root, name), path.join(before, name));
    // 上次若在复制阶段中断，不在残缺快照上覆盖，重试时使用新的子目录。
    const snap = fs.readdirSync(snapshot).length ? fs.mkdtempSync(path.join(dir, 'retry-')) : snapshot;
    report.snapshot = path.basename(snap);
    for (const name of [...INDEX_FILES, 'work', 'templates', 'standalone', 'kouhu-history.json']) {
      copyFiles(path.join(from, name), path.join(snap, name), { skipped: report.skipped });
    }
    if (!fs.existsSync(path.join(snap, 'problems.json'))) throw new Error('无法复制旧题库索引，已中止。');
    const old = new Store({ root: snap });
    // 修改全局索引前先验证全部旧索引。
    old.problems();
    old.folders();
    old.lists();
    old.loadProgress();
    const mapping = mergeProblems(store, old, report, options, key);
    for (const name of ['templates', 'standalone', 'kouhu-history.json']) {
      copyFiles(path.join(snap, name), path.join(root, name), { skipped: report.skipped });
    }
    const merged = mergeProgress(progress, old.loadProgress(), mapping);
    merged.migrations = { ...merged.migrations, [key]: report };
    store.saveProgress(merged);
    writeJson(reportPath, report);
    return report;
  });
}

module.exports = { pendingMigration, libraryRoot, legacyRoot, samePath, includesPath, migrationReport, migrateLibrary, mergeProgress };
