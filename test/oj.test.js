'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const oj = require('../src/core/oj');
const crawlers = require('../src/engine/services/oj-crawlers');
const submit = require('../src/engine/services/oj-submit');
const { sourceGroupOf } = require('../src/core/store');
const companion = require('../src/core/companion');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('OJ 识别：detectOjByUrl 覆盖主流平台', () => {
  assert.equal(oj.detectOjByUrl('https://codeforces.com/contest/1/problem/A'), 'codeforces');
  assert.equal(oj.detectOjByUrl('https://www.luogu.com.cn/problem/P1000'), 'luogu');
  assert.equal(oj.detectOjByUrl('https://atcoder.jp/contests/abc402/tasks/abc402_a'), 'atcoder');
  assert.equal(oj.detectOjByUrl('https://ac.nowcoder.com/acm/contest/5657/A'), 'nowcoder');
  assert.equal(oj.detectOjByUrl('https://vjudge.net/problem/CodeForces-1A'), 'vjudge');
  assert.equal(oj.detectOjByUrl('https://qoj.ac/problem/9'), 'qoj');
  assert.equal(oj.detectOjByUrl('https://acm.hdu.edu.cn/showproblem.php?pid=1000'), 'hdu');
  assert.equal(oj.detectOjByUrl('https://example.com'), null);
});

test('OJ 识别：parseProblemUrl 解析各平台题目定位信息', () => {
  const cf = oj.parseProblemUrl('https://codeforces.com/contest/2278/problem/A');
  assert.deepEqual({ oj: cf.oj, contestId: cf.contestId, index: cf.index, kind: cf.kind }, { oj: 'codeforces', contestId: '2278', index: 'A', kind: 'contest' });
  const cfGym = oj.parseProblemUrl('https://codeforces.com/gym/104000/problem/B');
  assert.equal(cfGym.kind, 'gym');
  assert.equal(cfGym.index, 'B');
  const cfPs = oj.parseProblemUrl('https://codeforces.com/problemset/problem/4/A');
  assert.equal(cfPs.kind, 'problemset');
  assert.equal(cfPs.contestId, '4');

  const lg = oj.parseProblemUrl('https://www.luogu.com.cn/problem/P1000');
  assert.deepEqual({ oj: lg.oj, pid: lg.pid, prefix: lg.prefix, problemId: lg.problemId }, { oj: 'luogu', pid: 'P1000', prefix: 'P', problemId: '1000' });

  const at = oj.parseProblemUrl('https://atcoder.jp/contests/abc402/tasks/abc402_a');
  assert.deepEqual({ oj: at.oj, contest: at.contest, task: at.task }, { oj: 'atcoder', contest: 'abc402', task: 'abc402_a' });

  const nc = oj.parseProblemUrl('https://ac.nowcoder.com/acm/problem/16692');
  assert.equal(nc.oj, 'nowcoder');
  assert.equal(nc.problemId, '16692');
  const ncContest = oj.parseProblemUrl('https://ac.nowcoder.com/acm/contest/5657/A');
  assert.deepEqual({ oj: ncContest.oj, contestId: ncContest.contestId, index: ncContest.index }, { oj: 'nowcoder', contestId: '5657', index: 'A' });

  const vj = oj.parseProblemUrl('https://vjudge.net/problem/CodeForces-1A');
  assert.equal(vj.oj, 'vjudge');
  assert.equal(vj.handle, 'CodeForces-1A');

  const qoj = oj.parseProblemUrl('https://qoj.ac/problem/9');
  assert.deepEqual({ oj: qoj.oj, problemId: qoj.problemId }, { oj: 'qoj', problemId: '9' });
  const qojContest = oj.parseProblemUrl('https://qoj.ac/contest/123/problem/456');
  assert.equal(qojContest.contestId, '123');
  assert.equal(qojContest.problemId, '456');

  const hdu = oj.parseProblemUrl('https://acm.hdu.edu.cn/showproblem.php?pid=1000');
  assert.deepEqual({ oj: hdu.oj, pid: hdu.pid }, { oj: 'hdu', pid: '1000' });
});

