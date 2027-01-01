'use strict';

const path = require('node:path');
const { JsonRepository } = require('../infrastructure/storage/json-repository');
const { compileQuery, ProblemQueryError } = require('../core/problem-search');
const { SITE_INFO } = require('../core/problem-origin');
const { interactiveSearch, filterChoices } = require('./problem-search');

const pageSize = 40;
const sites = Object.entries(SITE_INFO).map(([id, meta]) => [id, meta.label]);
const canonical = name => name.trim().normalize('NFKC').toLowerCase();

function validate(query) {
  compileQuery(query);
  if (JSON.stringify(query).length > 16384) throw new ProblemQueryError('筛选条件过长，请减少选项。');
  return query;
}

function problemFilters(store) {
  const file = path.join(store.root, 'problem-filters.json');
  const repo = new JsonRepository(store.root);
  const read = () => repo.read(file, { version: 1, last: {}, plans: [] }, value =>
    value.version === 1 && Object.hasOwn(value, 'last') && Array.isArray(value.plans) &&
    value.plans.every(p => typeof p?.name === 'string' && p.name.trim()));
  const names = () => read().plans.map(p => p.name);
  const load = name => {
    const data = read();
    const plan = name === undefined ? { query: data.last } : data.plans.find(p => p.name === name);
    if (!plan) throw new ProblemQueryError('方案已删除，请重新选择。');
    try { return validate(plan.query); }
    catch { throw new ProblemQueryError('保存的条件已过期，请清空后重新筛选，或更新、删除旧方案。'); }
  };

  // 只在库锁内读改写筛选偏好，不把查询过程、选题框或题目记录放入事务。
  function write(action, name, query, current, expected) {
    if (!current()) return;
    repo.transaction(() => {
      if (!current()) return;
      const data = read();
      if (action === 'remember') {
        data.last = validate(query);
      } else {
        if (typeof name !== 'string' || !name.trim() || name.trim().length > 48 || /[\r\n]/.test(name)) {
          throw new ProblemQueryError('方案名称须为 1 至 48 个字符。');
        }
        name = name.trim();
        const index = data.plans.findIndex(p => canonical(p.name) === canonical(name));
        if (action === 'save') {
          if (index >= 0) throw new ProblemQueryError('已有同名方案，请改名或选择「更新」。');
          data.plans.push({ name, query: validate(query) });
        } else {
          if (index < 0 || data.plans[index].name !== name) throw new ProblemQueryError('方案已变化，请重新选择。');
          if (expected !== undefined && JSON.stringify(data.plans[index]) !== expected) {
            throw new ProblemQueryError('其他窗口已修改该方案，请重新加载。');
          }
          if (action === 'delete') data.plans.splice(index, 1);
          else if (action === 'update') data.plans[index].query = validate(query);
          else throw new ProblemQueryError('无法识别方案操作。');
        }
      }
      repo.write(file, data);
    });
  }

  async function search(query, current, progress, recheck = false) {
    validate(query);
    store.refreshIfChanged({ work: recheck && query.hasTests !== undefined });
    return interactiveSearch(store, query, current, progress);
  }
  const version = name => JSON.stringify(read().plans.find(p => p.name === name));
  return { load, names, write, search, version, choices: () => ({ oj: sites, ...filterChoices(store) }) };
}

function resultPage(result, page) {
  const { count, total, items, unknownTests } = result;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  if (!Number.isSafeInteger(page) || page < 0 || page >= pages) throw new ProblemQueryError('结果页已变化，请刷新。');
  return {
    page, pages, count, total, unknownTests,
    rows: items.slice(page * pageSize, (page + 1) * pageSize).map(({ problem, group, solved, testCount }) => ({
      id: problem.id, title: problem.title, group, solved, testCount, difficulty: problem.difficulty,
    })),
  };
}

// 比较原结果和重查结果时同时核对来源，不能靠同号替换选题。
function checkSelection(original, latest, ids) {
  const before = new Map(original.items.map(({ problem }) => [problem.id, problem.source_url]));
  const after = new Map(latest.items.map(({ problem }) => [problem.id, problem.source_url]));
  if (ids.some(id => !before.has(id) || !after.has(id) || before.get(id) !== after.get(id))) {
    throw new ProblemQueryError('所选题目已删除、来源变化或不再匹配，请重新筛选。');
  }
}

module.exports = { problemFilters, resultPage, checkSelection };
