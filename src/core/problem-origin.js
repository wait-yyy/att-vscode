'use strict';

// 题目网址分类与题单文件夹命名（纯 Node，不依赖 vscode，可单测）。
//
// 两类概念：
//   1. 网址分类（origin）：从题目 source_url 的“前缀”直接推导 网站 / 比赛（题单）/ 题目 三级结构；
//      只用于侧边栏分组与描述，不强制创建文件夹。
//   2. 题单成员（list）：爬取题单（比赛 / 训练 / 题单 / 题单集）时写入 problem.listKey 等字段，
//      工作目录放在 .att/work/<listFolder>/<id>_<slug>/；也可通过 collections 把题目额外保存到别的题单。

const catalog = require('../platforms/catalog');
const SITE_INFO = Object.fromEntries(catalog.sites.map(({ id, meta }) =>
  [id, { label: meta.label, short: meta.short.toLowerCase() }]));
// 题库原有顺序把仅浏览器提交的平台放在最后，命令选择器沿用注册顺序。
const SITE_ORDER = catalog.sites.slice().sort((a, b) => Number(b.meta.autoSubmit) - Number(a.meta.autoSubmit)).map(site => site.id);
const SOURCE_TO_SITE = Object.fromEntries(SITE_ORDER.map(id => [id, id]));

/** 网站 id → 展示名（含 Companion / 导入 / 其他 等非 OJ 来源）。 */
function siteLabelOf(site) {
  const id = String(site == null ? '' : site).trim();
  if (Object.hasOwn(SITE_INFO, id)) return SITE_INFO[id].label;
  if (id === 'companion') return 'Companion';
  if (id === 'import') return '导入';
  return '其他';
}

/** 网站来源专属文件夹在 .att/work 下的顶层目录名（例：nowcoder → 牛客）。 */
function siteScopeDirName(scope) {
  return safeDirName(siteLabelOf(scope), 'other');
}

/** lists 注册表 → key → 记录 的 Map。 */
function listRegistry(lists) {
  if (lists instanceof Map) return lists;
  const map = new Map();
  for (const item of Array.isArray(lists) ? lists : []) {
    if (item && item.key) map.set(String(item.key), item);
  }
  return map;
}

/**
 * 名称 → 安全的文件夹名（保留中文，去掉路径非法字符，最长 60 字符）。
 * 例：cf:contest:2278 → cf-contest-2278；DP 专项 → DP-专项
 */
function safeDirName(name, fallback = 'list') {
  const raw = String(name == null ? '' : name).trim();
  if (!raw) return fallback;
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.slice(0, 60).replace(/-+$/g, '') || fallback;
}

/**
 * 题单 key → 安全的文件夹名（保留中文，去掉路径非法字符，最长 60 字符）。
 * 例：cf:contest:2278 → cf-contest-2278；lg:training:12 → lg-training-12；custom:DP 专项 → custom-DP-专项
 */
function listFolderForKey(key) {
  const raw = String(key == null ? '' : key).trim();
  if (!raw) return '';
  return safeDirName(raw, 'list');
}

/**
 * 根据题目 / 题单 URL 推导网址分类信息。
 * kind：contest | gym | training | set | volume | single
 * 对单题链接也会推导出所属比赛（contestId / listKey），供「网站 › 比赛 › 题目」分组使用。
 * @param {string} rawUrl
 */
function classifyUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  const site = url && catalog.detect(url);
  if (!site) return null;
  const { plan, ...fields } = site.origin(url);
  const list = plan && site.describeList(plan);
  const listKey = list?.key || '';
  return {
    site: site.id, siteLabel: site.meta.label, short: SITE_INFO[site.id].short,
    kind: list?.kind || 'single', listKey, listName: list?.name || '',
    listFolder: listKey ? listFolderForKey(listKey) : '', ...fields,
  };
}

/**
 * 从爬取计划 + 爬到的标题生成题单描述；单题计划返回 null。
 * @param {object} plan oj.parseCrawlInput 的返回值
 * @param {{ title?: string, name?: string }} [extra]
 */