test('OJ 爬取输入：parseCrawlInput 支持各平台链接与简写', () => {
  const cases = [
    ['https://codeforces.com/contest/2278/problem/A', 'cf-single'],
    ['https://codeforces.com/contest/2278', 'cf-contest'],
    ['cf:2278', 'cf-contest'],
    ['2278', 'cf-contest'],
    ['https://www.luogu.com.cn/problem/P1000', 'lg-single'],
    ['P1000', 'lg-single'],
    ['https://www.luogu.com.cn/training/123', 'lg-set'],
    ['ps:123', 'lg-set'],
    ['https://atcoder.jp/contests/abc402/tasks/abc402_a', 'atcoder-single'],
    ['at:abc402_a', 'atcoder-single'],
    ['at:abc402', 'atcoder-contest'],
    ['https://atcoder.jp/contests/abc402', 'atcoder-contest'],
    ['https://ac.nowcoder.com/acm/problem/16692', 'nc-single'],
    ['nc:16692', 'nc-single'],
    ['nc:5657/A', 'nc-single'],
    ['https://vjudge.net/problem/CodeForces-1A', 'vj-single'],
    ['vj:CodeForces-1A', 'vj-single'],
    ['https://vjudge.net/problem/AtCoder-abc402_a', 'vj-single'],
    ['vj:AtCoder-abc402_a', 'vj-single'],
    ['https://qoj.ac/problem/9', 'qoj-single'],
    ['qoj:9', 'qoj-single'],
    ['https://qoj.ac/contest/123', 'qoj-contest'],
    ['qojc:123', 'qoj-contest'],
    ['https://acm.hdu.edu.cn/showproblem.php?pid=1000', 'hdu-single'],
    ['hdu:1000', 'hdu-single'],
    ['https://codeforces.com/gym/104000', 'cf-contest'],
    ['https://codeforces.com/group/abc/contest/123', 'cf-group-contest'],
    ['https://www.luogu.com.cn/problemSet/456', 'lg-set'],
    ['https://ac.nowcoder.com/acm/contest/16692', 'nc-contest'],
    ['ncc:16692', 'nc-contest'],
    ['https://vjudge.net/contest/700000', 'vj-contest'],
    ['vjc:700000', 'vj-contest'],
    ['https://acm.hdu.edu.cn/listproblem.php?vol=1', 'hdu-volume'],
    ['hdu:vol:1', 'hdu-volume'],
    ['hduvol:2', 'hdu-volume'],
  ];
  for (const [input, target] of cases) {
    const plan = oj.parseCrawlInput(input);
    assert.ok(plan, `应能识别：${input}`);
    assert.equal(plan.target, target, `输入 ${input} 的 target`);
    assert.ok(oj.describeCrawlPlan(plan).includes('正在抓取'), `输入 ${input} 有进度标题`);
  }
  assert.equal(oj.parseCrawlInput(''),
    null);
  assert.equal(oj.parseCrawlInput('这不是链接'), null);
  assert.equal(oj.parseCrawlInput('at:abc402_a').task, 'abc402_a');
  assert.equal(oj.parseCrawlInput('nc:5657/A').url, 'https://ac.nowcoder.com/acm/contest/5657/A');
  assert.equal(oj.parseCrawlInput('https://acm.hdu.edu.cn/showproblem.php?pid=1000').pid, '1000');
  assert.equal(oj.parseProblemUrl('https://vjudge.net/problem/AtCoder-abc402_a').handle, 'AtCoder-abc402_a');
  assert.equal(typeof crawlers.crawlVjudgeFromSource, 'function');
});

