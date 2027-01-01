/* ATT 侧边栏「测试」视图前端：编辑 / 增删 / 运行测试用例，展示完整运行结果与 OJ 提交结果。 */
(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const post = (message) => vscode.postMessage({ ...message, key: S?.key });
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
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    alert: '<path d="M10.3 3.9 2.1 18a2 2 0 0 0 1.7 3h16.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 1.8"/>',
    minus: '<path d="M5 12h14"/>',
    send: '<path d="M21.5 2.5 10.8 13.2"/><path d="M21.5 2.5 14.8 21.5l-4-8.3-8.3-4z"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    activity: '<path d="M22 12h-4l-3 8-6-16-3 8H2"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>',
  };

  const LANG_NAMES = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };

  const RUN_VERDICTS = {
    AC: { label: 'AC', text: '全部通过', cls: 'ok', icon: 'check' },
    WA: { label: 'WA', text: '答案错误', cls: 'bad', icon: 'x' },
    TLE: { label: 'TLE', text: '超出时限', cls: 'warn', icon: 'clock' },
    OLE: { label: 'OLE', text: '输出超限', cls: 'warn', icon: 'alert' },
    RE: { label: 'RE', text: '运行错误', cls: 'warn', icon: 'alert' },
    CE: { label: 'CE', text: '编译错误', cls: 'bad', icon: 'x' },
    SKIPPED: { label: '—', text: '没有测试', cls: 'muted', icon: 'minus' },
  };

  const OJ_VERDICTS = {
    AC: { label: 'AC', text: 'Accepted（通过）', cls: 'ok', icon: 'check' },
    WA: { label: 'WA', text: 'Wrong Answer', cls: 'bad', icon: 'x' },
    TLE: { label: 'TLE', text: 'Time Limit Exceeded', cls: 'warn', icon: 'clock' },
    MLE: { label: 'MLE', text: 'Memory Limit Exceeded', cls: 'warn', icon: 'chip' },
    RE: { label: 'RE', text: 'Runtime Error', cls: 'warn', icon: 'alert' },
    CE: { label: 'CE', text: 'Compile Error', cls: 'bad', icon: 'x' },
    OLE: { label: 'OLE', text: 'Output Limit Exceeded', cls: 'warn', icon: 'alert' },
    PE: { label: 'PE', text: 'Presentation Error', cls: 'warn', icon: 'alert' },
    OTHERS: { label: 'OTHER', text: '其他错误', cls: 'warn', icon: 'alert' },
    PENDING: { label: '…', text: '等待评测', cls: 'muted', icon: 'clock' },
  };

  function icon(name, size) {
    const s = size || 15;
    return `<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
  }

  let S = null;
  let tests = [];
  let dirty = false;
  let saveFailed = false;
  let revision = '';
  let sequence = 0;
  let pending = 0;
  let saveTimer = 0;
  let seenWaTs = null;
  const drafts = new Map();
  const diffOptions = new Map();
  const outputDiff = window.ATTOutputDiff;
  // 视图重建时旧回执可能丢失。先恢复成待核对草稿，绝不自动覆盖磁盘。
  const restored = vscode.getState?.()?.drafts;
  for (const item of Array.isArray(restored) ? restored : []) {
    if (typeof item?.key !== 'string' || !Number.isSafeInteger(item.seq) || !Array.isArray(item.tests)) continue;
    drafts.set(item.key, { ...item, failed: true });
    sequence = Math.max(sequence, item.seq);
  }

  function keepDrafts() {
    vscode.setState?.({ drafts: Array.from(drafts, ([key, draft]) => ({ ...draft, key })) });
  }

  function cloneTests(list) {
    return (Array.isArray(list) ? list : []).map((item) => ({
      input: String((item && item.input) != null ? item.input : ''),
      output: String((item && item.output) != null ? item.output : ''),
      ...(['ai', 'manual', 'reference'].includes(item?.answerSource) ? { answerSource: item.answerSource, verified: false } : {}),
      ...(item?.verified && item.reference?.binding ? { verified: true, reference: { ...item.reference } } : {}),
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
    if (!dirty || saveFailed) return;
    dirty = false;
    const previous = pending;
    pending = ++sequence;
    const draft = { tests: cloneTests(tests), revision, seq: pending };
    drafts.set(S.key, draft);
    keepDrafts();
    post({ type: 'save', ...draft, previous });
    updateHint();
  }

  function markEdited(immediate = false) {
    // 任意增删都可能改变用例序号。编辑后立即撤下旧结果，保留输入框、光标和保存队列。
    if (S.result) {
      const item = S.result.cases?.find(row => row.diff);
      if (item) post({ type: 'difference', action: 'edit', index: item.index, cursor: item.diff.cursor });
      S.result = null;
      diffOptions.clear();
      $('app').querySelectorAll('.tv-card-failure, [data-run-result]').forEach(el => el.remove());
      $('app').querySelectorAll('.tv-card').forEach(card => {
        card.classList.remove('pass', 'fail');
        card.querySelector('.tv-card-status').textContent = '';
      });
    }
    if (!dirty && !immediate) post({ type: 'editing' });
    dirty = true;
    if (saveFailed) {
      // 暂停期间继续编辑同一份草稿，同时使先前发出的读取请求失效。
      sequence++;
      keepDrafts();
      return;
    }
    if (immediate) return flushSave();
    updateHint();
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(flushSave, 450);
  }

  function updateHint() {
    const hint = $('tv-hint');
    if (!hint) return;
    const source = S?.cphSource === 'linked' ? '当前读取 CPH 样例，编辑后另存为 ATT 用例' :
      S?.cphSource === 'override' ? '当前使用 ATT 用例，CPH 原文件保持不变' : `编辑自动保存到 ${S?.testsFile || '全局题库'}`;
    const recovery = $('tv-recovery');
    if (recovery) recovery.hidden = !saveFailed;
    $('app').querySelectorAll('#tv-run, #tv-submit, #tv-cph, #tv-import-cph, [data-action="run"]').forEach((button) => {
      button.disabled = saveFailed || !!S.busy || (button.id === 'tv-run' && !tests.length);
    });
    hint.textContent = saveFailed ? '保存失败，已暂停自动保存和运行。可继续编辑，核对 ATT 输出后再重试。' :
      dirty ? '有未保存的修改（即将自动保存）' : pending ? '正在保存…' : source;
    hint.className = `tv-hint ${dirty ? 'dirty' : ''}`;
  }

  function formatTime(ts) {
    const d = new Date(Number(ts) || 0);
    if (!Number(ts) || Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function metricBlock(key, value) {
    return `<div class="metric"><span class="metric-k">${esc(key)}</span><span class="metric-v">${esc(value)}</span></div>`;
  }

  function unverifiedMatch(item) {
    return item?.pass && tests[item.index]?.answerSource && !tests[item.index].verified;
  }

  function caseStatus(item) {
    if (!item) return '';
    if (unverifiedMatch(item)) return '<span class="chip warn">匹配 · 未验证</span>';
    if (item.pass) return `<span class="chip ok">PASS</span><span class="case-time">${esc(item.timeMs)} ms</span>`;
    if (item.timeOut) return `<span class="chip warn">TLE</span><span class="case-time">${esc(item.timeMs)} ms</span>`;
    if (item.outputExceeded) return '<span class="chip warn">OLE</span>';
    if (item.exitCode !== 0) return `<span class="chip warn">RE</span><span class="case-time">${esc(item.timeMs)} ms</span>`;
    return `<span class="chip bad">WA</span><span class="case-time">${esc(item.timeMs)} ms</span>`;
  }

  function submitSummaryHtml() {
    const sub = S && S.submission;
    if (!sub || !sub.verdict) return '';
    if (sub.phase === 'submitting' || sub.phase === 'polling') {
      return `<span class="tv-summary"><span class="chip muted">OJ</span><span class="tv-summary-text">提交中…</span></span>`;
    }
    if (sub.phase === 'error') {
      return `<span class="tv-summary"><span class="chip bad">ERR</span><span class="tv-summary-text">提交失败</span></span>`;
    }
    if (sub.timeout || (!sub.done && sub.verdict === 'PENDING')) {
      return `<span class="tv-summary"><span class="chip warn">待评测</span><span class="tv-summary-text">等待结果超时</span></span>`;
    }
    if (sub.verdict === 'WA') {
      return `<span class="tv-summary"><span class="chip bad">WA</span><span class="tv-summary-text">OJ 答案错误</span></span>`;
    }
    const meta = OJ_VERDICTS[sub.verdict] || OJ_VERDICTS.OTHERS;
    return `<span class="tv-summary"><span class="chip ${meta.cls}">${esc(meta.label)}</span><span class="tv-summary-text">OJ ${esc(sub.resultName || meta.text)}</span></span>`;
  }

  // ===== 完整运行结果 =====

  function optionsFor(item) {
    if (!diffOptions.has(item.index)) diffOptions.set(item.index, {});
    return diffOptions.get(item.index);
  }

  function refreshDiff(item, action) {
    const container = $('od-' + item.index);
    if (!container) return;
    const focused = container.contains(document.activeElement);
    container.innerHTML = outputDiff.render(item, optionsFor(item));
    outputDiff.center(container);
    if (focused) {
      const control = container.querySelector(`[data-diff="${action}"]`) || container.querySelector('[data-diff="expand"]');
      control?.focus({ preventScroll: true });
    }
  }

  function caseFailureHtml(status, limitMs) {
    if (!status || status.pass) return '';
    const parts = [];
    if (status.timeOut) {
      parts.push(`<div class="note warn">超出时限（限时 ${esc(limitMs)} ms）${status.exitCode !== 0 ? ` · 退出码 ${esc(status.exitCode)}` : ''}</div>`);
    } else if (status.outputExceeded) {
      parts.push('<div class="note warn">标准输出超过 2 MiB，已截断并停止运行</div>');
    } else if (status.exitCode !== 0) {
      parts.push(`<div class="note bad">程序退出码 ${esc(status.exitCode)}${status.signal ? `（信号 ${esc(status.signal)}）` : ''}</div>`);
    }
    if (status.diff && !status.timeOut && !status.outputExceeded && status.exitCode === 0) {
      parts.push(`<section class="output-diff" id="od-${status.index}" aria-label="第 ${status.index + 1} 组输出差异">${outputDiff.render(status, optionsFor(status))}</section>`);
    } else {
      const actual = String(status.actual ?? '');
      const body = actual ? esc(actual.slice(0, 4096)) : '<span class="empty-output">（空输出）</span>';
      parts.push(`<div class="tv-actual"><div class="tv-actual-label">实际输出${actual.length > 4096 ? '（预览已截断）' : ''}</div><pre class="code-block">${body}</pre></div>`);
    }
    if (status.stderr) parts.push(`<div class="tv-actual"><div class="tv-actual-label">stderr</div><pre class="code-block">${esc(status.stderr)}</pre></div>`);
    if (status.truncated && !status.outputExceeded) parts.push('<div class="note muted">标准错误超过 2 MiB，已截断</div>');
    return `<div class="tv-card-failure">${parts.join('')}</div>`;
  }

  function renderRunResult() {
    const r = S && S.result;
    if (!r) return '';
    const provisional = r.cases?.some(unverifiedMatch);
    const info = provisional && r.verdict === 'AC'
      ? { label: '匹配', text: '含未验证的期望值', cls: 'warn', icon: 'alert' }
      : RUN_VERDICTS[r.verdict] || { label: r.verdict || '—', text: '', cls: 'muted', icon: 'minus' };
    const kindLabel = r.kind === 'compile' ? '编译检查' : r.singleIndex != null ? `单测 #${r.singleIndex + 1}` : '运行全部测试';
    const isCompile = r.kind === 'compile';
    const metrics = [];
    if (!isCompile) {
      metrics.push(metricBlock(provisional ? '匹配' : '通过', `${r.passed}/${r.total}`));
      metrics.push(metricBlock('总耗时', `${r.timeMs} ms`));
    }
    metrics.push(metricBlock('语言', LANG_NAMES[r.language] || (S && S.languageLabel) || r.language || '—'));
    if (Number(r.timeLimitMs) > 0) metrics.push(metricBlock('时间限制', `${r.timeLimitMs} ms`));
    if (Number(r.memoryLimitMB) > 0) metrics.push(metricBlock('内存限制', `${r.memoryLimitMB} MB`));

    const parts = [];
    parts.push(`<div class="result-card ${info.cls}">
      <div class="result-top">
        <div class="result-main">
          <span class="verdict ${info.cls}">${icon(info.icon, 14)}${esc(info.label)}</span>
          <div class="result-text">
            <div class="verdict-text">${esc(info.text || info.label)}</div>
            <div class="result-kind">${esc(kindLabel)}</div>
          </div>
        </div>
      </div>
      <div class="result-metrics">${metrics.join('')}</div>
    </div>`);
    if (r.compileError) {
      parts.push(`<div class="card error-card"><div class="card-title">${icon('alert', 14)}编译错误</div><pre class="code-block error-text">${esc(r.compileError)}</pre></div>`);
    } else if (r.error) {
      parts.push(`<div class="note warn">${esc(r.error)}</div>`);
    } else if (!Array.isArray(r.cases) || !r.cases.length) {
      parts.push('<div class="note muted">没有测试用例</div>');
    }
    const time = formatTime(r.ts);
    return `<section class="tv-section" data-run-result>${sectionHead('activity', '运行结果', time)}${parts.join('')}</section>`;
  }

  function sectionHead(ico, label, time) {
    return `<div class="tv-section-head">${icon(ico, 13)}<span>${esc(label)}</span>${time ? `<span class="tv-section-time">${esc(time)}</span>` : ''}</div>`;
  }

  // ===== OJ 提交结果 =====

  function submissionLink(sub, cls) {
    const url = sub.submissionUrl || sub.url || '';
    if (!url) return '';
    const text = sub.id ? `查看提交 #${sub.id}` : '查看提交页面';
    return `<button class="btn ghost small tv-sub-link-btn ${cls || ''}" data-url="${esc(url)}" title="${esc(url)}">${icon('external', 12)}${esc(text)}</button>`;
  }

  function renderSubmission() {
    const sub = S && S.submission;
    if (!sub) return '';
    const time = formatTime(sub.ts);
    const head = sectionHead('send', 'OJ 提交结果', time);

    if (sub.phase === 'submitting' || sub.phase === 'polling' || (!sub.done && !sub.timeout && sub.verdict === 'PENDING' && sub.phase !== 'done')) {
      const title = sub.phase === 'submitting'
        ? `正在提交到 ${sub.ojLabel || 'OJ'}…`
        : `已提交到 ${sub.ojLabel || 'OJ'}${sub.id ? ` #${sub.id}` : ''}，等待评测…`;
      const liveText = sub.verdictText && sub.verdictText !== '已提交，等待评测…' && sub.verdictText !== '正在提交代码…' ? sub.verdictText : '';
      const live = liveText ? `<div class="sub-live">${esc(liveText)}</div>` : '';
      return `<section class="tv-section">${head}<div class="sub-card pending"><span class="spinner"></span><div class="sub-card-body"><div class="sub-title">${esc(title)}</div>${live}</div></div>${submissionLink(sub)}</section>`;
    }

    if (sub.phase === 'error' || sub.verdict === 'ERROR') {
      return `<section class="tv-section">${head}<div class="sub-card error">${icon('alert', 15)}<div class="sub-card-body"><div class="sub-title">提交失败${sub.ojLabel ? ` · ${esc(sub.ojLabel)}` : ''}</div><div class="sub-live">${esc(sub.error || sub.verdictText || '未知错误')}</div></div></div></section>`;
    }

    if (sub.verdict === 'WA' && sub.done) {
      const fresh = sub.ts !== seenWaTs;
      if (fresh) seenWaTs = sub.ts;
      const bits = [];
      if (sub.ojLabel) bits.push(sub.ojLabel);
      if (sub.id) bits.push('#' + sub.id);
      if (Number(sub.timeMs) > 0) bits.push(sub.timeMs + ' ms');
      const link = submissionLink(sub, 'wa-link');
      return `<section class="tv-section">${head}<div class="wa-card${fresh ? ' wa-fresh' : ''}">
        <div class="wa-scan" aria-hidden="true"></div>
        <div class="wa-stamp-wrap"><span class="wa-stamp-shadow" aria-hidden="true">WA</span><span class="wa-stamp">WA</span></div>
        <div class="wa-body">
          <div class="wa-title">Wrong Answer</div>
          <div class="wa-sub">答案错误${bits.length ? ' · ' + esc(bits.join(' · ')) : ''}</div>
          <div class="wa-tip">别急，先检查边界条件、数据范围与溢出，再试一发。</div>
          ${link ? `<div class="wa-actions">${link}</div>` : ''}
        </div>
      </div></section>`;
    }

    if (sub.timeout || !sub.done) {
      const metrics = [];
      if (sub.id) metrics.push(metricBlock('提交', '#' + sub.id));
      if (sub.ojLabel) metrics.push(metricBlock('平台', sub.ojLabel));
      if (sub.languageLabel) metrics.push(metricBlock('语言', sub.languageLabel));
      return `<section class="tv-section">${head}<div class="sub-card pending">${icon('clock', 15)}<div class="sub-card-body"><div class="sub-title">等待评测超时</div><div class="sub-live">${esc(sub.verdictText || '仍在评测中')}，可稍后到 OJ 或打开提交页面查看结果。</div>${metrics.length ? `<div class="sub-metrics">${metrics.join('')}</div>` : ''}</div></div>${submissionLink(sub)}</section>`;
    }

    const meta = OJ_VERDICTS[sub.verdict] || OJ_VERDICTS.OTHERS;
    const metrics = [];
    if (sub.ojLabel) metrics.push(metricBlock('平台', sub.ojLabel));
    if (sub.id) metrics.push(metricBlock('提交', '#' + sub.id));
    if (sub.languageLabel) metrics.push(metricBlock('语言', sub.languageLabel));
    if (Number(sub.timeMs) > 0) metrics.push(metricBlock('耗时', `${sub.timeMs} ms`));
    const compileErr = sub.compileError
      ? `<div class="card error-card"><div class="card-title">${icon('alert', 14)}编译错误</div><pre class="code-block error-text">${esc(sub.compileError)}</pre></div>`
      : '';
    const link = submissionLink(sub);
    return `<section class="tv-section">${head}
      <div class="result-card ${meta.cls}">
        <div class="result-top"><div class="result-main"><span class="verdict ${meta.cls}">${icon(meta.icon, 14)}${esc(meta.label)}</span><div class="result-text"><div class="verdict-text">${esc(meta.text)}</div><div class="result-kind">${esc(sub.resultName || '')}</div></div></div></div>
        ${metrics.length ? `<div class="result-metrics">${metrics.join('')}</div>` : ''}
      </div>${compileErr}${link ? `<div class="tv-sub-link">${link}</div>` : ''}
    </section>`;
  }

  function renderResults() {
    const blocks = [];
    const r = S && S.result;
    const sub = S && S.submission;
    if (r) blocks.push({ ts: Number(r.ts) || 0, html: renderRunResult() });
    if (sub) blocks.push({ ts: Number(sub.ts) || 0, html: renderSubmission() });
    blocks.sort((a, b) => b.ts - a.ts);
    return blocks.map((item) => item.html).join('');
  }

  function render(preserve = true) {
    const app = $('app');
    const scroll = preserve ? (document.scrollingElement?.scrollTop || 0) : 0;
    if (!S) {
      app.innerHTML = '<div class="tv tv-loading"><span class="spinner"></span><span>正在加载测试…</span></div>';
      return;
    }
    if (S.empty) {
      app.innerHTML = `<div class="tv">
        <div class="placeholder tv-empty">
          <div class="placeholder-title">还没有打开题目</div>
          <div class="placeholder-sub">从「题库」打开一道题后，可在这里编辑并运行它的测试用例；运行结果与 OJ 提交结果都会显示在这里。</div>
          <div class="tv-empty-actions">
            <button class="btn tonal small" data-cmd="att.openProblem">${icon('book', 13)}打开题目</button>
            <button class="btn small" data-cmd="att.crawl">${icon('plus', 13)}爬取题目</button>
          </div>
        </div>
      </div>`;
      return;
    }

    const active = preserve && document.activeElement;
    const focusInfo =
      active && active.tagName === 'TEXTAREA' && active.dataset && active.dataset.index != null
        ? { index: active.dataset.index, field: active.dataset.field, start: active.selectionStart, end: active.selectionEnd }
        : null;

    const cases = new Map();
    for (const item of S.result?.cases || []) cases.set(item.index, item);
    const cards = tests
      .map((test, index) => {
        const status = cases.get(index);
        const cls = status && !unverifiedMatch(status) ? (status.pass ? 'pass' : 'fail') : '';
        return `<div class="test-card tv-card ${cls}" data-index="${index}">
          <div class="test-head">
            <span class="test-index">#${index + 1}</span>
            <span class="tv-card-status">${caseStatus(status)}</span>
            <span class="test-actions">
              <button class="btn ghost tiny" data-action="run" data-index="${index}" title="只运行这一组">${icon('play', 11)}运行</button>
              <button class="btn ghost tiny icon-only danger" data-action="delete" data-index="${index}" title="删除这组测试" aria-label="删除第 ${index + 1} 组测试">${icon('trash', 13)}</button>
            </span>
          </div>
          <label class="io"><span class="io-name">输入</span><textarea data-index="${index}" data-field="input" spellcheck="false" rows="2">\n${esc(test.input)}</textarea></label>
          ${test.answerSource ? `<span class="tv-answer-source" id="tv-answer-${index}">${esc(answerLabel(test))}</span>` : ''}
          <label class="io"><span class="io-name">期望输出</span><textarea data-index="${index}" data-field="output" spellcheck="false" rows="2">\n${esc(test.output)}</textarea></label>
          ${caseFailureHtml(status, S.result && S.result.timeLimitMs)}
        </div>`;
      })
      .join('');

    const submitLabel = S.submitBusy ? '提交中…' : S.autoSubmit ? '提交代码' : '浏览器提交';
    const submitIcon = S.submitBusy ? '<span class="spinner"></span>' : icon(S.autoSubmit ? 'upload' : 'link', 12);
    const submitTitle = S.autoSubmit
      ? `自动提交到 ${S.ojLabel || 'OJ'} 并等待判题结果（结果会显示在这里）`
      : `复制当前代码并打开 ${S.ojLabel || 'OJ'} 的提交页手动提交`;
    const submitBtn = S.canSubmit
      ? `<button class="btn tonal small tv-submit${S.autoSubmit ? ' auto' : ''}" id="tv-submit" ${S.busy ? 'disabled' : ''} title="${esc(submitTitle)}">${submitIcon}${submitLabel}</button>`
      : '';
    app.innerHTML = `<div class="tv">
      <div class="tv-head">
        <div class="tv-title" title="${esc(S.title)}">${icon('flask', 14)}<span>${esc(S.title)}</span></div>
        <div class="tv-meta">
          <span class="meta-chip">${esc(S.languageLabel || '')}</span>
          ${S.ojLabel ? `<span class="meta-chip" data-oj="${esc(S.ojLabel)}">${esc(S.ojLabel)}</span>` : ''}
          ${submitSummaryHtml()}
        </div>
      </div>
      <div class="toolbar tv-toolbar">
        <button class="btn primary small" id="tv-run" ${tests.length && !S.busy ? '' : 'disabled'} title="编译并运行全部测试（Ctrl+Alt+R）">${icon('play', 12)}运行全部</button>
        ${submitBtn}
        <button class="btn tonal small" id="tv-add">${icon('plus', 13)}添加</button>
        <span class="toolbar-spacer"></span>
        <button class="btn ghost small icon-only" id="tv-open" title="在题目面板中查看题面">${icon('book', 14)}</button>
      </div>
      <div class="tv-hint" id="tv-hint" role="status"></div>
      <div id="tv-recovery" hidden>
        <button class="btn tonal small" id="tv-retry">重试保存</button>
        <button class="btn ghost small" id="tv-reload">读取磁盘版本</button>
      </div>
      ${S.cphSource ? '<button class="btn tonal small" id="tv-import-cph" title="将题目和当前用例复制到 ATT，保留已有题目和外部源码">存入 ATT 题库</button>' : ''}
      ${S.cphSource === 'override' ? '<button class="btn ghost small" id="tv-cph">备份并重新跟随 CPH 样例</button>' : ''}
      ${renderResults()}
      ${
        tests.length
          ? `<div class="test-list tv-list">${cards}</div>`
          : `<div class="placeholder tv-empty">
              <div class="placeholder-title">还没有测试用例</div>
              <div class="placeholder-sub">点下方按钮手动添加，或用 Companion / 爬题补充样例；也可以在题目面板「AI 助手」里让 AI 造测试数据。</div>
              <button class="btn tonal small" id="tv-add-empty">${icon('plus', 13)}添加第一组测试</button>
            </div>`
      }
    </div>`;

    // 分离布局读取和写入，避免逐个文本框触发同步排版。
    const fields = Array.from(app.querySelectorAll('textarea'));
    fields.forEach(field => { field.style.height = 'auto'; });
    const heights = fields.map(field => Math.min(Math.max(field.scrollHeight + 2, 48), 260));
    fields.forEach((field, index) => { field.style.height = heights[index] + 'px'; });
    app.querySelectorAll('.output-diff').forEach(container => outputDiff.center(container));
    updateHint();
    if (S.busy) appendBusy();
    if (focusInfo) {
      const el = app.querySelector(`textarea[data-index="${focusInfo.index}"][data-field="${focusInfo.field}"]`);
      if (el) {
        el.focus({ preventScroll: true });
        try {
          el.setSelectionRange(focusInfo.start, focusInfo.end);
        } catch (_) {}
      }
    }
    if (document.scrollingElement) document.scrollingElement.scrollTop = scroll;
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
    markEdited(true);
    render();
    const areas = document.querySelectorAll('.tv-card:last-child textarea');
    if (areas.length) areas[0].focus();
  }

  function runAll() {
    if (saveFailed) return;
    flushSave();
    post({ type: 'run' });
  }

  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-url]');
    if (link) {
      post({ type: 'openExternal', url: link.dataset.url });
      return;
    }
    const cmd = event.target.closest('[data-cmd]');
    if (cmd) {
      post({ type: 'command', name: cmd.dataset.cmd });
      return;
    }
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.id === 'tv-retry') {
      saveFailed = false;
      flushSave();
      return;
    }
    if (btn.id === 'tv-reload') return post({ type: 'reloadTests', seq: sequence });
    if (btn.disabled || (saveFailed && (btn.id === 'tv-submit' || btn.id === 'tv-cph' || btn.dataset.action === 'run'))) return;
    if (btn.dataset.diff) {
      const index = Number(event.target.closest('.tv-card')?.dataset.index);
      const item = S.result?.cases?.find(row => row.index === index);
      if (!item?.diff || dirty || pending || saveFailed) return;
      const action = btn.dataset.diff;
      if (outputDiff.change(optionsFor(item), action)) refreshDiff(item, action);
      else if (['next', 'copy', 'debug', 'hunt'].includes(action)) {
        post({ type: 'difference', action, index, cursor: item.diff.cursor });
      }
      return;
    }
    if (btn.id === 'tv-run') return runAll();
    if (btn.id === 'tv-import-cph') {
      flushSave();
      return post({ type: 'importCph' });
    }
    if (btn.id === 'tv-cph') {
      flushSave();
      post({ type: 'followCph' });
      return;
    }
    if (btn.id === 'tv-submit') {
      if (S && S.busy) return;
      flushSave();
      post({ type: 'submit', method: S && S.autoSubmit ? 'auto' : 'browser' });
      return;
    }
    if (btn.id === 'tv-add' || btn.id === 'tv-add-empty') return addTest();
    if (btn.id === 'tv-open') return post({ type: 'openPanel' });
    const action = btn.dataset.action;
    const index = Number(btn.dataset.index);
    if (action === 'run' && tests[index]) {
      flushSave();
      post({ type: 'runIndex', index });
    } else if (action === 'delete' && tests[index]) {
      tests.splice(index, 1);
      markEdited(true);
      render();
    }
  });

  function answerLabel(test) {
    const source = { ai: 'AI', manual: '手动修改', reference: '参考解' }[test.answerSource];
    return '答案来源 · ' + source + (test.verified && test.reference ?
      ' · 已核验 · ' + test.reference.name + ' @ ' + test.reference.version.slice(0, 10) : ' · 未验证');
  }

  document.addEventListener('input', (event) => {
    const target = event.target;
    if (!target || target.tagName !== 'TEXTAREA') return;
    const index = Number(target.dataset.index);
    const field = target.dataset.field;
    if (!Number.isInteger(index) || !tests[index] || (field !== 'input' && field !== 'output')) return;
    const test = tests[index];
    if (test.answerSource && test[field] !== target.value) {
      test.verified = false;
      delete test.reference;
      if (field === 'output') test.answerSource = 'manual';
      const label = $('tv-answer-' + index);
      if (label) label.textContent = answerLabel(test);
    }
    test[field] = target.value;
    if (target.style) autoGrow(target);
    markEdited();
  });

  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.key !== 'Enter') return;
    if (!event.target || event.target.tagName !== 'TEXTAREA') return;
    event.preventDefault();
    runAll();
  });

  window.addEventListener('blur', flushSave);
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'difference') {
      if (message.key !== S?.key || !message.diff || dirty || pending || saveFailed) return;
      const item = S.result?.cases?.find(row => row.index === message.index);
      if (!item?.diff || message.cursor !== item.diff.cursor) return;
      optionsFor(item).wrapped = message.diff.number === 1 ? item.diff.number : 0;
      item.diff = message.diff;
      refreshDiff(item, 'next');
      return;
    }
    if (message.type === 'reloaded') {
      if (!message.state || message.state.key !== S?.key || !saveFailed || message.seq !== sequence) return;
      post({ type: 'reloadApplied', seq: drafts.get(S.key).seq });
      drafts.delete(S.key);
      keepDrafts();
      dirty = false;
      saveFailed = false;
    }
    if (message.type === 'state' || message.type === 'reloaded') {
      if (!message.state || typeof message.state.key !== 'string') return;
      const prevKey = S ? (S.empty ? '__empty__' : S.key) : null;
      const newKey = message.state.empty ? '__empty__' : message.state.key;
      const legacy = message.state.legacyKey;
      const restoredLegacy = legacy && drafts.has(legacy) && !drafts.has(newKey);
      if (restoredLegacy) {
        drafts.set(newKey, drafts.get(legacy));
        drafts.delete(legacy);
        keepDrafts();
      }
      // 测试正文由 revision 标识。重复推送或仅忙碌提示变更时保留原输入框与选区。
      if (message.type === 'state' && prevKey === newKey && S.revision && S.revision === message.state.revision) {
        const summary = ({ tests, busy, result, ...rest }) => JSON.stringify([result?.ts, result?.cases?.map(item => item.diff?.cursor), rest]);
        if (summary(S) === summary(message.state)) {
          if (S.busy !== message.state.busy) {
            S = message.state;
            $('tv-busy')?.remove();
            if (S.busy) appendBusy();
            updateHint();
          }
          return;
        }
      }
      if (prevKey !== newKey) flushSave();
      if (newKey !== prevKey || S?.result?.ts !== message.state.result?.ts) diffOptions.clear();
      S = message.state;
      if (newKey !== prevKey || restoredLegacy) {
        window.clearTimeout(saveTimer);
        saveTimer = 0;
        const draft = drafts.get(newKey);
        saveFailed = !!draft?.failed;
        dirty = saveFailed;
        pending = draft && !saveFailed ? draft.seq : 0;
        revision = draft?.revision ?? S.revision;
        tests = saveFailed ? draft.tests : cloneTests(draft?.tests ?? S.tests);
        if (newKey === '__empty__') seenWaTs = null;
      } else if (!dirty && !pending) {
        revision = S.revision;
        tests = cloneTests(S.tests);
      }
      if (dirty || pending || saveFailed) S.result = null;
      render(newKey === prevKey);
    } else if (message.type === 'saved') {
      const draft = drafts.get(message.key);
      if (!draft || draft.seq !== message.seq) return;
      if (message.ok) drafts.delete(message.key);
      else {
        draft.failed = true;
        draft.revision = message.revision ?? draft.revision;
      }
      if (message.key !== S?.key || message.seq !== pending) {
        keepDrafts();
        return;
      }
      pending = 0;
      if (message.ok) {
        revision = message.revision;
        saveFailed = false;
        keepDrafts();
        updateHint();
        return;
      }
      // 保存期间可能又有输入。保留最新文本，停止定时器，直到用户明确重试。
      window.clearTimeout(saveTimer);
      saveTimer = 0;
      draft.tests = tests;
      keepDrafts();
      revision = draft.revision;
      saveFailed = true;
      dirty = true;
      updateHint();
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
  post({ type: 'ready', drafts: Array.from(drafts, ([key, draft]) => ({ key, seq: draft.seq })) });
})();
