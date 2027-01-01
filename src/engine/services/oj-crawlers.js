'use strict';

const { stripTags, preToText, normalizeSampleText, richMarkdown, extractBalancedDiv } = require('../../platforms/crawler-common');

// 保持原来的具名 API，平台适配器共享相同的解析与请求实现。
const { adapters, getPlatform } = require('../../platforms');
const { parseProblemUrl } = require('../../core/oj');

async function crawlUrl(url, options = {}) {
  const ref = parseProblemUrl(url);
  if (!ref) throw new Error('不支持的题目链接：' + url);
  const site = getPlatform(ref.oj);
  if (site.dedicatedCrawler) throw new Error('请使用对应平台的抓取方式：' + ref.oj);
  return site.crawlSingle({ ojCrawlers: module.exports }, ref, options);
}

module.exports = {
  ...Object.assign({}, ...adapters.filter(site => !site.dedicatedCrawler).map(site => site.crawler)),
  crawlUrl, extractBalancedDiv, preToText, stripTags, richMarkdown, normalizeSampleText,
};