test('OJ 爬取输入：自动识别单题 / 题单（isListPlan / planOj / kind）', () => {
  const listCases = [
    ['https://codeforces.com/contest/2278', 'codeforces'],
    ['https://codeforces.com/gym/104000', 'codeforces'],
    ['https://codeforces.com/group/abc/contest/123', 'codeforces'],
    ['https://www.luogu.com.cn/training/123', 'luogu'],
    ['https://www.luogu.com.cn/problemSet/456', 'luogu'],
    ['ps:123', 'luogu'],
    ['https://atcoder.jp/contests/abc402', 'atcoder'],
    ['https://ac.nowcoder.com/acm/contest/16692', 'nowcoder'],
    ['ncc:16692', 'nowcoder'],
    ['https://vjudge.net/contest/700000', 'vjudge'],
    ['vjc:700000', 'vjudge'],
    ['https://qoj.ac/contest/123', 'qoj'],
    ['qojc:123', 'qoj'],
    ['https://acm.hdu.edu.cn/listproblem.php?vol=1', 'hdu'],
    ['hdu:vol:1', 'hdu'],
  ];
  for (const [input, site] of listCases) {
    const plan = oj.parseCrawlInput(input);
    assert.ok(plan, `应能识别：${input}`);
    assert.equal(oj.isListPlan(plan), true, `应识别为题单：${input}`);
    assert.equal(oj.planOj(plan), site, `题单所属平台：${input}`);
  }
  const singleCases = [
    'https://codeforces.com/contest/2278/problem/A',
    'https://codeforces.com/problemset/problem/4/A',
    'https://www.luogu.com.cn/problem/P1000',
    'P1000',
    'https://atcoder.jp/contests/abc402/tasks/abc402_a',
    'https://ac.nowcoder.com/acm/contest/5657/A',
    'nc:16692',
    'https://vjudge.net/problem/CodeForces-1A',
    'vj:CodeForces-1A',
    'https://qoj.ac/problem/9',
    'qoj:9',
    'https://acm.hdu.edu.cn/showproblem.php?pid=1000',
    'hdu:1000',
  ];
  for (const input of singleCases) {
    const plan = oj.parseCrawlInput(input);
    assert.ok(plan, `应能识别：${input}`);
    assert.equal(oj.isListPlan(plan), false, `应识别为单题：${input}`);
  }
  assert.equal(oj.parseCrawlInput('https://www.luogu.com.cn/training/123').kind, 'training');
  assert.equal(oj.parseCrawlInput('https://www.luogu.com.cn/problemSet/456').kind, 'set');
  assert.equal(oj.isListPlan(null), false);
});

test('OJ 爬取输入：submitPageUrl / problemToken / 自动提交能力', () => {
  assert.equal(oj.submitPageUrl(oj.parseProblemUrl('https://codeforces.com/contest/2278/problem/A')), 'https://codeforces.com/contest/2278/submit');
  assert.equal(oj.submitPageUrl(oj.parseProblemUrl('https://codeforces.com/gym/104000/problem/B')), 'https://codeforces.com/gym/104000/submit');
  assert.equal(oj.submitPageUrl(oj.parseProblemUrl('https://atcoder.jp/contests/abc402/tasks/abc402_a')), 'https://atcoder.jp/contests/abc402/submit?taskScreenName=abc402_a');
  assert.equal(oj.submitPageUrl(oj.parseProblemUrl('https://acm.hdu.edu.cn/showproblem.php?pid=1000')), 'https://acm.hdu.edu.cn/submit.php?pid=1000');
  assert.equal(oj.problemToken(oj.parseProblemUrl('https://codeforces.com/contest/2278/problem/A')), '2278A');
  assert.equal(oj.problemToken(oj.parseProblemUrl('https://www.luogu.com.cn/problem/P1000')), 'P1000');
  assert.equal(oj.problemToken(oj.parseProblemUrl('https://atcoder.jp/contests/abc402/tasks/abc402_a')), 'abc402/abc402_a');
  assert.equal(oj.problemToken(oj.parseProblemUrl('https://acm.hdu.edu.cn/showproblem.php?pid=1000')), '1000');
  for (const name of ['codeforces', 'luogu', 'atcoder', 'nowcoder', 'qoj', 'hdu']) assert.equal(oj.supportsAutoSubmit(name), true, name);
  assert.equal(oj.supportsAutoSubmit('vjudge'), false);
  assert.equal(oj.supportsAutoSubmit('unknown'), false);
});

