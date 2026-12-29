/* ATT 题目面板前端逻辑：题面 / 测试 / 结果 / AI 四个标签页。无框架、无构建。 */
(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const post = (message) => vscode.postMessage(message);

  const VERDICTS = {
    AC: { label: 'AC', text: '全部通过', cls: 'ok' },
    WA: { label: 'WA', text: '答案错误', cls: 'bad' },
    TLE: { label: 'TLE', text: '超出时限', cls: 'warn' },
    RE: { label: 'RE', text: '运行错误', cls: 'warn' },
    CE: { label: 'CE', text: '编译错误', cls: 'bad' },
    SKIPPED: { label: '—', text: '没有测试', cls: 'muted' },
  };
  const LANG_NAMES = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };

  let S = null; // 扩展推送的完整状态
  let activeTab = 'statement';
  let tests = [];
  let testsDirty = false;
  let testSaveTimer = 0;
  let result = null;
  let ai = null;
  let busy = '';
  let statementKey = null;
  let statementSource = null;
  let aiControlsKey = null;

  const $ = (id) => document.getElementById(id);
  const esc = (value) => window.ATTUtil.escapeHtml(value);

  function cloneTests(list) {
    return (Array.isArray(list) ? list : []).map((item) => ({
      input: String((item && item.input) != null ? item.input : ''),
      output: String((item && item.output) != null ? item.output : ''),
    }));
  }

  // ===== 忙碌条 =====

  function renderBusy() {
    const label = busy || (ai && ai.status === 'start' ? ai.title || 'AI 处理中…' : '');
    const el = $('busy-bar');
    if (!label) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    $('busy-label').textContent = label;
  }

  // ===== 头部 =====

  function isCphUrl(url) {
    return /codeforces\.(?:com|ru)\/(?:contest|gym)\/\d+\/problem\//i.test(String(url || ''));
  }

  function renderHeader() {
    const header = $('header');
    if (!S || S.empty) {
      header.hidden = true;
      header.innerHTML = '';
      return;
    }
    header.hidden = false;
    const diffs = { easy: '简单', medium: '中等', hard: '困难' };
    header.innerHTML = `
      <div class="header-main">
        <div>
          <div class="title-row">
            <h1 class="problem-title">${esc(S.title)}</h1>
            ${S.solved ? '<span class="pill ok">已通过</span>' : ''}
          </div>
          <div class="meta-row">
            <span class="pill diff-${esc(S.difficulty)}">${esc(S.difficultyLabel || diffs[S.difficulty] || '未分级')}</span>
            ${S.group ? `<span class="pill ghost">${esc(S.group)}</span>` : ''}
            <span class="meta">时间 ${esc(S.timeLimitMs)} ms</span>
            <span class="meta">内存 ${esc(S.memoryLimitMB)} MB</span>
            <span class="meta">${esc(S.languageLabel)} · ${esc(S.fileName)}</span>
            ${S.sourceUrl ? `<a class="meta link" href="${esc(S.sourceUrl)}" data-external="1">原题链接 ↗</a>` : ''}
          </div>
        </div>
      </div>
      <div class="header-actions">
        <button class="btn primary" id="btn-run" ${tests.length ? '' : 'disabled'} title="编译并运行全部测试（编辑器内 Ctrl+Alt+R）">▶ 运行全部测试</button>
        <button class="btn" id="btn-compile" title="只做编译检查，错误显示在编辑器与问题面板">仅编译</button>
        ${canAutoSubmit(S.sourceUrl) ? '<button class="btn primary" id="btn-submit" title="用已保存的 Cookie 自动提交到 OJ 并轮询判题结果（Ctrl+Alt+Enter）">▲ 提交判题</button>' : ''}
        ${isCphUrl(S.sourceUrl) ? '<button class="btn" id="btn-cph" title="通过 cph-submit 浏览器扩展提交到 Codeforces">CPH 提交</button>' : ''}
        <button class="btn" id="btn-browser" title="复制代码并打开 OJ 提交页，手动粘贴提交">浏览器提交</button>
        ${S.sourceUrl ? '<button class="btn ghost" id="btn-refetch" title="用爬虫重新抓取题面（Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge，自动翻译）">重新抓取题面</button>' : ''}
      </div>`;
  }

  // ===== 标签页 =====

  function renderTabs() {
    const tabsEl = $('tabs');
    if (!S || S.empty) {
      tabsEl.hidden = true;
      tabsEl.innerHTML = '';
      return;
    }
    const verdictDot = result ? (VERDICTS[result.verdict] || {}).cls : '';
    const tabs = [
      { id: 'statement', label: '题面' },
      { id: 'tests', label: `测试 (${tests.length})` },
      { id: 'result', label: '结果', dot: verdictDot && verdictDot !== 'muted' ? verdictDot : '' },
      {
        id: 'ai',
        label: ai && ai.status === 'start' ? 'AI 生成中…' : 'AI 助手',
        dot: ai && ai.status === 'done' ? 'ok' : ai && ai.status === 'error' ? 'bad' : '',
      },
    ];
    tabsEl.hidden = false;
    tabsEl.innerHTML = tabs
      .map(
        (tab) =>
          `<button class="tab ${activeTab === tab.id ? 'active' : ''}" data-tab="${tab.id}">${esc(tab.label)}${
            tab.dot ? `<span class="dot ${tab.dot}"></span>` : ''
          }</button>`,
      )
      .join('');
  }

  function renderActivePanel() {
    const map = { statement: 'tab-statement', tests: 'tab-tests', result: 'tab-result', ai: 'tab-ai' };
    Object.keys(map).forEach((name) => {
      $(map[name]).hidden = name !== activeTab;
    });
    if (activeTab === 'statement') ensureStatement();
    else if (activeTab === 'tests') renderTests();
    else if (activeTab === 'result') renderResult();
    else if (activeTab === 'ai') renderAiTab();
  }

  // ===== 题面 =====

  function ensureStatement() {
    const el = $('tab-statement');
    if (!S || S.empty) {
      el.innerHTML = '';
      statementKey = null;
      statementSource = null;
      return;
    }
    if (statementKey === S.key && statementSource === S.statementMarkdown) return;
    statementKey = S.key;
    statementSource = S.statementMarkdown;
    const markdown = String(S.statementMarkdown || '');
    if (window.ATTRichText && typeof window.ATTRichText.render === 'function') {
      el.innerHTML = window.ATTRichText.render(markdown);
    } else {
      el.innerHTML = `<pre class="code-block">${esc(markdown)}</pre>`;
    }
  }

  // ===== 测试 =====

  function autoGrow(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(Math.max(el.scrollHeight + 2, 44), 320) + 'px';
  }

  function renderTests() {
    const el = $('tab-tests');
    const cards = tests
      .map(
        (test, index) => `
        <div class="test-card" data-index="${index}">
          <div class="test-head">
            <span class="test-title">测试 #${index + 1}</span>
            <span class="test-actions">
              <button class="btn tiny" data-action="run" data-index="${index}" title="只运行这一组">运行此例</button>
              <button class="btn tiny danger" data-action="delete" data-index="${index}" title="删除这组测试">删除</button>
            </span>
          </div>
          <div class="io-grid">
            <label class="io"><span>输入</span><textarea data-index="${index}" data-field="input" spellcheck="false" rows="3">${esc(test.input)}</textarea></label>
            <label class="io"><span>期望输出</span><textarea data-index="${index}" data-field="output" spellcheck="false" rows="3">${esc(test.output)}</textarea></label>
          </div>
        </div>`,
      )
      .join('');

    el.innerHTML = `
      <div class="toolbar">
        <button class="btn primary small" id="t-run-all" ${tests.length ? '' : 'disabled'}>▶ 运行全部</button>
        <button class="btn small" id="t-add">+ 添加测试</button>
        <button class="btn small" id="t-save" ${testsDirty ? '' : 'disabled'}>保存测试</button>
        <span class="hint ${testsDirty ? 'dirty' : ''}" id="t-hint">${testsDirty ? '有未保存的修改（运行时会自动保存）' : '编辑会自动保存到工作目录的 tests.json'}</span>
      </div>
      ${
        tests.length
          ? `<div class="test-list">${cards}</div>`
          : '<div class="placeholder">还没有测试用例。<br>点「+ 添加测试」手动写一组，或在「AI 助手」里用「AI 造测试数据」追加 5 组；也可以让 Competitive Companion 重新发送题目来刷新样例。</div>'
      }`;

    el.querySelectorAll('textarea').forEach((textarea) => {
      autoGrow(textarea);
      textarea.addEventListener('input', () => autoGrow(textarea));
    });
    updateDirtyUi();
  }

  function updateDirtyUi() {
    const hint = $('t-hint');
    const save = $('t-save');
    if (hint) {
      hint.textContent = testsDirty ? '有未保存的修改（运行时自动保存）' : '编辑会自动保存到工作目录的 tests.json';
      hint.className = `hint ${testsDirty ? 'dirty' : ''}`;
    }
    if (save) save.disabled = !testsDirty;
  }

  function scheduleSave() {
    testsDirty = true;
    updateDirtyUi();
    renderTabs();
    window.clearTimeout(testSaveTimer);
    testSaveTimer = window.setTimeout(() => flushSave(false), 500);
  }

  function flushSave(announce) {
    window.clearTimeout(testSaveTimer);
    testSaveTimer = 0;
    if (!testsDirty && !announce) return;
    post({ type: 'saveTests', tests: cloneTests(tests), announce: !!announce });
    testsDirty = false;
    updateDirtyUi();
    renderTabs();
  }

  // ===== 结果 =====

  function shorten(text, max) {
    const value = String(text == null ? '' : text);
    return value.length > max ? value.slice(0, max - 1) + '…' : value;
  }

  function diffHint(expected, actual) {
    const exp = String(expected == null ? '' : expected);
    const act = String(actual == null ? '' : actual);
    if (exp === act) return '';
    const e = exp.split('\n');
    const a = act.split('\n');
    const n = Math.max(e.length, a.length);
    for (let i = 0; i < n; i++) {
      if (e[i] === a[i]) continue;
      if (e[i] === undefined) return `多输出了第 ${i + 1} 行`;
      if (a[i] === undefined) return `缺少第 ${i + 1} 行输出`;
      return `第 ${i + 1} 行不同：期望「${shorten(e[i], 22)}」实际「${shorten(a[i], 22)}」`;
    }
    return '输出不同';
  }

  function ioBlock(title, text, cls) {
    const value = String(text == null ? '' : text);
    const body = value === '' ? '<span class="empty-output">（空）</span>' : esc(value);
    return `<div class="io-block ${cls || ''}"><div class="io-label">${esc(title)}</div><pre class="code-block">${body}</pre></div>`;
  }

  function caseCard(item, limitMs) {
    const failed = !item.pass;
    let chip;
    if (item.pass) chip = '<span class="chip ok">PASS</span>';
    else if (item.timeOut) chip = '<span class="chip warn">TLE</span>';
    else if (item.exitCode !== 0) chip = '<span class="chip warn">RE</span>';
    else chip = '<span class="chip bad">WA</span>';

    const parts = [];
    parts.push(ioBlock('输入', item.input));
    if (item.timeOut) {
      parts.push(`<div class="note warn">超出时限（限时 ${esc(limitMs)} ms）${item.exitCode !== 0 ? ` · 退出码 ${esc(item.exitCode)}` : ''}</div>`);
    } else if (item.exitCode !== 0) {
      parts.push(`<div class="note bad">程序退出码 ${esc(item.exitCode)}${item.signal ? `（信号 ${esc(item.signal)}）` : ''}</div>`);
    }
    if (item.pass) {
      parts.push(ioBlock('输出', item.actual, 'good'));
    } else {
      parts.push(ioBlock('期望输出', item.expected));
      parts.push(ioBlock('实际输出', item.actual, 'bad'));
    }
    if (item.stderr) parts.push(ioBlock('stderr', item.stderr));
    if (item.truncated) parts.push('<div class="note muted">输出超过 2MB，已截断</div>');

    const hint = failed ? `<span class="case-hint">${esc(diffHint(item.expected, item.actual))}</span>` : '';
    return `<details class="case-card ${item.pass ? 'pass' : 'fail'}" ${failed ? 'open' : ''}>
      <summary><span class="case-index">#${item.index + 1}</span>${chip}<span class="case-time">${esc(item.timeMs)} ms</span>${hint}</summary>
      <div class="case-body">${parts.join('')}</div>
    </details>`;
  }

  function renderResult() {
    const el = $('tab-result');
    if (!result) {
      el.innerHTML = `<div class="placeholder">还没有运行结果。<br>在编辑器里按 <kbd>Ctrl+Alt+R</kbd>，或点上方「运行全部测试」/「仅编译」。</div>`;
      return;
    }
    const info = VERDICTS[result.verdict] || { label: result.verdict || '—', text: '', cls: 'muted' };
    const kindLabel = result.kind === 'compile' ? '编译检查' : result.singleIndex != null ? `单测 #${result.singleIndex + 1}` : '运行全部测试';
    const parts = [];
    parts.push(`<div class="result-summary">
      <span class="verdict ${info.cls}">${esc(info.label)}</span>
      <span class="verdict-text">${esc(info.text)}</span>
      ${result.kind === 'compile' ? '' : `<span class="meta">通过 ${esc(result.passed)}/${esc(result.total)}</span><span class="meta">总耗时 ${esc(result.timeMs)} ms</span>`}
      <span class="meta">${esc(LANG_NAMES[result.language] || result.language || '')}</span>
      <span class="meta">限时 ${esc(result.timeLimitMs)} ms · 内存 ${esc(result.memoryLimitMB)} MB</span>
      <span class="result-kind">${esc(kindLabel)}</span>
    </div>`);
    if (result.compileError) {
      parts.push(`<div class="card error-card"><div class="card-title">编译错误</div><pre class="code-block error-text">${esc(result.compileError)}</pre></div>`);
    }
    if (Array.isArray(result.cases) && result.cases.length) {
      parts.push(result.cases.map((item) => caseCard(item, result.timeLimitMs)).join(''));
    } else if (!result.compileError) {
      parts.push('<div class="placeholder">没有测试用例。</div>');
    }
    el.innerHTML = parts.join('');
  }

  // ===== AI =====

  function renderAiTab() {
    const el = $('tab-ai');
    if (!S || S.empty) {
      el.innerHTML = '';
      return;
    }
    const key = `${S.key}|${S.aiConfigured ? 1 : 0}`;
    if (aiControlsKey === key) {
      updateAiOutput();
      return;
    }
    aiControlsKey = key;
    el.innerHTML = `
      <div class="ai-controls">
        ${
          S.aiConfigured
            ? ''
            : '<div class="callout">尚未配置 AI：点击左下角状态栏的「AI 未配置」，或运行命令「ATT: 设置 AI API Key」。配置后可使用提示、找错、题解、造测试与口胡生成。</div>'
        }
        <div class="ai-row">
          <button class="btn small" data-ai="hint" data-level="1" title="只给关键观察与算法方向">提示 · 方向</button>
          <button class="btn small" data-ai="hint" data-level="2" title="给出状态定义 / 转移 / 贪心策略等步骤">提示 · 步骤</button>
          <button class="btn small" data-ai="hint" data-level="3" title="给出伪代码，仍不给完整可提交代码">提示 · 伪代码</button>
          <button class="btn small" data-ai="editorial" title="题意 / 关键观察 / 算法 / 正确性 / 复杂度 / 易错点 / 参考代码">AI 题解</button>
          <button class="btn small" data-ai="generateTests" title="让 AI 追加 5 组可核对的测试到「测试」标签页">AI 造测试数据</button>
          <button class="btn small" data-ai="translate" title="把题面翻译为简体中文并写回题目">AI 翻译题面</button>
        </div>
        <div class="ai-row">
          <input id="ai-input" class="text-input" placeholder="错误症状（给「AI 找错」）或想问 AI 的问题… 回车直接提问" spellcheck="false" />
          <button class="btn small" data-ai="debug" title="结合错误症状定位 bug、给反例与最小修改">AI 找错</button>
          <button class="btn small primary" data-ai="ask" title="结合题面与当前代码提问">问 AI</button>
        </div>
        <div class="ai-row kouhu-row">
          <textarea id="kouhu-input" class="text-input" rows="3" spellcheck="false" placeholder="口胡生成：用一段话写下你的完整思路。助手会按口述生成当前语言（${esc(S.languageLabel)}）的代码，并独立审查有没有擅自补全思路。"></textarea>
          <button class="btn small" data-kouhu="1" title="口述思路 → 生成代码 + 独立审查">口胡生成代码</button>
        </div>
      </div>
      <div id="ai-output" class="ai-output"></div>`;
    updateAiOutput();
  }

  function updateAiOutput() {
    const el = $('ai-output');
    if (!el) return;
    if (!ai) {
      el.innerHTML =
        '<div class="placeholder">AI 输出会显示在这里。<br>卡住时先点「提示 · 方向」，还不够再逐级升级到伪代码；「口胡生成」会把你的口述变成代码，并单独审查是否擅自补全了思路。</div>';
      return;
    }
    if (ai.status === 'start') {
      el.innerHTML = `<div class="ai-status"><span class="spinner"></span>${esc(ai.title || 'AI 处理中…')}</div>`;
      return;
    }
    if (ai.status === 'error') {
      el.innerHTML = `<div class="ai-title">${esc(ai.title || 'AI')}</div><div class="error-box"><strong>失败：</strong>${esc(ai.error || '未知错误')}</div>`;
      return;
    }
    const markdown = String(ai.markdown || '');
    const html = window.ATTRichText && typeof window.ATTRichText.render === 'function' ? window.ATTRichText.render(markdown) : `<pre class="code-block">${esc(markdown)}</pre>`;
    const actions = ai.code
      ? `<div class="ai-code-actions"><button class="btn primary small" data-apply="1">应用到新文件</button><button class="btn small" data-copy="1">复制代码</button></div>`
      : '';
    el.innerHTML = `<div class="ai-title">${esc(ai.title || 'AI')}</div><div class="markdown-body">${html}</div>${actions}`;
  }

  // ===== 空状态 =====

  function renderEmpty() {
    const s = (S && S.stats) || { solved: 0, total: 0, todayRuns: 0, streakDays: 0 };
    const comp = (S && S.companion) || { running: false, port: 27121, error: '' };
    const compClass = comp.running ? 'ok' : comp.error ? 'bad' : 'muted';
    const compText = comp.running
      ? `运行中：http://127.0.0.1:${comp.port}/（Competitive Companion 点「+」即可发题）`
      : comp.error
        ? `启动失败（端口 ${comp.port}）：${comp.error}`
        : '未启动（可在设置 att.companion.enabled 中开启）';

    $('empty').innerHTML = `
      <div class="hero">
        <div class="hero-logo">ATT</div>
        <h1>算法训练助手</h1>
        <p class="hero-sub">Competitive Companion 一键拉题 · 样例与自定义测试 · CPH 提交 · 爬题 · AI 教练</p>
        <div class="hero-actions">
          <button class="btn primary" data-cmd="att.crawl">爬取题目</button>
          <button class="btn" data-cmd="att.openProblem">打开题目…</button>
          <button class="btn" data-cmd="att.randomProblem">随机一题</button>
          <button class="btn" data-cmd="att.importProblems">导入题目 JSON</button>
        </div>
        <div class="hero-stats">
          <div class="stat"><b>${esc(s.total)}</b><span>我的题目</span></div>
          <div class="stat"><b>${esc(s.solved)}</b><span>已通过</span></div>
          <div class="stat"><b>${esc(s.todayRuns)}</b><span>今日运行</span></div>
          <div class="stat"><b>${esc(s.streakDays)}</b><span>连续天数</span></div>
        </div>
        <div class="hero-companion ${compClass}">Companion 接收器：${esc(compText)}</div>
        <div class="hero-tips">
          <p>1. 浏览器安装 Competitive Companion，打开题目页点「+」：题目会自动保存到「我的题目」，并打开 <code>main.cpp</code> 与题面面板。</p>
          <p>2. 在编辑器里按 <kbd>Ctrl+Alt+R</kbd> 运行全部测试，<kbd>Ctrl+Alt+Enter</kbd> 走 CPH 提交，<kbd>Ctrl+Alt+H</kbd> 要一级提示。</p>
          <p>3. 没有 Companion 也可以直接爬取 Codeforces / 洛谷题目，或导入 JSON 题库；已有 CPH / cph-add-tool 的 <code>.cph</code> 工作区可直接打开使用。</p>
        </div>
      </div>`;
  }

  // ===== 整体渲染 =====

  function renderAll() {
    if (!S) return;
    renderBusy();
    if (S.empty) {
      $('header').hidden = true;
      $('tabs').hidden = true;
      $('body').hidden = true;
      $('empty').hidden = false;
      renderEmpty();
      return;
    }
    $('empty').hidden = true;
    $('body').hidden = false;
    renderHeader();
    renderTabs();
    renderActivePanel();
  }

  // ===== Toast =====

  function addToast(level, message) {
    const container = $('toasts');
    const el = document.createElement('div');
    el.className = `toast ${level || 'ok'}`;
    el.textContent = String(message || '');
    container.appendChild(el);
    while (container.children.length > 3) container.removeChild(container.firstChild);
    window.setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3600);
  }

  // ===== 动作 =====

  function runAll() {
    if (!tests.length) return;
    flushSave(false);
    post({ type: 'run' });
  }

  function runSingle(index) {
    flushSave(false);
    post({ type: 'run', index });
  }

  function askAi(action, extra) {
    post({ type: 'ai', action, payload: extra || {} });
  }

  // ===== 事件绑定（委托到静态容器上） =====

  function canAutoSubmit(url) {
    return /codeforces\.(?:com|ru)|luogu\.|atcoder\.jp|nowcoder\.com|qoj\.ac|hdu\.edu\.cn/i.test(String(url || ''));
  }

  function bindEvents() {
    $('header').addEventListener('click', (event) => {
      const anchor = event.target.closest('a[data-external]');
      if (anchor) {
        event.preventDefault();
        post({ type: 'openExternal', url: anchor.href });
        return;
      }
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.id === 'btn-run') runAll();
      else if (btn.id === 'btn-compile') post({ type: 'compile' });
      else if (btn.id === 'btn-submit') post({ type: 'submit', method: 'auto' });
      else if (btn.id === 'btn-cph') post({ type: 'submit', method: 'cph' });
      else if (btn.id === 'btn-browser') post({ type: 'submit', method: 'browser' });
      else if (btn.id === 'btn-refetch') post({ type: 'refetch' });
    });

    $('tabs').addEventListener('click', (event) => {
      const tab = event.target.closest('button[data-tab]');
      if (!tab) return;
      activeTab = tab.dataset.tab;
      renderTabs();
      renderActivePanel();
    });

    $('tab-statement').addEventListener('click', (event) => {
      const anchor = event.target.closest('a[href]');
      if (!anchor) return;
      event.preventDefault();
      post({ type: 'openExternal', url: anchor.href });
    });

    const testsEl = $('tab-tests');
    testsEl.addEventListener('input', (event) => {
      const target = event.target;
      if (!target || target.tagName !== 'TEXTAREA') return;
      const index = Number(target.dataset.index);
      const field = target.dataset.field;
      if (!Number.isInteger(index) || !tests[index] || (field !== 'input' && field !== 'output')) return;
      tests[index][field] = target.value;
      scheduleSave();
    });
    testsEl.addEventListener('click', (event) => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.id === 't-run-all') return runAll();
      if (btn.id === 't-add') {
        tests.push({ input: '', output: '' });
        testsDirty = true;
        renderTests();
        const areas = testsEl.querySelectorAll('.test-card:last-child textarea');
        if (areas.length) areas[0].focus();
        scheduleSave();
        return;
      }
      if (btn.id === 't-save') return flushSave(true);
      const action = btn.dataset.action;
      const index = Number(btn.dataset.index);
      if (action === 'run' && tests[index]) return runSingle(index);
      if (action === 'delete' && tests[index]) {
        tests.splice(index, 1);
        testsDirty = true;
        renderTests();
        renderTabs();
        renderHeader();
        scheduleSave();
      }
    });

    const aiEl = $('tab-ai');
    aiEl.addEventListener('click', (event) => {
      const anchor = event.target.closest('a[href]');
      if (anchor) {
        event.preventDefault();
        post({ type: 'openExternal', url: anchor.href });
        return;
      }
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.dataset.apply) {
        post({ type: 'applyCode', code: (ai && ai.code) || '', language: S ? S.language : 'cpp' });
        return;
      }
      if (btn.dataset.copy) {
        post({ type: 'copy', text: (ai && ai.code) || '' });
        return;
      }
      if (btn.dataset.kouhu) {
        const textarea = $('kouhu-input');
        const narration = textarea ? textarea.value.trim() : '';
        if (!narration) {
          addToast('warn', '请先写下你的口述思路');
          if (textarea) textarea.focus();
          return;
        }
        post({ type: 'kouhu', narration });
        return;
      }
      const action = btn.dataset.ai;
      if (!action) return;
      if (action === 'hint') {
        askAi('hint', { level: Number(btn.dataset.level) || 1 });
      } else if (action === 'debug') {
        askAi('debug', { symptom: ($('ai-input') && $('ai-input').value.trim()) || '' });
      } else if (action === 'ask') {
        const question = ($('ai-input') && $('ai-input').value.trim()) || '';
        if (!question) {
          addToast('warn', '请先输入要问的问题');
          if ($('ai-input')) $('ai-input').focus();
          return;
        }
        askAi('ask', { question });
      } else if (action === 'editorial') {
        askAi('editorial');
      } else if (action === 'translate') {
        askAi('translate');
      } else if (action === 'generateTests') {
        askAi('generateTests');
      }
    });
    aiEl.addEventListener('keydown', (event) => {
      const target = event.target;
      if (!target || target.id !== 'ai-input' || event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      const question = String(target.value || '').trim();
      if (!question) return;
      askAi('ask', { question });
    });

    $('empty').addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-cmd]');
      if (btn) post({ type: 'command', name: btn.dataset.cmd });
    });
  }

  // ===== 扩展消息 =====

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'state': {
        const prevKey = S ? (S.empty ? '__empty__' : S.key) : null;
        S = message.state;
        const newKey = S.empty ? '__empty__' : S.key;
        if (newKey !== prevKey) {
          activeTab = 'statement';
          statementKey = null;
          statementSource = null;
          aiControlsKey = null;
          tests = cloneTests(S.tests);
          testsDirty = false;
          window.clearTimeout(testSaveTimer);
          testSaveTimer = 0;
          result = S.result || null;
          ai = S.ai || null;
        } else if (!S.empty) {
          if (!testsDirty) tests = cloneTests(S.tests);
          result = S.result || null;
          if (S.ai) ai = S.ai;
          if (tests.length !== (S.tests || []).length) renderTabs();
        }
        busy = S.busy || '';
        renderAll();
        break;
      }
      case 'result':
        result = message.result;
        if (S && !S.empty && result && result.key === S.key) activeTab = 'result';
        renderAll();
        break;
      case 'tests':
        tests = cloneTests(message.tests);
        testsDirty = false;
        window.clearTimeout(testSaveTimer);
        testSaveTimer = 0;
        renderHeader();
        renderTabs();
        if (activeTab === 'tests') renderTests();
        break;
      case 'toast':
        addToast(message.level, message.message);
        break;
      case 'busy':
        busy = message.busy || '';
        renderBusy();
        break;
      case 'ai':
        ai = message.ai;
        if (ai && ai.status === 'start' && S && !S.empty) {
          activeTab = 'ai';
          renderTabs();
        }
        renderBusy();
        if (activeTab === 'ai') updateAiOutput();
        renderTabs();
        break;
      case 'showTab':
        activeTab = message.tab;
        renderTabs();
        renderActivePanel();
        break;
      default:
        break;
    }
  });

  bindEvents();
  post({ type: 'ready' });
})();
