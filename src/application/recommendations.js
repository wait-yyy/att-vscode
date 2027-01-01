'use strict';

const { chat, parseJsonResponse } = require('../core/ai');
const { RecommendationError, preferences, rankProblems, rankingMessages, reorder, fold } = require('../core/recommendations');
const { snapshot } = require('./problem-search');
const { choicesFrom, begin } = require('./training');

const pause = () => new Promise(resolve => setImmediate(resolve));
const changed = () => new RecommendationError('题库或练习记录已变化，请重新推荐。');

async function applyRanking(result, options, ai, current, checkSnapshot) {
  try {
    const config = await ai.ready();
    if (!current()) return;
    if (!config) return result.notes.push('AI 未配置，使用本地排序。');
    checkSnapshot();
    const text = await chat(ai.llm, config, rankingMessages(result.candidates, options), 1024);
    if (!current()) return;
    const order = reorder(result.candidates, parseJsonResponse(text));
    if (order) {
      result.candidates = order.candidates;
      result.notes.push('AI 排序采纳 ' + order.accepted + ' 个有效编号，其余按本地顺序补齐。');
    } else result.notes.push('AI 未返回有效候选，使用本地排序。');
  } catch (error) {
    if (error instanceof RecommendationError) throw error;
    result.notes.push('AI 排序未完成，使用本地排序。');
  }
}

function recommendations(store, ai) {
  function read() {
    store.refreshIfChanged({ work: false });
    const state = snapshot(store);
    if (store.repository.errors.size) throw new RecommendationError('无法完整读取题库，请检查存储状态后重试。');
    return state;
  }

  async function generate(input, current, report) {
    const options = preferences(input);
    report('正在读取本地题库…');
    await pause();
    if (!current()) return;
    // snapshot 会原地替换进度缓存，固化本轮引用再分批读取。
    const { rows, progress, practice } = read();
    const checkpoint = async (done, total, scoring) => {
      if (!current()) return false;
      report((scoring ? '正在排序' : '正在核对练习') + ' · ' + done + ' / ' + total);
      await pause();
      return current();
    };
    const result = await rankProblems({ rows, progress, practice }, options, checkpoint);
    if (!result || !current()) return;
    const checkSnapshot = () => {
      const latest = read();
      if (latest.rows !== rows || latest.progress !== progress) throw changed();
    };
    if (options.ai && result.candidates.length) {
      report('正在请求 AI 排序…');
      await applyRanking(result, options, ai, current, checkSnapshot);
    }
    if (!current()) return;
    checkSnapshot();
    const items = result.candidates.map(({ row: { problem, group, listNames }, signals }) =>
      ({ problem, group, listNames, solved: signals.solved }));
    const preview = {
      count: options.count, total: result.total, notes: result.notes,
      rows: result.candidates.map(({ row: { problem }, reason }) => ({ id: problem.id, title: problem.title, reason })),
    };
    return { preview, items, root: store.root };
  }

  function checked(plan, ids) {
    if (plan.root !== store.root) throw changed();
    if (!Array.isArray(ids) || !ids.length || ids.length > plan.preview.count || new Set(ids).size !== ids.length) {
      throw new RecommendationError('请在目标数量内勾选不同的候选题。');
    }
    read();
    return ids.map(id => {
      const item = Number.isSafeInteger(id) && plan.items.find(row => row.problem.id === id);
      if (!item) throw new RecommendationError('请选择本次预览中的题目。');
      const p = store.getProblem(id), old = item.problem;
      if (!p || p.source_url !== old.source_url || p.title !== old.title || p.createdAt !== old.createdAt ||
          p.difficulty !== old.difficulty || JSON.stringify(p.tags) !== JSON.stringify(old.tags)) throw changed();
      return { ...item, problem: p };
    });
  }

  function create(plan, ids, input, current) {
    if (typeof input !== 'string' || !input.trim() || input.trim().length > 50 || /[\x00-\x1f]/.test(input)) {
      throw new RecommendationError('请输入 1 至 50 个字符的新题单名称。');
    }
    const name = input.trim();
    return store.transaction(() => {
      if (!current()) throw changed();
      checked(plan, ids);
      const key = fold(name);
      const same = label => fold(label) === key;
      if (store.lists().some(list => same(list.name)) || snapshot(store).rows.some(row => row.listNames.some(same))) {
        throw new RecommendationError('已有同名题单，请换一个名称。');
      }
      const list = store.createList(name);
      // 旧题库中可能残留未登记的来源键或额外归属，不能把这些题隐式并入。
      if (store.problems().some(p => p.listKey === list.key || p.collections?.includes(list.key))) {
        throw new RecommendationError('该名称与旧题单归属冲突，请换一个名称。');
      }
      const selected = new Set(ids);
      store.saveProblems(store.problems().map(p => selected.has(p.id)
        ? { ...p, collections: [...(p.collections || []), list.key] } : p));
      return list;
    });
  }

  function start(plan, selected, options, current) {
    return store.transaction(() => {
      if (!current()) throw changed();
      if (!options.ids.every(id => selected.includes(id))) throw new RecommendationError('选题超出已勾选范围。');
      checked(plan, options.ids);
      // 沿用 begin 的进行中比赛、时长、数量和题目存在性校验，复用同一个库锁。
      return begin(store, options);
    });
  }

  return {
    generate, create, start,
    topics: () => [...new Set(read().rows.flatMap(row => row.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    checkOpen: (plan, id) => checked(plan, [id]),
    choices: (plan, ids) => choicesFrom({ items: checked(plan, ids) }).map(item => ({ ...item, picked: true })),
  };
}

module.exports = { recommendations };
