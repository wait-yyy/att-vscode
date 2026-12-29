'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ojSubmit = require('../src/engine/services/oj-submit');

test('parseNowcoderLoginFlag / parseNowcoderOwnerId：识别牛客登录状态', () => {
  assert.equal(ojSubmit.parseNowcoderLoginFlag('<script>window.isLogin = true;</script>'), true);
  assert.equal(ojSubmit.parseNowcoderLoginFlag('<script>window.isLogin=false</script>'), false);
  assert.equal(ojSubmit.parseNowcoderLoginFlag('<html></html>'), null);
  assert.equal(ojSubmit.parseNowcoderOwnerId('<script>window.globalInfo.ownerId = "12345678";</script>'), '12345678');
  assert.equal(ojSubmit.parseNowcoderOwnerId('{"ownerId": "998877"}'), '998877');
  assert.equal(ojSubmit.parseNowcoderOwnerId('<script>window.globalInfo = {};</script>'), '');
  assert.equal(ojSubmit.parseNowcoderOwnerId('<script>ownerId: 0</script>'), '');
});

test('nowcoderTokenCookies：只保留 csrf_token 与 NOWCODER* Cookie', () => {
  const picked = ojSubmit.nowcoderTokenCookies({
    csrf_token: 'tok',
    NOWCODERUID: 'u',
    NOWCODER_ID: 'id',
    acw_tc: 'keep-out',
    _uid: 'keep-out',
    csrfToken: 'keep-out',
  });
  assert.deepEqual(picked, { csrf_token: 'tok', NOWCODERUID: 'u', NOWCODER_ID: 'id' });
});

test('parseNowcoderTokenResponse：success 取 accessToken，998/999 视为登录失效', () => {
  const ok = ojSubmit.parseNowcoderTokenResponse(JSON.stringify({ success: true, data: { accessToken: 'Bearer abc.def' } }));
  assert.deepEqual(ok, { token: 'abc.def', error: '', auth: false });

  const plain = ojSubmit.parseNowcoderTokenResponse({ success: true, data: { accessToken: 'raw-token' } });
  assert.equal(plain.token, 'raw-token');

  for (const code of [998, 999]) {
    const expired = ojSubmit.parseNowcoderTokenResponse(JSON.stringify({ success: false, code, msg: 'token 失效' }));
    assert.equal(expired.token, '');
    assert.equal(expired.auth, true);
    assert.match(expired.error, /失效/);
  }

  const bad = ojSubmit.parseNowcoderTokenResponse(JSON.stringify({ success: false, code: 1001, msg: '系统繁忙' }));
  assert.equal(bad.token, '');
  assert.equal(bad.auth, true);
  assert.equal(bad.error, '系统繁忙');

  const notJson = ojSubmit.parseNowcoderTokenResponse('<html>login</html>');
  assert.equal(notJson.token, '');
  assert.equal(notJson.auth, false);
});

test('parseNowcoderJudgeSubmit：解析任务 ID 与 submissionId', () => {
  const ok = ojSubmit.parseNowcoderJudgeSubmit(
    JSON.stringify({ code: 0, data: { id: 987654321, submissionId: 555666777, showId: 6 } }),
  );
  assert.equal(ok.jobId, '987654321');
  assert.equal(ok.submissionId, '555666777');
  assert.equal(ok.error, '');
  assert.equal(ok.data.showId, 6);

  const onlyId = ojSubmit.parseNowcoderJudgeSubmit(JSON.stringify({ success: true, data: { id: 123456 } }));
  assert.equal(onlyId.jobId, '123456');
  assert.equal(onlyId.submissionId, '123456');

  const expired = ojSubmit.parseNowcoderJudgeSubmit(JSON.stringify({ code: 998, msg: '登录已过期' }));
  assert.equal(expired.jobId, '');
  assert.equal(expired.auth, true);

  const fail = ojSubmit.parseNowcoderJudgeSubmit(JSON.stringify({ code: 500, msg: '提交过于频繁' }));
  assert.equal(fail.jobId, '');
  assert.equal(fail.error, '提交过于频繁');
  assert.equal(fail.auth, false);

  const noId = ojSubmit.parseNowcoderJudgeSubmit(JSON.stringify({ code: 0, data: {} }));
  assert.equal(noId.jobId, '');
  assert.match(noId.error, /任务 ID/);
});

