'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { limits, conversationKey, conversationMessages, clip } = require('../src/core/ai-conversation');
const { Conversations, generateAnswer } = require('../src/application/conversations');
const { TaskScope } = require('../src/application/tasks');
const llm = require('../src/engine/services/llm');

const root = path.resolve('fixture');
const target = { key: 'topic', kind: 'work', problem: { id: 5, title: '求和' }, filePath: 'main.cpp' };

test('题库、来源和独立文件隔离，同题换语言或编辑测试不影响会话', () => {
  const key = conversationKey(root, target);
  assert.equal(key, conversationKey(root, { ...target, filePath: 'main.py', tests: [{}] }));
  assert.notEqual(key, conversationKey(root + '-other', target));
  assert.notEqual(key, conversationKey(root, { ...target, problem: { id: 5, source_url: 'https://example.org/other' } }));
  assert.equal(conversationKey(root, null), null);
  const plain = { ...target, kind: 'plain', problem: { id: 0 } };
  const external = { ...plain, kind: 'standalone', sourceKey: 'A' };
  const keys = [plain, { ...plain, filePath: 'other.cpp' }, external, { ...external, sourceKey: 'B' }, target]
    .map(t => conversationKey(root, t));
  assert.equal(new Set(keys).size, keys.length);
});

function session() {
  const conversations = new Conversations();
  conversations.attach(conversationKey(root, target));
  const ctx = {
    conversations, storageRoot: root, currentTarget: target, tasks: new TaskScope(),
    getLLMConfig: async () => ({ provider: 'custom' }),
    readSource: async () => 'CURRENT', llm: { llmChat: async () => ({ text: '完成' }) },
  };
  const change = (op, data) => conversations.change({ op, revision: conversations.revision, ...data }, target, ctx.lastResult);
  const send = async (question, refs = []) => {
    assert.ok(change('send', { question, refs }));
    await generateAnswer(ctx, target, conversations.pending);
  };
  return { ctx, book: conversations, change, send };
}

test('裁剪按 UTF-16 边界，保留本轮、两项引用和最新完整问答，限制每题与窗口总量', async () => {
  const { ctx, book, send, change } = session();
  const long = '多'.repeat(60000);
  assert.ok(!/[\uD800-\uDBFF]…/.test(clip('😀'.repeat(100), 21)));
  assert.equal(change('send', { question: long, refs: [] }), undefined);
  assert.equal(change('send', { question: ' ', refs: [] }), undefined);
  ctx.readSource = async () => 'SOURCE' + long;
  let prompt;
  ctx.llm.llmChat = async (_, messages) => { prompt = messages; return { text: 'ANSWER' + long }; };
  ctx.lastResult = { key: target.key, ts: 80, compileError: 'ONLY_DIAGNOSTIC' + long };
  for (let i = 0; i < 12; i++) await send(('Q' + i).padEnd(limits.question, 'q'));
  const view = book.view(target, ctx.lastResult);
  assert.equal(view.turns.length, limits.turns);
  assert.equal(view.turns[0].id, 3);
  assert.equal(view.turns[0].answer.length, limits.answer);
  assert.ok(!JSON.stringify(view).includes('SOURCE'));
  const refs = view.choices.slice(0, 2).map(ref => ref.id);
  assert.equal(change('send', { question: 'bad', refs: [...refs, 'code-3'] }), undefined);
  const question = 'x'.repeat(limits.question - 4) + '末尾保留';
  const current = { ...target, problem: { ...target.problem, description: '题干' + long } };
  assert.ok(book.change({ op: 'send', revision: book.revision, question, refs }, current, ctx.lastResult));
  await generateAnswer(ctx, current, book.pending);
  assert.deepEqual(prompt.map(m => m.role), ['system', 'user', 'assistant', 'user']);
  assert.ok(prompt[1].content.startsWith('Q11'));
  assert.equal(prompt[1].content.length + prompt[2].content.length, limits.history);
  assert.ok(prompt.at(-1).content.endsWith(question));
  assert.ok(prompt.at(-1).content.includes('题干') && prompt.at(-1).content.includes('ONLY_DIAGNOSTIC'));
  assert.equal(prompt.at(-1).content.match(/SOURCE/g).length, 2);
  assert.ok(prompt.reduce((sum, m) => sum + m.content.length, 0) <= limits.prompt);
  const last = book.current.turns.at(-1);
  assert.equal(last.code.text.length, limits.code);
  assert.equal(last.statement.length, limits.statement);
  assert.deepEqual(last.refs.map(ref => ref.text.length), [limits.excerpt, limits.excerpt]);
  await send('再问');
  assert.ok(!prompt.at(-1).content.includes('ONLY_DIAGNOSTIC'));
  for (let i = 0; i < 6; i++) { change('new'); await send(String(i)); }
  assert.equal(book.book.threads.length, limits.threads);
  for (let i = 0; i < 15; i++) { book.attach('topic-' + i); book.remember(); }
  assert.equal(book.books.size, limits.targets);
});

