'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { CompanionServer } = require('../src/companion-server');
const companion = require('../src/core/companion');
const { MAX_TESTS } = require('../src/core/store');

function request(port, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, data }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function startServer(onProblem) {
  const server = new CompanionServer({ getPort: () => 0, onProblem });
  assert.equal(await server.start(), true, server.lastError);
  return server;
}

test('Companion: POST 题目 → onProblem 收到载荷并返回 OK', async () => {
  let received = null;
  const server = await startServer((data) => {
    received = data;
    return { title: 'A+B', tests: 2 };
  });
  try {
    const payload = {
      name: 'A+B',
      group: 'Test Round',
      url: 'https://codeforces.com/contest/1/problem/A',
      tests: [
        { input: '1 2', output: '3' },
        { input: '2 2', output: '4' },
      ],
      timeLimit: 2000,
      memoryLimit: 256,
    };
    const res = await request(server.port, 'POST', '/', { headers: { 'Content-Type': 'application/json', Origin: 'chrome-extension://abc' }, body: JSON.stringify(payload) });
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], 'chrome-extension://abc');
    const json = JSON.parse(res.data);
    assert.equal(json.status, 'OK');
    assert.equal(json.title, 'A+B');
    assert.equal(json.tests, 2);
    assert.equal(received.url, payload.url);
    assert.equal(received.tests.length, 2);
  } finally {
    server.stop();
  }
});

test('Companion: 非法 JSON 与空题目返回 400，保存失败单独返回 500', async (t) => {
  let count = 0;
  const server = await startServer(() => {
    count++;
    throw new Error('内部存储失败');
  });
  t.after(() => server.stop());
  for (const body of ['{bad json', '{}', 'null', '[]', '{"name":"题","tests":{}}']) {
    const res = await request(server.port, 'POST', '/', { body });
    assert.equal(res.status, 400);
  }
  assert.equal(count, 0);
  const res = await request(server.port, 'POST', '/', { body: '{"name":"题"}' });
  assert.equal(count, 1);
  assert.equal(res.status, 500);
  assert.doesNotMatch(res.data, /内部存储失败/);
});

test('Companion: 端口被占用时不误报启动，释放后可重试', async (t) => {
  const first = await startServer(() => ({}));
  t.after(() => first.stop());
  const port = first.port;
  const another = new CompanionServer({ getPort: () => port });
  t.after(() => another.stop());
  assert.equal(await another.start(), false);
  assert.equal(another.running, false);
  assert.equal(another.port, 0);
  assert.match(another.lastError, /已被占用/);
  assert.equal(another.setPendingSubmit({}), false);
  first.stop();
  assert.equal(await another.start(), true);
  assert.equal(another.lastError, '');
  assert.equal(another.port, port);
});

test('Companion: 配置无效不绑定随机端口，改正后可立即启用', async (t) => {
  let port;
  const server = new CompanionServer({ getPort: () => port });
  t.after(() => server.stop());
  for (port of [null, undefined, 80, 27121.5, 65536]) {
    assert.equal(await server.start(), false);
    assert.equal(server.running, false);
    assert.equal(server.server, null);
    assert.match(server.lastError, /端口设置无效/);
  }
  port = 0;
  assert.equal(await server.start(), true);
  assert.equal(server.server.address().address, '127.0.0.1');
});

test('Companion: 启动并发、立即停止再启动，旧回调不覆盖新状态', async (t) => {
  // 重用具体端口。两次分别绑定随机端口无法检出取消后旧监听仍占用端口的问题。
  const server = await startServer(() => ({}));
  t.after(() => server.stop());
  const port = server.port;
  server.stop();
  server.getPort = () => port;
  const old = server.start();
  assert.equal(server.start(), old);
  assert.equal(server.running, false);
  server.stop();
  const current = server.start();
  assert.equal(await old, false);
  assert.equal(await current, true);
  assert.ok(server.running && server.port === port && !server.starting);
  assert.equal(await server.start(), true);
});

test('Companion: 非法链接、畸形测试或超量用例不能覆盖已保存样例', async (t) => {
  const received = [];
  const server = await startServer((data) => { received.push(data); });
  t.after(() => server.stop());
  const post = (data) => request(server.port, 'POST', '/', { body: JSON.stringify({ name: 'A', ...data }) });
  for (const data of [
    { url: {} }, { url: 'invalid' }, { url: 'file:///tmp/test' }, { group: [] },
    { tests: [null] }, { tests: ['sample'] }, { tests: [{}] },
    { tests: [{ input: { text: 1 } }] }, { tests: Array(MAX_TESTS + 1).fill({ input: '1' }) },
  ]) {
    assert.equal((await post(data)).status, 400);
  }
  assert.deepEqual(received, []);
  assert.equal((await post({ tests: [{ input: '' }, { output: 0 }] })).status, 200);
  assert.equal(received.length, 1);
});

