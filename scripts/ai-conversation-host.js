'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

function scaffold(store, scaffoldWorkdir, id) {
  const { problem } = store.upsertProblem({ id, title: 'Chat' + id, description: '求和' + id,
    source_url: 'https://example.org/chat/' + id, tests: [{ input: '1 1', output: '2' }] });
  scaffoldWorkdir(store.workDirFor(problem), problem, {
    language: 'python', templateText: id === 1 ? '# ORIGINAL_A' : '# ORIGINAL_B', writeCphCache: false,
  });
}

function respond(req, res, n, root) {
  const mark = name => fs.writeFileSync(path.join(root, name), '');
  let body = '';
  req.setEncoding('utf8');
  req.on('data', part => { body += part; });
  req.on('end', () => {
    try {
      const messages = JSON.parse(body).messages;
      const prompt = messages.map(m => m.content).join('\n');
      if ([2, 4].includes(n)) {
        assert.ok(messages.length === 4 && messages[2].role === 'assistant');
        assert.ok(/CHANGED_A[\s\S]*选中引用[\s\S]*ORIGINAL_A/.test(prompt));
        assert.ok(prompt.includes('测试 #2') && prompt.includes('ONLY_RESULT') && !prompt.includes('HIDDEN_ERROR'));
      }
      if (n === 3) assert.ok(prompt.includes('ORIGINAL_B') && !/ORIGINAL_A|CHANGED_A|ONLY_A|ONLY_RESULT|reply1/.test(prompt));
      if (n === 5) assert.ok(messages.length === 2 && prompt.includes('ORIGINAL_A') && !prompt.includes('CHANGED_A'));
      if (n >= 6) assert.ok(!/ONLY_A|reply[145]/.test(prompt));
      if ([2, 6, 7].includes(n)) {
        res.once('close', () => mark('closed' + n));
        return mark('pending' + n);
      }
    } catch {
      mark('invalid');
    }
    const content = 'reply' + n + ' <button data-apply>test</button> [示例](https://example.org) ![静态图](data:,image)';
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
}

// 仅注入临时扩展副本。所有操作走真实入口、表单事件和消息端口。
function probe(post) {
  window.addEventListener('message', event => {
    if (event.data?.type !== 'aiTestStep') return;
    const { step } = event.data;
    const find = selector => document.querySelector(selector);
    const check = ok => { if (!ok) throw Error(); };
    const click = selector => { check(find(selector)?.offsetWidth); find(selector).click(); };
    const send = (question, enter = false) => {
      const input = find('#ai-input');
      input.value = question;
      if (enter) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      else click('[data-ai="ask"]');
    };
    try {
      const chat = find('#ai-chat');
      if (step === 'first' || step === 'other') {
        click('[data-tab="ai"]');
        check(!find('.chat-turn'));
        send(step === 'first' ? 'ONLY_A' : 'ONLY_B', step === 'first');
      } else if (step === 'cite') {
        check(chat.innerText.includes('reply1') && !chat.querySelector('[data-apply], img, a'));
        click('.chat-refs summary');
        click('[data-ref][value^="code-"]');
        click('[data-ref][value$="case-1"]');
        send('比较两版');
      } else if (step === 'resume') {
        click('[data-tab="ai"]');
        check(chat.innerText.includes('已停止') && !chat.innerText.includes('ONLY_B'));
        click('[data-chat="regenerate"][data-turn="2"]');
      } else if (step === 'replace') {
        check(chat.innerText.includes('reply4') && chat.innerText.includes('引用 第 1 轮源码'));
        click('[data-chat="regenerate"][data-turn="1"]');
      } else if (step.startsWith('width-')) {
        const panel = find('#tab-ai');
        check(document.body.classList.contains('vscode-' + step.slice(6)));
        for (const width of [260, 320]) {
          panel.style.width = width + 'px';
          check(chat.offsetWidth && chat.scrollWidth <= chat.clientWidth + 1);
          for (const button of panel.querySelectorAll('[data-chat], [data-ai="ask"], [data-thread]')) {
            if (button.offsetWidth) check(button.getBoundingClientRect().right <= panel.getBoundingClientRect().right + 1);
          }
        }
        panel.style.width = '';
      } else if (step === 'restore' || step === 'history') {
        check(chat.innerText.includes('reply5') && chat.innerText.includes('reply4') && !chat.innerText.includes('reply1'));
        if (step === 'restore') click('[data-chat="new"]');
      } else if (step === 'pending') {
        check(!find('.chat-turn') && !find('[data-ref]'));
        send('中断');
      } else if (step === 'stop') {
        check(find('[data-ai="ask"]').disabled && find('#ai-chat .spinner'));
        click('[data-chat="stop"]');
      } else if (step === 'again') {
        check(chat.innerText.includes('已停止'));
        send('清空');
      } else if (step === 'clear') {
        click('[data-chat="confirm"]');
        click('[data-chat="clear"]');
      } else if (step === 'choose') {
        check(!find('.chat-turn'));
        const select = find('[data-thread]');
        select.value = '1';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      } else throw Error();
      post({ type: 'aiTestResult', step, ok: true });
    } catch { post({ type: 'aiTestResult', step, ok: false }); }
  });
}

async function run({ ctx, vscode, exec, step, wait, root, log }) {
  const view = () => ctx.buildState().chat;
  const done = n => wait(() => view()?.turns.some(t => t.answer?.includes('reply' + n)));
  const marker = name => wait(() => fs.existsSync(path.join(root, name)));
  await exec('att.openProblemById', 1);
  await exec('att.openPanel');
  const file = ctx.currentTarget.filePath;
  const original = fs.readFileSync(file, 'utf8');
  await delay(1500);
  await step('first');
  await done(1);
  ctx.lastResult = { key: ctx.currentTarget.key, ts: 42, cases: [
    { index: 1, input: '2 2', expected: '4', actual: 'ONLY_RESULT', stderr: 'HIDDEN_ERROR', pass: false },
  ] };
  ctx.pushState();
  const editor = vscode.window.visibleTextEditors.find(item => item.document.uri.fsPath === file);
  assert.ok(editor);
  const doc = editor.document;
  assert.ok(await editor.edit(b => b.replace(new vscode.Range(new vscode.Position(0, 0),
    doc.lineAt(doc.lineCount - 1).range.end), '# CHANGED_A')));
  await step('cite');
  await marker('pending2');
  await exec('att.openProblemById', 2);
  await marker('closed2');
  await step('other');
  await done(3);
  await exec('att.openProblemById', 1);
  await step('resume');
  await done(4);
  await step('replace');
  await done(5);
  for (const [theme, kind, css] of [['Default Dark Modern', 2, 'dark'], ['Default Light Modern', 1, 'light'],
    ['Default High Contrast', 3, 'high-contrast']]) {
    await vscode.workspace.getConfiguration().update('workbench.colorTheme', theme, vscode.ConfigurationTarget.Global);
    await wait(() => vscode.window.activeColorTheme.kind === kind);
    await delay(400);
    await step('width-' + css);
  }
  ctx.panel.panel.dispose();
  await wait(() => !ctx.panel.exists);
  await exec('att.openPanel');
  await delay(1500);
  await step('restore');
  await wait(() => view().threadId === 2);
  await step('pending');
  await marker('pending6');
  await step('stop');
  await marker('closed6');
  await step('again');
  await marker('pending7');
  await step('clear');
  await marker('closed7');
  await step('choose');
  await wait(() => view().threadId === 1);
  await step('history');
  assert.equal(fs.existsSync(path.join(root, 'invalid')), false);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  log('切题、停止和清空三次真实断连，引用与隔离、旧轮替换、重建及磁盘源码不变通过');
}

module.exports = { scaffold, respond, probe, run, expectedCalls: 7 };
