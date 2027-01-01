'use strict';

// 弹窗前读取的对象只用来确认身份。写入时以锁内读到的最新记录为准。
function editProblem(store, original, edit) {
  return store.transaction(() => {
    const latest = store.getProblem(original.id);
    if (!latest || latest.source_url !== original.source_url) {
      throw new Error('原题已移除或来源已变化，请刷新后重试。');
    }
    return edit(latest);
  });
}

function changeCollection(store, original, { action, listKey, name }) {
  return editProblem(store, original, latest => {
    if (action === 'clear') {
      // 只移出弹窗打开时已知的题单，保留其他窗口刚添加的归属。
      const selected = new Set(original.collections);
      store.updateProblem(latest.id, { collections: (latest.collections || []).filter(key => !selected.has(key)) });
      return null;
    }
    const list = action === 'new' ? store.createList(name) : store.getList(listKey);
    if (!list) throw new Error('题单已变动，请刷新后重试。');
    if (action === 'new' || action === 'add') store.addProblemToCollection(latest.id, list.key);
    else if (action === 'remove') store.removeProblemFromCollection(latest.id, list.key);
    else throw new Error('无法识别题单操作');
    return list;
  });
}

function changeCategory(store, original, category) {
  return editProblem(store, original, latest => {
    if (latest.category !== original.category) throw new Error('原分类已变化，请刷新后重试。');
    return store.updateProblem(latest.id, { category });
  });
}

function removeProblem(store, original) {
  return editProblem(store, original, latest => {
    if (latest.title !== original.title) throw new Error('题目已改名，请刷新后重新确认。');
    return store.removeProblem(latest.id);
  });
}

module.exports = { changeCollection, changeCategory, removeProblem };
