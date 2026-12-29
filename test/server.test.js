'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { CompanionServer } = require('../src/companion-server');
const companion = require('../src/core/companion');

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

function startServer(onProblem) {
  const server = new CompanionServer({ getPort: () => 0, onProblem, onLog: () => {} });
  server.start();
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (server.running && server.port) {
        clearInterval(timer);
        resolve(server);
      } else if (Date.now() - started > 3000) {
        clearInterval(timer);
        reject(new Error('Companion 服务没有启动：' + server.lastError));
      }
    }, 10);
  });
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
    const res = await request(server.port, 'POST', '/', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], '*');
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

test('Companion: 非法 JSON 返回 500，onProblem 抛错也返回 500', async () => {
  const server = await startServer(() => {
    throw new Error('boom');
  });
  try {
    let res = await request(server.port, 'POST', '/', { body: '{bad json' });
    assert.equal(res.status, 500);
    assert.match(res.data, /ERROR:/);
    res = await request(server.port, 'POST', '/', { body: '{}' });
    assert.equal(res.status, 500);
    assert.match(res.data, /boom/);
  } finally {
    server.stop();
  }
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
    const get = await request(server.port, 'GET', '/other');
    assert.equal(get.status, 404);
  } finally {
    server.stop();
  }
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
