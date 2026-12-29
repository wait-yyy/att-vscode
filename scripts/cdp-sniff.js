// Headless Edge + CDP network sniffer: node scripts/cdp-sniff.js <url> [waitMs] [filterRegex]
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const url = process.argv[2];
const waitMs = Number(process.argv[3] || 9000);
const filter = new RegExp(process.argv[4] || '.', 'i');
const port = 9333 + Math.floor(Math.random() * 200);
const userDir = path.join(os.tmpdir(), 'cdp-sniff-' + Date.now());
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const child = spawn(
  edge,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDir}`,
    '--window-size=1280,900',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch (_) {}
    await sleep(250);
  }
  throw new Error('no CDP target');
}

(async () => {
  try {
    const target = await getTarget();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    let seq = 0;
    const pending = new Map();
    const send = (method, params = {}) =>
      new Promise((resolve) => {
        const id = ++seq;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
    const requests = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg.result);
        pending.delete(msg.id);
        return;
      }
      if (msg.method === 'Network.requestWillBeSent') {
        const r = msg.params.request;
        requests.set(msg.params.requestId, { url: r.url, method: r.method, postData: r.postData });
      }
      if (msg.method === 'Network.responseReceived') {
        const r = msg.params.response;
        if (filter.test(r.url)) {
          const req = requests.get(msg.params.requestId) || {};
          console.log(`[${r.status}] ${req.method || ''} ${r.url} ${req.postData ? 'POST=' + String(req.postData).slice(0, 400) : ''}`);
        }
      }
    };
    await send('Network.enable');
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url });
    await sleep(waitMs);
    const evalRes = await send('Runtime.evaluate', {
      expression: `JSON.stringify({ href: location.href, title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 3000) })`,
      returnByValue: true,
    });
    console.log('=== DOM ===');
    try {
      const info = JSON.parse(evalRes.result.value);
      console.log(info.href, '|', info.title);
      console.log(info.text);
    } catch (_) {
      console.log(JSON.stringify(evalRes).slice(0, 500));
    }
    ws.close();
  } catch (err) {
    console.error('ERR', err.message);
  } finally {
    try { child.kill(); } catch (_) {}
    await sleep(500);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (_) {}
    process.exit(0);
  }
})();
