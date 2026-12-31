'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { runTests } = require('../src/core/judge');
const { runCommand, MAX_OUTPUT_BYTES } = require('../src/engine/services/evaluator');
const { smartRequest } = require('../src/engine/utils/http-request');
const { fetch: fetchText } = require('../src/engine/utils/http-client');
const { submitAndPoll } = require('../src/engine/services/oj-submit');
const { fetchCodeforcesPage, crawlCodeforcesSingle, crawlCodeforcesContest } = require('../src/engine/services/codeforces');
const { validateSettingsPayload } = require('../src/settings-schema');
const { llmChat, normalizeLLMConfig } = require('../src/engine/services/llm');

function installed(command) {
  return spawnSync(command, ['--version'], { stdio: 'ignore' }).status === 0;
}

test('C 与 Java 真实编译运行', async (t) => {
  for (const [language, tools, sourceCode] of [
    ['c', ['gcc'], '#include <stdio.h>\nint main(void){int x;scanf("%d",&x);printf("%d",x+1);return 0;}'],
    ['java', ['javac', 'java'], 'public class Main { public static void main(String[] args) { System.out.println(new java.util.Scanner(System.in).nextInt()+1); } }'],
  ]) {
    await t.test(language, { skip: !tools.every(installed) && '未安装 ' + tools.join('/') }, async () => {
      const result = await runTests({ language, sourceCode, tests: [{ input: '41', output: '42' }], timeLimitMs: 5000 });
      assert.equal(result.verdict, 'AC', JSON.stringify(result));
    });
  }
});

test('输出截断按 UTF-8 字节计数，stderr 仅截断展示，不影响标准输出', async () => {
  const result = await runCommand(process.execPath, ['-e', 'process.stderr.write("汉".repeat(800000)); process.stdout.write("42")'], { timeout: 10000 });
  assert.equal(result.truncated, true);
  assert.equal(result.outputExceeded, false);
  assert.equal(result.stdout, '42');
  assert.ok(result.stderr.length < MAX_OUTPUT_BYTES / 2);
});

const py = process.platform === 'win32' ? 'python' : 'python3';
test('被截断的输出即使前缀正确也不能 AC', { skip: !installed(py) }, async () => {
  const result = await runTests({
    language: 'python', sourceCode: 'print("x"*2097152+"y")',
    tests: [{ input: '', output: 'x'.repeat(MAX_OUTPUT_BYTES) }], timeLimitMs: 10000,
  });
  assert.equal(result.verdict, 'OLE');
  assert.equal(result.cases[0].pass, false);
});

test('设置数值与路径校验不静默改回 27121', () => {
  for (const port of ['', 'abc', -8, 80, 27121.1, 65536]) {
    assert.equal(validateSettingsPayload({ 'companion.port': port }).errors.length, 1);
  }
  assert.equal(validateSettingsPayload({ 'storage.path': './project' }).errors.length, 1);
  assert.equal(validateSettingsPayload({ 'storage.path': '', 'companion.port': '27122' }).errors.length, 0);
});

async function localServer(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); server.closeAllConnections?.(); });
  return 'http://127.0.0.1:' + server.address().port;
}

test('本地模拟 Anthropic Messages：系统提示独立传递，模型返回较低上限时调整后重试', async (t) => {
  const requests = [];
  const baseUrl = await localServer(t, async (req, res) => {
    let text = '';
    req.setEncoding('utf8');
    for await (const chunk of req) text += chunk;
    requests.push({ path: req.url, ...JSON.parse(text) });
    if (requests.length === 1) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: { message: 'max_tokens: 32000 > 4096' } }));
    }
    res.end(JSON.stringify({ content: [{ type: 'text', text: '已连接' }] }));
  });
  const result = await llmChat(normalizeLLMConfig({
    provider: 'anthropic', baseUrl, model: 'test', apiKey: 'fixture', temperature: 1.4,
  }), [{ role: 'system', content: '提示' }, { role: 'user', content: '测试' }]);
  assert.equal(result.text, '已连接');
  assert.deepEqual(requests.map((item) => item.max_tokens), [32000, 4096]);
  for (const body of requests) {
    assert.equal(body.path, '/v1/messages');
    assert.deepEqual(body.system, [{ type: 'text', text: '提示' }]);
    assert.deepEqual(body.messages.map((item) => item.role), ['user']);
    assert.equal(body.temperature, 1);
  }
});

