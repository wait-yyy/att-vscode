'use strict';

// 仅注册纯定义，命令识别、展示和语言映射不加载网络协议。
const sites = [
  require('./codeforces/definition'),
  require('./luogu/definition'),
  require('./atcoder/definition'),
  require('./nowcoder/definition'),
  require('./vjudge/definition'),
  require('./qoj/definition'),
  require('./hdu/definition'),
];
const byId = new Map();
const byTarget = new Map();
for (const site of sites) {
  if (byId.has(site.id)) throw new Error('平台重复注册 ' + site.id);
  if (typeof site.origin !== 'function' || (site.lists.length && typeof site.describeList !== 'function')) {
    throw new Error('缺少平台分组规则 ' + site.id);
  }
  byId.set(site.id, site);
  for (const target of [site.singleTarget, ...site.lists]) {
    if (byTarget.has(target)) throw new Error('抓取入口重复注册 ' + target);
    byTarget.set(target, site);
  }
}

function detect(url) {
  return sites.find(site => site.matches(url));
}

function crawl(services, plan, options = {}) {
  const site = byTarget.get(plan?.target);
  if (!site) throw new Error('不支持的抓取类型：' + plan?.target);
  return (site.singleTarget === plan.target ? site.crawlSingle : site.crawlList)(services, plan, options);
}

module.exports = { sites, detect, crawl, byId: id => byId.get(id), byTarget: name => byTarget.get(name) };