test('只接受宿主当前版本的报错和测试，错误原文、其他数据及模型回显不进入展示状态', async () => {
  const { ctx, book, change, send } = session();
  const result = { key: target.key, ts: 42, cases: [
    { index: 0, stderr: 'STACK', input: 'PRIVATE', expected: 'raw' },
    { index: 1, input: 'INPUT', expected: 'YES', actual: 'NO' },
  ] };
  assert.deepEqual(book.view(target, { ...result, key: 'else' }).choices, []);
  const refs = book.view(target, result).choices.filter(ref => /标准错误|#2/.test(ref.label)).map(ref => ref.id);
  ctx.lastResult = { ...result, ts: 43 };
  assert.equal(change('send', { question: 'test', refs }), undefined);
  ctx.lastResult = result;
  let user;
  ctx.llm.llmChat = async (_, messages) => { user = messages.at(-1).content; return { text: 'ok' }; };
  await send('test', refs);
  assert.match(user, /标准错误.*42\nSTACK/);
  assert.match(user, /测试 #2.*42\n输入 INPUT\n期望 YES\n实际 NO/);
  assert.doesNotMatch(user, /PRIVATE/);
  ctx.getLLMConfig = async () => ({ provider: 'openai', apiKey: 'pretend-test-value' });
  ctx.llm.llmChat = async () => ({ text: 'pretend-test-value' });
  await send('安全');
  assert.equal(book.current.turns.at(-1).status, 'error');
  assert.doesNotMatch(JSON.stringify(book.view(target, result)), /pretend-test-value|STACK|PRIVATE|INPUT/);
});

async function localServer(t, respond) {
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    respond(req.url, JSON.parse(raw), res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  return 'http://127.0.0.1:' + server.address().port + '/v1';
}

test('本地 Chat Completions、Responses、Anthropic 均按角色转换追问，兼容参数重试保留历史', async t => {
  const { ctx, send } = session();
  await send('前问');
  const requests = [];
  const base = await localServer(t, (url, body, res) => {
    const messages = body.messages || body.input;
    requests.push({ url, roles: messages.map(m => m.role), system: !!body.system, before: messages.at(-2)?.content });
    if (requests.length === 1) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: { message: 'use max_completion_tokens' } }));
    }
    res.end(JSON.stringify({ output_text: '完成', choices: [{ message: { content: '完成' } }], content: [{ type: 'text', text: '完成' }] }));
  });
  ctx.llm = llm;
  for (const endpoint of ['chat/completions', 'responses', 'messages']) {
    ctx.getLLMConfig = async () => llm.normalizeLLMConfig({ provider: endpoint === 'messages' ? 'anthropic' : 'custom',
      model: 'fixture', baseUrl: base + '/' + endpoint, apiKey: 'synthetic-example' });
    await send('追问');
  }
  assert.deepEqual(requests.map(r => r.url), ['/v1/chat/completions', '/v1/chat/completions', '/v1/responses', '/v1/messages']);
  for (const [i, r] of requests.entries()) {
    assert.equal(r.system, i === 3);
    assert.equal(r.before, '完成');
    assert.deepEqual(r.roles, [...(i === 3 ? [] : ['system']), ...Array(Math.max(1, i)).fill(['user', 'assistant']).flat(), 'user']);
  }
});

test('真实在途 HTTP 在终止时断开，参数重试期间停止不会继续端点回退', { timeout: 6000 }, async t => {
  const tasks = new TaskScope();
  let entered, closed, calls = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const disconnected = new Promise(resolve => { closed = resolve; });
  const baseUrl = await localServer(t, (_, __, res) => {
    if (++calls === 1) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: { message: 'use max_completion_tokens' } }));
    }
    res.on('close', closed);
    entered();
  });
  const cfg = llm.normalizeLLMConfig({ provider: 'custom', model: 'fixture', baseUrl });
  const running = tasks.run('chat', () => llm.llmChat(cfg, [{ role: 'user', content: '测试' }], 4096));
  await started;
  tasks.cancel('chat');
  await Promise.all([running, disconnected]);
  assert.equal(calls, 2);
});
