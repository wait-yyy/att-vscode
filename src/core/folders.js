'use strict';

function normalizeFolders(raw) {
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
  return list;
}

function descendantIds(folders, root) {
  const children = new Map();
  for (const { id, parentId } of folders) {
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(id);
  }
  const ids = new Set([root]);
  for (const id of ids) {
    for (const child of children.get(id) || []) ids.add(child);
  }
  return ids;
}

module.exports = { normalizeFolders, descendantIds };
