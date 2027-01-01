'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { buffer } = require('node:stream/consumers');
const { ZipFile } = require('yazl');
const { releaseInfo, sync, marketVersion, request, failureMessage } = require('../scripts/publish-marketplace');

const version = '2.0.0';
const tag = 'v' + version;
const file = 'algorithm-training-tool-2.0.0.vsix';
const url = 'https://github.com/wait-yyy/att-vscode/releases/download/' + tag + '/' + file;

async function fixture(changes = {}) {
  const zip = new ZipFile();
  const manifest = { name: 'algorithm-training-tool', publisher: 'waityyy', version, ...changes };
  zip.addBuffer(Buffer.from(JSON.stringify(manifest)), 'extension/package.json');
  zip.end();
  const data = await buffer(zip.outputStream);
  const digest = 'sha256:' + createHash('sha256').update(data).digest('hex');
  const asset = { name: file, state: 'uploaded', browser_download_url: url, digest, size: data.length };
  const release = { tag_name: tag, draft: false, prerelease: false, assets: [asset] };
  const calls = [];
  const options = {
    tag, latest: async () => '1.5.0', pause: async () => {},
    get: async (_, target) => {
      calls.push(target);
      if (target === url) return data;
      assert.equal(target, 'https://api.github.com/repos/wait-yyy/att-vscode/releases/latest');
      return release;
    },
    publish: async () => assert.fail('不应上传'),
  };
  return { release, data, asset, options, calls };
}

test('仅接受标签一致且有唯一公开附件的 GitHub 正式版', async () => {
  const { release, asset } = await fixture();
  assert.equal(releaseInfo(release, tag).version, version);
  assert.throws(() => releaseInfo(release, 'v1.9.0'));
  for (const changes of [{ draft: true }, { prerelease: true }, { tag_name: tag + '-beta' },
    { assets: [] }, { assets: [asset, asset] }, { assets: [{ ...asset, browser_download_url: 'https://example.invalid' }] },
    { assets: [{ ...asset, digest: '' }] }]) {
    assert.throws(() => releaseInfo({ ...release, ...changes }));
  }
});

test('查询市场时识别目标扩展，按数字排序且排除预发布版', async () => {
  const entry = {
    publisher: { publisherName: 'waityyy' }, extensionName: 'algorithm-training-tool',
    versions: [{ version: '1.9.0' }, { version: '1.10.0' }, { version: '2.0.0',
      properties: [{ key: 'Microsoft.VisualStudio.Code.PreRelease', value: 'true' }] }],
  };
  const get = async () => ({ results: [{ extensions: [entry] }] });
  assert.equal(await marketVersion(get), '1.10.0');
  entry.extensionName = 'wrong-extension';
  await assert.rejects(marketVersion(get), /预期/);
});

test('已同步时不下载，市场版本较高时拒绝回退', async () => {
  const { options, calls } = await fixture();
  await sync({ ...options, latest: async () => version });
  await assert.rejects(sync({ ...options, latest: async () => '2.0.1' }), /高于/);
  assert.equal(calls.includes(url), false);
});

test('试跑只下载并核验，摘要、发布者、名称或版本不符时均禁止上传', async () => {
  const { options, data, calls } = await fixture();
  await sync({ ...options, dryRun: true });
  assert.equal(calls.at(-1), url);
  data[0] ^= 1;
  await assert.rejects(sync(options), /SHA-256/);
  for (const change of [{ publisher: 'other' }, { name: 'other' }, { version: '2.0.1' }]) {
    await assert.rejects(sync((await fixture(change)).options), /发布者、扩展名或版本不符/);
  }
});

test('只上传已核验的原包一次，等待市场公开后才通过，随后清理临时文件', async () => {
  const { options, data } = await fixture();
  const versions = ['1.5.0', '1.5.0', version];
  const uploaded = [];
  await sync({
    ...options, latest: async () => versions.shift(),
    publish: (vsix) => {
      assert.deepEqual(fs.readFileSync(vsix), data);
      uploaded.push(vsix);
    },
  });
  assert.equal(uploaded.length, 1);
  assert.equal(versions.length, 0);
  assert.equal(fs.existsSync(uploaded[0]), false);
});

test('市场未公开时限时失败，不重复提交', async () => {
  const { options } = await fixture();
  let count = 0;
  await assert.rejects(sync({ ...options, publish: () => count++ }), /尚未公开/);
  assert.equal(count, 1);
});

test('市场查询仅在短暂故障后重试，失败注释不包含原始响应或凭据', async () => {
  let count = 0;
  const query = (fetcher) => request('查询 Marketplace', 'https://example.invalid', {}, false, fetcher, async () => {});
  const result = await query(async () => ++count === 1 ? { status: 503 } : { ok: true, json: () => 'ok' });
  assert.equal(count, 2);
  assert.equal(result, 'ok');
  const fake = 'fictional-sensitive-detail';
  count = 0;
  await assert.rejects(query(async () => {
    count++;
    return { status: 403, statusText: fake };
  }), (error) => {
    assert.equal(failureMessage(error, true), '::error title=Marketplace::查询 Marketplace 失败（HTTP 403）');
    return true;
  });
  assert.equal(count, 1);
  count = 0;
  await assert.rejects(query(async () => {
    count++;
    throw new Error(fake);
  }), /检查网络/);
  assert.equal(count, 3);
  assert.ok(!failureMessage(new Error(fake), true).includes(fake));
});