test('OJ 语言映射：languageSpecFor / parseSelectOptions / pickOptionByKeywords', () => {
  assert.equal(oj.languageSpecFor('luogu', 'cpp').id, 28);
  assert.equal(oj.languageSpecFor('hdu', 'cpp').id, 1);
  assert.equal(oj.languageSpecFor('nowcoder', 'cpp').name, 'C++');
  assert.equal(oj.languageSpecFor('nowcoder', 'cpp').id, '2');
  assert.equal(oj.languageSpecFor('nowcoder', 'c').id, '1');
  assert.equal(oj.languageSpecFor('nowcoder', 'python').id, '11');
  assert.equal(oj.languageSpecFor('nowcoder', 'java').id, '4');
  assert.equal(oj.languageSpecFor('nowcoder', 'csharp'), null);
  assert.ok(oj.languageSpecFor('atcoder', 'cpp').keywords.length > 0);
  assert.equal(oj.languageSpecFor('vjudge', 'cpp'), null);

  const html = `<select name="languageSubmissionForm:language" id="languageSubmissionForm:language">
    <option value="5001">C++ 23 (gcc 12.2.0)</option>
    <option value="5002" selected>C++ 20 (gcc 12.2.0)</option>
    <option value="5003">Python (CPython 3.11.4)</option>
  </select>`;
  const options = oj.parseSelectOptions(html, 'languageSubmissionForm:language');
  assert.equal(options.length, 3);
  assert.equal(oj.pickOptionByKeywords(options, oj.languageSpecFor('atcoder', 'cpp').keywords).value, '5001');
  assert.equal(oj.pickOptionByKeywords(options, oj.languageSpecFor('atcoder', 'python').keywords).value, '5003');
  assert.equal(oj.pickOptionByKeywords(options, ['不存在的语言']), null);
  assert.deepEqual(oj.parseOptionsHtml('<option value="1"> A &amp; B </option>'), [{ value: '1', text: 'A & B' }]);
});

test('源码分组：新增 VJudge / QOJ / HDU 归入各自分组', () => {
  assert.equal(sourceGroupOf({ source: 'qoj', source_url: 'https://qoj.ac/problem/9' }), 'QOJ');
  assert.equal(sourceGroupOf({ source: 'hdu', source_url: 'https://acm.hdu.edu.cn/showproblem.php?pid=1000' }), 'HDU');
  assert.equal(sourceGroupOf({ source: 'vjudge', source_url: 'https://vjudge.net/problem/CodeForces-1A' }), 'VJudge');
  assert.equal(sourceGroupOf({ source: 'user', source_url: 'https://atcoder.jp/contests/abc402/tasks/abc402_a' }), 'AtCoder');
  assert.equal(companion.detectPlatform('https://qoj.ac/problem/9'), 'qoj');
  assert.equal(companion.detectPlatform('https://acm.hdu.edu.cn/showproblem.php?pid=1000'), 'hdu');
  assert.equal(companion.detectPlatform('https://vjudge.net/problem/CodeForces-1A'), 'vjudge');
});

