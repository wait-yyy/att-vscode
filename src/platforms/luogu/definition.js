'use strict';

const meta = { label: '洛谷', short: 'LG', autoSubmit: true };
const languages = { cpp: 28, c: 2, python: 7, java: 8 };

function parse(url) {
  let m;
  m = /luogu\.(?:com\.cn|com)\/problem\/([PU]?\d+)/i.exec(url);
  if (m) {
    const pid = m[1].toUpperCase();
    return { oj: 'luogu', url: `https://www.luogu.com.cn/problem/${pid}`, pid, prefix: pid[0], problemId: pid.replace(/^[PU]/, '') };
  }
  return null;
}

function single(ref) {
  return { target: 'lg-single', pid: ref.pid };
}

function input(text, isUrl) {
  let m;
  if (isUrl) {
    if ((m = /luogu\.(?:com\.cn|com)\/(training|problemSet|list)\/(\d+)/i.exec(text))) {
      return { target: 'lg-set', psId: m[2], kind: m[1].toLowerCase() === 'training' ? 'training' : 'set' };
    }
  }
  if ((m = /luogu\.(?:com\.cn|com)\/problem\/([PU]?\d+)/i.exec(text))) {
    return { target: 'lg-single', pid: m[1].toUpperCase() };
  }
  if ((m = /luogu\.(?:com\.cn|com)\/(?:training|problemSet|list)\/(\d+)/i.exec(text))) {
    return { target: 'lg-set', psId: m[1], kind: 'set' };
  }
  if (/^ps:?\d+$/i.test(text)) return { target: 'lg-set', psId: text.replace(/\D/g, ''), kind: 'set' };
  if (/^P\d+$/i.test(text)) return { target: 'lg-single', pid: text.toUpperCase() };
  return null;
}

function submitPage(ref) {
  return `https://www.luogu.com.cn/problem/${ref.pid}#submit`;
}

function token(ref) {
  return ref.pid;
}

function describeList(plan) {
  const id = String(plan.psId || '').trim();
  if (!id) return null;
  const training = plan.kind === 'training';
  const kind = training ? 'training' : 'set';
  return { key: `lg:${kind}:${id}`, kind, name: (training ? '洛谷训练 ' : '洛谷题单 ') + id,
    url: `https://www.luogu.com.cn/${training ? 'training' : 'problemSet'}/${id}` };
}

function origin(url) {
  const ref = parse(url);
  if (ref) return { pid: ref.pid.replace(/^(\d)/, 'P$1') };
  const plan = input(url, true);
  return plan ? { plan, contestId: plan.psId } : {};
}

module.exports = {
  describeList, origin,
  dedicatedCrawler: true,
  id: 'luogu', meta, languages, parse, single, input, submitPage, token,
  matches: url => /luogu\.(?:com\.cn|com)/i.test(url),
  singleTarget: 'lg-single',
  lists: ['lg-set'],
  descriptions: {
    'lg-single': '正在抓取洛谷题目…',
    'lg-set': '正在抓取洛谷题单…',
  },
  crawlSingle: (services, plan, options) => services.luogu.crawlLuoguSingle(plan.pid, options),
  crawlList: (services, plan, options) => services.luogu.crawlLuoguProblemSet(plan.psId, { kind: plan.kind, ...options }),
};
