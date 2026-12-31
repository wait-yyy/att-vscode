/* ATT 口胡通道前端：口述思路 → 生成代码 → 独立审查 + 历史记录。无框架、无构建。 */
(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const post = (message) => vscode.postMessage({ ...message, key: C?.key });
  const esc = (value) => window.ATTUtil.escapeHtml(value);
  const $ = (id) => document.getElementById(id);

  const ICON_PATHS = {
    sparkles: '<path d="M12 3.5l1.8 4.7 4.7 1.8-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8z"/><path d="M19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    mic: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/><path d="M8.5 21h7"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M7 3v6h7V3"/><path d="M7 21v-7h10v7"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M18.5 7 17.6 19a2 2 0 0 1-2 1.8H8.4a2 2 0 0 1-2-1.8L5.5 7"/><path d="M10 11v5M14 11v5"/>',
    book: '<path d="M2 4.5h6a4 4 0 0 1 4 4V21a3 3 0 0 0-3-3H2z"/><path d="M22 4.5h-6a4 4 0 0 0-4 4V21a3 3 0 0 1 3-3h7z"/>',
    alert: '<path d="M10.3 3.9 2.1 18a2 2 0 0 0 1.7 3h16.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 1.8"/>',
    play: '<path d="M7.5 5.3v13.4a.6.6 0 0 0 .93.5l10.2-6.7a.6.6 0 0 0 0-1L8.43 4.8a.6.6 0 0 0-.93.5z" fill="currentColor" stroke="none"/>',
    history: '<path d="M3 12a9 9 0 1 0 2.6-6.4"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/>',
  };

  function icon(name, size) {
    const s = size || 15;
    return `<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
  }

  let C = null; // 上下文：当前题目、语言列表、AI 是否配置
  let history = [];
  let current = null;
  let busy = false;
  let progressText = '';
  let lastError = '';
  let narration = '';
  let langChoice = 'auto';
  let langTouched = false;

  function timeText(ts) {
    const d = new Date(ts || Date.now());
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function renderProblem() {
    if (!C || !C.problem) {
      return `<div class="kp-problem kp-problem-empty">
        <span class="chip warn">未打开题目</span>
        <span class="kp-problem-hint">口胡生成会结合当前题面与语言；也可以先打开一道题。</span>
        <button class="btn tonal small" data-cmd="att.openProblem">${icon('book', 13)}打开题目</button>
      </div>`;
    }
    const p = C.problem;
    return `<div class="kp-problem">
      <div class="kp-problem-title" title="${esc(p.title)}">${icon('book', 14)}<span>${esc(p.title)}</span></div>
      <div class="kp-problem-meta">
        <span class="meta-chip">${esc(p.languageLabel || p.language || '')}</span>
        ${p.ojLabel ? `<span class="meta-chip">${esc(p.ojLabel)}</span>` : ''}
        <button class="meta-link" data-cmd="att.openPanel" title="在题目面板查看题面">打开题目面板</button>
      </div>
    </div>`;
  }

  function renderOutput() {
    if (busy) {
      return `<div class="kp-card kp-busy"><span class="spinner"></span><span>${esc(progressText || '口胡生成中…')}</span></div>`;
    }
    if (lastError) {
      return `<div class="kp-card error-card"><div class="card-title">${icon('alert', 14)}口胡生成失败</div><div class="error-box">${esc(lastError)}</div></div>`;
    }
    if (!current) {
      return `<div class="kp-card placeholder kp-placeholder">
        <div class="placeholder-title">生成结果会显示在这里</div>
        <div class="placeholder-sub">在左侧用自己的话完整描述做法（数据结构、状态、转移、边界），口胡通道会生成当前语言的代码，并逐条审查代码有没有替你擅自做决定。</div>
      </div>`;
    }
    const entry = current;
    const markdown = String(entry.markdown || '');
    const html = window.ATTRichText && typeof window.ATTRichText.render === 'function' ? window.ATTRichText.render(markdown) : `<pre class="code-block">${esc(markdown)}</pre>`;
    const auditChip = entry.auditPassed ? `<span class="chip ok">${icon('check', 11)}审查通过</span>` : `<span class="chip warn">${icon('alert', 11)}审查未通过</span>`;
    return `<div class="kp-card kp-result">
      <div class="kp-result-head">
        <div class="kp-result-titles">
          <div class="kp-result-title">${esc(entry.title || '口胡生成结果')}</div>
          <div class="kp-result-meta">
            <span class="meta-chip">${esc(entry.languageLabel || entry.language || '')}</span>
            ${auditChip}
            <span class="meta-item">${icon('clock', 12)}${esc(timeText(entry.ts))}</span>
          </div>
        </div>
      </div>
      <div class="markdown-body kp-summary">${html}</div>
      ${
        entry.code
          ? `<div class="kp-code-wrap">
              <div class="kp-code-head"><span class="kp-code-title">生成的代码</span></div>
              <pre class="code-block kp-code"><code>${esc(entry.code)}</code></pre>
              <div class="kp-code-actions">
                <button class="btn primary small" data-apply="new">${icon('file', 13)}在新文件打开</button>
                <button class="btn small tonal" data-apply="source" title="覆盖当前题目工作目录里的源文件（会先确认）">${icon('save', 13)}写入当前源文件</button>
                <button class="btn small" data-copy="1">${icon('copy', 13)}复制代码</button>
              </div>
            </div>`
          : ''
      }
      ${
        entry.narration
          ? `<details class="kp-narr"><summary>当时的描述</summary><pre class="code-block">${esc(entry.narration)}</pre></details>`
          : ''
      }
    </div>`;
  }

  function renderHistory() {
    if (!history.length) {
      return `<div class="kp-side-empty">还没有历史记录。<br>每次生成成功后会自动保存在这里（最多 20 条）。</div>`;
    }
    return history
      .map((item) => {
        const active = current && current.id === item.id ? 'active' : '';
        return `<div class="kp-hist ${active}" data-history="${esc(item.id)}" role="button" tabindex="0" title="点击查看这条结果">
          <div class="kp-hist-main">
            <span class="kp-hist-title">${esc(item.title || '口胡记录')}</span>
            <span class="kp-hist-meta">${esc(item.languageLabel || item.language || '')} · ${esc(timeText(item.ts))} ${item.auditPassed ? '<span class="ok-text">通过</span>' : '<span class="warn-text">未通过</span>'}</span>
          </div>
          <button class="icon-btn tiny" data-history-delete="${esc(item.id)}" title="删除这条记录" aria-label="删除这条记录">${icon('trash', 12)}</button>
        </div>`;
      })
      .join('');
  }

  function render() {
    const app = $('app');
    const languages = (C && Array.isArray(C.languages) ? C.languages : [{ id: 'auto', label: '跟随当前题目' }])
      .map((item) => `<option value="${esc(item.id)}" ${item.id === langChoice ? 'selected' : ''}>${esc(item.label)}</option>`)
      .join('');
    const aiBanner =
      C && C.aiConfigured === false
        ? `<div class="callout ai-callout kp-callout"><div class="ai-callout-body">${icon('sparkles', 15)}<span>尚未配置 AI API Key，口胡生成需要先配置模型接口。</span></div><button class="btn small primary" data-cmd="att.ai.setApiKey">设置 API Key</button></div>`
        : '';
    app.innerHTML = `<div class="kp">
      <header class="kp-head">
        <div class="kp-brand">
          <span class="kp-logo">${icon('mic', 20)}</span>
          <div class="kp-brand-text">
            <h1>口胡通道</h1>
            <p>口述思路 → 按口述生成代码 → 独立审查有没有擅自补全</p>
          </div>
        </div>
        ${renderProblem()}
      </header>
      <div class="kp-wrap">
        ${aiBanner}
        <div class="kp-grid">
          <main class="kp-main">
            <section class="kp-card kp-compose">
              <div class="kp-card-head">
                <span class="kp-card-title">${icon('pen', 15)}<span>你的口述</span></span>
                <label class="kp-lang"><span>生成语言</span><select id="kp-lang">${languages}</select></label>
              </div>
              <textarea id="kp-narration" class="kp-textarea" spellcheck="false" placeholder="用一段话写下你的完整思路。&#10;例：读入 n 和长度为 n 的数组，排序后从 1 到 n 枚举，维护前缀最大值……">${esc(narration)}</textarea>
              <div class="kp-actions">
                <span class="hint">Ctrl+Enter 生成 · 越具体越贴近你的思路</span>
                <span class="toolbar-spacer"></span>
                <button class="btn ghost small" id="kp-clear">清空</button>
                <button class="btn primary" id="kp-generate" ${busy ? 'disabled' : ''}>${icon('sparkles', 14)}<span>${busy ? '生成中…' : '生成代码'}</span></button>
              </div>
            </section>
            <section id="kp-output">${renderOutput()}</section>
          </main>
          <aside class="kp-side">
            <div class="kp-side-head"><span class="kp-side-title">${icon('history', 14)}<span>历史记录</span></span>${history.length ? `<button class="btn ghost tiny" id="kp-clear-history">清空</button>` : ''}</div>
            <div class="kp-hist-list">${renderHistory()}</div>
          </aside>
        </div>
      </div>
    </div>`;
    const textarea = $('kp-narration');
    if (textarea) autoGrow(textarea);
  }

  function autoGrow(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(Math.max(el.scrollHeight + 2, 120), 380) + 'px';
  }

  function addToast(level, message) {
    const container = $('toasts');
    const el = document.createElement('div');
    el.className = `toast ${level || 'ok'}`;
    el.textContent = String(message || '');
    container.appendChild(el);
    window.setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 2800);
  }

  function submitGenerate() {
    if (busy) return;
    const textarea = $('kp-narration');
    narration = textarea ? textarea.value : narration;
    if (!String(narration).trim()) {
      addToast('warn', '请先写下你的口述思路');
      if (textarea) textarea.focus();
      return;
    }
    lastError = '';
    post({ type: 'generate', narration, language: langChoice });
  }

  document.addEventListener('click', (event) => {
    const cmd = event.target.closest('[data-cmd]');
    if (cmd) {
      post({ type: 'command', name: cmd.dataset.cmd });
      return;
    }
    const delBtn = event.target.closest('[data-history-delete]');
    if (delBtn) {
      event.stopPropagation();
      const id = delBtn.dataset.historyDelete;
      post({ type: 'historyDelete', id });
      if (current && current.id === id) {
        current = null;
        render();
      }
      return;
    }
    const hist = event.target.closest('[data-history]');
    if (hist) {
      const item = history.find((entry) => entry.id === hist.dataset.history);
      if (item) {
        current = item;
        lastError = '';
        busy = false;
        narration = item.narration || narration;
        render();
      }
      return;
    }
    const applyBtn = event.target.closest('[data-apply]');
    if (applyBtn && current) {
      if (applyBtn.dataset.apply === 'source') post({ type: 'applyToSource', code: current.code || '', language: current.language || '' });
      else post({ type: 'applyCode', code: current.code || '', language: current.language || '' });
      return;
    }
    const copyBtn = event.target.closest('[data-copy]');
    if (copyBtn && current) {
      post({ type: 'copy', text: current.code || '' });
      return;
    }
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.id === 'kp-generate') submitGenerate();
    else if (btn.id === 'kp-clear') {
      narration = '';
      lastError = '';
      render();
      const textarea = $('kp-narration');
      if (textarea) textarea.focus();
    } else if (btn.id === 'kp-clear-history') {
      post({ type: 'historyClear' });
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target && event.target.id === 'kp-narration') {
      narration = event.target.value;
      autoGrow(event.target);
    }
  });

  document.addEventListener('change', (event) => {
    if (event.target && event.target.id === 'kp-lang') {
      langChoice = event.target.value;
      langTouched = true;
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.target && event.target.id === 'kp-narration' && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      submitGenerate();
    }
  });

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'init': {
        const state = message.state || {};
        C = state.context || C;
        history = Array.isArray(state.history) ? state.history : [];
        if (C && !langTouched) langChoice = C.defaultLanguage || 'auto';
        render();
        break;
      }
      case 'context': {
        C = message.context || C;
        if (C && !langTouched) langChoice = C.defaultLanguage || 'auto';
        render();
        break;
      }
      case 'cancelled':
        busy = false;
        progressText = '';
        render();
        break;
      case 'progress':
        busy = true;
        lastError = '';
        progressText = message.message || '口胡生成中…';
        render();
        break;
      case 'result':
        busy = false;
        progressText = '';
        lastError = '';
        current = message.entry || null;
        render();
        break;
      case 'error':
        busy = false;
        progressText = '';
        lastError = message.message || '未知错误';
        render();
        break;
      case 'history':
        history = Array.isArray(message.history) ? message.history : [];
        if (current && !history.some((item) => item.id === current.id)) current = null;
        render();
        break;
      case 'toast':
        addToast(message.level, message.message);
        break;
      case 'theme': {
        let style = document.getElementById('att-theme-override');
        if (!style) {
          style = document.createElement('style');
          style.id = 'att-theme-override';
          document.head.appendChild(style);
        }
        style.textContent = `:root{${message.css || ''}}`;
        break;
      }
      default:
        break;
    }
  });

  render();
  post({ type: 'ready' });
})();
