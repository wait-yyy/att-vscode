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

// 只检查题面自身和登录页标题，正常题目的导航栏也有登录/报名按钮。
function validateStatement(problem) {
  const title = String(problem?.title || '').trim();
  const body = String(problem?.description || '').replace(/[\s\u200b-\u200d\ufeff*]/g, '');
  const login = /^(?:用户|账号|帐号|密码|手机|牛客网?)?登录(?:注册|[_\-|]|$)/.test(title);
  const notice = /^(?:抱歉[，,！!]?|对不起[，,！!]?|提示[：:])?(?:您|你)?(?:还|尚)?(?:(?:未|没有)(?:登录|报名)|无权(?:查看|访问)|(?:没有|暂无|无)[^，。！]{0,12}权限|权限不足|权限受限|禁止访问)/;
  const required = /(?:登录|登陆|报名)(?:比赛|本场比赛)?后(?:才|方)?(?:可以|可|能|允许)?(?:查看|访问|浏览)(?:完整|本|此|该)?(?:题|试题|比赛)/;
  if (login || notice.test(body) || required.test(body) || /^(?:该|本)?题目?(?:暂时)?(?:不可见|无权访问|未开放|无查看权限)/.test(body) ||
      /^(?:请|需要|您需要|必须)?先?(?:登录|登陆|报名)(?:后|才能|才可|再|查看|参加|本场|比赛|[！!。，]|$)/.test(body)) {
    throw new Error('牛客题面访问受限，请确认已登录、已报名并有查看权限');
  }
  if (!body || /^(?:请参考原题页面|暂无题目描述|暂无题面|题目描述|题目不存在|题目已删除|正在加载|加载中|null|undefined)[。.！!…]*$/i.test(body) ||
      body.startsWith('>由CompetitiveCompanion接收') || !/[\p{L}\p{N}]/u.test(body)) {
    throw new Error('牛客题面为空或无法解析，请检查登录、报名及题目权限');
  }
}

module.exports = {
  validateStatement,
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