test('本地 HTTP 验证跨来源跳转移除身份信息，分段中文响应可读', async (t) => {
  const seen = [];
  const destination = await localServer(t, (req, res) => {
    seen.push([req.headers.cookie, req.headers.authorization, req.method]);
    const body = Buffer.from('中文✓');
    res.write(body.subarray(0, 1));
    setImmediate(() => res.end(body.subarray(1)));
  });
  const source = await localServer(t, (req, res) => {
    res.writeHead(req.method === 'POST' ? 307 : 302, { Location: destination, 'Set-Cookie': 'example=test' });
    res.end();
  });
  for (const get of [fetchText, smartRequest]) {
    const result = await get(source, { headers: { Authorization: 'test', Cookie: 'a=test' } });
    assert.equal(result.data, '中文✓');
  }
  await assert.rejects(smartRequest(source, { method: 'POST', form: { sample: 'x' } }), /不同来源/);
  assert.deepEqual(seen, [[undefined, undefined, 'GET'], [undefined, undefined, 'GET']]);
});

test('写请求连接中断后不自动重放', async (t) => {
  let counter = 0;
  const origin = await localServer(t, (req) => {
    counter++;
    req.destroy();
  });
  await assert.rejects(smartRequest(origin, { method: 'POST', json: { example: true }, timeoutMs: 1000 }));
  assert.equal(counter, 1);
});

test('提交回执后轮询登录失效，保留原记录，不再次提交', async () => {
  let sent = 0;
  const result = await submitAndPoll({ sleepFn: async () => {} }, {
    send: async () => { sent++; return { id: 41 }; },
    poll: async () => { throw Object.assign(new Error('需要登录'), { auth: true }); },
  });
  assert.equal(result.id, 41);
  assert.equal(sent, 1);
  assert.equal(result.verdict, 'PENDING');
  assert.match(result.verdictText, /原站/);
});

test('提交轮询允许暂时的查询错误，最终正确返回 AC', async () => {
  const phases = [];
  let calls = 0;
  const result = await submitAndPoll({ sleepFn: async () => {}, onUpdate: (s) => phases.push(s.phase) }, {
    send: async () => ({ id: '42' }),
    poll: async () => {
      if (++calls === 1) throw new Error('暂时无响应');
      return { done: true, verdict: 'AC' };
    },
  });
  assert.equal(result.verdict, 'AC');
  assert.deepEqual(phases, ['submitted', 'polling', 'polling']);
});

const statement = '<div class="problem-statement"><div class="header"><div class="title">A. Title</div></div><p>Hello</p></div>';

test('Codeforces 整场 Gym 和团队比赛只收录本场题面，保留分题号与官方 URL', async () => {
  for (const [prefix, options] of [['/gym/123', { gym: true }], ['/group/X9/contest/123', { groupId: 'X9' }]]) {
    const base = 'https://codeforces.com' + prefix;
    const html = ['A1', 'A2', 'A1'].map((id) => `<a href="${prefix}/problem/${id}">题</a>`).join('') +
      '<a href="/contest/10/problem/A">其他比赛</a>';
    const calls = [];
    const result = await crawlCodeforcesContest('123', {
      ...options, cookie: 'fixture',
      fetchImpl: async (url, opts) => {
        calls.push([url, opts.cookie]);
        return { status: 200, data: url === base ? html : statement };
      },
    });
    const urls = [base + '/problem/A1', base + '/problem/A2'];
    assert.deepEqual(result.problems.map((item) => item.source_url), urls);
    assert.equal(result.total, 2);
    assert.deepEqual(calls, [base, ...urls].map((url) => [url, 'fixture']));
  }
});

test('Codeforces 备用来源只获取公开题面，Gym 和团队赛保留入口', async () => {
  const calls = [];
  await fetchCodeforcesPage('10', 'A', {
    cookie: 'example=test',
    fetchImpl: async (url, opt) => {
      calls.push([new URL(url).hostname, opt.cookie]);
      return { status: calls.length === 1 ? 503 : 200, data: statement };
    },
  });
  assert.deepEqual(calls, [['codeforces.com', 'example=test'], ['codeforces-com.translate.goog', undefined]]);
  for (const url of ['https://codeforces.com/gym/123/problem/A', 'https://codeforces.com/group/xyz/contest/123/problem/A']) {
    const problem = await crawlCodeforcesSingle(url, {
      problems: [],
      fetchImpl: async (actual) => {
        assert.equal(actual, url);
        return { status: 200, data: statement };
      },
    });
    assert.equal(problem.source_url, url);
    assert.equal(problem.difficulty, 'medium');
  }
});
