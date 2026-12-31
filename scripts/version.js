'use strict';

// 版本号统一升级脚本：同步 package.json / package-lock.json / CHANGELOG.md
// 用法：
//   node scripts/version.js patch | minor | major | <x.y.z> [--dry-run] [--date YYYY-MM-DD]
// 典型流程见 RELEASING.md，升级后执行：npm run verify && npm run package

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
}

function writeJson(file, value) {
  fs.writeFileSync(path.join(root, file), JSON.stringify(value, null, 2) + '\n');
}

function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareVersion(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function bumpVersion(current, target) {
  const cur = parseVersion(current);
  if (!cur) throw new Error(`当前 package.json 版本号无法解析：${current}`);
  const arg = String(target || '').trim();
  let next;
  if (arg === 'patch') next = [cur[0], cur[1], cur[2] + 1];
  else if (arg === 'minor') next = [cur[0], cur[1] + 1, 0];
  else if (arg === 'major') next = [cur[0] + 1, 0, 0];
  else next = parseVersion(arg);
  if (!next) throw new Error(`无法识别的版本参数：${arg || '(空)'}（可用 patch / minor / major / x.y.z）`);
  if (compareVersion(next, cur) <= 0) throw new Error(`新版本 ${next.join('.')} 必须大于当前版本 ${cur.join('.')}`);
  return next.join('.');
}

function today(dateArg) {
  if (dateArg) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) throw new Error(`日期格式应为 YYYY-MM-DD：${dateArg}`);
    return dateArg;
  }
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function updateChangelog(text, version, date) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const unreleased = lines.findIndex((line) => /^##\s+\[?Unreleased\]?\s*$/i.test(line.trim()));
  const heading = `## [${version}] — ${date}`;
  if (unreleased >= 0) {
    lines[unreleased] = heading;
  } else {
    // 在 "# Changelog" 后插入新版本小节
    let insertAt = 0;
    while (insertAt < lines.length && !/^#\s+Changelog/i.test(lines[insertAt])) insertAt++;
    insertAt = Math.min(insertAt + 1, lines.length);
    lines.splice(insertAt, 0, '', heading, '', '- 待补充本版变更');
  }
  return lines.join('\n');
}

function main() {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const positional = argv.filter((a) => !a.startsWith('--'));
  if (flags.has('--help') || flags.has('-h') || !positional[0]) {
    console.log('用法：node scripts/version.js <patch|minor|major|x.y.z> [--dry-run] [--date YYYY-MM-DD]');
    process.exit(positional[0] ? 0 : 1);
  }
  const dateIndex = argv.indexOf('--date');
  const dateArg = dateIndex >= 0 ? argv[dateIndex + 1] : '';
  const dryRun = flags.has('--dry-run');

  const pkg = readJson('package.json');
  const current = pkg.version;
  const next = bumpVersion(current, positional[0]);
  const date = today(dateArg);

  const lockPath = path.join(root, 'package-lock.json');
  const hasLock = fs.existsSync(lockPath);
  let lock = null;
  if (hasLock) {
    lock = readJson('package-lock.json');
    if (lock.packages && lock.packages['']) lock.packages[''].version = next;
    lock.version = next;
  }

  const changelogPath = path.join(root, 'CHANGELOG.md');
  const changelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '# Changelog\n';
  const nextChangelog = updateChangelog(changelog, next, date);

  if (dryRun) {
    console.log(`[version] ${current} → ${next}（${date}，dry-run，不写入文件）`);
    return;
  }

  pkg.version = next;
  writeJson('package.json', pkg);
  if (lock) writeJson('package-lock.json', lock);
  fs.writeFileSync(changelogPath, nextChangelog);

  console.log(`[version] ${current} → ${next}（${date}）`);
  console.log('[version] 已更新 package.json' + (lock ? ' / package-lock.json' : '') + ' / CHANGELOG.md');
  console.log('[version] 下一步：');
  console.log('  1. 完善 CHANGELOG.md 中该版本的条目');
  console.log('  2. npm run verify && npm run package');
  console.log(`  3. git add -A && git commit -m "chore(release): v${next}"`);
  console.log(`  4. git tag -a v${next} -m "v${next}" && git push origin main --tags`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[version] ${error && error.message ? error.message : error}`);
    process.exit(1);
  }
}

module.exports = { parseVersion, bumpVersion, updateChangelog, today };