function listInfoForPlan(plan, extra = {}) {
  const site = catalog.byTarget(plan?.target);
  if (!site?.lists.includes(plan.target)) return null;
  const list = site.describeList(plan);
  if (!list) return null;
  const title = String(extra?.name || extra?.title || '').trim();
  return { ...list, site: site.id, name: title || list.name, folder: listFolderForKey(list.key) };
}

/**
 * 题目 → 网址分类（网站 / 比赛题单 / 题目）。
 * 优先使用爬取时写入的题单字段（listKey / listName）；否则从 source_url 前缀推导。
 * 传入 lists 注册表时，注册表里的名称（例如用户重命名过的比赛 / 题单）优先。
 */
function originOf(problem, lists) {
  const p = problem || {};
  const registry = listRegistry(lists);
  const derived = classifyUrl(p.source_url) || {};
  let site = derived.site || SOURCE_TO_SITE[p.source] || '';
  if (!site) site = p.source === 'companion' ? 'companion' : p.source === 'import' ? 'import' : 'other';
  if (!SITE_INFO[site] && site !== 'companion' && site !== 'import') site = 'other';
  const siteLabel = siteLabelOf(site);

  const explicitReg = p.listKey ? registry.get(String(p.listKey)) : null;
  const explicitList = p.listKey
    ? {
        key: p.listKey,
        name: (explicitReg && explicitReg.name) || p.listName || derived.listName || p.listKey,
        kind: p.listKind || (explicitReg && explicitReg.kind) || derived.kind || 'list',
        folder: p.listFolder || (explicitReg && explicitReg.folder) || listFolderForKey(p.listKey),
      }
    : null;

  let contestKey = '';
  let contestLabel = '';
  if (explicitList) {
    contestKey = explicitList.key;
    contestLabel = explicitList.name;
  } else if (derived.listKey) {
    const derivedReg = registry.get(derived.listKey);
    contestKey = derived.listKey;
    contestLabel = (derivedReg && derivedReg.name) || derived.listName || derived.listKey;
  }

  if (!contestKey) {
    contestKey = `${site || 'other'}:single`;
    contestLabel = '单题';
  }

  return {
    site: site || 'other',
    siteLabel,
    kind: explicitList ? explicitList.kind : derived.kind || 'single',
    contestId: derived.contestId || '',
    contestKey,
    contestLabel,
    list: explicitList,
    hasContest: !!(explicitList || derived.listKey),
  };
}

/**
 * 题目所属的全部题单：主题单（爬取来源，决定工作文件夹）+ 额外保存的题单（collections）。
 * @param {object} problem
 * @param {object[]} [lists] Store.lists() 注册表，用于把 key 解析成名称 / 文件夹
 * @returns {{ key: string, name: string, kind: string, primary: boolean, folder: string }[]}
 */
function listMemberships(problem, lists) {
  const p = problem || {};
  const registry = listRegistry(lists);
  const out = [];
  const push = (key, name, primary) => {
    const k = String(key == null ? '' : key).trim();
    if (!k || out.some((item) => item.key === k)) return;
    const reg = registry.get(k);
    out.push({
      key: k,
      name: String((reg && reg.name) || name || k),
      kind: String((reg && reg.kind) || (primary ? p.listKind : 'custom') || 'list'),
      primary: !!primary,
      folder: String((reg && reg.folder) || (primary && p.listFolder) || listFolderForKey(k)),
    });
  };
  if (p.listKey) push(p.listKey, p.listName, true);
  for (const key of Array.isArray(p.collections) ? p.collections : []) push(key, '', false);
  return out;
}

module.exports = {
  SITE_INFO,
  SITE_ORDER,
  SOURCE_TO_SITE,
  siteLabelOf,
  siteScopeDirName,
  safeDirName,
  listFolderForKey,
  classifyUrl,
  listInfoForPlan,
  originOf,
  listMemberships,
  listRegistry,
};
