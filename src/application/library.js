'use strict';

const path = require('node:path');
const { legacyRoot, migrationReport, migrateLibrary, pendingMigration } = require('../core/library');

// 仅检查宿主传入的可信目录，一次只迁移一个库，库之间允许窗口关闭。
function migrationCandidates(root, globalStorage, folders, offered) {
  const candidates = folders.map(folder => path.join(folder, '.att'));
  if (globalStorage) candidates.unshift(path.join(globalStorage, 'library'));
  return candidates.filter(dir => {
    if (offered.has(dir) || !pendingMigration(root, dir)) return false;
    offered.add(dir);
    return true;
  });
}

async function importLibraries(root, sources, { active, onSource, workdirOptions, log }) {
  const errors = [];
  let added = 0, merged = 0, repeated = 0;
  for (const source of sources) {
    if (!active()) break;
    onSource(source);
    try {
      const folder = legacyRoot(source);
      if (!folder) throw new Error('未找到 problems.json');
      const result = migrateLibrary(root, folder, workdirOptions());
      if (result.repeated) repeated++;
      else {
        added += result.added;
        merged += result.merged;
      }
      log(`[迁移] ${source} · ${result.repeated ? '已导入，跳过' : '完成'} · ${migrationReport(root, result.source)}`);
    } catch (error) {
      errors.push(`${source}：${error.message}`);
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { errors, added, merged, repeated };
}

module.exports = { migrationCandidates, importLibraries };