test('Companion: 分段 UTF-8 无乱码，限制按字节计算', async (t) => {
  const received = [];
  const server = await startServer(({ name }) => received.push(name));
  t.after(() => server.stop());
  const body = Buffer.from('{"name":"汉字🌱"}');
  await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.port, method: 'POST', path: '/non-root' }, (res) => {
      res.resume().on('end', resolve);
    });
    req.on('error', reject);
    req.write(body.subarray(0, 10));
    setTimeout(() => req.end(body.subarray(10)), 10);
  });
  assert.deepEqual(received, ['汉字🌱']);
  const large = JSON.stringify({ name: '中'.repeat(4 * 1024 * 1024) });
  const res = await request(server.port, 'POST', '/', { body: large });
  assert.equal(res.status, 413);
  assert.equal(received.length, 1);
});

test('Companion: 提交不被覆盖，停止后清空，普通网页不取件', async (t) => {
  const server = await startServer(() => ({}));
  t.after(() => server.stop());
  const payload = { problemName: '1A', sourceCode: 'sample' };
  assert.equal(server.setPendingSubmit(payload), true);
  assert.equal(server.setPendingSubmit({ problemName: '2B' }), false);
  const res = await request(server.port, 'GET', '/getSubmit', { headers: { origin: 'https://example.org', 'cph-submit': 'true' } });
  assert.equal(res.status, 403);
  assert.equal(server.pendingSubmit, payload);
  server.stop();
  assert.equal(server.pendingSubmit, null);
  assert.equal(await server.start(), true);
  const empty = await request(server.port, 'GET', '/getSubmit', { headers: { origin: 'moz-extension://test-id', 'cph-submit': 'true' } });
  assert.deepEqual(JSON.parse(empty.data), { empty: true });
});

test('Companion: 休眠恢复后即使超时回调尚未执行，取件仍然过期', async (t) => {
  const server = await startServer(() => ({}));
  t.after(() => server.stop());
  const payload = { problemName: '1A', sourceCode: 'sample' };
  assert.equal(server.setPendingSubmit(payload), true);
  server._expiresAt = Date.now() - 1;
  const res = await request(server.port, 'GET', '/getSubmit', { headers: { 'cph-submit': 'true' } });
  assert.deepEqual(JSON.parse(res.data), { empty: true });
  assert.equal(server.pendingSubmit, null);
  assert.equal(server.setPendingSubmit(payload), true);
  server._expiresAt = Date.now() - 1;
  assert.equal(server.setPendingSubmit({ problemName: '2B' }), true);
  assert.equal(server.pendingSubmit.problemName, '2B');
});

test('Companion: /getSubmit 只对带 cph-submit 头的轮询交付一次', async () => {
  const server = await startServer(() => ({}));
  try {
    let res = await request(server.port, 'GET', '/getSubmit');
    assert.deepEqual(JSON.parse(res.data), { empty: true });

    server.setPendingSubmit({
      problemName: '2278A',
      languageId: '54',
      sourceCode: 'int main(){}',
      url: 'https://codeforces.com/contest/2278/problem/A',
    });

    // 没有 cph-submit 头的普通请求不会取走代码
    res = await request(server.port, 'GET', '/getSubmit');
    assert.deepEqual(JSON.parse(res.data), { empty: true });

    res = await request(server.port, 'GET', '/getSubmit?t=1', { headers: { 'cph-submit': 'true' } });
    const payload = JSON.parse(res.data);
    assert.deepEqual(payload, {
      problemName: '2278A',
      languageId: '54',
      sourceCode: 'int main(){}',
      url: 'https://codeforces.com/contest/2278/problem/A',
    });

    // 已交付过的提交不会再返回
    res = await request(server.port, 'GET', '/getSubmit', { headers: { 'cph-submit': 'true' } });
    assert.deepEqual(JSON.parse(res.data), { empty: true });
  } finally {
    server.stop();
  }
});

test('Companion: OPTIONS 预检返回 204，未知方法 / 路径返回 404', async () => {
  const server = await startServer(() => ({}));
  try {
    const options = await request(server.port, 'OPTIONS', '/');
    assert.equal(options.status, 204);
    const allowed = await request(server.port, 'OPTIONS', '/', { headers: { origin: 'moz-extension://test-id' } });
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers['access-control-allow-origin'], 'moz-extension://test-id');
    assert.match(allowed.headers['access-control-allow-headers'], /cph-submit/);
    for (const method of ['OPTIONS', 'POST']) {
      const denied = await request(server.port, method, '/', {
        headers: { origin: 'https://example.org' },
        body: method === 'POST' ? '{"name":"A"}' : undefined,
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.headers['access-control-allow-origin'], undefined);
    }
    const get = await request(server.port, 'GET', '/other');
    assert.equal(get.status, 404);
  } finally {
    server.stop();
  }
});

