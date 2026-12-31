'use strict';

// 独立「口胡通道」面板：口述思路 → 按口述生成代码 → 独立审查，带历史记录。
// 与主题目面板（题面/结果/AI）分离，可通过命令或主面板 AI 标签的入口打开。

const vscode = require('vscode');
const path = require('node:path');
const config = require('./config');
const judge = require('./core/judge');
const ojCore = require('./core/oj');
const { readJson, writeJson, withLibraryLock, checkedLibraryPath } = require('./core/store');
const { buildThemeCss } = require('./ui-theme');

const HISTORY_KEY = 'att.kouhu.history';
const MAX_HISTORY = 20;

const LANGUAGES = [
  { id: 'auto', label: '跟随当前题目' },
  { id: 'cpp', label: 'C++' },
  { id: 'c', label: 'C' },
  { id: 'python', label: 'Python' },
  { id: 'java', label: 'Java' },
];

function makeNonce() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';
  for (let i = 0; i < 32; i++) text += chars.charAt(Math.floor(Math.random() * chars.length));
  return text;
}

class KouhuPanel {
  /** @param {import('./context').Context} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.panel = null;
    this.busy = false;
  }

  get exists() {
    return !!this.panel;
  }

  get historyFile() {
    const root = this.ctx.storageRoot;
    return checkedLibraryPath(root, path.join(root, 'kouhu-history.json'));
  }

  get history() {
    const file = this.historyFile;
    const saved = readJson(file, undefined);
    if (saved !== undefined) {
      if (!Array.isArray(saved) || saved.some((item) => !item || typeof item !== 'object')) {
        throw new Error('口胡历史格式异常，已保留原文件，请备份后修复 ' + file);
      }
      return saved;
    }
    const previous = this.ctx.ext.globalState.get(HISTORY_KEY, []);
    if (!Array.isArray(previous) || !previous.length) return [];
    return withLibraryLock(this.ctx.storageRoot, () => {
      if (readJson(file, undefined) !== undefined) return this.history;
      const initial = previous.slice(0, MAX_HISTORY);
      writeJson(file, initial);
      return initial;
    });
  }

  async updateHistory(change) {
    const list = withLibraryLock(this.ctx.storageRoot, () => {
      const next = change(this.history).slice(0, MAX_HISTORY);
      writeJson(this.historyFile, next);
      return next;
    });
    await this.ctx.ext.globalState.update(HISTORY_KEY, undefined);
    this.post({ type: 'history', history: list });
  }

  context() {
    const t = this.ctx.currentTarget;
    let ojLabel = '';
    if (t && t.problem.source_url) {
      const ref = ojCore.parseProblemUrl(String(t.problem.source_url));
      if (ref) ojLabel = ojCore.ojLabel(ref.oj);
    }
    return {
      problem: t
        ? {
            title: t.problem.title,
            ojLabel,
            language: t.language,
            languageLabel: judge.languageLabel(t.language),
          }
        : null,
      languages: LANGUAGES,
      defaultLanguage: config.kouhuSettings().language,
      aiConfigured: !!this.ctx.aiConfigured,
    };
  }

  buildState() {
    return { context: this.context(), history: this.history };
  }

  ensure(preserveFocus = true, viewColumn = vscode.ViewColumn.Beside) {
    if (this.panel) {
      this.panel.reveal(undefined, preserveFocus);
      this.sendInit();
      return;
    }
    const mediaRoot = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('att.kouhu', 'ATT 口胡通道', { viewColumn, preserveFocus }, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [mediaRoot] });
    panel.iconPath = vscode.Uri.joinPath(mediaRoot, 'icon.svg');
    panel.webview.html = this.buildHtml(panel.webview, mediaRoot);
    panel.webview.onDidReceiveMessage((message) => {
      this.handleMessage(message).catch((error) => {
        this.ctx.log('口胡通道消息处理失败：' + error.message);
        this.toast('error', error.message);
      });
    });
    panel.onDidDispose(() => {
      if (this.panel === panel) this.panel = null;
    });
    this.panel = panel;
  }

  post(message) {
    if (!this.panel) return;
    this.panel.webview.postMessage(message).then(undefined, () => {});
  }

  toast(level, message) {
    this.post({ type: 'toast', level, message });
  }

  sendInit() {
    if (this.panel) this.post({ type: 'init', state: this.buildState() });
  }

  syncContext() {
    if (this.panel) this.post({ type: 'context', context: this.context() });
  }

  refreshTheme() {
    this.post({ type: 'theme', css: buildThemeCss(config.uiSettings()) });
  }

  async addHistory(entry) {
    await this.updateHistory((list) => [entry, ...list.filter((item) => item.id !== entry.id)]);
  }

  async handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'ready':
        this.sendInit();
        break;
      case 'generate':
        await this.generate(String(message.narration || ''), String(message.language || 'auto'));
        break;
      case 'applyCode':
        await this.ctx.openUntitled(String(message.code || ''), String(message.language || 'cpp'));
        this.toast('ok', '已在新文件中打开生成的代码');
        break;
      case 'applyToSource': {
        const ok = await this.ctx.overwriteCurrentSource(String(message.code || ''), String(message.language || ''));
        if (ok) this.toast('ok', '已写入当前题目的源文件');
        break;
      }
      case 'copy':
        await vscode.env.clipboard.writeText(String(message.text || ''));
        this.toast('ok', '已复制到剪贴板');
        break;
      case 'historyDelete': {
        await this.updateHistory((list) => list.filter((item) => item.id !== message.id));
        break;
      }
      case 'historyClear': {
        await this.updateHistory(() => []);
        this.toast('ok', '已清空口胡历史');
        break;
      }
      case 'openPanel':
        await vscode.commands.executeCommand('att.openPanel');
        break;
      case 'command':
        if (['att.openProblem', 'att.settings.open', 'att.ai.setApiKey', 'att.openPanel', 'att.accounts'].includes(message.name)) {
          await vscode.commands.executeCommand(message.name);
        }
        break;
      default:
        break;
    }
  }

  async generate(narration, languageChoice) {
    if (this.busy) {
      this.toast('warn', '上一次口胡生成还没结束，请稍候…');
      return;
    }
    const text = String(narration || '').trim();
    if (!text) {
      this.post({ type: 'error', message: '请先在左侧写下你的口述思路。' });
      return;
    }
    const t = this.ctx.currentTarget;
    if (!t) {
      this.post({ type: 'error', message: '请先打开一道题的源文件（口胡生成会结合当前题面与语言）。' });
      return;
    }
    this.busy = true;
    this.post({ type: 'progress', message: '正在准备口胡生成…' });
    try {
      const generated = await this.ctx.generateKouhu({
        narration: text,
        languageChoice,
        onProgress: (progress) => this.post({ type: 'progress', message: (progress && progress.message) || '口胡生成中…' }),
      });
      if (!generated) {
        this.post({ type: 'error', message: '尚未配置 AI API Key，无法口胡生成。' });
        return;
      }
      const entry = {
        id: `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        ts: Date.now(),
        title: t.problem.title,
        language: generated.language,
        languageLabel: generated.languageLabel,
        narration: text,
        markdown: generated.markdown,
        code: generated.result.code || '',
        auditPassed: !!(generated.result.audit && generated.result.audit.passed),
      };
      await this.addHistory(entry);
      this.post({ type: 'result', entry });
      this.ctx.log(`口胡生成完成：${t.problem.title}（${generated.languageLabel}，审查${entry.auditPassed ? '通过' : '未通过'}）`);
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      this.post({ type: 'error', message });
      this.ctx.log('口胡生成失败：' + message);
    } finally {
      this.busy = false;
    }
  }

  buildHtml(webview, mediaRoot) {
    const uri = (name) => webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, name)).toString();
    const nonce = makeNonce();
    const csp = ["default-src 'none'", `img-src ${webview.cspSource} https: data:`, `style-src ${webview.cspSource} 'unsafe-inline'`, `font-src ${webview.cspSource}`, `script-src 'nonce-${nonce}'`].join('; ');
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${uri('vendor/katex/katex.min.css')}">
<link rel="stylesheet" href="${uri('webview.css')}">
<link rel="stylesheet" href="${uri('kouhu.css')}">
<style>:root{${buildThemeCss(config.uiSettings())}}</style>
<title>ATT 口胡通道</title>
</head>
<body class="kp-body">
<div id="app"></div>
<div id="toasts" class="toasts"></div>
<script nonce="${nonce}">
  window.ATTUtil = {
    escapeHtml: function (value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }
  };
</script>
<script nonce="${nonce}" src="${uri('vendor/markdown-it/markdown-it.min.js')}"></script>
<script nonce="${nonce}" src="${uri('vendor/katex/katex.min.js')}"></script>
<script nonce="${nonce}" src="${uri('rich-text.js')}"></script>
<script nonce="${nonce}" src="${uri('kouhu.js')}"></script>
</body>
</html>`;
  }
}

module.exports = { KouhuPanel, LANGUAGES };