test('AtCoder 题面解析：解析 abc402_a 的英文题面与 3 组样例', () => {
  const parsed = crawlers.parseAtCoderStatement(fixture('atcoder_abc402_a.html'));
  assert.match(parsed.description, /uppercase letters/i);
  assert.match(parsed.input_format, /Standard Input/i);
  assert.match(parsed.output_format, /uppercase/i);
  assert.match(parsed.constraints, /uppercase and lowercase/i);
  assert.equal(parsed.tests.length, 3);
  assert.deepEqual(parsed.tests[0], { input: 'AtCoderBeginnerContest', output: 'ACBC' });
  assert.deepEqual(parsed.tests[1], { input: 'PaymentRequired', output: 'PR' });
  assert.deepEqual(parsed.tests[2], { input: 'program', output: '' });
});

test('牛客题面解析：页面 pageInfo、标题、时限与样例', () => {
  const html = fixture('nowcoder_5657_A.html');
  const info = crawlers.parseNowcoderPageInfo(html);
  assert.equal(info.questionId, '235780');
  assert.equal(info.tagId, '4');
  assert.equal(info.subTagId, '1');
  assert.equal(String(info.doneQuestionId), '5657');
  assert.equal(String(info.contestId), '5657');

  const parsed = crawlers.parseNowcoderProblem(html);
  assert.equal(parsed.title, 'A-A+B(1)');
  assert.equal(parsed.time_limit, 1000);
  assert.equal(parsed.memory_limit, 256);
  assert.equal(parsed.tests.length, 1);
  assert.deepEqual(parsed.tests[0], { input: '1 5\n10 20', output: '6\n30' });
  assert.match(parsed.description, /计算多组整数/);
  assert.ok(parsed.input_format.length > 0);
  assert.ok(parsed.output_format.length > 0);
});

test('QOJ 题面解析：正文样例、PDF 题面与限制', () => {
  const q9 = crawlers.parseQojStatement(fixture('qoj_9_stmt.html'));
  assert.equal(q9.title, '#9. 简单回路');
  assert.equal(q9.timeLimit, 1000);
  assert.equal(q9.memoryLimit, 512);
  assert.equal(q9.tests.length, 2);
  assert.match(q9.tests[0].input, /^4 4 4/);
  assert.match(q9.tests[0].output, /^1\n0/);
  assert.match(q9.description, /网格图/);
  assert.ok(q9.inputFormat.length > 0);
  assert.ok(q9.constraints.length > 0);

  const q2 = crawlers.parseQojStatement(fixture('qoj_2_stmt.html'));
  assert.equal(q2.title, '#2. Boat');
  assert.equal(q2.pdfUrl, 'https://qoj.ac/download.php?type=statement&id=2&ver=default');
  assert.equal(q2.description, '');

  const q1 = crawlers.parseQojStatement(fixture('qoj_1_stmt.html'));
  assert.equal(q1.timeLimit, 1000);
  assert.equal(q1.memoryLimit, 2048);
  assert.match(q1.description, /test problem designed to evaluate input and output/i);
});

test('HDU 题面解析：题面、限制与样例、VJudge 解析', () => {
  const parsed = crawlers.parseHduProblem(fixture('hdu_1000.html'));
  assert.equal(parsed.title, 'A + B Problem');
  assert.equal(parsed.timeLimit, 1000);
  assert.equal(parsed.memoryMb, 32);
  assert.equal(parsed.tests.length, 1);
  assert.deepEqual(parsed.tests[0], { input: '1 1', output: '2' });
  assert.match(parsed.description, /Calculate A \+ B/);
  assert.ok(parsed.inputFormat.length > 0);
  assert.ok(parsed.outputFormat.length > 0);

  assert.equal(crawlers.parseVjudgeDescriptionHtml(fixture('vjudge_cf1a.html')), null);
  assert.equal(crawlers.extractBalancedDiv('<div class="x"><div>a</div>b</div>tail', 0), '<div>a</div>b');
  assert.equal(crawlers.stripTags('<p>a&amp;b</p>').includes('a&b'), true);
});

