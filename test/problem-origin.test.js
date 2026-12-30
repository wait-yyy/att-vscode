'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const origin = require('../src/core/problem-origin');

test('problem-origin：listFolderForKey 生成安全文件夹名（保留中文、去掉路径非法字符）', () => {
  assert.equal(origin.listFolderForKey('cf:contest:2278'), 'cf-contest-2278');
  assert.equal(origin.listFolderForKey('lg:training:12'), 'lg-training-12');
  assert.equal(origin.listFolderForKey('custom:DP 专项'), 'custom-DP-专项');
  assert.equal(origin.listFolderForKey('custom:a/b\\c?d*e'), 'custom-a-b-c-d-e');
  assert.equal(origin.listFolderForKey(''), '');
});

test('problem-origin：classifyUrl 识别各平台单题与题单（比赛 / 训练 / 题单 / Vol）', () => {
  const cfContest = origin.classifyUrl('https://codeforces.com/contest/2278/problem/A');
  assert.equal(cfContest.site, 'codeforces');
  assert.equal(cfContest.kind, 'single');
  assert.equal(cfContest.contestId, '2278');
  assert.equal(cfContest.listKey, 'cf:contest:2278');

  const cfGym = origin.classifyUrl('https://codeforces.com/gym/104000');
  assert.equal(cfGym.kind, 'gym');
  assert.equal(cfGym.listKey, 'cf:gym:104000');
  assert.equal(cfGym.listFolder, 'cf-gym-104000');

  const lgTraining = origin.classifyUrl('https://www.luogu.com.cn/training/123');
  assert.equal(lgTraining.site, 'luogu');
  assert.equal(lgTraining.kind, 'training');
  assert.equal(lgTraining.listKey, 'lg:training:123');
  assert.equal(lgTraining.listFolder, 'lg-training-123');

  const lgProblem = origin.classifyUrl('https://www.luogu.com.cn/problem/P1000');
  assert.equal(lgProblem.kind, 'single');
  assert.equal(lgProblem.pid, 'P1000');
  assert.equal(lgProblem.listKey, '');

  const atSingle = origin.classifyUrl('https://atcoder.jp/contests/abc402/tasks/abc402_a');
  assert.equal(atSingle.kind, 'single');
  assert.equal(atSingle.contestId, 'abc402');
  assert.equal(atSingle.listKey, 'at:abc402');

  const atContest = origin.classifyUrl('https://atcoder.jp/contests/abc402');
  assert.equal(atContest.kind, 'contest');
  assert.equal(atContest.listName, 'AtCoder ABC402');

  const ncContest = origin.classifyUrl('https://ac.nowcoder.com/acm/contest/5657');
  assert.equal(ncContest.site, 'nowcoder');
  assert.equal(ncContest.kind, 'contest');
  assert.equal(ncContest.listKey, 'nc:5657');

  const ncProblem = origin.classifyUrl('https://ac.nowcoder.com/acm/problem/16692');
  assert.equal(ncProblem.kind, 'single');
  assert.equal(ncProblem.listKey, '');

  const qojContest = origin.classifyUrl('https://qoj.ac/contest/123');
  assert.equal(qojContest.site, 'qoj');
  assert.equal(qojContest.kind, 'contest');
  assert.equal(qojContest.listKey, 'qoj:123');

  const hduVol = origin.classifyUrl('https://acm.hdu.edu.cn/listproblem.php?vol=1');
  assert.equal(hduVol.kind, 'volume');
  assert.equal(hduVol.listKey, 'hdu:vol:1');
  assert.equal(hduVol.listFolder, 'hdu-vol-1');

  const vjContest = origin.classifyUrl('https://vjudge.net/contest/700000');
  assert.equal(vjContest.site, 'vjudge');
  assert.equal(vjContest.kind, 'contest');
  assert.equal(vjContest.listKey, 'vj:700000');

  assert.equal(origin.classifyUrl(''), null);
  assert.equal(origin.classifyUrl('https://example.com/x'), null);
});

