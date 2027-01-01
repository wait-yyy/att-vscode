'use strict';

const meta = { label: 'Codeforces', short: 'CF', autoSubmit: true };
const languages = {
  cpp: ['GNU G++23', 'GNU G++20', 'GNU G++17', 'G++', 'C++'],
  c: ['GNU GCC C11', 'GNU GCC', 'C11', 'C (GCC'],
  python: ['Python 3', 'PyPy 3'],
  java: ['Java 21', 'Java 17', 'Java 11', 'Java 8'],
};

function parse(url) {
  let m;
  m = /codeforces\.(?:com|ru)\/(contest|gym)\/(\d+)\/problem\/([A-Za-z0-9]+)/i.exec(url);
  if (m) {
    const kind = m[1].toLowerCase();
    return {
      oj: 'codeforces',
      url: `https://codeforces.com/${kind}/${m[2]}/problem/${m[3]}`,
      contestId: m[2],
      index: m[3].toUpperCase().replace(/^([A-Za-z]+)(\d*)$/, (_, a, b) => a.toUpperCase() + b),
      kind,
    };
  }
  m = /codeforces\.(?:com|ru)\/group\/([A-Za-z0-9]+)\/contest\/(\d+)\/problem\/([A-Za-z0-9]+)/i.exec(url);
  if (m) {
    return {
      oj: 'codeforces',
      url: `https://codeforces.com/group/${m[1]}/contest/${m[2]}/problem/${m[3]}`,
      contestId: m[2],
      index: m[3].toUpperCase(),
      kind: 'group',
      groupId: m[1],
    };
  }
  m = /codeforces\.(?:com|ru)\/problemset\/problem\/(\d+)\/([A-Za-z0-9]+)/i.exec(url);
  if (m) {
    return {
      oj: 'codeforces',
      url: `https://codeforces.com/problemset/problem/${m[1]}/${m[2]}`,
      contestId: m[1],
      index: m[2].toUpperCase(),
      kind: 'problemset',
    };
  }
  return null;
}

function single(ref) {
  return { target: 'cf-single', url: ref.url };
}

function input(text, isUrl) {
  let m;
  if (isUrl) {
    if ((m = /codeforces\.(?:com|ru)\/group\/([A-Za-z0-9]+)\/contest\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'cf-group-contest', groupId: m[1], contestId: m[2] };
    }
    if ((m = /codeforces\.(?:com|ru)\/gym\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'cf-contest', contestId: m[1], gym: true };
    }
    if ((m = /codeforces\.(?:com|ru)\/contest\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'cf-contest', contestId: m[1] };
    }
  }
  if ((m = /codeforces\.(?:com|ru)\/(?:contest|gym|group\/[^/\s]+\/contest)\/\d+\/problem\/[A-Za-z0-9]+/i.exec(text))) {
    const ref = parse(text);
    return { target: 'cf-single', url: ref ? ref.url : `https://${m[0]}` };
  }
  if ((m = /codeforces\.(?:com|ru)\/problemset\/problem\/\d+\/[A-Za-z0-9]+/i.exec(text))) {
    const ref = parse(text);
    return { target: 'cf-single', url: ref ? ref.url : `https://${m[0]}` };
  }
  if ((m = /codeforces\.(?:com|ru)\/group\/([A-Za-z0-9]+)\/contest\/(\d+)/i.exec(text))) {
    return { target: 'cf-group-contest', groupId: m[1], contestId: m[2] };
  }
  if ((m = /codeforces\.(?:com|ru)\/(contest|gym)\/(\d+)/i.exec(text))) {
    return { target: 'cf-contest', contestId: m[2], ...(m[1].toLowerCase() === 'gym' ? { gym: true } : {}) };
  }
  if (/^cf:?\d+$/i.test(text)) return { target: 'cf-contest', contestId: text.replace(/\D/g, '') };
  if (/^\d+$/.test(text)) return { target: 'cf-contest', contestId: text };
  return null;
}

function submitPage(ref) {
  if (ref.kind === 'gym') return `https://codeforces.com/gym/${ref.contestId}/submit`;
  if (ref.kind === 'group') return `https://codeforces.com/group/${ref.groupId}/contest/${ref.contestId}/submit`;
  return `https://codeforces.com/contest/${ref.contestId}/submit`;
}

function token(ref) {
  return `${ref.contestId}${ref.index}`;
}

function describeList({ target, contestId, groupId, gym }) {
  const id = String(contestId || '').trim();
  if (!id) return null;
  if (target === 'cf-group-contest') {
    if (!groupId) return null;
    return { key: `cf:group:${groupId}:${id}`, kind: 'contest', name: `Codeforces 团队 ${groupId} · ${id}`,
      url: `https://codeforces.com/group/${groupId}/contest/${id}` };
  }
  const kind = gym === true ? 'gym' : 'contest';
  return { key: `cf:${kind}:${id}`, kind, name: 'Codeforces ' + id, url: `https://codeforces.com/${kind}/${id}` };
}

function origin(url) {
  // 兼容历史团队链接中的非字母数字组号和比赛子页面。
  const group = /codeforces\.(?:com|ru)\/group\/([^/?#]+)\/contest\/(\d+)/i.exec(url);
  if (group) {
    const [, groupId, contestId] = group;
    return { plan: { target: 'cf-group-contest', groupId, contestId }, groupId, contestId };
  }
  const ref = parse(url);
  const plan = ref ? { target: 'cf-contest', contestId: ref.contestId, gym: ref.kind === 'gym' } : input(url, false);
  if (!plan?.contestId) return {};
  const fields = { plan, contestId: plan.contestId };
  if (plan.gym) fields.listName = 'Codeforces Gym ' + plan.contestId;
  return ref ? { ...fields, kind: 'single', index: ref.index } : fields;
}

module.exports = {
  describeList, origin,
  cphSubmit: true,
  dedicatedCrawler: true,
  id: 'codeforces', meta, languages, parse, single, input, submitPage, token,
  matches: url => /codeforces\.(?:com|ru)/i.test(url),
  singleTarget: 'cf-single',
  lists: ['cf-contest', 'cf-group-contest'],
  descriptions: {
    'cf-single': '正在抓取 Codeforces 题目…',
    'cf-contest': '正在抓取 Codeforces 整场比赛…',
    'cf-group-contest': '正在抓取 Codeforces 团队比赛…',
  },
  crawlSingle: (services, plan, options) => services.codeforces.crawlCodeforcesSingle(plan.url, options),
  crawlList: (services, plan, options) => services.codeforces.crawlCodeforcesContest(plan.contestId, { ...options, gym: plan.gym, groupId: plan.groupId }),
};