test('判题结果归一化：normalizeVerdict 覆盖各 OJ 文本', () => {
  const cases = [
    ['Accepted', true, 'AC'],
    ['Happy New Year', true, 'AC'],
    ['AC', true, 'AC'],
    ['Wrong Answer', true, 'WA'],
    ['Wrong answer on test 2', true, 'WA'],
    ['Time Limit Exceeded', true, 'TLE'],
    ['Memory Limit Exceeded', true, 'MLE'],
    ['Runtime Error', true, 'RE'],
    ['Compilation Error', true, 'CE'],
    ['Compile Error', true, 'CE'],
    ['Output Limit Exceeded', true, 'OLE'],
    ['Presentation Error', true, 'PE'],
    ['System Error', true, 'OTHERS'],
    ['Testing', false, ''],
    ['In queue', false, ''],
    ['Judging', false, ''],
    ['Compiling', false, ''],
    ['Running', false, ''],
    ['Queuing', false, ''],
    ['Judged', false, ''],
    ['', false, ''],
  ];
  for (const [text, done, verdict] of cases) {
    const nv = submit.normalizeVerdict(text);
    assert.equal(nv.done, done, `${text} 是否终态`);
    assert.equal(nv.verdict, verdict, `${text} 的 verdict`);
  }
});

test('提交协议解析：隐藏字段、表单、multipart', () => {
  const hidden = submit.getHiddenInputs('<input type="hidden" name="csrf_token" value="abc&amp;123"><input name="q" type="hidden" value="x"><input type="text" name="nope" value="y">');
  assert.deepEqual(hidden, { csrf_token: 'abc&123', q: 'x' });

  const formHtml = `<form id="submit-form" method="post" action="/contests/abc402/submit?taskScreenName=abc402_a">
    <input type="hidden" name="csrf_token" value="tok123">
    <input type="hidden" name="task_id" value="abc402_a">
    <select name="languageSubmissionForm:language"><option value="5001">C++ 23 (gcc 12.2.0)</option><option value="5002">C++ 20 (gcc 12.2.0)</option></select>
    <textarea name="sourceCode"></textarea>
  </form>`;
  const form = submit.parseFormAround(formHtml, 'sourceCode');
  assert.equal(form.action, '/contests/abc402/submit?taskScreenName=abc402_a');
  assert.equal(form.hidden.csrf_token, 'tok123');
  assert.equal(form.selects[0].name, 'languageSubmissionForm:language');
  assert.equal(submit.parseFormAround('<form><input name="other"></form>', 'sourceCode'), null);

  const mp = submit.buildMultipart({ _token: 't', answer_answer_editor: 'int main(){}' });
  assert.match(mp.contentType, /^multipart\/form-data; boundary=----ATTFormBoundary/);
  const text = mp.body.toString('utf8');
  assert.match(text, /name="_token"\r\n\r\nt\r\n/);
  assert.match(text, /name="answer_answer_editor"\r\n\r\nint main\(\)\{\}\r\n/);
  assert.ok(text.includes(mp.contentType.split('boundary=')[1]));
});

test('Codeforces 解析：我的提交页 ID 与判题结果', () => {
  const myHtml = `<table><tr><td><a href="/contest/2278/submission/404083293">404083293</a></td><td>GNU G++17</td><td>Accepted</td></tr>
    <tr><td><a href="/contest/2278/submission/404083292">404083292</a></td><td>GNU G++17</td><td>Wrong answer</td></tr></table>`;
  assert.equal(submit.parseCodeforcesMySubmissionId(myHtml), 404083293);
  assert.equal(submit.parseCodeforcesMySubmissionId('<html>nothing</html>'), null);
  const v = submit.parseCodeforcesMyVerdict(myHtml, '404083292');
  assert.equal(v.done, true);
  assert.equal(v.verdict, 'WA');
  const v2 = submit.parseCodeforcesMyVerdict(myHtml, 404083293);
  assert.equal(v2.verdict, 'AC');
  assert.equal(submit.parseCodeforcesMyVerdict(myHtml, '999'), null);

  const sub = submit.parseCodeforcesSubmissionPage('<span class="verdict-verdict-wa">Wrong answer</span>');
  assert.equal(sub.verdict, 'WA');
  assert.equal(sub.done, true);
  assert.equal(submit.parseCodeforcesSubmissionPage('<span class="verdict-verdict-tl">Time limit exceeded</span>').verdict, 'TLE');
  assert.equal(submit.parseCodeforcesSubmissionPage('<span class="verdict-verdict-do">Testing</span>').done, false);
  // 夹具是 Cloudflare 挑战页：不能误判为终态
  const cf = submit.parseCodeforcesSubmissionPage(fixture('cf_submission.html'));
  assert.equal(cf.done, false);
});

