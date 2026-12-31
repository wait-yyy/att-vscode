'use strict';

// Competitive Companion POST 接收器与 cph-submit 的一次性轮询端点。
const http = require('node:http');
const { MAX_TESTS } = require('./core/store');

const DEFAULT_PORT = 27121;
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const SUBMIT_TTL_MS = 60_000;

// 拒绝可能被转换成空样例、覆盖已有测试的无效载荷。兼容本地工具省略空输入或空输出。
function validateProblem(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      ![data.name, data.url].some((v) => typeof v === 'string' && v.trim()) ||
      [data.name, data.url, data.group].some((v) => v != null && typeof v !== 'string')) {
    return '题目需要非空的 name 或 url，name、url、group 必须是字符串';
  }
  if (data.url?.trim()) {
    try {
      const url = new URL(data.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return '原题链接仅支持 HTTP(S)';
    } catch {
      return '原题链接无效';
    }
  }
  if (data.tests === undefined) return '';
  if (!Array.isArray(data.tests)) return 'tests 必须是数组';
  if (data.tests.length > MAX_TESTS) return `最多支持 ${MAX_TESTS} 组测试`;
  for (const item of data.tests) {
    if (!item || (item.input == null && item.output == null) ||
        [item.input, item.output].some((v) => v != null && typeof v === 'object')) {
      return '每个测试需要 input 或 output，内容不能是对象或数组';
    }
  }
  return '';
}

class CompanionServer {
  constructor({ getPort, onProblem, onLog = () => {}, onChange = () => {} }) {
    this.getPort = getPort;
    this.onProblem = onProblem;
    this.onLog = onLog;
    this.onChange = onChange;
    this.server = null;
    this.port = 0;
    this.lastError = '';
    this.pendingSubmit = null;
    this._starting = null;
  }

  get running() {
    return !!this.server?.listening && this.port > 0;
  }

  get starting() {
    return !!this._starting;
  }

  // 直到 listening 才报告成功。配置变化可能在 DNS / 绑定完成之前取消本次启动。
  start() {
    if (this._starting) return this._starting.promise;
    if (this.running) return Promise.resolve(true);
    const port = this.getPort();
    // 仅测试时显式传入 0 让系统分配端口。无效配置的 null 传给 listen 也会随机选端口。
    if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535))) {
      this.lastError = '端口设置无效，请输入 1024 至 65535 的整数';
      this.onLog('[Companion] ' + this.lastError);
      this.onChange();
      return Promise.resolve(false);
    }
    const server = http.createServer((req, res) => {
      if (server !== this.server) return res.destroy();
      this.handle(req, res);
    });
    this.server = server;
    this.lastError = '';
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    this._starting = { promise, resolve };

    const fail = (error) => {
      if (this.server !== server) return;
      const message = error.code === 'EADDRINUSE'
        ? `端口 ${port} 已被占用（可能是另一个 VS Code 窗口、CPH 或其他程序）。请只保留一个接收器，或设置 att.companion.port 并在浏览器添加相同端口。`
        : `端口 ${port} 启动失败：${error.message || error}`;
      this.stop();
      this.lastError = message;
      this.onLog('[Companion] ' + message);
      this.onChange();
    };
    server.on('error', fail);
    // 同一轮配置更新可能连续启动、停用、再启动。等上一轮绑定回调结束，已取消的请求不再抢占端口。
    setImmediate(() => {
      if (this.server !== server) return;
      try {
        server.listen(port, '127.0.0.1', () => {
          if (this.server !== server) {
            server.close();
            return;
          }
          this.port = server.address().port;
          this._starting = null;
          this.onLog(`Companion 接收器已启动：http://127.0.0.1:${this.port}/`);
          resolve(true);
          this.onChange();
        });
      } catch (error) {
        fail(error);
      }
    });
    return promise;
  }

  stop() {
    const server = this.server;
    this.server = null;
    this.port = 0;
    this.lastError = '';
    this._starting?.resolve(false);
    this._starting = null;
    this.clearPendingSubmit();
    if (server) {
      // 尚未绑定时保留 listening 回调，确保晚到的监听也会被关闭。
      if (server.listening) server.close();
      server.closeAllConnections?.();
    }
  }

  clearPendingSubmit() {
    clearTimeout(this._expiry);
    this._expiresAt = 0;
    this.pendingSubmit = null;
  }

  expirePendingSubmit() {
    if (!this.pendingSubmit) return;
    this.clearPendingSubmit();
    this.onLog('[cph-submit] 等待浏览器取件超时，已清除待提交代码。');
  }

  setPendingSubmit(payload) {
    if (this.pendingSubmit && Date.now() >= this._expiresAt) this.expirePendingSubmit();
    if (!this.running || this.pendingSubmit) return false;
    this.pendingSubmit = payload;
    this._expiresAt = Date.now() + SUBMIT_TTL_MS;
    this._expiry = setTimeout(() => this.expirePendingSubmit(), SUBMIT_TTL_MS);
    this._expiry.unref();
    this.onLog(`[cph-submit] 已准备提交：${payload.problemName}（languageId=${payload.languageId}）`);
    return true;
  }

  handle(req, res) {
    const server = this.server;
    const headers = { 'Cache-Control': 'no-store' };
    const send = (status, value) => {
      if (res.destroyed || res.writableEnded) return;
      const json = typeof value === 'object';
      res.writeHead(status, { ...headers, 'Content-Type': (json ? 'application/json' : 'text/plain') + '; charset=utf-8' });
      res.end(json ? JSON.stringify(value) : value);
    };
    // 接受浏览器扩展和无 Origin 的本地工具，不向普通网页开放收题或取件。
    const origin = req.headers.origin;
    if (origin) {
      if (!/^(?:chrome|moz|safari-web)-extension:\/\/[\w-]+$/i.test(origin)) return send(403, 'Forbidden origin');
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Headers'] = 'Content-Type, cph-submit';
      headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS, GET';
    }
    if (req.method === 'OPTIONS') return send(204, '');
    if (req.method === 'GET' && /^\/getSubmit(?:\?|$)/.test(req.url)) {
      // 休眠恢复后，浏览器轮询可能比定时器先执行。
      if (this.pendingSubmit && Date.now() >= this._expiresAt) this.expirePendingSubmit();
      if (String(req.headers['cph-submit']).toLowerCase() === 'true' && this.pendingSubmit) {
        const payload = this.pendingSubmit;
        this.clearPendingSubmit();
        this.onLog(`[cph-submit] 已交付提交：${payload.problemName}`);
        return send(200, payload);
      }
      return send(200, { empty: true });
    }
    if (req.method !== 'POST') return send(404, 'ATT Companion receiver');

    let size = 0;
    const chunks = [];
    req.on('error', (error) => this.onLog(`[Companion] 接收中断：${error.message}`));
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
      else if (!res.writableEnded) send(413, '题目数据超过 12 MiB');
    });
    req.on('end', () => {
      if (res.writableEnded || server !== this.server) return;
      let data;
      try {
        data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return send(400, '题目不是有效 JSON');
      }
      const error = validateProblem(data);
      if (error) {
        this.onLog('[Companion] 题目格式错误：' + error);
        return send(400, error);
      }
      try {
        const result = this.onProblem(data);
        send(200, { status: 'OK', ...result });
      } catch (error) {
        this.onLog(`[Companion] 处理失败：${error.message || error}`);
        send(500, '题目保存失败，请查看 ATT 输出日志');
      }
    });
  }
}

module.exports = { CompanionServer, DEFAULT_PORT, MAX_BODY_BYTES, SUBMIT_TTL_MS };
