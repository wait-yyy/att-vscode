'use strict';

// Competitive Companion 接收器 + CPH Submit（cph-submit 浏览器扩展）协议实现。
//   POST /                 Competitive Companion 发送题目 JSON
//   GET  /getSubmit        cph-submit 每 3 秒轮询（请求头 cph-submit: true），取走待提交的代码
// CPH 默认端口即为 27121，本扩展保持兼容。

const http = require('node:http');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS, GET',
};
const MAX_BODY_BYTES = 12 * 1024 * 1024;

class CompanionServer {
  /**
   * @param {{ getPort: () => number, onProblem: (data: any) => any, onLog?: (message: string) => void }} options
   */
  constructor({ getPort, onProblem, onLog }) {
    this.getPort = getPort;
    this.onProblem = onProblem;
    this.onLog = onLog || (() => {});
    this.server = null;
    this.port = 0;
    this.lastError = '';
    this.pendingSubmit = null;
  }

  get running() {
    return !!this.server;
  }

  start() {
    if (this.server) return;
    const port = this.getPort();
    const server = http.createServer((req, res) => this.handle(req, res));
    server.on('error', (error) => {
      this.server = null;
      this.port = 0;
      this.lastError = error && error.message ? error.message : String(error);
      this.onLog(`Companion 接收器启动失败（端口 ${port}）：${this.lastError}`);
    });
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      this.port = address && typeof address === 'object' ? address.port : port;
      this.lastError = '';
      this.onLog(`Companion 接收器已启动：http://127.0.0.1:${port}/`);
    });
    this.server = server;
  }

  stop() {
    const server = this.server;
    this.server = null;
    this.port = 0;
    if (server) {
      try {
        server.close();
      } catch {
        /* ignore */
      }
    }
  }

  /** 暂存一次 CPH 提交，等待 cph-submit 浏览器扩展取走。 */
  setPendingSubmit(payload) {
    this.pendingSubmit = payload;
    this.onLog(`[cph-submit] 已准备提交：${payload.problemName}（languageId=${payload.languageId}）`);
  }

  handle(req, res) {
    const url = String(req.url || '/');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      res.end();
      return;
    }

    // cph-submit 轮询端点
    if (req.method === 'GET' && /^\/getSubmit(?:\?|$)/.test(url)) {
      const wantsCph = String(req.headers['cph-submit'] || '').toLowerCase() === 'true';
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      if (wantsCph && this.pendingSubmit) {
        const payload = this.pendingSubmit;
        this.pendingSubmit = null;
        this.onLog(`[cph-submit] 已交付提交：${payload.problemName}`);
        res.end(JSON.stringify(payload));
      } else {
        res.end(JSON.stringify({ empty: true }));
      }
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(404, { ...CORS, 'Content-Type': 'text/plain' });
      res.end('ATT Companion receiver');
      return;
    }

    let body = '';
    let aborted = false;
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        aborted = true;
        req.destroy();
      }
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const data = JSON.parse(body || '{}');
        const result = this.onProblem(data);
        res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'OK', ...(result || {}) }));
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        this.onLog(`[Companion] 处理失败：${message}`);
        try {
          res.writeHead(500, { ...CORS, 'Content-Type': 'text/plain' });
          res.end('ERROR: ' + message);
        } catch {
          /* ignore */
        }
      }
    });
  }
}

module.exports = { CompanionServer };
