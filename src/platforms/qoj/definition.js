'use strict';

const meta = { label: 'QOJ', short: 'QOJ', autoSubmit: true };
const languages = {
  cpp: ['C++ 23', 'C++ 20', 'C++ 17', 'C++ 14'],
  c: ['C 11', 'C 99'],
  python: ['Python 3 (CPython', 'Python 3 (PyPy', 'Python 3'],
  java: ['Java 21', 'Java 17', 'Java 11', 'Java 8'],
};

function parse(url) {
  let m;
  m = /qoj\.ac\/problem\/(\d+)/i.exec(url);
  if (m) return { oj: 'qoj', url: `https://qoj.ac/problem/${m[1]}`, problemId: m[1] };
  m = /qoj\.ac\/contest\/(\d+)\/problem\/(\d+)/i.exec(url);
  if (m) return { oj: 'qoj', url: `https://qoj.ac/problem/${m[2]}`, problemId: m[2], contestId: m[1] };
  m = /qoj\.ac\/contest\/(\d+)\?[^#]*problem=(\d+)/i.exec(url);
  if (m) return { oj: 'qoj', url: `https://qoj.ac/problem/${m[2]}`, problemId: m[2], contestId: m[1] };
  return null;
}

function single(ref) {
  return { target: 'qoj-single', problemId: ref.problemId, url: ref.url, contestId: ref.contestId };
}

function input(text, isUrl) {
  let m;
  if (isUrl) {
    if ((m = /qoj\.ac\/contest\/(\d+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'qoj-contest', contestId: m[1] };
    }
  }
  if ((m = /^(?:qoj|q):(\d+)$/i.exec(text))) return { target: 'qoj-single', problemId: m[1], url: `https://qoj.ac/problem/${m[1]}` };
  if ((m = /^qojc:(\d+)$/i.exec(text))) return { target: 'qoj-contest', contestId: m[1] };
  return null;
}

function submitPage(ref) {
  return `https://qoj.ac/problem/${ref.problemId}`;
}

function token(ref) {
  return ref.problemId;
}

function describeList(plan) {
  const id = String(plan.contestId || '').trim();
  return id ? { key: 'qoj:' + id, kind: 'contest', name: 'QOJ 比赛 ' + id,
    url: 'https://qoj.ac/contest/' + id } : null;
}

function origin(url) {
  const ref = parse(url);
  const contestId = ref?.contestId || /qoj\.ac\/contest\/(\d+)/i.exec(url)?.[1];
  if (contestId) {
    const plan = { target: 'qoj-contest', contestId };
    return { plan, contestId };
  }
  return ref ? { problemId: ref.problemId } : {};
}

module.exports = {
  describeList, origin,
  id: 'qoj', icon: 'qoj.svg', meta, languages, parse, single, input, submitPage, token,
  matches: url => /qoj\.ac/i.test(url),
  singleTarget: 'qoj-single',
  lists: ['qoj-contest'],
  descriptions: {
    'qoj-single': '正在抓取 QOJ 题目…',
    'qoj-contest': '正在抓取 QOJ 整场比赛…',
  },
  crawlSingle: (services, plan, options) => services.ojCrawlers.crawlQojSingle(plan.problemId, options),
  crawlList: (services, plan, options) => services.ojCrawlers.crawlQojContest(plan.contestId, options),
};