test('buildNowcoderPollParams：带上提交字段与响应附加字段', () => {
  const payload = {
    userId: '12345',
    remark: '{"contestId": 566',
    token: 'access-token',
    content: 'int main(){}',
  };
  const params = ojSubmit.buildNowcoderPollParams(payload, {
    id: 900001,
    submissionId: 800002,
    userId: 'ignored-override',
    content: 'should-skip',
    tagId: 4,
    appId: 6,
    submitType: 1,
    showId: 6,
    extraFlag: 'yes',
    judgeCount: 3,
    'bad key': 'x',
  });
  assert.equal(params.id, '900001');
  assert.equal(params.userId, '12345');
  assert.equal(params.appId, 6);
  assert.equal(params.tagId, 4);
  assert.equal(params.submitType, 1);
  assert.equal(params.remark, '{"contestId": 566');
  assert.equal(params.token, 'access-token');
  assert.equal(params.showId, 6);
  assert.equal(params.submissionId, 800002);
  assert.equal(params.extraFlag, 'yes');
  assert.equal(params.judgeCount, 3);
  assert.equal(params.content, undefined);
  assert.equal(params.badKey, undefined);
  // 提交响应里没有 id 时回退 payload.id
  const fallback = ojSubmit.buildNowcoderPollParams({ id: 777, userId: '1', remark: '', token: 't' }, {});
  assert.equal(fallback.id, '777');
  assert.equal(fallback.remark, '');
});

test('parseNowcoderStatus：支持新判题接口的状态码与文本', () => {
  assert.equal(ojSubmit.parseNowcoderStatus(JSON.stringify({ data: { status: 2, judgeReplyDesc: '运行中' } })).done, false);

  const ac = ojSubmit.parseNowcoderStatus(JSON.stringify({ data: { status: 5, timeConsumption: 156, memoryConsumption: 2097152 } }));
  assert.equal(ac.done, true);
  assert.equal(ac.verdict, 'AC');
  assert.equal(ac.timeMs, 156);
  assert.equal(ac.memoryKb, 2048);

  assert.equal(ojSubmit.parseNowcoderStatus(JSON.stringify({ data: { status: 6 } })).verdict, 'TLE');
  const ce = ojSubmit.parseNowcoderStatus(JSON.stringify({ data: { status: 12, compileError: 'error: expected ;' } }));
  assert.equal(ce.verdict, 'CE');
  assert.match(ce.compileError, /expected/);
  assert.equal(ojSubmit.parseNowcoderStatus(JSON.stringify({ data: { status: 11 } })).verdict, 'RE');

  const text = ojSubmit.parseNowcoderStatus(JSON.stringify({ data: { judgeReplyDesc: '答案错误' } }));
  assert.equal(text.done, true);
  assert.equal(text.verdict, 'WA');
  assert.equal(ojSubmit.normalizeVerdict('答案正确').verdict, 'AC');
  assert.equal(ojSubmit.normalizeVerdict('运行超时').verdict, 'TLE');
  assert.equal(ojSubmit.normalizeVerdict('内存超限').verdict, 'MLE');
  assert.equal(ojSubmit.normalizeVerdict('运行错误').verdict, 'RE');
  assert.equal(ojSubmit.normalizeVerdict('编译错误').verdict, 'CE');
  assert.equal(ojSubmit.normalizeVerdict('部分通过').verdict, 'OTHERS');
  assert.equal(ojSubmit.normalizeVerdict('评测中').done, false);
  assert.equal(ojSubmit.normalizeVerdict('运行中').done, false);
  assert.equal(ojSubmit.normalizeVerdict('Waiting').done, false);
});

test('牛客语言 ID 与判题接口常量', () => {
  assert.equal(ojSubmit.NOWCODER_LANG_NAMES[1], 'C');
  assert.equal(ojSubmit.NOWCODER_LANG_NAMES[2], 'C++');
  assert.equal(ojSubmit.NOWCODER_LANG_NAMES[4], 'Java');
  assert.equal(ojSubmit.NOWCODER_LANG_NAMES[11], 'Python 3');
  assert.equal(ojSubmit.NOWCODER_LANG_NAMES[25], 'PyPy 3');
  assert.match(ojSubmit.NOWCODER_JUDGE_BASE, /victorinox\.nowcoder\.com/);
  assert.match(ojSubmit.NOWCODER_TOKEN_URL, /gw-c\.nowcoder\.com/);
});