test('洛谷解析：record JSON 状态映射', () => {
  const ac = submit.parseLuoguRecord(JSON.stringify({ currentData: { record: { id: 123, status: 3, score: 100, time: 12, memory: 1024 } } }), 123);
  assert.equal(ac.done, true);
  assert.equal(ac.verdict, 'AC');
  assert.equal(ac.score, 100);
  const wa = submit.parseLuoguRecord({ code: 200, data: { record: { id: 456, status: 4 } } }, 456);
  assert.equal(wa.verdict, 'WA');
  const pending = submit.parseLuoguRecord({ record: { id: 1, status: 1 } }, 1);
  assert.equal(pending.done, false);
  const ce = submit.parseLuoguRecord({ record: { id: 2, status: 10, detail: { compileResult: { compileMessage: 'main.cpp:1: error: x' } } } }, 2);
  assert.equal(ce.verdict, 'CE');
  assert.match(ce.compileError, /error: x/);
  // 嵌套结构也能找到对应 rid
  const nested = submit.parseLuoguRecord({ records: [{ id: 9, status: 14 }], record: { id: 77, status: 6 } }, 77);
  assert.equal(nested.verdict, 'TLE');
  assert.equal(submit.parseLuoguRecord('not json', 1), null);
});

test('AtCoder 解析：status JSON 与 HTML 回退', () => {
  const json = JSON.stringify({
    INTERNAL_STATE: 'SelfSubmission',
    searchable: {
      abc402_a: {
        'submission/9001': { status: 'Accepted', score: 100 },
        'submission/9002': { status: 'Wrong Answer' },
      },
    },
  });
  const parsed = submit.parseAtcoderStatusJson(json);
  assert.ok(parsed);
  assert.equal(parsed.latest.id, 9002);
  assert.equal(parsed.latest.status, 'Wrong Answer');
  assert.equal(parsed.entries.length, 2);

  const alt = submit.parseAtcoderStatusJson({ items: [{ id: 500, status: 'Time Limit Exceeded' }, { id: 501, status: 'Judging' }] });
  assert.equal(alt.latest.id, 501);
  assert.equal(submit.parseAtcoderStatusJson('not json'), null);

  const html = `<table>
    <tr><td><a href="/contests/abc402/submissions/9001">9001</a></td><td>Accepted</td></tr>
    <tr><td><a href="/contests/abc402/submissions/9002">9002</a></td><td>Wrong Answer</td></tr>
  </table>`;
  const rows = submit.parseAtcoderSubmissionsHtml(html);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, 9002);
  assert.equal(rows[0].verdict, 'WA');
});

