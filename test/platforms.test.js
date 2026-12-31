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
