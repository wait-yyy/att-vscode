/* ATT 口胡通道前端：口述思路 → 生成代码 → 独立审查 + 历史记录。无框架、无构建。 */
(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const post = (message) => vscode.postMessage({ ...message, key: C?.key, revision: C?.revision, generation: C?.generation });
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
        ${p.ojLabel ? `<span class="meta-chip" data-oj="${esc(p.ojLabel)}">${esc(p.ojLabel)}</span>` : ''}
        <button class="meta-link" data-cmd="att.openPanel" title="在题目面板查看题面">打开题目面板</button>
      </div>
    </div>`;
  }

  const roleNames = { reference: '参考解', generator: '生成器' };
  const kinds = { check: '检查', generate: '生成', edit: '编辑', samples: '样例', stress: '对拍', replay: '重放', write: '写入' };
  let code = '';
  let decision = '';
  let drafts = {};
  let settings = { rounds: 10, seed: 1, size: 100 };
  let legacy = false;
  let withEvidence = false;
  let keepReference = false;
  let expanded = false;
  let confirmingClear = false;
  let submitted = false;

  function choose(entry) {
    current = entry;
    code = entry?.code || '';
    if (!drafts.reference && entry?.savedReference) {
      drafts.reference = { ...entry.savedReference };
      keepReference = true;
    }
    decision = '';
    withEvidence = confirmingClear = false;
    narration = entry?.narration || '';
    langChoice = entry?.language || C?.defaultLanguage || 'auto';
    lastError = '';
  }

  function canGenerate() {
    const language = langChoice === 'auto' ? C?.problem?.language : langChoice;
    return !busy && !legacy && current?.ready && current.language === language &&
      narration.trim() === current.narration && !decision.trim();
  }

  function action(id, label, disabled = false, style = 'tonal') {
    return `<button type="button" class="btn small ${style}" id="kp-${id}" data-action="${id}" ${disabled || busy ? 'disabled' : ''}>${esc(label)}</button>`;
  }

  function items(title, values, empty = '无') {
    return `<div class="kp-group"><strong>${title}</strong>${values?.length ?
      '<ol>' + values.map(item => '<li>' + esc(item) + '</li>').join('') + '</ol>' : ' · ' + empty}</div>`;
  }

  function report(entry) {
    const r = entry?.report;
    if (!r) return '';
    const detail = ['方向', '逻辑', '正确性', '复杂度', '边界'];
    return `<section class="kp-review">
      <div class="kp-result-meta"><span class="chip ${entry.ready || entry.code ? 'ok' : 'warn'}">${entry.code ? '生成前检查' : entry.ready ? '可以生成' : '需要补充'}</span>
      <span class="meta-item">${esc(entry.languageLabel)} · ${esc(timeText(entry.ts))}</span></div>
      ${items('缺失步骤', r.missingSteps)}${items('必须由你决定', r.questions)}
      ${items('AI 建议（未采纳）', r.suggestions)}
      <details><summary>查看分项检查和本轮原意</summary>
        <div class="kp-verbatim">用户原意 · ${esc(entry.narration)}</div>
        ${items('已确认决定', entry.decisions)}
        ${Object.values(r.checks).map((text, i) => `<p>${detail[i]} · ${esc(text)}</p>`).join('')}
        <p>${esc(entry.warning || '')}</p>
        ${entry.evidence ? '<pre class="code-block">' + esc(JSON.stringify(entry.evidence, null, 2)) + '</pre>' : ''}
      </details></section>`;
  }

  function validation(label, result) {
    if (!result) return '';
    const f = result.failure;
    const ok = ['PASS','AC'].includes(result.verdict);
    const version = result.version || result.programs?.actual?.version;
    const diff = f?.difference?.actual;
    const params = f?.params;
    return `<section class="kp-verification">
      <div class="kp-result-meta"><strong>${label}</strong><span class="meta-item">${esc(version?.slice(0, 10) || '')}</span>
        <span class="chip ${ok ? 'ok' : 'warn'}">${esc(result.verdict)}</span>
        <span>通过 ${result.passed} / ${result.completed ?? result.total}</span>
      </div>
      ${result.note ? '<p>' + esc(result.note) + '</p>' : ''}
      ${result.config ? `<p>主种子 ${result.config.seed} · 规模 ${result.config.size} · ${result.replayed ? '原始输入重放' : '遇错即停'} · 参考解需独立核对</p>` : ''}
      ${f ? `<div class="kp-group">${params ? `第 ${params.round} 轮 · 派生种子 ${params.roundSeed} · ${esc(f.stage)}` :
          f.index != null ? '测试 #' + (f.index + 1) : ''}
        ${diff ? ` · 首差在实际输出第 ${diff.line} 行，第 ${diff.column} 列` : ''}
        ${f.error ? `<pre class="code-block warn-text">${esc(f.error)}</pre>` : ''}
        ${f.input || f.expected || f.actual ? `<pre class="code-block">输入\n${esc(f.input)}\n期望 / 参考\n${esc(f.expected)}\n实际\n${esc(f.actual)}</pre>` : ''}
      </div>` : ''}
    </section>`;
  }

  function program(role, label) {
    const draft = drafts[role];
    return `<section class="kp-group">
      <div class="kp-actions"><strong>${label}</strong><span class="toolbar-spacer"></span>
        ${action('select-' + role, '选择文件') }${action('draft-' + role, 'AI 生成' + label)}</div>
      ${draft ? `<label>${esc(draft.name)} · ${esc(draft.language)} · 可编辑副本
        <textarea spellcheck="false" class="kp-textarea kp-program" id="kp-${role}">${esc(draft.code)}</textarea></label>` :
        `<span class="hint">缺少${label}，可导入本地副本或逐项生成。</span>`}
    </section>`;
  }

  function stressBox() {
    return `<details id="kp-setup" ${expanded ? 'open' : ''}><summary>自动对拍与反例重放</summary>
      <div class="kp-actions">${['轮数', '主种子', '规模'].map((label, i) => {
        const key = ['rounds', 'seed', 'size'][i];
        return `<label>${label} <input class="kp-number" type="number" id="kp-${key}" value="${settings[key]}"></label>`;
      }).join('')}</div>
      ${Object.entries(roleNames).map(([role, label]) => program(role, label)).join('')}
      ${current.savedReference ? action('restore','恢复反例的参考副本') : ''}
      ${drafts.reference ? `<label class="kp-evidence"><input type="checkbox" id="kp-keep" ${keepReference ? 'checked' : ''}>随新反例在本题历史保存参考解副本，便于重开后重放</label>` : ''}
      <p class="hint">生成器读取主种子、轮次、规模、派生种子。每次运行逐份确认，重放使用保存的输入和原版参考解。${current.replayReference ? '原参考版本 ' + esc(current.replayReference) : ''}</p>
      <div class="kp-actions">${action('stress','确认并对拍',false,'primary')}
        ${current.hasReplay ? action('replay','重放保存的反例') : ''}</div></details>`;
  }

  function renderOutput() {
    if (!current) return '<div class="kp-card kp-placeholder">先检查思路。补充你的决定后再检查，关键步骤齐全即可生成。</div>';
    const markdown = String(current.markdown || '');
    const html = window.ATTRichText?.render ? window.ATTRichText.render(markdown) : `<pre class="code-block">${esc(markdown)}</pre>`;
    return `<div class="kp-card kp-result">
      ${report(current)}
      ${current.legacy ? '<h3>旧版记录 · 仅回看</h3><div class="kp-verbatim">' + esc(current.narration) + '</div>' : ''}
      ${markdown ? `<details ${!current.code || current.legacy ? 'open' : ''}><summary>${current.auditPassed ? '生成时独立审查通过' : '审查未通过'} · 查看步骤和依据</summary>
        <div class="markdown-body kp-summary">${html}</div></details>` : ''}
      ${current.code ? `<div class="kp-code-wrap">
        <label class="kp-code-title" for="kp-code">${esc(current.languageLabel)} · ${current.legacy ? '历史代码' : '候选代码（可编辑）'}</label>
        <textarea id="kp-code" class="kp-textarea kp-program" spellcheck="false" ${current.legacy ? 'readonly' : ''}>${esc(code)}</textarea>
        <p class="warn-text" id="kp-dirty" ${code === current.code ? 'hidden' : ''}>候选已编辑。以下历史结果属于编辑前的版本，需重新确认和验证。</p>
        <div class="kp-code-actions">${action('copy','复制') }${action('new','新文件打开')}
          ${current.legacy ? '' : action('save','保存一版') + action('source','对比当前源码') +
            action('previous','对比前一版', !current.hasPrevious && current.code === code)}</div>
        ${current.legacy ? '' : `<div class="kp-actions">${action('samples','确认临时运行样例',false,'primary')}
            ${action('write','单独确认写入',current.language !== C.problem?.language)}</div>
          <p class="hint">${current.language !== C.problem?.language ? '语言不同，不能覆盖。' : ''}临时运行不写入原稿。程序可访问本机文件和网络。</p>
          ${current.written ? '<p class="ok-text">此版本已写入。</p>' : ''}
          ${validation('样例', current.samples)}${validation('对拍', current.stress)}
          ${current.stress?.failure || current.samples?.failure ? `<label class="kp-evidence"><input type="checkbox" id="kp-evidence" ${withEvidence ? 'checked' : ''}>下次检查和生成附上失败摘录（输入、输出和诊断）</label>
            <div class="kp-actions">${action('revise','带结果补充思路')}</div>` : ''}
          ${stressBox()}`}
      </div>` : ''}</div>`;
  }

  function renderHistory() {
    if (!history.length) return '<div class="kp-side-empty">暂无记录。全库合计保留最近 20 条。</div>';
    return history.map(item => `<div class="kp-hist ${current?.id === item.id ? 'active' : ''}">
        <button class="kp-hist-main" data-history="${esc(item.id)}">
          <span class="kp-hist-title">${legacy ? esc(item.title) : [kinds[item.kind], item.sample, item.stress, item.ready && '可生成'].filter(Boolean).map(esc).join(' · ')}</span>
          <span class="kp-hist-meta">${esc(item.languageLabel || '')} · ${esc(timeText(item.ts))}${item.count ? ' · 决定 ' + item.count : ''}</span>
        </button>
        <button class="icon-btn tiny" data-history-delete="${esc(item.id)}" title="删除" aria-label="删除这条记录">${icon('trash',12)}</button>
      </div>`).join('');
  }

  function render() {
    const disabled = legacy || busy || !C?.problem || !C?.libraryCurrent;
    $('app').innerHTML = `<div class="kp">
      <header class="kp-head"><div class="kp-brand"><span class="kp-logo">${icon('mic',20)}</span>
        <div class="kp-brand-text"><h1>口胡通道</h1><p>检查思路 → 生成与审查 → 临时验证</p></div></div>${renderProblem()}</header>
      <div class="kp-wrap">
        ${C?.libraryCurrent === false ? '<p class="warn-text">题库已切换，请重载窗口。</p>' : ''}
        ${C?.aiConfigured === false ? '<button class="btn small" data-cmd="att.ai.setApiKey">配置 AI</button>' : ''}
        <div class="kp-grid"><main class="kp-main">
        ${legacy ? action('return', '返回本题') : `<section class="kp-card kp-compose">
          <div class="kp-card-head"><label for="kp-narration" class="kp-card-title">用户原意</label>
            <label class="kp-lang">生成语言<select id="kp-lang">${(C?.languages || []).map(item =>
              `<option value="${item.id}" ${item.id === langChoice ? 'selected' : ''}>${esc(item.label)}</option>`).join('')}</select></label></div>
          <textarea id="kp-narration" class="kp-textarea" maxlength="12000" spellcheck="false" placeholder="用自己的话写下步骤、数据结构与边界…">${esc(narration)}</textarea>
          ${current ? items('已确认决定', current.decisions) + `<textarea class="kp-textarea" id="kp-decision" maxlength="12000" aria-label="补充决定" placeholder="补充本轮决定，点检查后确认。修改原意时请说明哪些决定需要替换。">${esc(decision)}</textarea>` : ''}
          <div class="kp-actions">${action('clear','新思路')}<span class="toolbar-spacer"></span>
            ${action('check',current ? '补充并再检查' : '检查思路', disabled, canGenerate() ? 'tonal' : 'primary')}
            ${action('generate','生成代码',disabled || !canGenerate(),'primary')}</div>
          <div class="hint">Ctrl+Enter · 检查思路</div>
        </section>`}
        <div id="kp-status" role="status"></div><section id="kp-output">${renderOutput()}</section>
        </main><aside class="kp-side">
          <div class="kp-side-head"><span class="kp-side-title">${legacy ? '未归属旧记录' : '本题历史'}</span>
            ${history.length ? action('remove',confirmingClear ? '确认清空' : '清空',false,'ghost') : ''}</div>
          <div class="kp-hist-list">${renderHistory()}</div>
          ${action('switch',legacy ? '返回本题' : '查看旧版记录',false,'ghost')}
        </aside></div></div></div>`;
    // textarea 的 HTML 初始换行会被浏览器吞掉，按原文恢复。
    for (const [name, value] of Object.entries({ code, reference: drafts.reference?.code, generator: drafts.generator?.code })) {
      if ($('kp-' + name)) $('kp-' + name).value = value || '';
    }
    autoGrow($('kp-narration'));
    status();
  }

  function status() {
    $('kp-status').innerHTML = busy ? `<div class="kp-card kp-busy"><span class="spinner"></span>${esc(progressText)}
      <button class="btn small" data-action="cancel" id="kp-cancel">取消</button></div>` :
      lastError ? `<div class="kp-card error-card">${esc(lastError)}</div>` : '';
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

  function submit(action, role) {
    if (busy) return;
    if (action === 'check' && !narration.trim()) return addToast('warn', '请先写下原意。');
    if (action === 'generate' && !canGenerate()) return;
    const payload = { type: action, id: current?.id, language: langChoice };
    if (action === 'check' || action === 'generate') Object.assign(payload, { narration, decision, withEvidence });
    else if (action === 'select' || action === 'draft') Object.assign(payload, { role, options: settings });
    else {
      payload.code = code;
      if (action === 'source' || action === 'previous') Object.assign(payload, { type: 'diff', side: action });
      if (action === 'stress' || action === 'replay') Object.assign(payload, { drafts, options: settings, keepReference });
    }
    submitted = true;
    post(payload);
  }

  document.addEventListener('input', event => {
    const el = event.target;
    const key = el.id.slice(3);
    if (busy || submitted) post({ type: 'cancel' });
    if (key === 'narration') { narration = el.value; autoGrow(el); }
    if (key === 'decision') decision = el.value;
    if (key === 'lang') langChoice = el.value;
    if (key === 'evidence') withEvidence = el.checked;
    if (key === 'keep') keepReference = el.checked;
    if (key === 'code') {
      code = el.value;
      $('kp-dirty').hidden = code === current.code;
      if ($('kp-previous')) $('kp-previous').disabled = !current.hasPrevious && current.code === code;
    }
    if (Object.hasOwn(settings, key)) settings[key] = el.valueAsNumber;
    if (Object.hasOwn(roleNames, key)) drafts[key].code = el.value;
    if ($('kp-generate')) $('kp-generate').disabled = !canGenerate();
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && ['kp-narration','kp-decision'].includes(event.target.id)) {
      event.preventDefault();
      submit('check');
    }
  });

  document.addEventListener('toggle', event => {
    if (event.target.id === 'kp-setup' && event.target.isConnected) expanded = event.target.open;
  }, true);

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { action, cmd, history: id, historyDelete } = button.dataset;
    if (action === 'cancel') return post({ type: 'cancel' });
    if (busy) return;
    if (cmd) return post({ type: 'command', name: cmd });
    if (id) return post({ type: 'historyOpen', legacy, id });
    if (historyDelete) return post({ type: 'historyDelete', legacy, id: historyDelete });
    if (!action) return;
    if (action === 'switch' || action === 'return') return post({ type: 'historyList', legacy: !legacy });
    if (action === 'remove') {
      if (confirmingClear) post({ type: 'historyClear', legacy });
      confirmingClear = !confirmingClear;
      return render();
    }
    confirmingClear = false;
    if (action === 'copy') return post({ type: 'copy', text: code });
    if (action === 'new') return post({ type: 'applyCode', code, language: current.language });
    if (action === 'clear') {
      drafts = {};
      choose(null);
      render();
      return $('kp-narration').focus();
    }
    if (action === 'restore') {
      drafts.reference = { ...current.savedReference };
      keepReference = true;
      return render();
    }
    if (action === 'revise') {
      withEvidence = $('kp-evidence').checked = true;
      return $('kp-decision').focus();
    }
    const [op, role] = action.split('-');
    submit(op, role);
  });

  window.addEventListener('message', ({ data: message }) => {
    if (message.type === 'theme') {
      let style = $('att-theme-override');
      if (!style) {
        style = document.createElement('style');
        style.id = 'att-theme-override';
        document.head.appendChild(style);
      }
      style.textContent = ':root{' + (message.css || '') + '}';
      return;
    }
    if (message.type === 'toast') return addToast(message.level, message.message);
    if (message.type === 'init') {
      const state = message.state;
      const reset = !C || C.key !== state.context.key || C.generation !== state.context.generation ||
        C.libraryCurrent !== state.context.libraryCurrent;
      C = state.context;
      submitted = false;
      if (reset) {
        legacy = expanded = busy = false;
        drafts = {};
        choose(state.entry);
      }
      if (!legacy) history = state.history;
      return render();
    }
    if (message.type === 'history') {
      const switched = message.legacy !== legacy;
      history = message.history;
      legacy = message.legacy;
      if (switched || (current && !history.some(item => item.id === current.id))) choose(null);
      return render();
    }
    if (message.type === 'progress') {
      const starting = !busy;
      busy = true;
      progressText = message.message;
      if (starting) render();
      else status();
      return;
    }
    if (!['result','error','draft','cancelled','viewed'].includes(message.type)) return;
    if (message.revision != null && C) C.revision = message.revision;
    busy = submitted = false;
    lastError = message.type === 'error' ? message.message : '';
    if (message.type === 'result') choose(message.entry);
    if (message.type === 'draft') {
      drafts[message.draft.role] = message.draft;
      if (message.draft.role === 'reference') keepReference = message.draft.generated === true;
    }
    if (message.type === 'cancelled') addToast('warn','已取消，未获得新的运行或写入授权。');
    render();
  });

  render();
  post({ type: 'ready' });
})();