test('牛客解析：提交响应与状态查询', () => {
  const byMsg = submit.parseNowcoderSubmitResponse({ code: 0, msg: '提交成功，正式 ID 为 8581234' });
  assert.equal(byMsg.error, '');
  assert.equal(byMsg.id, '8581234');
  const byData = submit.parseNowcoderSubmitResponse({ code: 0, data: { id: 8551234 } });
  assert.equal(byData.id, '8551234');
  const byTop = submit.parseNowcoderSubmitResponse({ code: 0, submissionId: '8559999' });
  assert.equal(byTop.id, '8559999');
  const byDataStr = submit.parseNowcoderSubmitResponse({ code: 0, data: '85571289' });
  assert.equal(byDataStr.id, '85571289');
  const byMsgOnly = submit.parseNowcoderSubmitResponse({ code: 0, msg: '提交成功', data: 85571290 });
  assert.equal(byMsgOnly.id, '85571290');
  const fail = submit.parseNowcoderSubmitResponse({ code: -1, msg: '请先登录' });
  assert.match(fail.error, /请先登录/);
  assert.equal(submit.parseNowcoderSubmitResponse('<html>').error.length > 0, true);

  assert.equal(submit.parseNowcoderStatus({ status: 5 }).verdict, 'AC');
  assert.equal(submit.parseNowcoderStatus({ status: 4 }).done, true);
  assert.equal(submit.parseNowcoderStatus({ status: 4 }).verdict, 'WA');
  assert.equal(submit.parseNowcoderStatus({ status: 2 }).done, false);
  assert.equal(submit.parseNowcoderStatus({ data: { status: 5, rightHundredRate: 100 } }).verdict, 'AC');
  assert.equal(submit.parseNowcoderStatus({ status: 0, statusText: 'Accepted' }).verdict, 'AC');
  const ce = submit.parseNowcoderStatus({ status: 12, memo: 'main.cpp: error: expected ;' });
  assert.equal(ce.verdict, 'CE');
  assert.match(ce.memo, /error/);
  assert.equal(submit.parseNowcoderStatus('bad json'), null);
});

test('QOJ 解析：提交结果页', () => {
  assert.equal(submit.parseQojSubmissionHtml('<div class="uoj-status">Accepted</div>').verdict, 'AC');
  assert.equal(submit.parseQojSubmissionHtml('<div class="uoj-status">Wrong Answer</div>').verdict, 'WA');
  const pending = submit.parseQojSubmissionHtml('<div class="uoj-status">Judging</div>');
  assert.equal(pending.done, false);
  const page = submit.parseQojSubmissionHtml('<html><body><h3>Submission #12</h3><p>Time Limit Exceeded</p></body></html>');
  assert.equal(page.verdict, 'TLE');
  const none = submit.parseQojSubmissionHtml('<html><body>hello</body></html>');
  assert.equal(none.done, false);
});

test('HDU 解析：状态表格行、最新记录、用户名', () => {
  const html = fixture('hdu_status.html');
  const rows = submit.parseHduStatusRows(html);
  assert.ok(rows.length >= 5);
  assert.equal(rows[0].runId, 41088497);
  assert.equal(rows[0].verdict, 'Accepted');
  assert.equal(rows[0].pid, '1576');
  assert.equal(rows[0].user, 'vjudge2');
  assert.equal(submit.parseHduUsername(html), 'vjudge2');
  assert.equal(submit.parseHduUsername('<html></html>'), '');

  const latest = submit.pickLatestHduRow(rows, { user: 'dddong' });
  assert.ok(latest);
  assert.ok(latest.user === 'dddong');
  const after = submit.pickLatestHduRow(rows, { user: 'dddong', afterRunId: 41088496 });
  assert.equal(after, null);
  const pidOnly = submit.pickLatestHduRow(rows, { pid: '2006' });
  assert.equal(pidOnly.pid, '2006');
  assert.equal(submit.pickLatestHduRow([], { user: 'x' }), null);
});

test('提交入口：不支持的平台给出明确错误', async () => {
  await assert.rejects(() => submit.submitToOj({ ref: { oj: 'vjudge' } }), /暂不支持/);
  await assert.rejects(() => submit.submitToOj({ ref: null }), /缺少题目信息/);
  assert.equal(submit.supportsOj('hdu'), true);
  assert.equal(submit.supportsOj('vjudge'), false);
});
