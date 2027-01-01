'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { adapters, getPlatform } = require('../src/platforms');
const catalog = require('../src/platforms/catalog');
const oj = require('../src/core/oj');
const { ojSubmit, ojLogin } = require('../src/engine');

for (const site of adapters) {
  test(site.id + ' 注册信息、抓取路由和实际能力一致', () => {
    assert.equal(getPlatform(site.id), site);
    assert.equal(typeof site.login.verify, 'function');
    assert.equal(ojLogin.supportsPasswordLogin(site.id), !!site.login.password);
    assert.equal(ojSubmit.supportsOj(site.id), !!site.submission);
    assert.equal(oj.supportsAutoSubmit(site.id), !!site.submission);
    const services = { codeforces: site.crawler, luogu: site.crawler, ojCrawlers: site.crawler };
    const stub = {};
    for (const name of Object.keys(site.crawler)) stub[name] = (...args) => ({ name, args });
    for (const key of Object.keys(services)) services[key] = stub;
    for (const target of [site.singleTarget, ...site.lists]) {
      const plan = { target };
      assert.equal(oj.planOj(plan), site.id);
      assert.equal(oj.isListPlan(plan), target !== site.singleTarget);
      assert.ok(site.descriptions[target]);
      const result = catalog.crawl(services, plan, { cookie: 'fixture' });
      assert.match(result.name, target === site.singleTarget ? /Single$/ : /Contest|Set|Volume/);
      assert.equal(result.args.at(-1).cookie, 'fixture');
    }
  });
}

test('未注册平台与未知 target 明确失败，无默认发送路径', async () => {
  assert.equal(getPlatform('unknown'), undefined);
  assert.throws(() => catalog.crawl({}, { target: 'unknown' }), /不支持/);
  await assert.rejects(ojSubmit.pollOj({ ref: { oj: 'unknown' } }), /不支持/);
});

test('所有题单从输入、平台定义到网址分组和实际入库共用同一个键', () => {
  const { classifyUrl, listInfoForPlan } = require('../src/core/problem-origin');
  const samples = [
    'https://codeforces.com/gym/123', 'https://codeforces.com/group/aB9/contest/456',
    'https://codeforces.com/contest/123', 'https://www.luogu.com.cn/training/123', 'ps:234',
    'at:abc402', 'ncc:123', 'vjc:123', 'qojc:123', 'hdu:vol:1',
  ];
  const { saveCrawl } = require('../src/application/crawl');
  const seen = new Map();
  const store = {
    transaction: operation => operation(),
    getList: key => seen.get(key),
    ensureList: list => { seen.set(list.key, list); return list; },
    upsertProblems: rows => rows.map(problem => ({ problem })),
  };
  const targets = new Set();
  for (const sample of samples) {
    const plan = oj.parseCrawlInput(sample);
    const info = listInfoForPlan(plan);
    const origin = classifyUrl(info.url);
    const site = catalog.byTarget(plan.target);
    assert.equal(typeof site.describeList, 'function', site.id);
    assert.equal(info.site, site.id);
    assert.equal(origin.listKey, info.key);
    assert.equal(origin.listFolder, info.folder);
    assert.equal(origin.siteLabel, site.meta.label);
    const result = saveCrawl(store, plan, { problems: [{ title: 'sample' }] });
    assert.equal(result.added[0].listKey, info.key);
    assert.equal(result.added[0].listFolder, info.folder);
    targets.add(plan.target);
  }
  assert.deepEqual(targets, new Set(oj.LIST_TARGETS));
});

test('站点定义是 Companion、来源、图标及 CPH 能力的共同来源，兼容旧入口', () => {
  const { detectPlatform, PLATFORM_LABELS, parseCrawlInput } = require('../src/core/companion');
  const { sourceGroupOf } = require('../src/core/problem-record');
  const { classifyUrl } = require('../src/core/problem-origin');
  for (const site of catalog.sites) {
    const icon = require('node:path').join(__dirname, '../resources/icons/sites', site.icon || site.id + '.png');
    assert.ok(require('node:fs').statSync(icon).isFile());
    assert.equal(PLATFORM_LABELS[site.id], site.meta.label);
    assert.equal(sourceGroupOf({ source: site.id }), site.meta.label);
    assert.equal(oj.supportsCphSubmit(site.id), site.id === 'codeforces');
  }
  for (const url of ['https://acm.hdu.edu.cn/problem/123', 'https://ac.nowcoder.com/acm/problem/?id=123']) {
    const ref = oj.parseProblemUrl(url);
    const origin = classifyUrl(url);
    assert.equal(origin.site, detectPlatform(url));
    assert.equal(origin.pid || origin.problemId, '123');
    assert.equal(origin.siteLabel, oj.ojLabel(ref.oj));
  }
  assert.deepEqual(parseCrawlInput('U123'), { target: 'lg-single', pid: 'U123' });
  assert.deepEqual(parseCrawlInput('https://codeforces.ru/contest/123/problem/A'), {
    target: 'cf-single', url: 'https://codeforces.ru/contest/123/problem/A',
  });
});
