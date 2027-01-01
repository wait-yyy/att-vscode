'use strict';

const { todayKey } = require('./progress');

// 全年数据依据本地日历逐日推算，夏令时切换时一天不一定有 24 小时。
function activityHeatmap(activity, year = new Date().getFullYear()) {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) throw new Error('年份应为四位整数。');
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, runs: 0, solved: 0, activeDays: 0 }));
  const totals = { runs: 0, solved: 0, activeDays: 0 };
  const days = [];
  const cursor = new Date(year, 0, 1, 12);
  const offset = (cursor.getDay() + 6) % 7;
  while (cursor.getFullYear() === year) {
    const date = todayKey(cursor);
    const entry = activity[date];
    const runs = count(entry?.runs);
    const solved = count(entry?.solved);
    days.push({ date, runs, solved });
    for (const sum of [months[cursor.getMonth()], totals]) {
      sum.runs += runs;
      sum.solved += solved;
      if (runs > 0) sum.activeDays++;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return { year, offset, days, months, totals };
}

function count(n) {
  return Number.isSafeInteger(Number(n)) && Number(n) > 0 ? Number(n) : 0;
}

module.exports = { activityHeatmap, count };
