'use strict';

// 只同步 GitHub 最新正式版。运行时仅由 vsce 使用发布凭据，禁止回显子进程输出。
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buffer } = require('node:stream/consumers');
const { setTimeout: sleep } = require('node:timers/promises');
const yauzl = require('yauzl');
const { publisher, name } = require('../package.json');

const id = `${publisher}.${name}`;
const repo = 'wait-yyy/att-vscode';
const github = `https://api.github.com/repos/${repo}/releases/latest`;
const gallery = 'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery';
const stable = /^\d+\.\d+\.\d+$/;

class SyncError extends Error {}

// 只重试公开的查询和下载。上传结果不明确时，交给市场状态检查和人工复核。
async function request(operation, url, options = {}, binary = false, fetcher = fetch, pause = sleep) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetcher(url, { ...options, signal: AbortSignal.timeout(30000) });
      if (response.ok) return binary ? Buffer.from(await response.arrayBuffer()) : await response.json();
      if (attempt === 2 || (response.status < 500 && response.status !== 429)) {
        throw new SyncError(`${operation} 失败（HTTP ${response.status}）`);
      }
    } catch (error) {
      if (error instanceof SyncError) throw error;
      if (attempt === 2) throw new SyncError(`${operation} 失败，请检查网络和服务状态`);
    }
    await pause(2000 * (attempt + 1));
  }
}

function failureMessage(error, actions) {
  const reason = error instanceof SyncError ? error.message : '同步失败，请核查发布包和服务状态';
  return (actions ? '::error title=Marketplace::' : '[publish] ') + reason;
}

function releaseInfo(release, tag) {
  const version = release.tag_name?.slice(1);
  if (release.draft || release.prerelease || !stable.test(version) || release.tag_name !== 'v' + version ||
      (tag && tag !== release.tag_name)) {
    throw new SyncError('GitHub 最新正式版与目标标签不符，请核对发布状态');
  }
  const file = `${name}-${version}.vsix`;
  const url = `https://github.com/${repo}/releases/download/v${version}/${file}`;
  const assets = release.assets.filter((item) => item.name === file);
  const asset = assets[0];
  if (assets.length !== 1 || asset.state !== 'uploaded' || asset.browser_download_url !== url ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest) || !(asset.size > 0)) {
    throw new SyncError('GitHub 正式版安装包或摘要异常');
  }
  return { version, file, url, digest: asset.digest, size: asset.size };
}

async function marketVersion(get = request) {
  const result = await get('查询 Marketplace', gallery, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json;api-version=7.2-preview.1' },
    body: JSON.stringify({ filters: [{ criteria: [{ filterType: 7, value: id }], pageNumber: 1, pageSize: 1 }], flags: 17 }),
  });
  const entry = result.results?.[0]?.extensions?.[0];
  if (`${entry?.publisher?.publisherName}.${entry?.extensionName}` !== id) {
    throw new SyncError('未查到预期的 Marketplace 扩展');
  }
  const versions = entry.versions.filter((v) => stable.test(v.version) &&
    !v.properties?.some((p) => p.key === 'Microsoft.VisualStudio.Code.PreRelease' && p.value === 'true'));
  if (!versions.length) throw new SyncError('未查到 Marketplace 的公开正式版本');
  return versions.map((v) => v.version).sort(compare).at(-1);
}

function compare(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

async function verifyPackage(file, data, release) {
  if (data.length !== release.size || 'sha256:' + createHash('sha256').update(data).digest('hex') !== release.digest) {
    throw new SyncError('GitHub 安装包大小或 SHA-256 不匹配');
  }
  fs.writeFileSync(file, data, { flag: 'wx' });
  const zip = await yauzl.openPromise(file, { strictFileNames: true });
  let manifest;
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== 'extension/package.json') continue;
      if (manifest !== undefined) throw new SyncError('VSIX 内含重复清单');
      manifest = JSON.parse(await buffer(await zip.openReadStreamPromise(entry)));
    }
  } finally {
    zip.close();
  }
  if (manifest?.publisher !== publisher || manifest.name !== name || manifest.version !== release.version) {
    throw new SyncError('VSIX 发布者、扩展名或版本不符');
  }
}

function upload(file) {
  if (!process.env.VSCE_PAT) throw new SyncError('缺少 VSCE_PAT，请在 GitHub Actions 配置仓库密钥后重试');
  const cli = require.resolve('@vscode/vsce/vsce');
  const result = spawnSync(process.execPath, [cli, 'publish', '--packagePath', file, '--skip-duplicate'], {
    stdio: 'ignore', timeout: 180000, windowsHide: true,
  });
  if (result.status !== 0) throw new SyncError('Marketplace 发布失败，请核查发布者权限、密钥有效期和市场审核状态');
}

async function sync({ tag, dryRun = false, latest = marketVersion, publish = upload, pause = sleep, get = request } = {}) {
  const release = releaseInfo(await get('查询 GitHub', github), tag);
  const current = await latest();
  console.log(`[publish] ${id} · GitHub ${release.version} · Marketplace ${current}`);
  if (current === release.version) return;
  if (compare(current, release.version) > 0) throw new SyncError('市场正式版高于 GitHub 最新正式版，已停止同步');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-marketplace-'));
  const file = path.join(dir, release.file);
  try {
    await verifyPackage(file, await get('下载 VSIX', release.url, {}, true), release);
    console.log(`[publish] 已核对 ${release.file} · ${release.digest}`);
    if (dryRun) return;
    await publish(file);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  }

  for (let i = 0; i < 40; i++) {
    await pause(15000);
    if (await latest() === release.version) {
      console.log(`[publish] Marketplace 已公开 ${id}@${release.version}`);
      return;
    }
  }
  throw new SyncError('市场尚未公开目标版本，请检查审核状态后重跑同步，勿重新打包或移动标签');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--dry-run')) {
    console.error('用法：npm run publish:marketplace [-- --dry-run]');
    process.exit(1);
  }
  const ref = process.env.GITHUB_REF || '';
  const tag = ref.startsWith('refs/tags/') ? ref.slice('refs/tags/'.length) : undefined;
  sync({ tag, dryRun: process.argv.includes('--dry-run') }).catch((error) => {
    console.error(failureMessage(error, process.env.GITHUB_ACTIONS === 'true'));
    process.exitCode = 1;
  });
}

module.exports = { releaseInfo, sync, marketVersion, request, failureMessage };
