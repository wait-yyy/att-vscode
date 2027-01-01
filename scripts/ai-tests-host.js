'use strict';

// node scripts/build.js && node scripts/ai-tests-host.js
// 仅在临时扩展副本放置 DOM 探针和测试入口，真实命令、Webview 消息、Quick Pick 与保存路径不替换。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');

function domProbe(post) {
  let progressSeen = false;
  window.addEventListener('message', event => {
    if (event.data?.type === 'verificationProgress' && document.querySelector('#check-progress') &&
        document.querySelector('[data-generation="cancel"]')) progressSeen = true;
    const { step } = event.data || {};
    if (!step || event.data.type !== 'aiTestStep') return;
    const find = selector => document.querySelector(selector);
    const action = op => find('[data-generation="' + op + '"]').click();
    try {
      if (step === 'panel') {
        find('[data-tab="ai"]').click();
        find('[data-ai="generateTests"]').click();
      } else if (step === 'configure') {
        if (!find('#gen-kind')?.offsetWidth || find('#gen-kind').options.length !== 8) throw Error();
        find('#gen-kind').value = 'weakness';
        find('#gen-count').value = '8';
        find('#gen-code').checked = true;
        find('#gen-extra').value = '重复值';
        action('generate');
      } else if (step === 'retry') {
        if (!find('[role="alert"]') || find('#gen-extra').value !== '重复值' || !find('#gen-code').checked) throw Error();
        action('generate');
      } else if (step === 'preview') {
        const card = find('.ai-generation');
        card.style.width = '286px';
        if (!card.offsetWidth || card.scrollWidth > card.clientWidth + 1 || !card.innerText.includes('期望值未验证') ||
            !card.innerText.includes('设计意图') || !card.innerText.includes('缺少候选输出') ||
            find('[data-input]').textContent !== '\n 2 2 ' || find('[data-output]').textContent !== '' ||
            !card.innerText.includes('<em>重复</em>') || card.querySelector('em') ||
            !card.innerText.includes('已有测试 #1 重复') || !card.innerText.includes('候选 #1 重复') ||
            !card.innerText.includes('答案冲突')) throw Error();
      } else if (step === 'choose') {
        const count = () => document.querySelectorAll('[data-select]:checked').length;
        action('none');
        if (count() || !find('[data-generation="import"]').disabled) throw Error();
        action('all');
        if (count() !== 3 || ![1, 2, 3, 6, 7].every(i => find('[data-select="' + i + '"]').disabled)) throw Error();
        find('[data-select="5"]').click();
        if (count() !== 2 || !find('[data-generation="import"]').innerText.includes('2')) throw Error();
      } else if (step === 'one') {
        find('[data-generation="regenerate"][data-index="5"]').click();
      } else if (step === 'retained' || step === 'replaced') {
        if (!find('[data-select="0"]').checked || !find('[data-select="4"]').checked ||
            find('[data-select="5"]').checked || find('[data-input="5"]').textContent !== (step === 'retained' ? '5 5' : '6 6') ||
            (step === 'retained' && !find('[role="alert"]').innerText.includes('重生成失败'))) throw Error();
      } else if (step === 'twice') {
        action('import');
        action('import');
      } else if (step === 'result') {
        const summary = find('.ai-generation').innerText;
        if (!summary.includes('已追加 2 组') || !summary.includes('未导入 6 组')) throw Error();
      } else if (step === 'sources' || step === 'editAnswer' || step === 'edited') {
        const labels = document.querySelectorAll('.tv-answer-source');
        if (labels.length !== 2 || !labels[0].innerText.includes('AI · 未验证') ||
            !labels[1].innerText.includes(step === 'edited' ? '手动修改 · 未验证' : 'AI · 未验证')) throw Error();
        if (step === 'editAnswer') {
          const answer = find('textarea[data-index="2"][data-field="output"]');
          answer.value = 'manual';
          answer.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } else if (step === 'jointPreview') {
        const card = find('.ai-generation');
        if (find('[data-select="3"]').disabled !== true || !find('[data-extra="4"]') ||
            !card.innerText.includes('已有测试 #1 重复') || !card.innerText.includes('缺少候选输出') ||
            !card.innerText.includes('<script>fixture</script>') || card.querySelector('script')) throw Error();
        for (const width of [280, 320]) {
          card.style.width = width + 'px';
          const rect = card.getBoundingClientRect();
          if (card.scrollWidth > card.clientWidth + 1 || Array.from(card.querySelectorAll('button')).some(button => {
            const box = button.getBoundingClientRect();
            return !box.width || box.left < rect.left || box.right > rect.right;
          })) throw Error();
          for (const field of ['input', 'output']) {
            const pre = find('[data-' + field + '="5"]');
            pre.scrollLeft = 100;
            if (!pre.scrollLeft) throw Error();
          }
        }
      } else if (step === 'jointReplace') {
        find('[data-select="5"]').click();
        find('[data-extra="4"]').click();
        find('[data-generation="regenerate"][data-index="5"]').click();
      } else if (step === 'jointReplaced') {
        if (find('[data-input="5"]').textContent !== '10 5' || find('[data-select="5"]').checked ||
            !find('[data-select="2"]').checked || !find('[data-extra="4"]').checked) throw Error();
      } else if (step === 'localTrial' || step === 'localVerify') {
        action('none');
        if (step === 'localTrial') find('[data-select="2"]').click();
        else {
          for (const i of [0, 1]) find('[data-select="' + i + '"]').click();
          find('[data-extra="4"]').click();
        }
        action(step === 'localTrial' ? 'trial' : 'verify');
      } else if (step === 'confirmTrial' || step === 'confirmReference' || step === 'staleSource') {
        if (find('[data-source="0"]').textContent.trim() !== 'print(2)') throw Error();
        if (step === 'staleSource' && find('[data-source="1"]').textContent.trim() !== 'print(-1)') throw Error();
        if (step === 'confirmReference' && find('[data-source="1"]').textContent !==
            'import sys\nprint(sum(map(int, sys.stdin.read().split())))\n') throw Error();
        progressSeen = false;
        action('execute');
      } else if (step === 'checked') {
        const card = find('.ai-generation');
        card.style.width = '286px';
        if (!progressSeen || card.scrollWidth > card.clientWidth + 1 || !card.innerText.includes('可靠参考已核验') ||
            !card.innerText.includes('仅试跑 · 未验证') || !card.innerText.includes('参考冲突') ||
            !card.innerText.includes('参考 / 实际 · 首差') || !card.innerText.includes('brute.py') ||
            !card.innerText.includes('候选 / 参考 · 首差') || !card.innerText.includes('1 行 1 列') ||
            !find('[data-generation="accept"][data-index="4"]') ||
            find('[data-result="1"][data-role="reference"]').textContent.trim() !== '8' ||
            find('[data-result="1"][data-role="actual"]').textContent.trim() !== '2' ||
            find('[data-output="1"]').textContent !== '9') throw Error();
      } else if (step === 'adopt') {
        find('[data-generation="accept"][data-index="1"]').click();
      } else if (step === 'fill') {
        find('[data-generation="accept"][data-index="4"]').click();
      } else if (step === 'appendChecked') {
        if (find('[data-original="1"]').textContent !== '9' || find('[data-output="1"]').textContent.trim() !== '8') throw Error();
        if (!find('[data-select="4"]').disabled || !find('.ai-generation').innerText.includes('候选 #1 重复')) throw Error();
        action('all');
        find('[data-select="5"]').click();
        action('import');
      } else if (step === 'rerun') {
        const labels = Array.from(document.querySelectorAll('.tv-answer-source'), node => node.innerText);
        if (labels.length !== 3 || !labels[0].includes('AI · 已核验 · brute.py') ||
            !labels[1].includes('参考解 · 已核验 · brute.py') || !labels[2].includes('AI · 未验证')) throw Error();
        find('[data-action="run"][data-index="2"]').click();
      } else if (step === 'sidebarDiff') {
        if (!find('.tv-card[data-index="2"] [data-diff="next"]') ||
            !find('#od-2').innerText.includes('第 1 行第 1 列') ||
            Array.from(find('#od-2').querySelectorAll('mark'), m => m.textContent).join('/') !== '8/2') throw Error();
        find('[data-action="run"][data-index="3"]').click();
      } else if (step === 'sidebarUnverified') {
        if (!find('.tv-card[data-index="3"]').innerText.includes('匹配 · 未验证') ||
            !find('[data-run-result]').innerText.includes('含未验证的期望值')) throw Error();
      } else if (step === 'editVerified') {
        const field = find('textarea[data-index="2"][data-field="output"]');
        field.value = 'changed';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        if (!find('#tv-answer-2').innerText.includes('手动修改 · 未验证')) throw Error();
      } else action(step);
      post({ type: 'aiTestResult', step, ok: true });
    } catch { post({ type: 'aiTestResult', step, ok: false }); }
  });
}

async function launch() {
  const restricted = process.argv.includes('--untrusted');
  const hunt = process.argv.includes('--hunt') && require('./ai-counterexamples-host');
  const chain = hunt && process.argv.includes('--chain');
  const coach = process.argv.includes('--coach') && require('./idea-coach-host');
  const recommend = process.argv.includes('--recommendations');
  const training = recommend ? require('./recommendations-host')
    : process.argv.includes('--contest-review') && require('./contest-review-host');
  const chat = process.argv.includes('--chat') && require('./ai-conversation-host');
  const kouhu = process.argv.includes('--kouhu') && require('./kouhu-host');
  const analysis = kouhu || hunt || coach || training || chat || process.argv.includes('--analysis') && require('./code-analysis-host');
  const { Store, writeJson } = require('../src/core/store');
  const { scaffoldWorkdir, cphCachePathFor } = require('../src/core/workspace');
  const exe = process.env.VSCODE_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'att-host-ai-'));
  const ext = path.join(root, 'extension');
  const profile = path.join(root, 'profile');
  const library = path.join(root, 'library');
  const project = path.join(root, 'project');
  const repo = path.resolve(__dirname, '..');
  fs.mkdirSync(project);
  const external = path.join(project, 'fixture.py');
  fs.writeFileSync(external, '# isolated fixture');
  fs.writeFileSync(path.join(project, 'fixture.md'), '求和');
  writeJson(cphCachePathFor(external), {
    name: 'External', srcPath: external, url: 'https://example.org/external',
    tests: [{ id: 52, input: '1 1', output: '2' }],
  });
  fs.mkdirSync(path.join(root, 'extensions'));
  fs.cpSync(path.join(repo, 'media'), path.join(ext, 'media'), { recursive: true });
  fs.copyFileSync(path.join(repo, 'dist/extension.js'), path.join(ext, 'extension.js'));
  if (kouhu) {
    fs.cpSync(path.join(repo, 'resources/kouhu'), path.join(ext, 'resources/kouhu'), { recursive: true });
    const file = path.join(ext, 'media/kouhu.js');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace("  post({ type: 'ready'",
      "  (" + kouhu.probe.toString() + ")(post);\n  post({ type: 'ready'"));
  }
  if (coach) coach.install(ext);
  if (training) training.install(ext);
  writeJson(path.join(ext, 'package.json'), { ...require('../package.json'), main: './driver.js' });
  fs.writeFileSync(path.join(ext, 'driver.js'), `
    const att = require('./extension');
    exports.activate = context => {
      att.activate(context);
      return context.subscriptions.find(item => typeof item.runAi === 'function');
    };
    exports.deactivate = att.deactivate;
  `);
  const view = path.join(ext, 'media/webview.js');
  if (!training && !kouhu) fs.writeFileSync(view, fs.readFileSync(view, 'utf8').replace('  bindEvents();', '  bindEvents();\n  (' + (analysis ? analysis.probe : domProbe).toString() + ')(post);'));
  const sidebar = path.join(ext, 'media/tests-view.js');
  if (hunt) {
    if (chain) hunt.installChain(root, ext);
    const stress = path.join(ext, 'media/stress.js');
    fs.writeFileSync(stress, fs.readFileSync(stress, 'utf8').replace('const api = acquireVsCodeApi();',
      'const api = acquireVsCodeApi();\n  (' + hunt.probe.toString() + ')(message => api.postMessage(message));'));
  }
  fs.writeFileSync(sidebar, fs.readFileSync(sidebar, 'utf8').replace("  post({ type: 'ready'",
    "  (" + (hunt ? hunt.probe : domProbe).toString() + ")(post);\n  post({ type: 'ready'"));
  const store = new Store({ root: library });
  fs.writeFileSync(path.join(project, 'brute.py'), hunt?.reference || 'print(-1)\n');
  for (const id of recommend ? [1, 2, 3, 4] : [1, 2]) {
    if (analysis) {
      analysis.scaffold(store, scaffoldWorkdir, id);
      continue;
    }
    const { problem } = store.upsertProblem({
      id, title: 'Sum' + id, description: '计算两数之和', source_url: 'https://example.org/sum/' + id,
      tests: [{ input: '1 1', output: '2' }],
    });
    scaffoldWorkdir(store.workDirFor(problem), problem, { language: 'python', templateText: 'print(2)', writeCphCache: false });
  }
  const { startContest } = require('../src/core/contest');
  if (training) training.history(store);
  else store.saveProgress({ ...store.loadProgress(), contests: startContest([], { minutes: 30, ids: [1, 2] }, id => store.getProblem(id)) });
  let calls = 0;
  const server = require('node:http').createServer((req, res) => {
    if (analysis) return analysis.respond(req, res, ++calls, root);
    req.resume();
    if (++calls === 3) {
      fs.writeFileSync(path.join(root, 'pending'), '');
      res.once('close', () => fs.writeFileSync(path.join(root, 'cancelled'), ''));
      return;
    }
    const text = calls === 10 ? '[{"input":"10 5","output":"15"}]' : calls === 9 ? JSON.stringify([
      { input: '2 4', output: '6' }, { input: '3 5', output: '9' }, { input: '11 2', output: '2' },
      { input: '1 1', output: '2' }, { input: '2 4' },
      { input: '1'.repeat(1024), output: '2'.repeat(1024), intent: '<script>fixture</script>' },
    ]) : [1, 6].includes(calls) ? 'invalid' : calls === 7 ? '[{"input":"6 6","output":"12"}]' : JSON.stringify([
      { input: '\n 2 2 ', output: '', intent: '<em>重复</em>' }, { input: '3 3' }, 123,
      { input: '1 1\r\n', output: '2' }, { input: '\r\n 2 2 ', output: '' },
      { input: '4 4', output: '8' }, { input: '5 5', output: '10' },
      { input: '7 7', output: '14' }, { input: '7 7', output: '15' },
    ]);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    writeJson(path.join(profile, 'User/settings.json'), {
      'security.workspace.trust.startupPrompt': 'never',
      'att.storage.path': library, 'att.panel.autoOpen': false, 'att.companion.enabled': false,
      'att.ai.provider': 'custom', 'att.ai.baseUrl': 'http://127.0.0.1:' + server.address().port,
      'att.ai.model': 'fixture', 'att.crawl.translate': false,
      'telemetry.telemetryLevel': 'off', 'workbench.startupEditor': 'none', 'workbench.colorTheme': 'Default Dark Modern',
    });
    const args = [
      '--new-window', '--disable-telemetry', '--disable-updates', '--skip-welcome', '--skip-release-notes',
      '--use-inmemory-secretstorage', '--user-data-dir=' + profile, '--extensions-dir=' + path.join(root, 'extensions'),
      '--extensionDevelopmentPath=' + ext, '--extensionTestsPath=' + __filename,
      ...(restricted ? [] : ['--disable-workspace-trust']), project,
    ];
    // 仅传递桌面程序启动所需的系统路径，避免继承本机的模型配置。
    const env = { ATT_AI_TEST_ROOT: root, ATT_AI_RESTRICTED: restricted ? '1' : '0' };
    if (kouhu) env.ATT_AI_KOUHU = '1';
    else if (hunt) env.ATT_AI_HUNT = chain ? 'chain' : '1';
    else if (chat) env.ATT_AI_CHAT = '1';
    else if (coach) env.ATT_AI_COACH = '1';
    else if (recommend) env.ATT_RECOMMENDATIONS = '1';
    else if (training) env.ATT_CONTEST_REVIEW = '1';
    else if (analysis) env.ATT_AI_ANALYSIS = '1';
    for (const name of ['SystemRoot', 'WINDIR', 'COMSPEC', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
      'ProgramFiles', 'TEMP', 'TMP', 'PATH', 'HOME', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR']) {
      if (process.env[name]) env[name] = process.env[name];
    }
    const code = await new Promise((resolve, reject) => {
      const child = spawn(exe, args, { env, stdio: 'ignore', windowsHide: true, timeout: chain ? 150000 : 90000 });
      child.once('error', reject);
      child.once('exit', resolve);
    });
    const result = path.join(root, 'result.txt');
    if (fs.existsSync(result)) console.log(fs.readFileSync(result, 'utf8').trim());
    assert.ok(code === 0 && fs.existsSync(path.join(root, 'ok')) && calls === (restricted ? 0 : analysis ? analysis.expectedCalls : 10), '隔离 AI 宿主未通过');
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

async function run() {
  const root = process.env.ATT_AI_TEST_ROOT;
  assert.ok(root && path.basename(root).startsWith('att-host-ai-'));
  const ext = path.join(root, 'extension');
  const vscode = createRequire(path.join(ext, 'package.json'))('vscode');
  const exec = vscode.commands.executeCommand;
  const log = text => fs.appendFileSync(path.join(root, 'result.txt'), text + '\n');
  const wait = async predicate => {
    for (let i = 0; i < 60; i++) {
      if (predicate()) return;
      await delay(100);
    }
    throw Error('timeout');
  };
  const extension = vscode.extensions.getExtension('waityyy.algorithm-training-tool');
  if (process.env.ATT_AI_RESTRICTED === '1') {
    log('VS Code ' + vscode.version + ' · 受信任 ' + vscode.workspace.isTrusted + ' · ATT 激活 ' + !!extension?.isActive);
    assert.equal(vscode.workspace.isTrusted, false);
    assert.ok(!extension?.isActive);
    const commands = await vscode.commands.getCommands(true);
    assert.ok(!commands.includes('att.ai.generateTests') && !commands.includes('att.runSamples'));
    fs.writeFileSync(path.join(root, 'ok'), '');
    return;
  }
  assert.equal(path.relative(ext, extension.extensionPath), '');
  assert.ok(vscode.workspace.isTrusted);
  const settings = vscode.workspace.getConfiguration('att');
  assert.equal(settings.get('storage.path'), path.join(root, 'library'));
  assert.equal(new URL(settings.get('ai.baseUrl')).hostname, '127.0.0.1');
  const ctx = await extension.activate();
  const status = name => wait(() => ctx.aiState?.status === name);
  async function step(name, view = ctx.panel.panel) {
    const webview = view.webview;
    let result;
    const listener = webview.onDidReceiveMessage(message => {
      if (message.type === 'aiTestResult' && message.step === name) result = message.ok;
    });
    try {
      await webview.postMessage({ type: 'aiTestStep', step: name });
      await wait(() => result !== undefined);
      if (!result) log('DOM 断言失败 ' + name);
      assert.ok(result);
      log('DOM ' + name);
    } finally { listener.dispose(); }
  }
  log('VS Code ' + vscode.version);
  if (process.env.ATT_AI_KOUHU === '1') {
    try {
      await require('./kouhu-host').run({ ctx, vscode, exec, step, wait, root, log });
    } catch (error) {
      log(error.name + ' · 检查行 ' + (error.stack.match(/kouhu-host\.js:(\d+)/)?.[1] || '未知'));
      throw error;
    }
    fs.writeFileSync(path.join(root, 'ok'), '');
    return;
  }
  if (['1', 'chain'].includes(process.env.ATT_AI_HUNT)) {
    try {
      await require('./ai-counterexamples-host').run({ ctx, vscode, exec, step, wait, root, log });
    } catch (error) {
      log(error.name + ' · 检查行 ' + (error.stack.match(/ai-counterexamples-host\.js:(\d+)/)?.[1] || '未知'));
      throw error;
    }
    fs.writeFileSync(path.join(root, 'ok'), '');
    return;
  }
  if (process.env.ATT_AI_COACH === '1') {
    try {
      await require('./idea-coach-host').run({ ctx, vscode, exec, step, wait, root, log });
    } catch (error) {
      log(error.name + ' · 检查行 ' + (error.stack.match(/idea-coach-host\.js:(\d+)/)?.[1] || '未知'));
      throw error;
    }
    fs.writeFileSync(path.join(root, 'ok'), '');
    return;
  }
  if (process.env.ATT_CONTEST_REVIEW === '1' || process.env.ATT_RECOMMENDATIONS === '1') {
    try {
      const suite = process.env.ATT_RECOMMENDATIONS === '1' ? require('./recommendations-host') : require('./contest-review-host');
      await suite.run({ ctx, vscode, exec, step, wait, root, log });
    } catch (error) {
      log(error.name + ' · 检查行 ' + (error.stack.match(/(?:contest-review|recommendations)-host\.js:(\d+)/)?.[1] || '未知'));
      throw error;
    }
    fs.writeFileSync(path.join(root, 'ok'), '');
    return;
  }
  if (process.env.ATT_AI_CHAT === '1') {
    try {
      await require('./ai-conversation-host').run({ ctx, vscode, exec, step, wait, root, log });
    } catch (error) {
      log(error.name + ' · 检查行 ' + (error.stack.match(/ai-conversation-host\.js:(\d+)/)?.[1] || '未知'));
      throw error;
    }
    fs.writeFileSync(path.join(root, 'ok'), '');
    return;
  }
  if (process.env.ATT_AI_ANALYSIS === '1') {
    await require('./code-analysis-host').run({ ctx, vscode, exec, step, wait, root, log });
    fs.writeFileSync(path.join(root, 'ok'), '');
    return;
  }
  await exec('att.openProblemById', 1);
  const disk = path.join(ctx.currentTarget.workDir, 'tests.json');
  const original = fs.readFileSync(disk, 'utf8');
  await exec('att.ai.generateTests');
  await status('configure');
  await delay(1500);
  await step('configure');
  await status('error');
  await step('retry');
  await status('done');
  assert.equal(vscode.window.activeColorTheme.kind, vscode.ColorThemeKind.Dark);
  await step('preview');
  ctx.panel.dispose();
  assert.equal(ctx.aiState, null);
  assert.equal(fs.readFileSync(disk, 'utf8'), original);
  log('关闭预览后原测试不变');
  await exec('att.openPanel');
  await delay(1300);
  await step('panel');
  await status('configure');
  await step('configure');
  await wait(() => fs.existsSync(path.join(root, 'pending')));
  await step('cancel');
  await status('configure');
  await wait(() => fs.existsSync(path.join(root, 'cancelled')));
  log('取消后本地请求断开');
  await step('configure');
  await status('done');
  await step('preview');
  await exec('att.openProblemById', 2);
  await wait(() => ctx.currentTarget?.problem.id === 2 && !ctx.aiState);
  assert.equal(fs.readFileSync(disk, 'utf8'), original);
  assert.equal(fs.readFileSync(path.join(ctx.currentTarget.workDir, 'tests.json'), 'utf8'), original);
  log('切题后两题均未追加');
  await exec('att.openProblemById', 1);
  await exec('att.ai.generateTests');
  await status('configure');
  await step('configure');
  await status('done');
  for (const [theme, kind] of [['Default Light Modern', 1], ['Default High Contrast', 3]]) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await wait(() => vscode.window.activeColorTheme.kind === kind);
    await step('preview');
    log(theme);
  }
  await step('choose');
  await wait(() => ctx.aiState.selected.join() === '0,4');
  for (const check of ['retained', 'replaced']) {
    const id = ctx.aiState.requestId;
    await step('one');
    await wait(() => ctx.aiState.requestId !== id && ctx.aiState.status === 'done');
    await step(check);
  }
  await step('import');
  await status('confirm');
  await delay(500);
  await exec('workbench.action.closeQuickOpen');
  await status('done');
  assert.equal(fs.readFileSync(disk, 'utf8'), original);
  log('Esc 后原测试不变');
  async function confirm(during) {
    await step('twice');
    await status('confirm');
    await delay(500);
    during?.();
    await exec('workbench.action.quickOpenSelectNext');
    await exec('workbench.action.acceptSelectedQuickOpenItem');
  }
  const lock = path.join(root, 'library', '.write.lock');
  fs.writeFileSync(lock, 'fixture', { flag: 'wx' });
  try {
    await confirm();
    await status('done');
    assert.match(ctx.aiState.error, /追加失败/);
    assert.deepEqual(ctx.aiState.selected, [0, 4]);
    assert.equal(fs.readFileSync(disk, 'utf8'), original);
  } finally { fs.unlinkSync(lock); }
  log('写锁占用时保留原测试和选择');
  await confirm();
  await status('imported');
  await step('result');
  assert.deepEqual(JSON.parse(fs.readFileSync(disk, 'utf8')).tests, [
    { input: '1 1', output: '2' },
    { input: '\n 2 2 ', output: '', answerSource: 'ai', verified: false },
    { input: '4 4', output: '8', answerSource: 'ai', verified: false },
  ]);
  log('重试双击仅追加所选两组，保留输入空白及空输出');
  await exec('att.openProblemById', 2);
  await exec('att.openProblemById', 1);
  await exec('att.tests.open');
  await wait(() => ctx.testsView.view?.visible);
  await delay(1200);
  await step('sources', ctx.testsView.view);
  await step('editAnswer', ctx.testsView.view);
  await wait(() => ctx.currentTarget.tests[2]?.answerSource === 'manual');
  await step('edited', ctx.testsView.view);
  const rows = JSON.parse(fs.readFileSync(disk, 'utf8')).tests;
  assert.equal(rows[1].answerSource, 'ai');
  assert.deepEqual(rows[2], { input: '4 4', output: 'manual', answerSource: 'manual', verified: false });
  log('切题重开后侧栏可见来源，改答案撤销旧标记');
  const file = vscode.Uri.file(path.join(root, 'project', 'fixture.py'));
  await vscode.window.showTextDocument(file, { preview: false, viewColumn: vscode.ViewColumn.One });
  await wait(() => ctx.currentTarget?.cphSource === 'linked');
  const { dataPath, testsPath } = ctx.currentTarget;
  assert.equal(path.relative(path.join(root, 'project'), path.dirname(dataPath)), '.cph');
  assert.equal(path.relative(path.join(root, 'library'), path.dirname(testsPath)), 'standalone');
  const cph = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  cph.tests.push({ id: 75, input: '4 4', output: 'different' });
  const concurrent = JSON.stringify(cph);
  await exec('att.ai.generateTests');
  await status('configure');
  await delay(800);
  await step('configure');
  await status('done');
  await step('choose');
  await confirm(() => fs.writeFileSync(dataPath, concurrent));
  await status('done');
  assert.match(ctx.aiState.error, /已变化/);
  assert.equal(fs.existsSync(testsPath), false);
  await step('refresh');
  await wait(() => ctx.aiState?.review?.[4].status === 'conflict');
  assert.deepEqual(ctx.aiState.selected, [0]);
  await confirm();
  await status('imported');
  const reopened = ctx.resolveTarget(file);
  assert.equal(reopened.cphSource, 'override');
  assert.deepEqual(reopened.tests.map(item => item.input), ['1 1', '4 4', '\n 2 2 ']);
  assert.equal(reopened.tests[2].answerSource, 'ai');
  assert.equal(fs.readFileSync(dataPath, 'utf8'), concurrent);
  log('确认期间外部 CPH 样例改变，拒绝旧版本，重新核对后仅追加到 ATT 副本');
  await exec('att.openProblemById', 2);
  await wait(() => ctx.currentTarget?.problem.id === 2);
  const testsFile = ctx.currentTarget.testsPath;
  const before = fs.readFileSync(testsFile, 'utf8');
  const sourceFile = ctx.currentTarget.filePath;
  const sourceBefore = fs.readFileSync(sourceFile);
  const scores = fs.readFileSync(ctx.store.progressFile, 'utf8');
  assert.equal(JSON.parse(scores).contests[0].problems[1].attempts, 0);
  const reference = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(root, 'project', 'brute.py')));
  const onDisk = fs.readFileSync(reference.fileName, 'utf8');
  await exec('att.ai.generateTests');
  await status('configure');
  await delay(800);
  await step('configure');
  await status('done');
  const initial = ctx.aiState.candidates.slice(0, 5);
  for (const [theme, kind] of [['Default Dark Modern', 2], ['Default Light Modern', 1], ['Default High Contrast', 3]]) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await wait(() => vscode.window.activeColorTheme.kind === kind);
    await step('jointPreview');
  }
  await step('jointReplace');
  await wait(() => ctx.aiState.status === 'done' && ctx.aiState.candidates[5].input === '10 5');
  assert.deepEqual(ctx.aiState.candidates.slice(0, 5), initial);
  assert.deepEqual(ctx.aiState.selected, [0, 1, 2]);
  await step('jointReplaced');
  async function pick(index) {
    await status('confirm');
    await delay(500);
    for (let i = 0; i < index; i++) await exec('workbench.action.quickOpenSelectNext');
    await exec('workbench.action.acceptSelectedQuickOpenItem');
  }
  await step('localTrial');
  await status('reviewCode');
  await step('confirmTrial');
  await pick(0);
  await status('done');
  assert.ok(ctx.aiState.candidates.every(item => !item.check));
  await step('localTrial');
  await status('reviewCode');
  await step('confirmTrial');
  await pick(1);
  await status('done');
  assert.equal(ctx.aiState.candidates[2].check.status, 'unverified');
  assert.equal(ctx.aiState.candidates[2].check.actualDiff.equal, true);
  const index = vscode.workspace.textDocuments.filter(doc => doc.uri.scheme === 'file' && doc.uri.fsPath !== ctx.currentTarget.filePath &&
    doc.uri.fsPath.endsWith('.py')).indexOf(reference);
  assert.ok(index >= 0);
  await step('localVerify');
  await pick(index);
  await status('reviewCode');
  const edit = new vscode.WorkspaceEdit();
  edit.replace(reference.uri, new vscode.Range(reference.positionAt(0), reference.positionAt(onDisk.length)),
    'import sys\nprint(sum(map(int, sys.stdin.read().split())))\n');
  assert.ok(await vscode.workspace.applyEdit(edit));
  assert.ok(reference.isDirty);
  await step('staleSource');
  await pick(2);
  await status('done');
  assert.match(ctx.aiState.error, /版本/);
  assert.ok(!ctx.aiState.candidates[0].check);
  await step('localVerify');
  await pick(index);
  await status('reviewCode');
  await step('confirmReference');
  await pick(1);
  await status('done');
  assert.ok([0, 1, 4].every(i => ctx.aiState.candidates[i].check.status === 'unverified' &&
    !ctx.aiState.candidates[i].evidence));
  await step('localVerify');
  await pick(index);
  await status('reviewCode');
  await step('confirmReference');
  await pick(2);
  await status('done');
  assert.equal(ctx.aiState.candidates[4].output, null);
  assert.equal(ctx.aiState.candidates[4].check.status, 'conflict');
  assert.deepEqual(ctx.aiState.candidates.map(item => item.check?.status),
    ['verified', 'conflict', 'unverified', undefined, 'conflict', undefined]);
  assert.equal(fs.readFileSync(testsFile, 'utf8'), before);
  assert.equal(fs.readFileSync(ctx.store.progressFile, 'utf8'), scores);
  for (const theme of ['Default Dark Modern', 'Default Light Modern', 'Default High Contrast']) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await delay(400);
    await step('checked');
  }
  await step('adopt');
  await pick(0);
  await status('done');
  assert.equal(ctx.aiState.candidates[1].output, '9');
  assert.equal(ctx.aiState.review[1].status, 'conflict');
  await step('adopt');
  await pick(1);
  await status('done');
  assert.equal(ctx.aiState.review[1].status, 'new');
  assert.equal(ctx.aiState.candidates[4].output, null);
  await step('fill');
  await pick(1);
  await status('done');
  assert.equal(ctx.aiState.review[4].status, 'duplicate');
  assert.equal(ctx.aiState.candidates[4].output.trim(), '6');
  assert.equal(fs.readFileSync(testsFile, 'utf8'), before);
  await step('appendChecked');
  await pick(0);
  await status('done');
  assert.deepEqual(ctx.aiState.selected, [0, 1, 2]);
  assert.equal(fs.readFileSync(testsFile, 'utf8'), before);
  await step('appendChecked');
  await pick(1);
  await status('imported');
  const saved = JSON.parse(fs.readFileSync(testsFile, 'utf8')).tests;
  assert.deepEqual(saved[0], JSON.parse(before).tests[0]);
  assert.deepEqual(saved.slice(1).map(item => item.verified), [true, true, false]);
  assert.equal(fs.readFileSync(ctx.store.progressFile, 'utf8'), scores);
  await exec('att.openProblemById', 1);
  await exec('att.openProblemById', 2);
  await exec('att.tests.open');
  await wait(() => ctx.testsView.view?.visible);
  await delay(1000);
  await step('rerun', ctx.testsView.view);
  await wait(() => ctx.lastResult?.singleIndex === 2);
  assert.equal(ctx.lastResult.verdict, 'WA');
  await delay(500);
  await step('sidebarDiff', ctx.testsView.view);
  await wait(() => ctx.lastResult?.singleIndex === 3);
  await delay(500);
  await step('sidebarUnverified', ctx.testsView.view);
  await step('editVerified', ctx.testsView.view);
  await wait(() => ctx.currentTarget.tests[2].output === 'changed');
  const edited = JSON.parse(fs.readFileSync(testsFile, 'utf8')).tests;
  assert.deepEqual(edited, saved.map((item, i) => i !== 2 ? item :
    { input: '3 5', output: 'changed', answerSource: 'manual', verified: false }));
  assert.deepEqual(fs.readFileSync(sourceFile), sourceBefore);
  assert.equal(fs.readFileSync(reference.fileName, 'utf8'), onDisk);
  // 重开两题会更新最近使用时间，逐字段检查其余状态（含整场比赛）。
  const withoutOpenedTime = text => {
    const progress = JSON.parse(text);
    for (const item of Object.values(progress.problems)) delete item.lastOpenedAt;
    return progress;
  };
  assert.deepEqual(withoutOpenedTime(fs.readFileSync(ctx.store.progressFile, 'utf8')), withoutOpenedTime(scores));
  log('参考核验、未验证匹配、采纳、重开来源、单测 WA 差异通过，原用例与比赛进度未变');
  fs.writeFileSync(path.join(root, 'ok'), '');
}

if (require.main === module) launch().catch(error => { console.error(error.name, 'AI 宿主检查失败'); process.exitCode = 1; });
module.exports = { run };
