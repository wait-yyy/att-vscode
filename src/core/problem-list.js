'use strict';

// 题库侧边栏的分类 / 排序逻辑（纯 Node，不依赖 vscode，可单测）。

const { sourceGroupOf } = require('./store');
const { originOf, listMemberships, SITE_ORDER } = require('./problem-origin');

const GROUP_MODES = ['source', 'list', 'origin', 'category', 'status', 'difficulty', 'tag', 'none'];
const SORT_MODES = ['recent', 'id', 'title', 'difficulty', 'tests'];
const DIFF_ORDER = { easy: 0, medium: 1, hard: 2 };
const DIFF_LABELS = { easy: '简单', medium: '中等', hard: '困难' };
const SOURCE_ORDER = ['Codeforces', '洛谷', 'AtCoder', '牛客', 'QOJ', 'HDU', 'VJudge', 'Companion', '导入', '其他'];

const GROUP_OPTIONS = [
  ['source', '按来源平台分组（默认）'],
  ['list', '按题单分组（比赛 / 训练题单 / 自定义题单）'],
  ['origin', '按网址分类（网站 › 比赛 / 题单 › 题目）'],
  ['category', '按自定义分类分组'],
  ['status', '按完成状态分组（未通过 / 已通过）'],
  ['difficulty', '按难度分组（简单 / 中等 / 困难）'],
  ['tag', '按算法标签分组（取第一个标签）'],
  ['none', '不分组（按排序平铺）'],
];

const SORT_OPTIONS = [
  ['recent', '最近使用 / 添加优先（默认）'],
  ['id', '按题目编号（从早到晚）'],
  ['title', '按标题'],
  ['difficulty', '按难度（简单 → 困难）'],
  ['tests', '按测试数量（多 → 少）'],
];

function normalizeGroupBy(value) {
  return GROUP_MODES.includes(value) ? value : 'source';
}

function normalizeSortBy(value) {
  return SORT_MODES.includes(value) ? value : 'recent';
}

function parseTime(value) {
  if (!value) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function progressEntry(progress, id) {
  if (!progress || !progress.problems) return {};
  const entry = progress.problems[String(id)];
  return entry && typeof entry === 'object' ? entry : {};
}

function isSolved(progress, id) {
  return !!progressEntry(progress, id).solved;
}

function recentTime(problem, progress) {
  const entry = progressEntry(progress, problem.id);
  return Math.max(parseTime(entry.lastOpenedAt), parseTime(problem.createdAt), 0);
}

function compareProblems(a, b, sortBy, progress) {
  switch (sortBy) {
    case 'id':
      return Number(a.id) - Number(b.id);
    case 'title':
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN') || Number(a.id) - Number(b.id);
    case 'difficulty': {
      const da = DIFF_ORDER[a.difficulty] === undefined ? 9 : DIFF_ORDER[a.difficulty];
      const db = DIFF_ORDER[b.difficulty] === undefined ? 9 : DIFF_ORDER[b.difficulty];
      return da - db || Number(a.id) - Number(b.id);
    }
    case 'tests': {
      const ta = Array.isArray(a.tests) ? a.tests.length : 0;
      const tb = Array.isArray(b.tests) ? b.tests.length : 0;
      return tb - ta || Number(a.id) - Number(b.id);
    }
    case 'recent':
    default: {
      const ta = recentTime(a, progress);
      const tb = recentTime(b, progress);
      if (tb !== ta) return tb - ta;
      return Number(b.id) - Number(a.id);
    }
  }
}

function groupLabelFor(problem, mode, solved) {
  switch (mode) {
    case 'category':
      return String(problem.category || '').trim() || '未分类';
    case 'status':
      return solved ? '已通过' : '未通过';
    case 'difficulty':
      return DIFF_LABELS[problem.difficulty] || '未分级';
    case 'tag': {
      const tag = Array.isArray(problem.tags) && problem.tags.length ? String(problem.tags[0] || '').trim() : '';
      return tag || '无标签';
    }
    case 'source':
    default:
      return sourceGroupOf(problem);
  }
}

function compareGroups(mode, a, b) {
  if (mode === 'source') {
    const ia = SOURCE_ORDER.indexOf(a.label);
    const ib = SOURCE_ORDER.indexOf(b.label);
    const ra = ia < 0 ? 999 : ia;
    const rb = ib < 0 ? 999 : ib;
    return ra - rb || a.label.localeCompare(b.label, 'zh-Hans-CN');
  }
  if (mode === 'status') {
    const order = { 未通过: 0, 已通过: 1 };
    return (order[a.label] === undefined ? 9 : order[a.label]) - (order[b.label] === undefined ? 9 : order[b.label]);
  }
  if (mode === 'difficulty') {
    const order = { 简单: 0, 中等: 1, 困难: 2, 未分级: 3 };
    return (order[a.label] === undefined ? 9 : order[a.label]) - (order[b.label] === undefined ? 9 : order[b.label]);
  }
  if (mode === 'category') {
    // 自定义分类按名称排序，「未分类」永远在最后。
    if (a.label === '未分类' && b.label !== '未分类') return 1;
    if (b.label === '未分类' && a.label !== '未分类') return -1;
    return a.label.localeCompare(b.label, 'zh-Hans-CN');
  }
  if (mode === 'tag') {
    if (a.label === '无标签' && b.label !== '无标签') return 1;
    if (b.label === '无标签' && a.label !== '无标签') return -1;
    return b.problems.length - a.problems.length || a.label.localeCompare(b.label, 'zh-Hans-CN');
  }
  return a.label.localeCompare(b.label, 'zh-Hans-CN');
}

function sortOriginSites(a, b) {
  const ia = SITE_ORDER.indexOf(a.site);
  const ib = SITE_ORDER.indexOf(b.site);
  const ra = ia < 0 ? 999 : ia;
  const rb = ib < 0 ? 999 : ib;
  return ra - rb || a.label.localeCompare(b.label, 'zh-Hans-CN');
}

function sortOriginChildren(a, b) {
  const singleA = a.label === '单题' || a.label === '未分类' ? 1 : 0;
  const singleB = b.label === '单题' || b.label === '未分类' ? 1 : 0;
  if (singleA !== singleB) return singleA - singleB;
  return a.label.localeCompare(b.label, 'zh-Hans-CN');
}

/** 网站 › 比赛 / 题单 › 题目：从题目 URL 前缀与题单字段推导三级结构。 */
function buildOriginGroups(sorted) {
  const sites = new Map();
  for (const problem of sorted) {
    const origin = originOf(problem);
    const siteLabel = origin.siteLabel || '其他';
    if (!sites.has(siteLabel)) sites.set(siteLabel, { label: siteLabel, site: origin.site, map: new Map(), problems: [] });
    const site = sites.get(siteLabel);
    site.problems.push(problem);
    const contestKey = origin.contestKey;
    if (!site.map.has(contestKey)) {
      site.map.set(contestKey, {
        id: (origin.site || 'other') + ':' + contestKey,
        label: origin.contestLabel || '单题',
        mode: 'origin',
        listKey: origin.list ? origin.list.key : '',
        folder: origin.list ? origin.list.folder : '',
        problems: [],
      });
    }
    site.map.get(contestKey).problems.push(problem);
  }
  return [...sites.values()]
    .sort(sortOriginSites)
    .map((site) => ({
      id: 'site:' + site.label,
      label: site.label,
      mode: 'origin',
      site: site.site,
      problems: site.problems,
      children: [...site.map.values()].sort(sortOriginChildren),
    }));
}

/** 题单分组：主题单（爬取来源）+ 额外保存的题单，一道题可同时出现在多个题单里。 */
function buildListGroups(sorted, lists) {
  const registry = new Map();
  for (const item of Array.isArray(lists) ? lists : []) {
    if (item && item.key) registry.set(item.key, item);
  }
  const groups = new Map();
  for (const problem of sorted) {
    let memberships = listMemberships(problem, lists);
    if (!memberships.length) memberships = [{ key: '__unfiled__', name: '未归类', folder: '' }];
    for (const member of memberships) {
      if (!groups.has(member.key)) {
        const reg = registry.get(member.key);
        groups.set(member.key, {
          id: member.key,
          label: member.name || (reg && reg.name) || member.key,
          mode: 'list',
          listKey: member.key === '__unfiled__' ? '' : member.key,
          site: (reg && reg.site) || '',
          folder: member.folder || '',
          problems: [],
        });
      }
      groups.get(member.key).problems.push(problem);
    }
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.listKey && b.listKey) return 1;
    if (!b.listKey && a.listKey) return -1;
    const sa = SITE_ORDER.indexOf(a.site);
    const sb = SITE_ORDER.indexOf(b.site);
    const ra = sa < 0 ? 999 : sa;
    const rb = sb < 0 ? 999 : sb;
    return ra - rb || a.label.localeCompare(b.label, 'zh-Hans-CN');
  });
}

