'use strict';

const { activityHeatmap } = require('../core/activity');
const { todayKey, MAX_RUNS } = require('../core/progress');
const { startContest, endContest } = require('../core/contest');
const { searchProblems } = require('./problem-search');
const { checkSelection } = require('./problem-filters');

function trainingState(store, selectedYear, now = new Date()) {
  const progress = store.loadProgress();
  const current = now.getFullYear();
  const years = new Set([current, current - 1]);
  for (const key of Object.keys(progress.activity)) {
    if (/^[1-9]\d{3}-\d\d-\d\d$/.test(key)) years.add(Number(key.slice(0, 4)));
  }
  const year = years.has(selectedYear) ? selectedYear : current;
  const recent = [];
  for (const run of progress.runs.slice(-MAX_RUNS).reverse()) {
    const date = run.date || todayKey(new Date(run.at));
    if (typeof date !== 'string' || !date.startsWith(year + '-')) continue;
    const { title, verdict, language, channel, at } = run;
    recent.push({ date, title, verdict, language, channel, at, id: Number(run.problemId) });
  }
  return {
    summary: store.getProgressSummary(now), today: todayKey(now),
    years: [...years].sort((a, b) => b - a),
    calendar: activityHeatmap(progress.activity, year), recent,
    contests: progress.contests,
  };
}

function contestChoices(store, query) {
  return choicesFrom(searchProblems(store, query));
}

function choicesFrom(result) {
  return result.items.map(({ problem: p, group, listNames, solved, testCount }) => ({
    id: p.id, label: p.title,
    description: [group, ...listNames].join(' · '),
    detail: `#${p.id} · ${testCount ?? p.tests.length} 组${testCount == null ? '原题样例' : '用例'} · ${solved ? '已通过' : '未通过'}`,
  }));
}

function updateContest(store, change) {
  return store.transaction(() => {
    const progress = store.loadProgress();
    const contests = change(progress.contests);
    store.saveProgress({ ...progress, contests });
    return contests[0];
  });
}

function begin(store, options, filter) {
  return updateContest(store, list => {
    if (filter) checkSelection(filter.result, searchProblems(store, filter.query), options.ids);
    return startContest(list, options, id => store.getProblem(id));
  });
}

function finish(store, id) {
  return updateContest(store, list => endContest(list, id));
}

module.exports = { trainingState, contestChoices, choicesFrom, begin, finish };
