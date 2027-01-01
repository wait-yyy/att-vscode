'use strict';

// node scripts/stress-host.js --debug，仅复制调试器扩展文件到隔离宿主。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const input = '  3 \r\n\r\n中文 $HOME %TEMP% " & | <> \\ \t\n\n';

function nativeCode(dir) {
  const wide = name => 'L' + JSON.stringify(path.join(dir, name)).replace(/[^\x00-\x7f]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return [
    '#include <stdio.h>', '#include <io.h>', '#include <fcntl.h>', '#include <direct.h>', '#include <wchar.h>',
    'int main(void) {',
    '  _setmode(_fileno(stdin), _O_BINARY);',
    '  char data[4096], cwd[4096];',
    '  size_t n = fread(data, 1, sizeof(data), stdin);',
    '  if (_waccess(' + wide('armed') + ', 0) == 0) {',
    '    FILE *f = _wfopen(' + wide('received') + ', L"wb");',
    '    fwrite(data, 1, n, f); fclose(f);',
    '    f = _wfopen(' + wide('cwd') + ', L"wb");',
    '    fputs(_getcwd(cwd, sizeof(cwd)), f); fclose(f);',
    '  }', '  puts("actual");', '  return 0;', '}', '',
  ].join('\n');
}

function copyAdapters(root, python) {
  const installed = path.join(os.homedir(), '.vscode', 'extensions');
  for (const id of python ? ['ms-python.debugpy', 'ms-python.python'] : ['ms-vscode.cpptools']) {
    const name = fs.readdirSync(installed).filter(f => f.startsWith(id + '-') && /^\d/.test(f.slice(id.length + 1)))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
    assert.ok(name, '缺少 ' + id);
    fs.cpSync(path.join(installed, name), path.join(root, 'extensions', name), { recursive: true });
  }
}

function setup(root, project, dir, phase) {
  const python = phase === 'debug';
  copyAdapters(root, python);
  if (!python) fs.writeFileSync(path.join(dir, 'main.' + phase.slice(6)), nativeCode(dir));
  else fs.writeFileSync(path.join(dir, 'main.py'), [
    'import os, sys, pathlib',
    'data = sys.stdin.buffer.read()',
    'output = pathlib.Path(__file__).parent',
    'if (output / "armed").exists():',
    '    (output / "received").write_bytes(data)',
    '    (output / "cwd").write_text(os.getcwd(), encoding="utf8")',
    'print("actual")', '',
  ].join('\n'));
  fs.writeFileSync(path.join(project, 'reference.py'), 'print("reference")\n');
  fs.writeFileSync(path.join(project, 'generator.py'),
    'import sys\nsys.stdout.buffer.write(bytes.fromhex("' + Buffer.from(input).toString('hex') + '"))\n');
}

async function exercise({ ctx, ui, vscode, log, panel, dom, run, choose, wait, project, idle, phase }) {
  const python = phase === 'debug';
  const actual = ctx.currentTarget.filePath;
  const dir = path.dirname(actual);
  const original = fs.readFileSync(actual);
  const launch = path.join(project, '.vscode', 'launch.json');
  assert.ok(!fs.existsSync(launch));
  ui.sources = { actual, reference: path.join(project, 'reference.py'), generator: path.join(project, 'generator.py') };
  await choose('actual-current');
  for (const role of ['reference', 'generator']) {
    ui.pick = role + '.py';
    await choose(role + '-pick');
  }
  await run('start', { values: { seed: 7, rounds: 1, timeoutMs: 3000, mode: 'strict' } });
  assert.equal(panel.record.input, input);
  assert.equal(panel.record.verdict, 'WA');
  assert.match(actual, /[ &]/);
  const arm = path.join(dir, 'armed');
  fs.writeFileSync(arm, '');
  ui.reject = true;
  await choose('history-debug');
  await wait(idle, '拒绝调试');
  assert.ok(!panel.run.error, panel.run.error);
  assert.match(panel.run.message, /取消/);
  assert.ok(!fs.existsSync(path.join(dir, 'received')));
  ui.reject = false;
  const line = python ? 3 : 9;
  const bp = new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(actual), new vscode.Position(line - 1, 0)));
  vscode.debug.addBreakpoints([bp]);
  const sessions = new Set();
  const handles = [
    vscode.debug.onDidStartDebugSession(s => {
      if (!s.configuration.attCounterexample) return;
      sessions.add(s.id);
      log('收到调试会话开始事件 ' + s.type);
    }),
    vscode.debug.onDidTerminateDebugSession(s => {
      if (sessions.delete(s.id)) log('收到调试会话退出事件');
    }),
  ];
  let hit;
  handles.push(vscode.debug.registerDebugAdapterTrackerFactory(python ? 'debugpy' : 'cppdbg', {
    createDebugAdapterTracker(session) {
      if (!session.configuration.attCounterexample) return;
      log('已连接适配器 ' + session.type);
      return { onDidSendMessage(message) {
        if (message.type === 'response' && message.command === 'setBreakpoints') {
          log('断点绑定 ' + message.body?.breakpoints?.map(b => b.verified).join(','));
        }
        if (message.type === 'response' && !message.success) {
          log('调试请求未完成 ' + message.command + ' ' + String(message.message || '').split('\n')[0].replace(/[A-Za-z]:\\.*/, '[path]').slice(0, 90));
        }
        if (message.event === 'stopped') {
          log('停止原因 ' + message.body.reason);
          hit = { session, ...message.body };
        }
      } };
    },
  }));
  try {
    await dom('history-debug', { twice: true });
    let last;
    await wait(() => {
      if (last !== panel.run.message) log('状态 ' + (last = panel.run.message));
      return hit || idle();
    }, '等待待测程序断点');
    assert.ok(hit, panel.run.error || panel.run.message);
    if (!python && hit.reason !== 'breakpoint') {
      const first = hit;
      hit = undefined;
      await first.session.customRequest('continue', { threadId: first.threadId });
      await wait(() => hit || idle(), '继续到源码断点');
      assert.ok(hit, panel.run.error || panel.run.message);
    }
    assert.equal(hit.reason, 'breakpoint');
    assert.ok(sessions.has(hit.session.id));
    const { stackFrames } = await hit.session.customRequest('stackTrace', { threadId: hit.threadId });
    assert.equal(stackFrames[0].line, line);
    assert.equal(path.relative(stackFrames[0].source.path, actual), '');
    log('原文件第 ' + line + ' 行断点命中，执行继续');
    await hit.session.customRequest('continue', { threadId: hit.threadId });
    await wait(() => idle() && !sessions.size, '调试退出');
    assert.ok(!panel.run.error, panel.run.error);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'received')), Buffer.from(input));
    assert.ok(!fs.existsSync(fs.readFileSync(path.join(dir, 'cwd'), 'utf8')));
    assert.deepEqual(fs.readFileSync(actual), original);
    assert.ok(!fs.existsSync(launch));
    assert.equal(ui.reviews, 3);
    log('拒绝调试、重复点击、混合换行、末尾双换行、UTF-8 和特殊字符逐字节一致，源码、启动配置及临时目录检查通过');
    if (python) {
      hit = undefined;
      fs.unlinkSync(path.join(dir, 'received'));
      panel.reveal();
      await dom('history-debug');
      await wait(() => hit || idle(), '再次命中断点');
      assert.equal(hit?.reason, 'breakpoint');
      const { stackFrames: frames } = await hit.session.customRequest('stackTrace', { threadId: hit.threadId });
      const { result } = await hit.session.customRequest('evaluate', {
        expression: 'os.getcwd().encode("utf8").hex()', frameId: frames[0].id, context: 'watch',
      });
      const cwd = Buffer.from(result.replace(/['"]/g, ''), 'hex').toString();
      assert.ok(path.basename(cwd).startsWith('att-debug-') && fs.existsSync(cwd));
      await vscode.commands.executeCommand('att.stress.stop');
      await wait(() => idle() && !sessions.size && !fs.existsSync(cwd), '取消后回收');
      assert.ok(!fs.existsSync(path.join(dir, 'received')));
      log('Python 断点处终止，确认未执行下一行并回收调试会话与目录');
    }
  } finally {
    if (!idle()) await vscode.commands.executeCommand('att.stress.stop');
    await wait(() => !sessions.size, '释放会话');
    vscode.debug.removeBreakpoints([bp]);
    for (const item of handles) item.dispose();
  }
}

module.exports = { setup, exercise, copyAdapters };
