'use strict';

const { descendantIds } = require('../core/folders');
const { originOf } = require('../core/problem-origin');

// 目录移动可能等待编辑器。前后各校验一次，不在等待中占用题库锁。
async function moveAndCommit({ store, disk, move, log }, from, to, validate, commit) {
  store.refreshIfChanged();
  validate();
  const moving = from !== to && disk.exists(from);
  if (moving) await move(from, to);
  try {
    return store.transaction(() => {
      validate();
      return commit();
    });
  } catch (error) {
    if (moving) {
      try { await move(to, from); }
      catch (restore) { log('目录回迁失败，请检查 ' + to + '：' + restore.message); }
    }
    throw error;
  }
}

function changeFolder(access, folder, from, to, change) {
  const { store } = access;
  const validate = () => {
    const latest = store.getFolder(folder.id);
    if (!latest || latest.name !== folder.name || latest.parentId !== folder.parentId ||
        latest.scope !== folder.scope || store.folderDiskDir(folder.id) !== from) {
      throw new Error('原文件夹已变化，请刷新后重试。');
    }
    if (change.parentId && (!store.getFolder(change.parentId) ||
        store.folderChain(change.parentId).some(item => item.id === folder.id))) {
      throw new Error('目标文件夹已变化，请刷新后重试。');
    }
  };
  return moveAndCommit(access, from, to, validate, () => {
    if (change.name) store.renameFolder(folder.id, change.name);
    else store.setFolderParent(folder.id, change.parentId);
    if (store.folderDiskDir(folder.id) !== to) throw new Error('目标目录已变化，请刷新后重试。');
  });
}

function deletionPlan(store, id) {
  const ids = descendantIds(store.folders(), id);
  const folders = store.folders().filter(item => ids.has(item.id));
  const members = store.problems().filter(item => ids.has(item.folderId)).map(item => [item.id, item.folderId, item.source_url]);
  const dir = store.folderDiskDir(id);
  return { id, dir, count: members.length, children: folders.length - 1, revision: JSON.stringify([dir, folders, members]) };
}

function confirmDeletion(store, plan) {
  return store.transaction(() => {
    if (deletionPlan(store, plan.id).revision !== plan.revision) {
      throw new Error('文件夹或其中的题目已变化，请刷新后重新确认。');
    }
    return store.removeFolder(plan.id);
  });
}

function renameList(access, { list, inferred, name, folder, from, to }) {
  const { store } = access;
  const validate = () => {
    const latest = store.getList(list.key);
    if (inferred ? latest : !latest || latest.folder !== list.folder || latest.name !== list.name) {
      throw new Error('题单已变化，请刷新后重试。');
    }
    if (store.lists().some(item => item.key !== list.key && (item.name === name || item.folder === folder))) {
      throw new Error('目标名称或目录已被其他题单占用，请刷新后重试。');
    }
  };
  return moveAndCommit(access, from, to, validate, () => {
    store.ensureList({ ...(store.getList(list.key) || list), name, folder });
    const problems = store.problems();
    if (problems.some(item => item.listKey === list.key)) {
      store.saveProblems(problems.map(item =>
        item.listKey === list.key ? { ...item, listName: name, listFolder: folder } : item));
    }
    return store.problems().filter(item => {
      if (item.listKey) return item.listKey === list.key;
      const origin = originOf(item);
      return origin.hasContest && origin.contestKey === list.key;
    });
  });
}

module.exports = { changeFolder, deletionPlan, confirmDeletion, renameList };
