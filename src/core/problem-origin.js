'use strict';

// 题目网址分类与题单文件夹命名（纯 Node，不依赖 vscode，可单测）。
//
// 两类概念：
//   1. 网址分类（origin）：从题目 source_url 的“前缀”直接推导 网站 / 比赛（题单）/ 题目 三级结构；
//      只用于侧边栏分组与描述，不强制创建文件夹。
//   2. 题单成员（list）：爬取题单（比赛 / 训练 / 题单 / 题单集）时写入 problem.listKey 等字段，
//      工作目录放在 .att/work/<listFolder>/<id>_<slug>/；也可通过 collections 把题目额外保存到别的题单。

const SITE_INFO = {
  codeforces: { label: 'Codeforces', short: 'cf' },
  luogu: { label: '洛谷', short: 'lg' },
  atcoder: { label: 'AtCoder', short: 'at' },
  nowcoder: { label: '牛客', short: 'nc' },
  vjudge: { label: 'VJudge', short: 'vj' },
  qoj: { label: 'QOJ', short: 'qoj' },
  hdu: { label: 'HDU', short: 'hdu' },
};

const SITE_ORDER = ['codeforces', 'luogu', 'atcoder', 'nowcoder', 'qoj', 'hdu', 'vjudge'];

const SOURCE_TO_SITE = {
  codeforces: 'codeforces',
  luogu: 'luogu',
  atcoder: 'atcoder',
  nowcoder: 'nowcoder',
  vjudge: 'vjudge',
  qoj: 'qoj',
  hdu: 'hdu',
};