test('Companion: 原始比赛名、交互与多测标记能随刷新或导入保留到 .prob 中', () => {
  const data = { name: 'A', group: 'Codeforces', interactive: true, testType: 'multiNumber',
    tests: [{ input: '1', output: '2' }, { input: '2', output: '4' }] };
  const problem = companion.companionToProblem(data);
  const refreshed = companion.companionToProblem({ name: 'A' }, { ...problem, tags: ['动态规划'] });
  const imported = companion.problemFromImport(data);
  for (const record of [problem, refreshed, imported]) {
    const payload = companion.cphCachePayload(record, 'A.cpp', () => 'hash');
    assert.equal(payload.group, 'Codeforces');
    assert.equal(payload.interactive, true);
    assert.equal(payload.testType, 'multiNumber');
    assert.deepEqual(payload.tests.map((item) => item.id), [1, 2]);
  }
  const updated = companion.companionToProblem({ ...data, interactive: false, testType: 'single' }, problem);
  assert.equal(updated.interactive, false);
  assert.equal(updated.testType, 'single');
});

test('parseCrawlInput: 识别 Codeforces / 洛谷 / 简写输入', () => {
  assert.deepEqual(companion.parseCrawlInput('https://codeforces.com/contest/2278/problem/A'), {
    target: 'cf-single',
    url: 'https://codeforces.com/contest/2278/problem/A',
  });
  assert.deepEqual(companion.parseCrawlInput('https://codeforces.com/problemset/problem/1700/A?locale=en'), {
    target: 'cf-single',
    url: 'https://codeforces.com/problemset/problem/1700/A',
  });
  assert.deepEqual(companion.parseCrawlInput('https://codeforces.com/gym/104000/problem/B'), {
    target: 'cf-single',
    url: 'https://codeforces.com/gym/104000/problem/B',
  });
  assert.deepEqual(companion.parseCrawlInput('https://codeforces.com/contest/2278'), { target: 'cf-contest', contestId: '2278' });
  assert.deepEqual(companion.parseCrawlInput('2278'), { target: 'cf-contest', contestId: '2278' });
  assert.deepEqual(companion.parseCrawlInput('cf:2278'), { target: 'cf-contest', contestId: '2278' });
  assert.deepEqual(companion.parseCrawlInput('P1000'), { target: 'lg-single', pid: 'P1000' });
  assert.deepEqual(companion.parseCrawlInput('p1000'), { target: 'lg-single', pid: 'P1000' });
  assert.deepEqual(companion.parseCrawlInput('https://www.luogu.com.cn/problem/P1000'), { target: 'lg-single', pid: 'P1000' });
  assert.deepEqual(companion.parseCrawlInput('https://www.luogu.com.cn/training/123'), { target: 'lg-set', psId: '123' });
  assert.deepEqual(companion.parseCrawlInput('https://www.luogu.com.cn/problem/list?keyword=dp'), null);
  assert.equal(companion.parseCrawlInput('https://atcoder.jp/contests/abc402/tasks/abc402_a'), null);
  assert.equal(companion.parseCrawlInput('   '), null);
});

test('problemFromImport: 归一化导入题目（att-web / 精简格式）', () => {
  const imported = companion.problemFromImport({
    id: 20001,
    title: '两数之和',
    description: '读入 a, b 输出 a+b',
    difficulty: 'easy',
    tags: ['入门'],
    tests: [{ input: '1 2', output: '3' }],
  });
  assert.equal(imported.id, 20001);
  assert.equal(imported.title, '两数之和');
  assert.equal(imported.difficulty, 'easy');
  assert.deepEqual(imported.tags, ['入门', '导入']);
  assert.equal(imported.tests.length, 1);
  assert.equal(imported.source, 'import');

  const minimal = companion.problemFromImport({ name: '最小题', samples: [{ input: 'x', output: 'y' }], timeLimitMs: 3000, memoryLimitMb: 512 });
  assert.equal(minimal.id, undefined);
  assert.equal(minimal.title, '最小题');
  assert.equal(minimal.time_limit, 3000);
  assert.equal(minimal.memory_limit, 512);
  assert.equal(minimal.tests.length, 1);
});
