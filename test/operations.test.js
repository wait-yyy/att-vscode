'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { TaskScope, taskSignal } = require('../src/application/tasks');
const { smartRequest, request } = require('../src/engine/utils/http-request');
const { fetchBuffer } = require('../src/engine/utils/http-client');
const { limited, MAX_ACTIVE } = require('../src/infrastructure/network/policy');
const { redact } = require('../src/infrastructure/logging');
const { runCommand } = require('../src/engine/services/evaluator');
const { submitAndPoll } = require('../src/engine/services/oj-submit');

async function local(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  return 'http://127.0.0.1:' + server.address().port;
}

test('请求排队上限、排队取消与后续名额释放', async () => {
  let active = 0, peak = 0;
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const jobs = Array.from({ length: MAX_ACTIVE + 3 }, () => limited({}, async () => {
    peak = Math.max(peak, ++active);
    await wait;
    active--;
  }));
  const controller = new AbortController();
  const pending = limited({ signal: controller.signal }, () => assert.fail('排队取消后不得执行'));
  controller.abort();
  await assert.rejects(pending, { kind: 'cancelled' });
  release();
  await Promise.all(jobs);
  assert.equal(peak, MAX_ACTIVE);
  assert.equal(active, 0);
});

test('跨窗口取消互不影响，释放清理定时器与进行中的 HTTP，不触发 curl 重试', async t => {
  const a = new TaskScope(), b = new TaskScope();
  let calls = 0;
  const url = await local(t, (_, res) => { calls++; res.write('pending'); a.dispose(); });
  a.defer(() => assert.fail('定时器未释放'), 3000);
  const pending = a.run('ai', async () => {
    await assert.rejects(smartRequest(url), { kind: 'cancelled' });
    return taskSignal().aborted;
  });
  await b.run('ai', async () => {
    assert.equal(await pending, true);
    assert.equal(taskSignal().aborted, false);
  });
  assert.equal(calls, 1);
  assert.equal(a.timers.size, 0);
  assert.equal(a.running.size, 0);
});

test('慢响应按总耗时中止、日志无查询或请求头，二进制大小受限', async t => {
  const logs = [];
  const url = await local(t, (req, res) => {
    if (req.url === '/binary') return res.end(Buffer.from([0, 255, 0]));
    const timer = setInterval(() => res.write('x'), 10);
    res.on('close', () => clearInterval(timer));
  });
  await assert.rejects(request(url + '?token=fake', {
    headers: { Authorization: 'fake' }, timeoutMs: 120, log: line => logs.push(line),
  }), { kind: 'timeout' });
  assert.deepEqual(logs, ['HTTP GET timeout']);
  const binary = await fetchBuffer(url + '/binary', { blockPrivate: false });
  assert.deepEqual(binary.data, Buffer.from([0, 255, 0]));
  await assert.rejects(fetchBuffer(url + '/binary', { blockPrivate: false, maxBytes: 2 }), { kind: 'limit' });
  await assert.rejects(fetchBuffer(url), /本机|内网/);
});

test('日志过滤身份头、密钥及 URL 查询', () => {
  for (const line of ['Authorization: Bearer secret123', 'Cookie: uid=secret123', 'x-api-key: secret123',
    'https://a:secret123@example.org/?id=secret123', 'password=secret123', 'sk-secret123']) {
    assert.doesNotMatch(redact(line), /secret123/);
  }
});

test('已提交时取消查询保留提交编号，避免重复发送', async () => {
  const controller = new AbortController();
  let sent = 0;
  const result = await submitAndPoll({ signal: controller.signal }, {
    send: async () => { sent++; controller.abort(); return { id: 888 }; },
    poll: () => assert.fail('取消后仍轮询'),
  });
  assert.equal(result.id, 888);
  assert.equal(result.verdict, 'PENDING');
  assert.equal(sent, 1);
});

test('取消本地进程等待实际 close 并阻止启动下一条命令', { timeout: 12000 }, async () => {
  const controller = new AbortController();
  const run = () => runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { signal: controller.signal, timeout: 20000 });
  const first = run();
  await delay(150);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  await assert.rejects(run(), { name: 'AbortError' });
});

test('备用公开读跳转到其他来源时不携带自定义头，手动跳转不跟随', async t => {
  const { curlRequest } = require('../src/engine/utils/http-request');
  const received = [];
  const target = await local(t, (req, res) => {
    received.push([req.headers.referer, req.headers['x-requested-with']]);
    res.end('ok');
  });
  const url = await local(t, (_, res) => {
    res.writeHead(302, { Location: target });
    res.end();
  });
  const options = { referer: url, headers: { 'X-Requested-With': 'local' } };
  const manual = await curlRequest(url, { ...options, redirect: 'manual' });
  assert.equal(manual.status, 302);
  assert.equal(received.length, 0);
  assert.equal((await curlRequest(url, options)).data, 'ok');
  assert.deepEqual(received, [[undefined, undefined]]);
});

test('跨来源 307 不重复发送正文，失败的 POST 不走备用通道', async t => {
  let count = 0;
  const target = await local(t, (_, res) => { count++; res.end(); });
  const url = await local(t, (req, res) => {
    count++;
    if (req.url === '/drop') return req.socket.destroy();
    res.writeHead(307, { Location: target });
    res.end();
  });
  const options = { method: 'POST', body: 'example' };
  await assert.rejects(smartRequest(url, options), /不同来源/);
  await assert.rejects(smartRequest(url + '/drop', options), { kind: 'transport' });
  assert.equal(count, 2);
});
