'use strict';

// node scripts/build.js && node scripts/stress-host.js --ai
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');

// 在隔离副本中统计真正提交给执行器的命令，原构建和工作目录均不加探针。
function instrument(bundle) {
  for (const [call, counter] of [['const result = await startCommand(cmd, args, {', 'compile'],
    ['const row = await startCommand(entry.program, entry.programArgs, {', 'run']]) {
    assert.equal(bundle.split(call).length, 2, '无法定位执行器探针');
    bundle = bundle.replace(call, 'require("./dialogs").state.counts.' + counter + '++;\n' + call);
  }
  return bundle;
}

async function exercise({ ctx, ui, vscode, log, panel, dom, run, choose, wait, idle, exec }) {
  const actual = ctx.currentTarget.filePath;
  const before = fs.readFileSync(actual);
  const reference = 'a,b = map(int,input().split())\nprint(a+b)';
  const generator = 'seed,r,n,s = map(int,input().split())\nprint(r,s%n)';
  const programs = { reference: { language: 'python', code: reference }, generator: { language: 'python', code: generator } };
  const analysis = { summary: '第三轮输出多一', facts: ['两次输出相差一'],
    hypotheses: [{ reason: '可能多加了一', location: 'int(r>=3)' }], verification: ['重跑第三轮'] };
  let response = programs;
  let requests = 0;
  let prompt;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    prompt = JSON.parse(Buffer.concat(chunks)).messages.map(item => item.content).join('\n');
    requests++;
    if (response === null) return;
    const content = typeof response === 'string' ? response : JSON.stringify(response);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  ctx.ensureAiReady = async () => ({ provider: 'custom', model: 'fixture', baseUrl: 'http://127.0.0.1:' + server.address().port });
  const counts = ui.counts = { compile: 0, run: 0 };
  const none = () => assert.deepEqual(counts, { compile: 0, run: 0 });
  const ai = () => panel.actions.aiState();
  const values = { rounds: 5, seed: 42, size: 100, timeoutMs: 10000, 'ai-requirements': '覆盖零值' };
  async function generate(click = 'ai-generate') {
    const old = panel.epoch;
    await dom(click, { values });
    await wait(() => panel.epoch > old && ai()?.status !== 'generating', click);
    assert.equal(ai()?.status, 'review', ai()?.error || panel.error || '无草稿');
    assert.ok(!ai().error, ai().error);
  }
  try {
    await choose('actual-current');
    response = null;
    await dom('ai-generate', { values });
    await wait(() => requests === 1, '请求本地模型');
    await dom('ai-cancel');
    await wait(() => ai()?.status === 'error', '取消生成');
    assert.match(ai().error, /取消/);
    response = programs;
    await generate();
    assert.ok(['总轮数 5', '主种子 42', '目标规模 100', '覆盖零值', '两数之和', '1000'].every(piece => prompt.includes(piece)));
    const view = await dom();
    assert.deepEqual(view.drafts, [reference, generator]);
    const epoch = panel.epoch;
    const revision = ai().revision;
    await choose('ai-use-reference');
    assert.deepEqual(ai().selected, ['generator']);
    await choose('ai-use-reference');
    const edited = reference + '\n# reviewed';
    await dom(null, { values: { 'ai-code-reference': edited } });
    assert.ok(!(await dom()).enabled.includes('start'));
    await choose('ai-apply-reference');
    assert.equal(ai().programs.reference.code, edited);
    await panel.receive({ type: 'start', epoch, revision, config: {}, confirmed: true });
    await panel.receive({ type: 'ready' });
    await panel.receive({ type: 'start', epoch: panel.epoch, revision, config: {}, confirmed: true });
    assert.equal(ui.reviews, 0);
    ui.sources = { actual };
    ui.drafts = { generator, reference: edited };
    ui.reject = true;
    await choose('start');
    await wait(() => idle(), '拒绝预览');
    assert.equal(ui.reviews, 1, panel.run.error);
    await exec('att.stress.open');
    ui.reject = false;
    ui.onReview = () => vscode.window.showTextDocument(vscode.Uri.file(path.join(ctx.store.findWorkDir(2), 'main.py')));
    await dom('start');
    await wait(() => ui.reviews === 2 && idle(), '审阅时切题');
    await wait(() => ctx.currentTarget?.problem.id === 2, '显示新题');
    assert.equal(ai(), null);
    assert.equal(ui.reviews, 2);
    none();
    log('预览、取消、修改、拒绝、恢复、过期消息及确认时切题均为 0 编译 / 0 执行');
    ui.onReview = undefined;
    await vscode.window.showTextDocument(vscode.Uri.file(actual));
    await wait(() => ctx.currentTarget?.problem.id === 1, '返回原题');
    await exec('att.stress.open');
    await choose('actual-current');
    await generate();
    response = { reference: { language: 'python', code: edited } };
    await generate('ai-regenerate-reference');
    assert.equal(ai().programs.generator.code, generator);
    assert.equal(ai().programs.reference.code, edited);
    for (const [theme, name] of [['Default Light Modern', 'vscode-light'], ['Default High Contrast', 'vscode-high-contrast'],
      ['Default Dark Modern', 'vscode-dark']]) {
      await vscode.workspace.getConfiguration('workbench').update('colorTheme', theme, vscode.ConfigurationTarget.Global);
      await delay(450);
      const layout = await dom(null, { narrow: true });
      assert.ok(layout.theme.includes(name) && layout.fits, name + ' 窄屏布局');
    }
    none();
    await run('start', { values });
    assert.deepEqual(counts, { compile: 3, run: 9 }, panel.run.stats.latest + ' ' + JSON.stringify(counts));
    const first = panel.record;
    assert.equal(first.verdict, 'WA');
    assert.equal(first.params.round, 3);
    assert.ok(first.programs.reference.draft);
    assert.ok(!(await dom()).enabled.includes('history-append'));
    assert.ok(!JSON.stringify(first).includes('reviewed'));
    await run('history-seed');
    assert.ok(panel.record.inputMatch);
    assert.equal(panel.record.input, first.input);
    assert.equal(panel.record.verdict, 'WA');
    await run('history-input');
    assert.equal(panel.record.kind, 'input');
    assert.equal(panel.record.input, first.input);
    assert.equal(panel.record.verdict, 'WA');
    assert.deepEqual(counts, { compile: 8, run: 14 });
    assert.equal(ui.reviews, 5);
    log('三种主题 260 px 通过。确认后第 3 轮 WA，按种子与原始输入复现，累计 8 次编译 / 14 次执行');
    const snapshot = JSON.stringify(panel.history.records);
    response = analysis;
    await choose('history-analyze');
    await wait(() => panel.analysis?.status === 'done', '详情分析');
    assert.ok([edited, generator, 'int(r>=3)', first.input.trim(), '首个差异'].every(piece => prompt.includes(piece)));
    const report = (await dom()).text['history-analysis-text'];
    assert.ok(['观测事实', '推测原因', 'int(r>=3)', '验证建议'].every(piece => report.includes(piece)));
    response = 'invalid';
    await choose('history-analyze');
    assert.equal(panel.analysis.status, 'error');
    assert.equal(JSON.stringify(panel.history.records), snapshot);
    assert.deepEqual(counts, { compile: 8, run: 14 });
    await dom('ai-tests');
    await wait(() => ctx.aiState?.status === 'configure', '定向造例');
    assert.equal(ctx.aiState.options.kind, 'boundary');
    assert.equal(ctx.aiState.options.scale, 100);
    assert.equal(ctx.aiState.options.requirements, '覆盖零值');
    assert.equal(requests, 6);
    assert.deepEqual(fs.readFileSync(actual), before);
    log('详情发送匹配版本的程序及差异，结构化分析与失败保留通过，定向造例只打开边界配置，原程序、测试和历史不变');
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

module.exports = { instrument, exercise };
