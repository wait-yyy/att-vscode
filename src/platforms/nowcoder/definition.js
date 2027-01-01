'use strict';

const meta = { label: '牛客', short: 'NC', autoSubmit: true };
const languages = {
cpp: { id: '2', name: 'C++' },
c: { id: '1', name: 'C' },
python: { id: '11', name: 'Python 3' },
java: { id: '4', name: 'Java' },
};

function parse(url) {
  let m;
  m = /nowcoder\.com\/acm\/problem\/(\d+)/i.exec(url);
  if (m) return { oj: 'nowcoder', url: `https://ac.nowcoder.com/acm/problem/${m[1]}`, problemId: m[1] };
  m = /nowcoder\.com\/acm\/contest\/(\d+)\/([A-Za-z0-9]+)/i.exec(url);
  if (m) {
    const index = m[2].toUpperCase();
    return { oj: 'nowcoder', url: `https://ac.nowcoder.com/acm/contest/${m[1]}/${index}`, contestId: m[1], index };
  }
  m = /nowcoder\.com\/acm\/problem\/\?.*?id=(\d+)/i.exec(url);
  if (m) return { oj: 'nowcoder', url: `https://ac.nowcoder.com/acm/problem/${m[1]}`, problemId: m[1] };
  return null;
}

function single(ref) {
  return { target: 'nc-single', url: ref.url };
}

function input(text, isUrl) {
  let m;
  if (isUrl) {
    if ((m = /nowcoder\.com\/acm\/contest\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'nc-contest', contestId: m[1] };
    }
  }
  if ((m = /^ncc:(\d+)$/i.exec(text))) return { target: 'nc-contest', contestId: m[1] };
  if ((m = /^(?:nc|nowcoder):(\d+)(?:\/([A-Za-z0-9]+))?$/i.exec(text))) {
    if (m[2]) return { target: 'nc-single', url: `https://ac.nowcoder.com/acm/contest/${m[1]}/${m[2].toUpperCase()}` };
    return { target: 'nc-single', url: `https://ac.nowcoder.com/acm/problem/${m[1]}` };
  }
  return null;
}

function submitPage(ref) {
  return ref.url;
}

function token(ref) {
  return ref.contestId ? `${ref.contestId}/${ref.index}` : ref.problemId;
}

function describeList(plan) {
  const id = String(plan.contestId || '').trim();
  return id ? { key: 'nc:' + id, kind: 'contest', name: '牛客比赛 ' + id,
    url: 'https://ac.nowcoder.com/acm/contest/' + id } : null;
}

function origin(url) {
  const ref = parse(url);
  const contestId = ref?.contestId || /nowcoder\.com\/acm\/contest\/(\d+)/i.exec(url)?.[1];
  if (contestId) {
    const plan = { target: 'nc-contest', contestId };
    if (ref?.index) return { plan, kind: 'single', contestId, index: ref.index };
    return { plan, contestId };
  }
  return ref ? { problemId: ref.problemId } : {};
}

module.exports = {
  describeList, origin,
  manualBrowserCheck: true,
  id: 'nowcoder', meta, languages, parse, single, input, submitPage, token,
  matches: url => /nowcoder\.com/i.test(url),
  singleTarget: 'nc-single',
  lists: ['nc-contest'],
  descriptions: {
    'nc-single': '正在抓取牛客题目…',
    'nc-contest': '正在抓取牛客比赛题目列表…',
  },
  crawlSingle: (services, plan, options) => services.ojCrawlers.crawlNowcoderSingle(plan.url, options),
  crawlList: (services, plan, options) => services.ojCrawlers.crawlNowcoderContest(plan.contestId, options),
};
