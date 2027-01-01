'use strict';

const meta = { label: 'VJudge', short: 'VJ', autoSubmit: false };
const languages = {};

function parse(url) {
  let m;
  m = /vjudge\.net\/problem\/([A-Za-z0-9_.-]+)/i.exec(url);
  if (m) {
    const handle = m[1].replace(/[?#].*$/, '');
    return { oj: 'vjudge', url: `https://vjudge.net/problem/${handle}`, handle };
  }
  return null;
}

function single(ref) {
  return { target: 'vj-single', handle: ref.handle, url: ref.url };
}

function input(text, isUrl) {
  let m;
  if (isUrl) {
    if ((m = /vjudge\.net\/contest\/(\d+)/i.exec(text))) {
      return { target: 'vj-contest', contestId: m[1] };
    }
  }
  if ((m = /^vjc:(\d+)$/i.exec(text))) return { target: 'vj-contest', contestId: m[1] };
  if ((m = /^(?:vj|vjudge):([A-Za-z0-9_.]+-[A-Za-z0-9_]+)$/i.exec(text))) {
    return { target: 'vj-single', handle: m[1], url: `https://vjudge.net/problem/${m[1]}` };
  }
  return null;
}

function submitPage(ref) {
  return ref.url;
}

function token(ref) {
  return ref.handle;
}

function describeList(plan) {
  const id = String(plan.contestId || '').trim();
  return id ? { key: 'vj:' + id, kind: 'contest', name: 'VJudge 比赛 ' + id,
    url: 'https://vjudge.net/contest/' + id } : null;
}

function origin(url) {
  const ref = parse(url);
  const contestId = ref?.contestId || /vjudge\.net\/contest\/(\d+)/i.exec(url)?.[1];
  if (contestId) {
    const plan = { target: 'vj-contest', contestId };
    return { plan, contestId };
  }
  return ref ? { handle: ref.handle } : {};
}

module.exports = {
  describeList, origin,
  id: 'vjudge', meta, languages, parse, single, input, submitPage, token,
  matches: url => /vjudge\.net/i.test(url),
  singleTarget: 'vj-single',
  lists: ['vj-contest'],
  descriptions: {
    'vj-single': '正在抓取 VJudge 题目…',
    'vj-contest': '正在抓取 VJudge 比赛题目列表…',
  },
  crawlSingle: (services, plan, options) => services.ojCrawlers.crawlVjudgeSingle(plan.handle, options),
  crawlList: (services, plan, options) => services.ojCrawlers.crawlVjudgeContest(plan.contestId, options),
};
