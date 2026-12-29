/* ATT 侧边栏「测试」视图前端：编辑 / 增删 / 运行当前题目的测试用例。 */
(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const post = (message) => vscode.postMessage(message);
  const esc = (value) => window.ATTUtil.escapeHtml(value);
  const $ = (id) => document.getElementById(id);

  const ICON_PATHS = {
    play: '<path d="M7.5 5.3v13.4a.6.6 0 0 0 .93.5l10.2-6.7a.6.6 0 0 0 0-1L8.43 4.8a.6.6 0 0 0-.93.5z" fill="currentColor" stroke="none"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M18.5 7 17.6 19a2 2 0 0 1-2 1.8H8.4a2 2 0 0 1-2-1.8L5.5 7"/><path d="M10 11v5M14 11v5"/>',
    flask: '<path d="M9 3h6"/><path d="M10 3v6.2L4.6 18.7A2 2 0 0 0 6.3 21h11.4a2 2 0 0 0 1.7-2.3L14 9.2V3"/><path d="M7.5 15h9"/>',
    book: '<path d="M2 4.5h6a4 4 0 0 1 4 4V21a3 3 0 0 0-3-3H2z"/><path d="M22 4.5h-6a4 4 0 0 0-4 4V21a3 3 0 0 1 3-3h7z"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
    upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 20h16"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1 1"/><path d="M14 11a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1l1-1"/>',
  };

  function icon(name, size) {
    const s = size || 15;
    return `<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
  }

  let S = null;
  let tests = [];
  let dirty = false;
  let saveTimer = 0;

  function cloneTests(list) {
    return (Array.isArray(list) ? list : []).map((item) => ({
      input: String((item && item.input) != null ? item.input : ''),
      output: String((item && item.output) != null ? item.output : ''),
    }));
  }

  function autoGrow(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(Math.max(el.scrollHeight + 2, 48), 260) + 'px';
  }

  function flushSave() {
    window.clearTimeout(saveTimer);
    saveTimer = 0;
    if (!dirty) return;
    dirty = false;
    post({ type: 'save', tests: cloneTests(tests) });
    updateHint();
  }

  function scheduleSave() {
    dirty = true;
    updateHint();
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(flushSave, 450);
  }

  function updateHint() {
    const hint = $('tv-hint');
    if (!hint) return;
    hint.textContent = dirty ? '有未保存的修改（即将自动保存）' : '编辑自动保存到 tests.json';
    hint.className = `tv-hint ${dirty ? 'dirty' : ''}`;
  }

  function caseFor(index) {
    if (!S || !S.result || !Array.isArray(S.result.cases)) return null;
    return S.result.cases.find((item) => item.index === index) || null;
  }

  function caseStatus(item) {
    if (!item) return '';
    if (item.pass) return `<span class="chip ok">PASS</span><span class="case-time">${esc(item.timeMs)} ms</span>`;
    if (item.timeOut) return `<span class="chip warn">TLE</span><span class="case-time">${esc(item.timeMs)} ms</span>`;
    if (item.exitCode !== 0) return `<span class="chip warn">RE</span><span class="case-time">${esc(item.timeMs)} ms</span>`;
    return `<span class="chip bad">WA</span><span class="case-time">${esc(item.timeMs)} ms</span>`;
  }

  function renderSummary() {
    if (!S || S.empty) return '';
    const r = S.result;
    if (!r) return '';
    const labels = { AC: '全部通过', WA: '答案错误', TLE: '超出时限', RE: '运行错误', CE: '编译错误', SKIPPED: '未运行' };
    const cls = r.verdict === 'AC' ? 'ok' : r.verdict === 'WA' || r.verdict === 'CE' ? 'bad' : r.verdict === 'SKIPPED' ? 'muted' : 'warn';
    const detail = r.kind === 'compile' ? '仅编译' : r.singleIndex != null ? `单测 #${r.singleIndex + 1}` : `${r.passed}/${r.total}`;
    return `<span class="tv-summary"><span class="chip ${cls}">${esc(r.verdict || '—')}</span><span class="tv-summary-text">${esc(labels[r.verdict] || r.verdict || '')} · ${esc(detail)}</span></span>`;
  }

  function render() {
    const app = $('app');
    if (!S) {
      app.innerHTML = '<div class="tv tv-loading"><span class="spinner"></span><span>正在加载测试…</span></div>';
      return;
    }
    if (S.empty) {
      app.innerHTML = `<div class="tv">
        <div class="placeholder tv-empty">
          <div class="placeholder-title">还没有打开题目</div>
          <div class="placeholder-sub">从「题库」打开一道题后，可在这里编辑并运行它的测试用例；也可以用爬题或 Companion 拉取题目与样例。</div>
          <div class="tv-empty-actions">
            <button class="btn tonal small" data-cmd="att.openProblem">${icon('book', 13)}打开题目</button>
            <button class="btn small" data-cmd="att.crawl">${icon('plus', 13)}爬取题目</button>
          </div>
        </div>
      </div>`;
      return;
    }

    const cards = tests
      .map((test, index) => {
        const status = caseFor(index);
        const cls = status ? (status.pass ? 'pass' : 'fail') : '';
        return `<div class="test-card tv-card ${cls}" data-index="${index}">
          <div class="test-head">
            <span class="test-index">#${index + 1}</span>
            <span class="tv-card-status">${caseStatus(status)}</span>
            <span class="test-actions">
              <button class="btn ghost tiny" data-action="run" data-index="${index}" title="只运行这一组">${icon('play', 11)}运行</button>
              <button class="btn ghost tiny icon-only danger" data-action="delete" data-index="${index}" title="删除这组测试" aria-label="删除第 ${index + 1} 组测试">${icon('trash', 13)}</button>
            </span>
          </div>
          <label class="io"><span class="io-name">输入</span><textarea data-index="${index}" data-field="input" spellcheck="false" rows="2">${esc(test.input)}</textarea></label>
          <label class="io"><span class="io-name">期望输出</span><textarea data-index="${index}" data-field="output" spellcheck="false" rows="2">${esc(test.output)}</textarea></label>
        </div>`;
      })
      .join('');

    const submitLabel = S.submitBusy ? '提交中…' : S.autoSubmit ? '提交代码' : '浏览器提交';
    const submitIcon = S.submitBusy ? '<span class="spinner"></span>' : icon(S.autoSubmit ? 'upload' : 'link', 12);
    const submitTitle = S.autoSubmit
      ? `自动提交到 ${S.ojLabel || 'OJ'} 并等待判题结果（无 Cookie 会引导登录）`
      : `复制当前代码并打开 ${S.ojLabel || 'OJ'} 的提交页手动提交`;
    const submitBtn = S.canSubmit
      ? `<button class="btn tonal small tv-submit${S.autoSubmit ? ' auto' : ''}" id="tv-submit" ${S.busy ? 'disabled' : ''} title="${esc(submitTitle)}">${submitIcon}${submitLabel}</button>`
      : '';
    app.innerHTML = `<div class="tv">
      <div class="tv-head">
        <div class="tv-title" title="${esc(S.title)}">${icon('flask', 14)}<span>${esc(S.title)}</span></div>
        <div class="tv-meta">
          <span class="meta-chip">${esc(S.languageLabel || '')}</span>
          ${S.ojLabel ? `<span class="meta-chip">${esc(S.ojLabel)}</span>` : ''}
          ${renderSummary()}
        </div>
      </div>
      <div class="toolbar tv-toolbar">
        <button class="btn primary small" id="tv-run" ${tests.length && !S.busy ? '' : 'disabled'} title="编译并运行全部测试（Ctrl+Alt+R）">${icon('play', 12)}运行全部</button>
        ${submitBtn}
        <button class="btn tonal small" id="tv-add">${icon('plus', 13)}添加</button>
        <span class="toolbar-spacer"></span>
        <button class="btn ghost small icon-only" id="tv-open" title="在面板中查看题面">${icon('book', 14)}</button>
      </div>
      <div class="tv-hint" id="tv-hint"></div>
      ${
        tests.length
          ? `<div class="test-list tv-list">${cards}</div>`
          : `<div class="placeholder tv-empty">
              <div class="placeholder-title">还没有测试用例</div>
              <div class="placeholder-sub">点下方按钮手动添加，或用 Companion / 爬题补充样例；也可以在面板「AI 助手」里让 AI 造测试数据。</div>
              <button class="btn tonal small" id="tv-add-empty">${icon('plus', 13)}添加第一组测试</button>
            </div>`
      }
      <div class="tv-more">
        <button class="btn ghost small" id="tv-run-all-panel" title="在面板中运行并查看完整结果">${icon('refresh', 12)}查看完整结果与输出</button>
      </div>
    </div>`;

    app.querySelectorAll('textarea').forEach((textarea) => {
      autoGrow(textarea);
      textarea.addEventListener('input', () => autoGrow(textarea));
    });
    updateHint();
    if (S.busy) appendBusy();
  }

  function appendBusy() {
    const tv = document.querySelector('.tv');
    if (!tv || $('tv-busy')) return;
    const bar = document.createElement('div');
    bar.id = 'tv-busy';
    bar.className = 'tv-busy';
    bar.innerHTML = `<span class="spinner"></span><span>${esc(S.busy)}</span>`;
    tv.insertBefore(bar, tv.firstChild);
  }

  function toast(level, message) {
    const container = $('toasts');
    const el = document.createElement('div');
    el.className = `toast ${level || 'ok'}`;
    el.textContent = String(message || '');
    container.appendChild(el);
    window.setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 2600);
  }

  function addTest() {
    tests.push({ input: '', output: '' });
    dirty = true;
    render();
    const areas = document.querySelectorAll('.tv-card:last-child textarea');
    if (areas.length) areas[0].focus();
    flushSave();
  }

  function runAll() {
    flushSave();
    post({ type: 'run' });
  }

  document.addEventListener('click', (event) => {
    const cmd = event.target.closest('[data-cmd]');
    if (cmd) {
      post({ type: 'command', name: cmd.dataset.cmd });
      return;
    }
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.id === 'tv-run') return runAll();
    if (btn.id === 'tv-submit') {
      if (S && S.busy) return;
      flushSave();
      post({ type: 'submit', method: S && S.autoSubmit ? 'auto' : 'browser' });
      return;
    }
    if (btn.id === 'tv-add' || btn.id === 'tv-add-empty') return addTest();
    if (btn.id === 'tv-open') return post({ type: 'openPanel' });
    if (btn.id === 'tv-run-all-panel') return post({ type: 'openPanel', tab: 'result' });
    const action = btn.dataset.action;
    const index = Number(btn.dataset.index);
    if (action === 'run' && tests[index]) {
      flushSave();
      post({ type: 'runIndex', index });
    } else if (action === 'delete' && tests[index]) {
      tests.splice(index, 1);
      dirty = true;
      render();
      flushSave();
    }
  });

  document.addEventListener('input', (event) => {
    const target = event.target;
    if (!target || target.tagName !== 'TEXTAREA') return;
    const index = Number(target.dataset.index);
    const field = target.dataset.field;
    if (!Number.isInteger(index) || !tests[index] || (field !== 'input' && field !== 'output')) return;
    tests[index][field] = target.value;
    scheduleSave();
  });

  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.key !== 'Enter') return;
    if (!event.target || event.target.tagName !== 'TEXTAREA') return;
    event.preventDefault();
    runAll();
  });

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'state') {
      const prevKey = S ? (S.empty ? '__empty__' : S.key) : null;
      S = message.state;
      const newKey = S.empty ? '__empty__' : S.key;
      if (newKey !== prevKey) {
        window.clearTimeout(saveTimer);
        saveTimer = 0;
        dirty = false;
        tests = cloneTests(S.tests);
      } else if (!dirty) {
        tests = cloneTests(S.tests);
      }
      render();
    } else if (message.type === 'toast') {
      toast(message.level, message.message);
    } else if (message.type === 'theme') {
      let style = document.getElementById('att-theme-override');
      if (!style) {
        style = document.createElement('style');
        style.id = 'att-theme-override';
        document.head.appendChild(style);
      }
      style.textContent = `:root{${message.css || ''}}`;
    }
  });

  render();
  post({ type: 'ready' });
})();
