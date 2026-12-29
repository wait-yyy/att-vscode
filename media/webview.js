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

  function canAutoSubmit() {
    if (S && typeof S.autoSubmit === 'boolean') return S.autoSubmit;
    return /codeforces\.(?:com|ru)|luogu\.|atcoder\.jp|nowcoder\.com|qoj\.ac|hdu\.edu\.cn/i.test(String((S && S.sourceUrl) || ''));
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
    const sourceUrl = String(S.sourceUrl || '');
    const hasUrl = !!sourceUrl;
    const auto = canAutoSubmit();
    const isCph = isCphUrl(sourceUrl);
    const ojName = S.ojLabel || 'OJ';
    const canRun = tests.length > 0;

    const metaPrefix = S.group && S.group !== ojName ? `<span class="pill ghost">${esc(S.group)}</span>` : '';
    const ojPill = S.ojLabel ? `<span class="pill ghost">${esc(S.ojLabel)}</span>` : '';

    // 主操作：运行测试 + 提交（自动判题或浏览器提交），其余收进「更多」菜单
    let submitBtn = '';
    if (hasUrl) {
      submitBtn = auto
        ? `<button class="btn accent" id="btn-submit" title="用已保存的 Cookie 自动提交到 ${esc(ojName)} 并轮询判题结果（Ctrl+Alt+Enter）"><span class="ico">▲</span>提交判题</button>`
        : `<button class="btn" id="btn-browser" title="复制代码并打开 ${esc(ojName)} 提交页，手动粘贴提交"><span class="ico">↗</span>浏览器提交</button>`;
    }

    const menuItems = [];
    menuItems.push(['compile', '仅编译检查', '只检查语法与编译错误，不运行测试']);
    if (hasUrl) menuItems.push(['refetch', '重新抓取题面', '用爬虫刷新题面、样例并自动翻译']);
    if (hasUrl && auto) menuItems.push(['browser', '浏览器提交（复制代码）', '打开提交页手动粘贴代码']);
    if (hasUrl && isCph) menuItems.push(['cph', 'CPH 提交', '通过 cph-submit 浏览器扩展提交到 Codeforces']);
    if (hasUrl) menuItems.push(['cookie', `设置 ${ojName} 登录 Cookie`, '用于 Cookie 自动提交，保存在 VS Code 安全存储']);
    if (hasUrl) menuItems.push(['openExternal', '打开原题页面', sourceUrl]);

    header.innerHTML = `
      <div class="header-top">
        <div class="header-titles">
          <div class="title-row">
            <h1 class="problem-title">${esc(S.title)}</h1>
            ${S.solved ? '<span class="pill ok">已通过</span>' : ''}
          </div>
          <div class="meta-row">
            <span class="pill diff-${esc(S.difficulty)}">${esc(S.difficultyLabel || diffs[S.difficulty] || '未分级')}</span>
            ${metaPrefix}
            ${ojPill}
            <span class="meta">时间 ${esc(S.timeLimitMs)} ms</span>
            <span class="meta">内存 ${esc(S.memoryLimitMB)} MB</span>
            <span class="meta">${esc(S.languageLabel)} · ${esc(S.fileName)}</span>
            ${hasUrl ? `<a class="meta link" href="${esc(sourceUrl)}" data-external="1">原题 ↗</a>` : ''}
          </div>
        </div>
        <div class="header-tools">
          <div class="menu-wrap">
            <button class="icon-btn" id="btn-more" title="更多操作" aria-haspopup="menu" aria-expanded="false">⋯</button>
            <div class="menu" id="more-menu" role="menu" hidden>
              ${menuItems
                .map(
                  ([id, label, title]) =>
                    `<button class="menu-item" role="menuitem" data-menu="${id}" title="${esc(title)}">${esc(label)}</button>`,
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>
      <div class="action-bar">
        <button class="btn primary" id="btn-run" ${canRun ? '' : 'disabled'} title="编译并运行全部测试（Ctrl+Alt+R）"><span class="ico">▶</span>运行测试${tests.length ? `<span class="btn-count">${tests.length}</span>` : ''}</button>
        ${submitBtn}
      </div>`;
  }

  function closeMenu() {
    const menu = $('more-menu');
    const btn = $('btn-more');
    if (menu && !menu.hidden) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function toggleMenu(event) {
    if (event) event.stopPropagation();
    const menu = $('more-menu');
    const btn = $('btn-more');
    if (!menu) return;
    menu.hidden = !menu.hidden;
    if (btn) btn.setAttribute('aria-expanded', menu.hidden ? 'false' : 'true');
  }

  function handleMenuAction(action) {
    closeMenu();
    if (action === 'compile') post({ type: 'compile' });
    else if (action === 'refetch') post({ type: 'refetch' });
    else if (action === 'browser') post({ type: 'submit', method: 'browser' });
    else if (action === 'cph') post({ type: 'submit', method: 'cph' });
    else if (action === 'cookie') post({ type: 'command', name: 'att.setCookies', oj: (S && S.oj) || '' });
    else if (action === 'openExternal' && S && S.sourceUrl) post({ type: 'openExternal', url: S.sourceUrl });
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
      { id: 'tests', label: '测试', badge: tests.length ? String(tests.length) : '' },
      { id: 'result', label: '结果', dot: verdictDot && verdictDot !== 'muted' ? verdictDot : '' },
      {
        id: 'ai',
        label: 'AI 助手',
        dot: ai && ai.status === 'done' ? 'ok' : ai && ai.status === 'error' ? 'bad' : '',
      },
    ];
    tabsEl.hidden = false;
    tabsEl.innerHTML = tabs
      .map(
        (tab) =>
          `<button class="tab ${activeTab === tab.id ? 'active' : ''}" data-tab="${tab.id}">${esc(tab.label)}${
            tab.badge ? `<span class="tab-badge">${esc(tab.badge)}</span>` : ''
          }${tab.dot ? `<span class="dot ${tab.dot}"></span>` : ''}</button>`,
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
    el.style.height = Math.min(Math.max(el.scrollHeight + 2, 40), 300) + 'px';
  }

  function renderTests() {
    const el = $('tab-tests');
    const cards = tests
      .map(
        (test, index) => `
        <div class="test-card" data-index="${index}">
          <div class="test-head">
            <span class="test-title">#${index + 1}</span>
            <span class="test-actions">
              <button class="btn tiny" data-action="run" data-index="${index}" title="只运行这一组">▶ 运行此例</button>
              <button class="btn tiny ghost danger" data-action="delete" data-index="${index}" title="删除这组测试">删除</button>
            </span>
          </div>
          <div class="io-grid">
            <label class="io"><span class="io-name">输入</span><textarea data-index="${index}" data-field="input" spellcheck="false" rows="2">${esc(test.input)}</textarea></label>
            <label class="io"><span class="io-name">期望输出</span><textarea data-index="${index}" data-field="output" spellcheck="false" rows="2">${esc(test.output)}</textarea></label>
          </div>
        </div>`,
      )
      .join('');

    el.innerHTML = `
      <div class="toolbar">
        <button class="btn primary small" id="t-run-all" ${tests.length ? '' : 'disabled'}>▶ 运行全部</button>
        <button class="btn small" id="t-add">+ 添加测试</button>
        <span class="toolbar-spacer"></span>
        <span class="hint" id="t-hint">编辑自动保存到工作目录的 tests.json</span>
      </div>
      ${
        tests.length
          ? `<div class="test-list">${cards}</div>`
          : `<div class="placeholder">
              <div class="placeholder-title">还没有测试用例</div>
              <div class="placeholder-sub">点下方按钮手动添加，或用 Companion / 爬题补充样例；也可以在「AI 助手」里让 AI 造测试数据。</div>
              <button class="btn small" id="t-add-empty">+ 添加第一组测试</button>
            </div>`
      }`;

    el.querySelectorAll('textarea').forEach((textarea) => {
      autoGrow(textarea);
      textarea.addEventListener('input', () => autoGrow(textarea));
    });
    updateDirtyUi();
  }

  function updateDirtyUi() {
    const hint = $('t-hint');
    if (hint) {
      hint.textContent = testsDirty ? '有未保存的修改（运行时会自动保存）' : '编辑自动保存到 tests.json';
      hint.className = `hint ${testsDirty ? 'dirty' : ''}`;
    }
  }

  function scheduleSave() {
    testsDirty = true;
    updateDirtyUi();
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
  }

  function addTest() {
    tests.push({ input: '', output: '' });
    testsDirty = true;
    renderHeader();
    renderTabs();
    renderTests();
    const areas = $('tab-tests').querySelectorAll('.test-card:last-child textarea');
    if (areas.length) {
      autoGrow(areas[0]);
      areas[0].focus();
    }
    scheduleSave();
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
      el.innerHTML = `<div class="placeholder">
        <div class="placeholder-title">还没有运行结果</div>
        <div class="placeholder-sub">在编辑器按 <kbd>Ctrl+Alt+R</kbd>，或点上方「运行测试」，也可以只做「仅编译检查」。</div>
      </div>`;
      return;
    }
    const info = VERDICTS[result.verdict] || { label: result.verdict || '—', text: '', cls: 'muted' };
    const kindLabel = result.kind === 'compile' ? '编译检查' : result.singleIndex != null ? `单测 #${result.singleIndex + 1}` : '运行全部测试';
    const isCompile = result.kind === 'compile';
    const parts = [];
    parts.push(`<div class="result-summary">
      <div class="result-main">
        <span class="verdict ${info.cls}">${esc(info.label)}</span>
        <div class="result-text">
          <div class="verdict-text">${esc(info.text)}</div>
          <div class="result-kind">${esc(kindLabel)}</div>
        </div>
      </div>
      <div class="result-metrics">
        ${isCompile ? '' : `<span>通过 ${esc(result.passed)}/${esc(result.total)}</span><span>总耗时 ${esc(result.timeMs)} ms</span>`}
        <span>${esc(LANG_NAMES[result.language] || result.language || '')}</span>
        <span>限时 ${esc(result.timeLimitMs)} ms · 内存 ${esc(result.memoryLimitMB)} MB</span>
      </div>
      <div class="result-actions">
        <button class="btn small" id="r-run" title="重新运行全部测试">▶ 再运行</button>
      </div>
    </div>`);
    if (result.compileError) {
      parts.push(`<div class="card error-card"><div class="card-title">编译错误</div><pre class="code-block error-text">${esc(result.compileError)}</pre></div>`);
    }
    if (Array.isArray(result.cases) && result.cases.length) {
      parts.push(result.cases.map((item) => caseCard(item, result.timeLimitMs)).join(''));
    } else if (!result.compileError) {
      parts.push('<div class="placeholder"><div class="placeholder-title">没有测试用例</div></div>');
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
      <div class="ai-panel">
        ${
          S.aiConfigured
            ? ''
            : `<div class="callout ai-callout">
                <div>尚未配置 AI API Key。配置后可使用提示、题解、找错、造数据、口胡生成，爬题时也会优先用 AI 翻译成中文。</div>
                <button class="btn small primary" data-cmd="att.ai.setApiKey">设置 API Key</button>
              </div>`
        }
        <section class="ai-group">
          <div class="ai-group-title">分级提示 <span>（由浅入深，尽量不直接剧透完整做法）</span></div>
          <div class="segmented" role="group" aria-label="提示级别">
            <button class="seg-btn" data-ai="hint" data-level="1" title="只给关键观察与算法方向">方向</button>
            <button class="seg-btn" data-ai="hint" data-level="2" title="给出状态定义 / 转移 / 贪心策略等步骤">步骤</button>
            <button class="seg-btn" data-ai="hint" data-level="3" title="给出伪代码，仍不给完整可提交代码">伪代码</button>
          </div>
        </section>
        <section class="ai-group">
          <div class="ai-group-title">一键生成</div>
          <div class="ai-row">
            <button class="btn small" data-ai="editorial" title="题意 / 关键观察 / 算法 / 正确性 / 复杂度 / 易错点 / 参考代码">AI 题解</button>
            <button class="btn small" data-ai="generateTests" title="让 AI 追加 5 组可核对的测试到「测试」标签页">AI 造测试数据</button>
            <button class="btn small" data-ai="translate" title="把题面翻译为简体中文并写回题目">AI 翻译题面</button>
          </div>
        </section>
        <section class="ai-group">
          <div class="ai-group-title">提问 / 找错</div>
          <div class="ai-row ask-row">
            <input id="ai-input" class="text-input" placeholder="想问 AI 的问题，或错误症状…（回车直接提问）" spellcheck="false" />
            <button class="btn small primary" data-ai="ask" title="结合题面与当前代码提问">问 AI</button>
            <button class="btn small" data-ai="debug" title="结合错误症状定位 bug、给反例与最小修改">AI 找错</button>
          </div>
        </section>
        <section class="ai-group">
          <div class="ai-group-title">口胡生成 <span>（口述思路 → 生成代码 + 独立审查）</span></div>
          <div class="ai-row kouhu-row">
            <textarea id="kouhu-input" class="text-input" rows="3" spellcheck="false" placeholder="用一段话写下你的完整思路。助手会按口述生成当前语言（${esc(S.languageLabel)}）的代码，并独立审查有没有擅自补全思路。"></textarea>
            <button class="btn small" data-kouhu="1" title="口述思路 → 生成代码 + 独立审查">口胡生成代码</button>
          </div>
        </section>
      </div>
      <div id="ai-output" class="ai-output"></div>`;
    updateAiOutput();
  }

  function updateAiOutput() {
    const el = $('ai-output');
    if (!el) return;
    if (!ai) {
      el.innerHTML =
        '<div class="placeholder"><div class="placeholder-title">AI 输出会显示在这里</div><div class="placeholder-sub">卡住时先点「方向」，还不够再逐级升级到步骤与伪代码；「口胡生成」会把你的口述变成代码，并单独审查是否擅自补全了思路。</div></div>';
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
        <div class="hero-head">
          <div class="hero-logo">ATT</div>
          <div class="hero-titles">
            <h1>算法训练助手</h1>
            <p class="hero-sub">Companion 拉题 · 样例与自定义测试 · Cookie 自动提交 · 多 OJ 爬题 · AI 教练</p>
          </div>
        </div>
        <div class="hero-actions">
          <button class="btn primary" data-cmd="att.crawl">＋ 爬取题目</button>
          <button class="btn" data-cmd="att.openProblem">打开题目…</button>
          <button class="btn" data-cmd="att.randomProblem">随机一题</button>
          <button class="btn ghost" data-cmd="att.importProblems">导入 JSON</button>
        </div>
        <div class="hero-stats">
          <div class="stat"><b>${esc(s.total)}</b><span>我的题目</span></div>
          <div class="stat"><b>${esc(s.solved)}</b><span>已通过</span></div>
          <div class="stat"><b>${esc(s.todayRuns)}</b><span>今日运行</span></div>
          <div class="stat"><b>${esc(s.streakDays)}</b><span>连续天数</span></div>
        </div>
        <div class="hero-companion ${compClass}"><span class="dot ${compClass}"></span>Companion 接收器：${esc(compText)}</div>
        <div class="hero-tips">
          <div class="tip"><b>1</b><span>浏览器安装 Competitive Companion，打开题目页点「＋」即可接入题目与样例。</span></div>
          <div class="tip"><b>2</b><span>按 <kbd>Ctrl+Alt+R</kbd> 运行测试，<kbd>Ctrl+Alt+Enter</kbd> 提交判题，<kbd>Ctrl+Alt+H</kbd> 获取一级提示。</span></div>
          <div class="tip"><b>3</b><span>没有 Companion 也能直接爬题：Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge。</span></div>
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

  function bindEvents() {
    $('header').addEventListener('click', (event) => {
      const anchor = event.target.closest('a[data-external]');
      if (anchor) {
        event.preventDefault();
        post({ type: 'openExternal', url: anchor.href });
        return;
      }
      const menuItem = event.target.closest('[data-menu]');
      if (menuItem) {
        handleMenuAction(menuItem.dataset.menu);
        return;
      }
      const btn = event.target.closest('button');
      if (!btn) {
        closeMenu();
        return;
      }
      if (btn.id === 'btn-more') {
        toggleMenu(event);
        return;
      }
      closeMenu();
      if (btn.id === 'btn-run') runAll();
      else if (btn.id === 'btn-submit') post({ type: 'submit', method: 'auto' });
      else if (btn.id === 'btn-browser') post({ type: 'submit', method: 'browser' });
    });

    document.addEventListener('click', (event) => {
      if (!event.target || !event.target.closest || !event.target.closest('.menu-wrap')) closeMenu();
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
      if (btn.id === 't-add' || btn.id === 't-add-empty') return addTest();
      const action = btn.dataset.action;
      const index = Number(btn.dataset.index);
      if (action === 'run' && tests[index]) return runSingle(index);
      if (action === 'delete' && tests[index]) {
        tests.splice(index, 1);
        testsDirty = true;
        renderHeader();
        renderTabs();
        renderTests();
        scheduleSave();
      }
    });

    $('tab-result').addEventListener('click', (event) => {
      const btn = event.target.closest('button');
      if (btn && btn.id === 'r-run') runAll();
    });

    const aiEl = $('tab-ai');
    aiEl.addEventListener('click', (event) => {
      const anchor = event.target.closest('a[href]');
      if (anchor) {
        event.preventDefault();
        post({ type: 'openExternal', url: anchor.href });
        return;
      }
      const cmdBtn = event.target.closest('[data-cmd]');
      if (cmdBtn) {
        post({ type: 'command', name: cmdBtn.dataset.cmd });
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
        const prevOj = S ? S.oj : '';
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
        }
        if (prevOj && prevOj !== S.oj) aiControlsKey = null;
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
