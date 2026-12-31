'use strict';

const meta = { label: 'HDU', short: 'HDU', autoSubmit: true };
const languages = { cpp: 1, c: 2, java: 6 };

function parse(url) {
  let m;
  m = /[?&]pid=(\d+)/i.exec(url);
  if (m) return { oj: 'hdu', url: `https://acm.hdu.edu.cn/showproblem.php?pid=${m[1]}`, pid: m[1] };
  m = /\/problem\/(\d+)/i.exec(url);
  if (m) return { oj: 'hdu', url: `https://acm.hdu.edu.cn/showproblem.php?pid=${m[1]}`, pid: m[1] };
  return null;
}

function single(ref) {
  return { target: 'hdu-single', pid: ref.pid, url: ref.url };
}

function input(text, isUrl) {
  let m;
  if (isUrl) {
    if ((m = /hdu\.edu\.cn\/[^\s]*[?&]vol=(\d+)/i.exec(text))) {
      return { target: 'hdu-volume', vol: m[1] };
    }
  }
  if ((m = /^(?:hdu:vol:|hduvol:)(\d+)$/i.exec(text))) return { target: 'hdu-volume', vol: m[1] };
  if ((m = /^hdu:?(\d+)$/i.exec(text))) return { target: 'hdu-single', pid: m[1], url: `https://acm.hdu.edu.cn/showproblem.php?pid=${m[1]}` };
  return null;
}

function submitPage(ref) {
  return `https://acm.hdu.edu.cn/submit.php?pid=${ref.pid}`;
}

function token(ref) {
  return ref.pid;
}

module.exports = {
  id: 'hdu', meta, languages, parse, single, input, submitPage, token,
  matches: url => /hdu\.edu\.cn/i.test(url),
  singleTarget: 'hdu-single',
  lists: ['hdu-volume'],
  descriptions: {
    'hdu-single': '正在抓取 HDU 题目…',
    'hdu-volume': '正在抓取 HDU 题单…',
  },
  crawlSingle: (services, plan, options) => services.ojCrawlers.crawlHduSingle(plan.pid, options),
  crawlList: (services, plan, options) => services.ojCrawlers.crawlHduVolume(plan.vol, options),
};
