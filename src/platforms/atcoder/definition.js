'use strict';

const meta = { label: 'AtCoder', short: 'AT', autoSubmit: true };
const languages = {
  cpp: ['C++ 23 (gcc', 'C++ 20 (gcc', 'C++17 (GCC', 'C++ (GCC', 'C++'],
  c: ['C (gcc', 'C (Clang', 'C11'],
  python: ['Python (CPython', 'Python (PyPy', 'Python'],
  java: ['Java (OpenJDK', 'Java (Sun', 'Java'],
};

function parse(url) {
  let m;
  m = /atcoder\.jp\/contests\/([^/?#]+)\/tasks\/([^/?#]+)/i.exec(url);
  if (m) {
    return { oj: 'atcoder', url: `https://atcoder.jp/contests/${m[1]}/tasks/${m[2]}`, contest: m[1], task: m[2], taskKey: m[2] };
  }
  return null;
}

function single(ref) {
  return { target: 'atcoder-single', url: ref.url, contest: ref.contest, task: ref.task };
}

function input(text, isUrl) {
  let m;
  if (isUrl) {
    if ((m = /atcoder\.jp\/contests\/([^/?#]+)\/?(?:[?#].*)?$/i.exec(text))) {
      return { target: 'atcoder-contest', contest: m[1] };
    }
  }
  if ((m = /^(?:at|atcoder):([a-z0-9_-]+)(?:\/([a-z0-9_-]+))?$/i.exec(text))) {
    const first = m[1].toLowerCase();
    if (m[2]) {
      const task = /^[a-z0-9_-]*_/.test(m[2]) ? m[2].toLowerCase() : `${first}_${m[2].toLowerCase()}`;
      return { target: 'atcoder-single', contest: first, task };
    }
    // at:abc402_a（题面 screen name）自动拆成 比赛 abc402 + 题目 abc402_a
    const underscore = first.indexOf('_');
    if (underscore > 0) return { target: 'atcoder-single', contest: first.slice(0, underscore), task: first };
    return { target: 'atcoder-contest', contest: first };
  }
  return null;
}

function submitPage(ref) {
  return `https://atcoder.jp/contests/${ref.contest}/submit?taskScreenName=${encodeURIComponent(ref.task)}`;
}

function token(ref) {
  return `${ref.contest}/${ref.task}`;
}

function describeList(plan) {
  const id = String(plan.contest || '').trim().toLowerCase();
  return id ? { key: 'at:' + id, kind: 'contest', name: 'AtCoder ' + id.toUpperCase(),
    url: 'https://atcoder.jp/contests/' + id } : null;
}

function origin(url) {
  const ref = parse(url);
  const contest = ref?.contest || /atcoder\.jp\/contests\/([^/?#]+)/i.exec(url)?.[1];
  if (!contest) return {};
  const contestId = contest.toLowerCase();
  const fields = { plan: { target: 'atcoder-contest', contest: contestId }, contestId };
  return ref ? { ...fields, kind: 'single', task: ref.task } : fields;
}

module.exports = {
  describeList, origin,
  id: 'atcoder', meta, languages, parse, single, input, submitPage, token,
  matches: url => /atcoder\.jp/i.test(url),
  singleTarget: 'atcoder-single',
  lists: ['atcoder-contest'],
  descriptions: {
    'atcoder-single': '正在抓取 AtCoder 题目…',
    'atcoder-contest': '正在抓取 AtCoder 整场比赛…',
  },
  crawlSingle: (services, plan, options) => services.ojCrawlers.crawlAtCoderSingle(plan, options),
  crawlList: (services, plan, options) => services.ojCrawlers.crawlAtCoderContest(plan.contest, options),
};