test('problem-origin：listInfoForPlan 生成题单元数据，单题计划返回 null', () => {
  const cf = origin.listInfoForPlan({ target: 'cf-contest', contestId: '2278' });
  assert.deepEqual(
    { key: cf.key, kind: cf.kind, site: cf.site, folder: cf.folder, name: cf.name },
    { key: 'cf:contest:2278', kind: 'contest', site: 'codeforces', folder: 'cf-contest-2278', name: 'Codeforces 2278' },
  );
  const cfNamed = origin.listInfoForPlan({ target: 'cf-contest', contestId: '2278' }, { name: 'Codeforces Round 1000' });
  assert.equal(cfNamed.name, 'Codeforces Round 1000');

  const lg = origin.listInfoForPlan({ target: 'lg-set', psId: '123', kind: 'training' });
  assert.equal(lg.key, 'lg:training:123');
  assert.equal(lg.folder, 'lg-training-123');
  assert.equal(lg.kind, 'training');

  const nc = origin.listInfoForPlan({ target: 'nc-contest', contestId: '5657' });
  assert.equal(nc.key, 'nc:5657');
  assert.equal(nc.folder, 'nc-5657');

  const hdu = origin.listInfoForPlan({ target: 'hdu-volume', vol: '1' });
  assert.equal(hdu.key, 'hdu:vol:1');
  assert.equal(hdu.folder, 'hdu-vol-1');

  assert.equal(origin.listInfoForPlan({ target: 'cf-single', url: 'https://codeforces.com/contest/2278/problem/A' }), null);
  assert.equal(origin.listInfoForPlan({ target: 'lg-single', pid: 'P1000' }), null);
  assert.equal(origin.listInfoForPlan(null), null);
});

test('problem-origin：originOf 优先题单字段，其次按 URL 前缀推导', () => {
  const listed = origin.originOf({
    source_url: 'https://codeforces.com/contest/2278/problem/A',
    listKey: 'cf:contest:2278',
    listName: 'Codeforces Round 1000',
    listKind: 'contest',
    listFolder: 'cf-contest-2278',
  });
  assert.equal(listed.siteLabel, 'Codeforces');
  assert.equal(listed.contestKey, 'cf:contest:2278');
  assert.equal(listed.contestLabel, 'Codeforces Round 1000');
  assert.equal(listed.list.folder, 'cf-contest-2278');
  assert.equal(listed.hasContest, true);

  const derived = origin.originOf({ source_url: 'https://atcoder.jp/contests/abc402/tasks/abc402_a' });
  assert.equal(derived.siteLabel, 'AtCoder');
  assert.equal(derived.contestKey, 'at:abc402');
  assert.equal(derived.contestLabel, 'AtCoder ABC402');

  const single = origin.originOf({ source_url: 'https://www.luogu.com.cn/problem/P1000' });
  assert.equal(single.siteLabel, '洛谷');
  assert.equal(single.contestLabel, '单题');
  assert.equal(single.list, null);

  const custom = origin.originOf({ title: '无链接题', source: 'import' });
  assert.equal(custom.contestLabel, '单题');
  assert.ok(custom.siteLabel);
});

test('problem-origin：lists 注册表改名覆盖比赛 / 题单显示名，无来源归入「其他」', () => {
  const lists = [{ key: 'nc:145137', name: '牛客周赛 Round 100', kind: 'contest', site: 'nowcoder', folder: '牛客周赛-Round-100' }];
  const derived = origin.originOf({ source_url: 'https://ac.nowcoder.com/acm/contest/145137/A' }, lists);
  assert.equal(derived.contestKey, 'nc:145137');
  assert.equal(derived.contestLabel, '牛客周赛 Round 100');
  const explicit = origin.originOf({ source_url: 'https://ac.nowcoder.com/acm/contest/145137/A', listKey: 'nc:145137', listName: '牛客比赛 145137' }, lists);
  assert.equal(explicit.contestLabel, '牛客周赛 Round 100');
  assert.equal(explicit.list.folder, '牛客周赛-Round-100');
  const members = origin.listMemberships({ listKey: 'nc:145137', listName: '牛客比赛 145137' }, lists);
  assert.equal(members[0].name, '牛客周赛 Round 100');
  assert.equal(origin.originOf({ title: 'x', source: 'user' }).siteLabel, '其他');
  assert.equal(origin.originOf({ title: 'x', source: 'companion' }).siteLabel, 'Companion');
  assert.equal(origin.siteScopeDirName('nowcoder'), '牛客');
});

test('problem-origin：listMemberships 主题单 + 额外保存的题单（多归属）', () => {
  const lists = [
    { key: 'cf:contest:2278', name: 'Codeforces 2278', kind: 'contest', site: 'codeforces', folder: 'cf-contest-2278' },
    { key: 'custom:补题', name: '补题', kind: 'custom', site: 'custom', folder: 'custom-补题' },
  ];
  const problem = {
    listKey: 'cf:contest:2278',
    listName: 'Codeforces 2278',
    collections: ['custom:补题', 'custom:不存在的题单'],
  };
  const members = origin.listMemberships(problem, lists);
  assert.equal(members.length, 3);
  assert.equal(members[0].key, 'cf:contest:2278');
  assert.equal(members[0].primary, true);
  assert.equal(members[1].name, '补题');
  assert.equal(members[1].primary, false);
  assert.equal(members[2].name, 'custom:不存在的题单');
  assert.deepEqual(origin.listMemberships({}, lists), []);
});