/** 网站 id → 展示名（含 Companion / 导入 / 其他 等非 OJ 来源）。 */
function siteLabelOf(site) {
  const id = String(site == null ? '' : site).trim();
  if (SITE_INFO[id]) return SITE_INFO[id].label;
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
  if (!url) return null;
  let m;

  if (/codeforces\.(?:com|ru)/i.test(url)) {
    const site = 'codeforces';
    if ((m = /codeforces\.(?:com|ru)\/group\/([^/?#]+)\/contest\/(\d+)/i.exec(url))) {
      const listKey = `cf:group:${m[1]}:${m[2]}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'contest',
        groupId: m[1],
        contestId: m[2],
        listKey,
        listName: `Codeforces 团队 ${m[1]} · ${m[2]}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /codeforces\.(?:com|ru)\/(contest|gym)\/(\d+)\/problem\/([A-Za-z0-9]+)/i.exec(url))) {
      const kind = m[1].toLowerCase() === 'gym' ? 'gym' : 'contest';
      const id = m[2];
      const listKey = `cf:${kind}:${id}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'single',
        contestId: id,
        index: m[3].toUpperCase(),
        listKey,
        listName: kind === 'gym' ? `Codeforces Gym ${id}` : `Codeforces ${id}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /codeforces\.(?:com|ru)\/(contest|gym)\/(\d+)/i.exec(url))) {
      const kind = m[1].toLowerCase() === 'gym' ? 'gym' : 'contest';
      const id = m[2];
      const listKey = `cf:${kind}:${id}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind,
        contestId: id,
        listKey,
        listName: kind === 'gym' ? `Codeforces Gym ${id}` : `Codeforces ${id}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /codeforces\.(?:com|ru)\/problemset\/problem\/(\d+)\/([A-Za-z0-9]+)/i.exec(url))) {
      const listKey = `cf:contest:${m[1]}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'single',
        contestId: m[1],
        index: m[2].toUpperCase(),
        listKey,
        listName: `Codeforces ${m[1]}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', listKey: '', listName: '', listFolder: '' };
  }

  if (/luogu\.(?:com\.cn|com)/i.test(url)) {
    const site = 'luogu';
    if ((m = /luogu\.(?:com\.cn|com)\/(training|problemSet|list)\/(\d+)/i.exec(url))) {
      const kind = m[1].toLowerCase() === 'training' ? 'training' : 'set';
      const id = m[2];
      const listKey = `lg:${kind}:${id}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind,
        contestId: id,
        listKey,
        listName: kind === 'training' ? `洛谷训练 ${id}` : `洛谷题单 ${id}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /luogu\.(?:com\.cn|com)\/problem\/([PU]?\d+)/i.exec(url))) {
      const pid = m[1].toUpperCase().replace(/^(\d)/, 'P$1');
      return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', pid, listKey: '', listName: '', listFolder: '' };
    }
    return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', listKey: '', listName: '', listFolder: '' };
  }

  if (/atcoder\.jp/i.test(url)) {
    const site = 'atcoder';
    if ((m = /atcoder\.jp\/contests\/([^/?#]+)\/tasks\/([^/?#]+)/i.exec(url))) {
      const contest = m[1].toLowerCase();
      const listKey = `at:${contest}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'single',
        contestId: contest,
        task: m[2],
        listKey,
        listName: `AtCoder ${contest.toUpperCase()}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /atcoder\.jp\/contests\/([^/?#]+)/i.exec(url))) {
      const contest = m[1].toLowerCase();
      const listKey = `at:${contest}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'contest',
        contestId: contest,
        listKey,
        listName: `AtCoder ${contest.toUpperCase()}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', listKey: '', listName: '', listFolder: '' };
  }

  if (/nowcoder\.com/i.test(url)) {
    const site = 'nowcoder';
    if ((m = /nowcoder\.com\/acm\/contest\/(\d+)\/([A-Za-z0-9]+)/i.exec(url))) {
      const listKey = `nc:${m[1]}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'single',
        contestId: m[1],
        index: m[2].toUpperCase(),
        listKey,
        listName: `牛客比赛 ${m[1]}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /nowcoder\.com\/acm\/contest\/(\d+)/i.exec(url))) {
      const listKey = `nc:${m[1]}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'contest',
        contestId: m[1],
        listKey,
        listName: `牛客比赛 ${m[1]}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /nowcoder\.com\/acm\/problem\/(\d+)/i.exec(url))) {
      return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', problemId: m[1], listKey: '', listName: '', listFolder: '' };
    }
    return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', listKey: '', listName: '', listFolder: '' };
  }

  if (/vjudge\.net/i.test(url)) {
    const site = 'vjudge';
    if ((m = /vjudge\.net\/contest\/(\d+)/i.exec(url))) {
      const listKey = `vj:${m[1]}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'contest',
        contestId: m[1],
        listKey,
        listName: `VJudge 比赛 ${m[1]}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /vjudge\.net\/problem\/([A-Za-z0-9_.-]+)/i.exec(url))) {
      return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', handle: m[1], listKey: '', listName: '', listFolder: '' };
    }
    return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', listKey: '', listName: '', listFolder: '' };
  }

  if (/qoj\.ac/i.test(url)) {
    const site = 'qoj';
    if ((m = /qoj\.ac\/contest\/(\d+)/i.exec(url))) {
      const listKey = `qoj:${m[1]}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'contest',
        contestId: m[1],
        listKey,
        listName: `QOJ 比赛 ${m[1]}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /qoj\.ac\/problem\/(\d+)/i.exec(url))) {
      return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', problemId: m[1], listKey: '', listName: '', listFolder: '' };
    }
    return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', listKey: '', listName: '', listFolder: '' };
  }

  if (/hdu\.edu\.cn/i.test(url)) {
    const site = 'hdu';
    if ((m = /[?&]vol=(\d+)/i.exec(url))) {
      const listKey = `hdu:vol:${m[1]}`;
      return {
        site,
        siteLabel: SITE_INFO[site].label,
        short: SITE_INFO[site].short,
        kind: 'volume',
        contestId: m[1],
        listKey,
        listName: `HDU 题单 Vol.${m[1]}`,
        listFolder: listFolderForKey(listKey),
      };
    }
    if ((m = /[?&]pid=(\d+)/i.exec(url))) {
      return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', pid: m[1], listKey: '', listName: '', listFolder: '' };
    }
    return { site, siteLabel: SITE_INFO[site].label, short: SITE_INFO[site].short, kind: 'single', listKey: '', listName: '', listFolder: '' };
  }

  return null;
}

/**
 * 从爬取计划 + 爬到的标题生成题单描述；单题计划返回 null。
 * @param {object} plan oj.parseCrawlInput 的返回值
 * @param {{ title?: string, name?: string }} [extra]
 */
function listInfoForPlan(plan, extra = {}) {
  if (!plan) return null;
  const title = String((extra && (extra.name || extra.title)) || '').trim();
  const build = (key, kind, site, url, fallback) => ({
    key,
    name: title || fallback,
    kind,
    site,
    url,
    folder: listFolderForKey(key),
  });
  switch (plan.target) {
    case 'cf-group-contest': {
      const { groupId, contestId } = plan;
      if (!groupId || !contestId) return null;
      return build(`cf:group:${groupId}:${contestId}`, 'contest', 'codeforces',
        `https://codeforces.com/group/${groupId}/contest/${contestId}`, `Codeforces 团队 ${groupId} · ${contestId}`);
    }
    case 'cf-contest': {
      const id = String(plan.contestId || '').trim();
      if (!id) return null;
      const gym = plan.gym === true;
      return build(`cf:${gym ? 'gym' : 'contest'}:${id}`, gym ? 'gym' : 'contest', 'codeforces', `https://codeforces.com/${gym ? 'gym' : 'contest'}/${id}`, `Codeforces ${id}`);
    }
    case 'lg-set': {
      const id = String(plan.psId || '').trim();
      if (!id) return null;
      const kind = plan.kind === 'training' ? 'training' : 'set';
      return build(`lg:${kind}:${id}`, kind, 'luogu', `https://www.luogu.com.cn/${kind === 'training' ? 'training' : 'problemSet'}/${id}`, kind === 'training' ? `洛谷训练 ${id}` : `洛谷题单 ${id}`);
    }
    case 'atcoder-contest': {
      const contest = String(plan.contest || '').trim().toLowerCase();
      if (!contest) return null;
      return build(`at:${contest}`, 'contest', 'atcoder', `https://atcoder.jp/contests/${contest}`, `AtCoder ${contest.toUpperCase()}`);
    }
    case 'nc-contest': {
      const id = String(plan.contestId || '').trim();
      if (!id) return null;
      return build(`nc:${id}`, 'contest', 'nowcoder', `https://ac.nowcoder.com/acm/contest/${id}`, `牛客比赛 ${id}`);
    }
    case 'vj-contest': {
      const id = String(plan.contestId || '').trim();
      if (!id) return null;
      return build(`vj:${id}`, 'contest', 'vjudge', `https://vjudge.net/contest/${id}`, `VJudge 比赛 ${id}`);
    }
    case 'qoj-contest': {
      const id = String(plan.contestId || '').trim();
      if (!id) return null;
      return build(`qoj:${id}`, 'contest', 'qoj', `https://qoj.ac/contest/${id}`, `QOJ 比赛 ${id}`);
    }
    case 'hdu-volume': {
      const vol = String(plan.vol || '').trim();
      if (!vol) return null;
      return build(`hdu:vol:${vol}`, 'volume', 'hdu', `https://acm.hdu.edu.cn/listproblem.php?vol=${vol}`, `HDU 题单 Vol.${vol}`);
    }
    default:
      return null;
  }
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
  const registry = new Map();
  for (const item of Array.isArray(lists) ? lists : []) {
    if (item && item.key) registry.set(item.key, item);
  }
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
};
