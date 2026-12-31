'use strict';

const { sites } = require('./catalog');

const protocols = {
  codeforces: { crawler: require('./codeforces/crawler'), login: require('./codeforces/login'), submission: require('./codeforces/submit') },
  luogu: { crawler: require('./luogu/crawler'), login: require('./luogu/login'), submission: require('./luogu/submit') },
  atcoder: { crawler: require('./atcoder/crawler'), login: require('./atcoder/login'), submission: require('./atcoder/submit') },
  nowcoder: { crawler: require('./nowcoder/crawler'), login: require('./nowcoder/login'), submission: require('./nowcoder/submit') },
  vjudge: { crawler: require('./vjudge/crawler'), login: require('./vjudge/login') },
  qoj: { crawler: require('./qoj/crawler'), login: require('./qoj/login'), submission: require('./qoj/submit') },
  hdu: { crawler: require('./hdu/crawler'), login: require('./hdu/login'), submission: require('./hdu/submit') },
};

// 此处只做注册和能力校验。URL 解析不应加载网络栈。
const adapters = sites.map(site => {
  const protocol = protocols[site.id];
  if (!protocol || site.meta.autoSubmit !== Boolean(protocol.submission?.submit && protocol.submission?.poll)) {
    throw new Error('平台能力注册不一致 ' + site.id);
  }
  return Object.freeze({ ...site, ...protocol });
});
const byId = new Map(adapters.map(site => [site.id, site]));

module.exports = { adapters, getPlatform: id => byId.get(id) };