/**
 * 把题目列表整理成侧边栏分组。
 * @param {object[]} problems
 * @param {{ groupBy?: string, sortBy?: string, hideSolved?: boolean, progress?: object, lists?: object[] }} [options]
 * @returns {{ id: string, label: string, mode: string, problems: object[], children?: object[] }[]}
 */
function buildProblemTree(problems, options = {}) {
  const groupBy = normalizeGroupBy(options.groupBy);
  const sortBy = normalizeSortBy(options.sortBy);
  const hideSolved = options.hideSolved === true;
  const progress = options.progress || {};
  const list = (Array.isArray(problems) ? problems : []).filter((problem) => {
    if (!problem) return false;
    if (hideSolved && isSolved(progress, problem.id)) return false;
    return true;
  });
  const sorted = list.slice().sort((a, b) => compareProblems(a, b, sortBy, progress));
  if (groupBy === 'none') {
    return sorted.length ? [{ id: 'all', label: '', mode: 'none', problems: sorted }] : [];
  }
  if (groupBy === 'origin') return buildOriginGroups(sorted);
  if (groupBy === 'list') return buildListGroups(sorted, options.lists);
  const map = new Map();
  for (const problem of sorted) {
    const label = groupLabelFor(problem, groupBy, isSolved(progress, problem.id));
    if (!map.has(label)) map.set(label, []);
    map.get(label).push(problem);
  }
  const groups = [...map.entries()].map(([label, items]) => ({ id: label, label, mode: groupBy, problems: items }));
  groups.sort((a, b) => compareGroups(groupBy, a, b));
  return groups;
}

module.exports = {
  GROUP_MODES,
  SORT_MODES,
  GROUP_OPTIONS,
  SORT_OPTIONS,
  DIFF_LABELS,
  SOURCE_ORDER,
  normalizeGroupBy,
  normalizeSortBy,
  compareProblems,
  groupLabelFor,
  buildProblemTree,
  buildOriginGroups,
  buildListGroups,
};
