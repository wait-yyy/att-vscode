'use strict';

const { isDeepStrictEqual } = require('node:util');
const { validProgress } = require('../core/progress');
const { analyzeCalibration, summarize } = require('../core/calibration');
const backups = require('../infrastructure/storage/progress-backups');

// 只把可展示的原因交给控制器，不回显文件内容或 JSON 解析错误。
class CalibrationError extends Error {}

function parseProgress(text) {
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (value && typeof value === 'object' && !Array.isArray(value) && validProgress(value)) return value;
  } catch { /* 统一报告损坏，禁止使用空进度覆盖 */ }
  throw new CalibrationError('进度格式无效，请保留原文件并检查 progress.json 或所选备份。');
}

function verifiedBackup(root, name) {
  try {
    return backups.readBackup(root, name);
  } catch {
    throw new CalibrationError('备份损坏、无法读取或不属于当前题库。请重新选择本库的备份。');
  }
}

function restoreDays(current, days, backup) {
  const previous = parseProgress(backup.before);
  const activity = { ...current.activity };
  const affected = new Map(backup.changes.map(({ period, ids }) => [period, ids]));
  for (const row of days) {
    row.after = row.before;
    if (!affected.has(row.period)) continue;
    const solved = previous.activity?.[row.period]?.solved;
    if (!Number.isSafeInteger(solved) || solved < 0) throw new CalibrationError('备份中的首过数无效。');
    row.after = solved;
    row.ids = affected.get(row.period);
    row.status = '恢复';
    row.reason = '核对整份进度后，恢复备份中的当日首过数';
    activity[row.period] = { ...activity[row.period], solved };
  }
  // 即使备份校验和正确，也不能借恢复修改成绩、比赛、迁移标记或未知字段。
  if (!isDeepStrictEqual({ ...current, activity }, previous)) {
    throw new CalibrationError('备份包含首过数以外的差异，已停止恢复。');
  }
  return backup.before;
}

function preview(store, name) {
  const { root } = store;
  const library = backups.libraryId(root);
  const snapshot = store.progressSnapshot();
  const current = snapshot.version ? parseProgress(snapshot.text) : {};
  const backup = name ? verifiedBackup(root, name) : null;
  if (backup && backups.digest(snapshot.text) !== backup.data.afterHash) {
    throw new CalibrationError('备份对应的操作后进度已变化。为保留新增成绩、比赛和迁移信息，已停止恢复。');
  }
  const { days, unresolved } = analyzeCalibration(current);
  let next;
  if (backup) next = restoreDays(current, days, backup.data);
  else {
    const activity = { ...current.activity };
    for (const row of days) {
      if (row.before !== row.after) activity[row.period] = { ...activity[row.period], solved: row.after };
    }
    next = JSON.stringify({ ...current, activity }, null, 2) + '\n';
  }
  const changes = days.filter(row => row.before !== row.after).map(({ period, ids }) => ({ period, ids }));
  const totals = summarize(days);

  // 快照和写入内容仅留在本次预检闭包，控制器和命令参数不能指定进度或路径。
  function apply(active) {
    if (!changes.length) return;
    const check = () => {
      if (!active() || store.root !== root || !library || backups.libraryId(root) !== library) {
        throw new CalibrationError('题目、题库或窗口已变化，请重新预览。');
      }
    };
    check();
    return store.transaction(() => {
      check();
      const latest = store.progressSnapshot();
      if (latest.version !== snapshot.version || latest.text !== snapshot.text) {
        throw new CalibrationError('预览后进度已更新，请重新预览。');
      }
      if (backup && verifiedBackup(root, name).checksum !== backup.checksum) {
        throw new CalibrationError('备份已变更，请重新预览。');
      }
      let saved;
      try {
        saved = backups.createBackup(root, library, snapshot.text, next, changes);
      } catch {
        throw new CalibrationError('备份写入或回读校验失败，未修改进度。请检查空间和权限后重新预览。');
      }
      check();
      store.writeProgressSnapshot(snapshot, next);
      return saved;
    });
  }
  return { root, name, days, totals, unresolved, changeCount: changes.length, apply };
}

module.exports = { preview, listBackups: store => backups.listBackups(store.root), CalibrationError };
