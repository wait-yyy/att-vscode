/* ATT 题目面板前端逻辑：题面 / AI 两个标签页，运行结果与提交结果在侧边栏「测试」中展示。无框架、无构建。 */
(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const post = (message) => vscode.postMessage({ ...message, key: S?.key });

  // 线性图标（内联 SVG，跟随主题文字色）
  const ICON_PATHS = {
    play: '<path d="M7.5 5.3v13.4a.6.6 0 0 0 .93.5l10.2-6.7a.6.6 0 0 0 0-1L8.43 4.8a.6.6 0 0 0-.93.5z" fill="currentColor" stroke="none"/>',
    send: '<path d="M21.5 2.5 10.8 13.2"/><path d="M21.5 2.5 14.8 21.5l-4-8.3-8.3-4z"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    more: '<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M18.5 7 17.6 19a2 2 0 0 1-2 1.8H8.4a2 2 0 0 1-2-1.8L5.5 7"/><path d="M10 11v5M14 11v5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 1.8"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>',
    code: '<path d="m8 8-5 4 5 4"/><path d="m16 8 5 4-5 4"/><path d="m13.5 5-3 14"/>',
    terminal: '<path d="m5 8 4 4-4 4"/><path d="M12 16h7"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.7-8.7"/><path d="m16 7 3 3"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
    book: '<path d="M2 4.5h6a4 4 0 0 1 4 4V21a3 3 0 0 0-3-3H2z"/><path d="M22 4.5h-6a4 4 0 0 0-4 4V21a3 3 0 0 1 3-3h7z"/>',
    flask: '<path d="M9 3h6"/><path d="M10 3v6.2L4.6 18.7A2 2 0 0 0 6.3 21h11.4a2 2 0 0 0 1.7-2.3L14 9.2V3"/><path d="M7.5 15h9"/>',
    activity: '<path d="M22 12h-4l-3 8-6-16-3 8H2"/>',
    sparkles: '<path d="M12 3.5l1.8 4.7 4.7 1.8-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8z"/><path d="M19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    alert: '<path d="M10.3 3.9 2.1 18a2 2 0 0 0 1.7 3h16.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    minus: '<path d="M5 12h14"/>',
    bulb: '<path d="M9 18h6"/><path d="M10 21.5h4"/><path d="M15.2 14.2a6 6 0 1 0-6.4 0c.6.5 1.2 1.4 1.2 2.3h4c0-.9.6-1.8 1.2-2.3z"/>',
    zap: '<path d="M13 2 3.5 14H11l-1 8 9.5-12H12z"/>',
    message: '<path d="M21 14.5a2 2 0 0 1-2 2H7.5l-4.5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    shuffle: '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/>',
    download: '<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M4 20h16"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1z"/>',
    columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  };

  function icon(name, size) {
    const s = size || 16;
    const body = ICON_PATHS[name] || '';
    return `<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  let S = null; // 扩展推送的完整状态
  let activeTab = 'statement';
  let testCount = 0;
  let ai = null;
  let busy = '';
  let statementKey = null;
  let statementSource = null;
  let aiControlsKey = null;
  let conversation;
  let coach = null;
  let statementZoom = 1;
  let wheelZoomAcc = 0;

  const ZOOM_MIN = 0.7;
  const ZOOM_MAX = 2.2;
  const ZOOM_STEP = 0.05;

  const $ = (id) => document.getElementById(id);
  const esc = (value) => window.ATTUtil.escapeHtml(value);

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

  function canAutoSubmit() {
    return S?.autoSubmit === true;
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
    const isCph = S.canCphSubmit;
    const ojName = S.ojLabel || 'OJ';
    const canRun = testCount > 0;

    const diffKey = String(S.difficulty || '');
    const diffLabel = S.difficultyLabel || diffs[diffKey] || '未分级';
    const diffClass = diffs[diffKey] ? `diff-${diffKey}` : '';

    const sourceChips = [];
    if (S.group) sourceChips.push(S.group);
    if (S.ojLabel && S.ojLabel !== S.group) sourceChips.push(S.ojLabel);
    const sourceHtml = sourceChips.map((name) => `<span class="meta-chip" data-oj="${esc(name)}">${esc(name)}</span>`).join('');

    const metaItems = [];
    if (Number(S.timeLimitMs) > 0) metaItems.push(`<span class="meta-item">${icon('clock', 13)}${esc(S.timeLimitMs)} ms</span>`);
    if (Number(S.memoryLimitMB) > 0) metaItems.push(`<span class="meta-item">${icon('chip', 13)}${esc(S.memoryLimitMB)} MB</span>`);
    if (S.languageLabel || S.fileName) {
      metaItems.push(`<span class="meta-item">${icon('code', 13)}${esc(S.languageLabel || '')}${S.fileName ? ' · ' + esc(S.fileName) : ''}</span>`);
    }

    // 主操作：运行测试 + 提交（自动判题或浏览器提交），其余收进「更多」菜单
    let submitBtn = '';
    if (hasUrl) {
      submitBtn = auto
        ? `<button class="btn tonal" id="btn-submit" title="用已保存的 Cookie 自动提交到 ${esc(ojName)}，判题结果显示在侧边栏「测试」（Ctrl+Alt+Enter）">${icon('send', 14)}<span>提交判题</span></button>`
        : `<button class="btn tonal" id="btn-browser" title="复制代码并打开 ${esc(ojName)} 提交页，手动粘贴提交">${icon('external', 14)}<span>浏览器提交</span></button>`;
    }

    const layoutLabels = { right: '题面与代码：代码在左 / 题面在右', left: '题面与代码：题面在左 / 代码在右', same: '题面与代码：同一标签组（不并排）' };
    const layoutLabel = layoutLabels[String((S && S.panelLayout) || 'right')] || layoutLabels.right;
    const menuItems = [];
    menuItems.push(['compile', '仅编译检查', '只检查语法与编译错误，不运行测试', 'terminal']);
    menuItems.push(['tests', '在侧边栏管理测试', '打开侧边栏「测试」视图：编辑 / 增删 / 单测运行', 'flask']);
    menuItems.push(['layout', `${layoutLabel}（点击切换）`, '循环切换题面与代码布局：代码左→题面左→同一标签组', 'columns']);
    menuItems.push(['kouhu', '打开口胡通道', '独立面板：口述思路 → 生成代码 + 独立审查', 'pen']);
    if (hasUrl) menuItems.push(['refetch', '重新抓取题面', '用爬虫刷新题面、样例并自动翻译', 'refresh']);
    if (hasUrl && auto) menuItems.push(['browser', '浏览器提交（复制代码）', '打开提交页手动粘贴代码', 'external']);
    if (hasUrl && isCph) menuItems.push(['cph', 'CPH 提交', '通过 cph-submit 浏览器扩展提交到 Codeforces', 'send']);
    if (hasUrl) menuItems.push(['cookie', `设置 ${ojName} 登录 / 账号`, 'Cookie 自动提交；支持账号密码登录与多账号保存', 'key']);
    if (hasUrl) menuItems.push(['openExternal', '打开原题页面', sourceUrl, 'globe']);
    menuItems.push(['settings', '打开 ATT 设置面板', '界面文字颜色、AI、编译、爬题、提交与账号集中设置', 'settings']);

    header.innerHTML = `
      <div class="header-inner">
        <div class="header-top">
          <div class="header-titles">
            <div class="title-row">
              <h1 class="problem-title">${esc(S.title)}</h1>
              ${S.solved ? `<span class="solved-pill">${icon('check', 12)}已通过</span>` : ''}
            </div>
            <div class="meta-row">
              <span class="diff ${diffClass}">${esc(diffLabel)}</span>
              ${sourceHtml}
              ${metaItems.join('')}
              ${hasUrl ? `<a class="meta-link" href="${esc(sourceUrl)}" data-external="1">${icon('external', 12)}原题</a>` : ''}
            </div>
          </div>
          <div class="header-tools">
            <button class="icon-btn" id="btn-tests" title="在侧边栏管理测试（${testCount} 组）" aria-label="在侧边栏管理测试">${icon('flask', 17)}</button>
            <div class="menu-wrap">
              <button class="icon-btn" id="btn-more" title="更多操作" aria-haspopup="menu" aria-expanded="false" aria-label="更多操作">${icon('more', 18)}</button>
              <div class="menu" id="more-menu" role="menu" hidden>
                ${menuItems
                  .map(
                    ([id, label, title, ico]) =>
                      `<button class="menu-item" role="menuitem" data-menu="${id}" title="${esc(title)}">${icon(ico, 15)}<span>${esc(label)}</span></button>`,
                  )
                  .join('')}
              </div>
            </div>
          </div>
        </div>
        <div class="action-bar">
          <button class="btn primary" id="btn-run" ${canRun ? '' : 'disabled'} title="编译并运行全部测试，结果在侧边栏「测试」中查看（Ctrl+Alt+R）">${icon('play', 13)}<span>运行测试</span>${testCount ? `<span class="btn-count">${testCount}</span>` : ''}</button>
          ${submitBtn}
        </div>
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
    else if (action === 'tests') post({ type: 'command', name: 'att.tests.open' });
    else if (action === 'layout') post({ type: 'command', name: 'att.panel.cycleLayout' });
    else if (action === 'kouhu') post({ type: 'command', name: 'att.kouhu.open' });
    else if (action === 'settings') post({ type: 'command', name: 'att.settings.open' });
    else if (action === 'browser') post({ type: 'submit', method: 'browser' });
    else if (action === 'cph') post({ type: 'submit', method: 'cph' });
    else if (action === 'cookie') post({ type: 'command', name: 'att.setCookies', oj: (S && S.oj) || '' });
    else if (action === 'openExternal' && S && S.sourceUrl) post({ type: 'openExternal', url: S.sourceUrl });
  }

  // ===== 题面字号缩放 =====

  function clampZoom(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 1;
    return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, n)) * 100) / 100;
  }

  function applyStatementZoom() {
    const el = $('tab-statement');
    if (el) el.style.setProperty('--stmt-scale', String(statementZoom));
    const valueBtn = $('stmt-zoom-reset');
    if (valueBtn) {
      valueBtn.textContent = `${Math.round(statementZoom * 100)}%`;
      valueBtn.classList.toggle('active', Math.abs(statementZoom - 1) > 0.001);
    }
    try {
      vscode.setState(Object.assign({}, vscode.getState() || {}, { statementZoom }));
    } catch (_) {}
  }

  function setStatementZoom(next) {
    const clamped = clampZoom(next);
    if (Math.abs(clamped - statementZoom) < 0.001) return;
    statementZoom = clamped;
    applyStatementZoom();
    post({ type: 'statementZoom', zoom: statementZoom });
  }

  function zoomBy(delta) {
    setStatementZoom(statementZoom + delta);
  }

  // ===== 标签页 =====

  function renderTabs() {
    const tabsEl = $('tabs');
    if (!S || S.empty) {
      tabsEl.hidden = true;
      tabsEl.innerHTML = '';
      return;
    }
    const tabs = [
      { id: 'statement', label: '题面', icon: 'book' },
      {
        id: 'ai',
        label: 'AI 助手',
        icon: 'sparkles',
        dot: ai && ai.status === 'done' ? 'ok' : ai && ai.status === 'error' ? 'bad' : '',
      },
    ];
    const zoomHtml =
      activeTab === 'statement'
        ? `<div class="stmt-zoom" title="题面字号：Ctrl + 鼠标滚轮缩放，Ctrl + +/- 调整，Ctrl+0 恢复 100%">
            <button class="zoom-btn" id="stmt-zoom-out" aria-label="缩小题面字号" title="缩小题面字号（Ctrl+-）">${icon('minus', 13)}</button>
            <button class="zoom-value${Math.abs(statementZoom - 1) > 0.001 ? ' active' : ''}" id="stmt-zoom-reset" title="点击恢复 100%（Ctrl+0）">${Math.round(statementZoom * 100)}%</button>
            <button class="zoom-btn" id="stmt-zoom-in" aria-label="放大题面字号" title="放大题面字号（Ctrl++）">${icon('plus', 13)}</button>
          </div>`
        : '';
    tabsEl.hidden = false;
    tabsEl.innerHTML = `<div class="tabs-inner">${tabs
      .map(
        (tab) =>
          `<button class="tab ${activeTab === tab.id ? 'active' : ''}" data-tab="${tab.id}">${icon(tab.icon, 15)}<span>${esc(tab.label)}</span>${
            tab.badge ? `<span class="tab-badge">${esc(tab.badge)}</span>` : ''
          }${tab.dot ? `<span class="dot ${tab.dot}"></span>` : ''}</button>`,
      )
      .join('')}${zoomHtml}</div>`;
  }

  function renderActivePanel() {
    const map = { statement: 'tab-statement', ai: 'tab-ai' };
    Object.keys(map).forEach((name) => {
      $(map[name]).hidden = name !== activeTab;
    });
    if (activeTab === 'statement') ensureStatement();
    else if (activeTab === 'ai') renderAiTab();
  }

  // ===== 题面 =====

  // 把题面 Markdown 按二级标题拆成多个分区（只在围栏代码块之外切分）
  function splitStatementSections(markdown) {
    const lines = String(markdown || '').split('\n');
    const intro = [];
    const sections = [];
    let current = null;
    let fenceChar = '';
    let fenceLen = 0;
    for (const line of lines) {
      const fence = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceChar) {
        if (fence && fence[1][0] === fenceChar && fence[1].length >= fenceLen && !fence[2].trim()) {
          fenceChar = '';
          fenceLen = 0;
        }
      } else if (fence) {
        fenceChar = fence[1][0];
        fenceLen = fence[1].length;
      } else {
        const head = /^##\s+(.+?)\s*$/.exec(line);
        if (head) {
          current = { title: head[1], lines: [] };
          sections.push(current);
          continue;
        }
      }
      if (current) current.lines.push(line);
      else intro.push(line);
    }
    return {
      intro: intro.join('\n').trim(),
      sections: sections.map((sec) => ({ title: sec.title, body: sec.lines.join('\n').trim() })),
    };
  }

  // 从「输入：\n\n```...```」这样的片段中取出代码围栏内容
  function extractFenceAfter(text, labelRe) {
    const match = labelRe.exec(text);
    if (!match) return null;
    const rest = text.slice(match.index + match[0].length);
    const fence = /(^|\n)(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n?\2(?=\n|$)/.exec(rest);
    if (!fence) return null;
    return fence[3].replace(/\n$/, '');
  }

  // 解析「## 样例」里的 ### 样例 #n + 输入/输出 代码块
  function parseStatementSamples(body) {
    const text = String(body || '');
    const heads = [];
    const re = /^###\s+(.+?)\s*$/gm;
    let m;
    while ((m = re.exec(text))) heads.push({ title: m[1], start: m.index, bodyStart: m.index + m[0].length });
    const samples = [];
    for (let i = 0; i < heads.length; i++) {
      const end = i + 1 < heads.length ? heads[i + 1].start : text.length;
      const chunk = text.slice(heads[i].bodyStart, end);
      const input = extractFenceAfter(chunk, /(?:^|\n)\s*输入\s*[：:]?\s*(?=\n|$)/);
      const output = extractFenceAfter(chunk, /(?:^|\n)\s*输出\s*[：:]?\s*(?=\n|$)/);
      if (input !== null || output !== null) {
        samples.push({ title: heads[i].title.trim(), input: input === null ? '' : input, output: output === null ? '' : output });
      }
    }
    return samples;
  }

  function renderStatementMarkdown(markdown) {
    if (window.ATTRichText && typeof window.ATTRichText.render === 'function') {
      return window.ATTRichText.render(markdown);
    }
    return `<pre class="code-block">${esc(markdown)}</pre>`;
  }

  function statementSectionClass(title) {
    if (/^输入/.test(title)) return 'stmt-section stmt-io stmt-input';
    if (/^输出/.test(title)) return 'stmt-section stmt-io stmt-output';
    if (/样例/.test(title)) return 'stmt-section stmt-samples';
    return 'stmt-section';
  }

  function statementSectionBadge(title) {
    if (/^输入/.test(title)) return '<span class="stmt-badge stmt-badge-in">输入</span>';
    if (/^输出/.test(title)) return '<span class="stmt-badge stmt-badge-out">输出</span>';
    if (/^题目描述|^题面/.test(title)) return '<span class="stmt-badge stmt-badge-desc">题面</span>';
    if (/^数据范围与提示|^数据范围|^限制/.test(title)) return '<span class="stmt-badge stmt-badge-data">数据</span>';
    if (/样例/.test(title)) return '<span class="stmt-badge stmt-badge-sample">样例</span>';
    return '';
  }

  function renderSampleCards(samples) {
    const cards = samples
      .map(
        (sample, index) => `<div class="sample-card">
          <div class="sample-head">${esc(sample.title || `样例 #${index + 1}`)}</div>
          <div class="sample-grid">
            <div class="sample-col"><div class="sample-label">输入</div><pre class="sample-pre">${sample.input ? esc(sample.input) : '<span class="sample-empty">（空）</span>'}</pre></div>
            <div class="sample-col"><div class="sample-label">输出</div><pre class="sample-pre">${sample.output ? esc(sample.output) : '<span class="sample-empty">（空）</span>'}</pre></div>
          </div>
        </div>`,
      )
      .join('');
    return `<div class="sample-list">${cards}</div>`;
  }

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
    const source = String(S.statementMarkdown || '');
    const markdown = window.ATTRichText?.prepareStatement?.(source) ?? source;

    const skip = new Set([S.ojLabel, S.group].filter(Boolean));
    const tags = (Array.isArray(S.tags) ? S.tags : []).filter((tag) => tag && !skip.has(tag));
    const tagsHtml = tags.length ? `<div class="stmt-tags">${tags.map((tag) => `<span class="tag-chip">${esc(tag)}</span>`).join('')}</div>` : '';

    // 提取首行一级标题直接挂在容器下（CSS 已隐藏，避免与面板头部标题重复）
    let titleHtml = '';
    let rest = markdown;
    const h1 = /^\s*#\s+(.+?)\s*(?:\n|$)/.exec(rest);
    if (h1) {
      titleHtml = `<h1 class="stmt-title">${esc(h1[1])}</h1>`;
      rest = rest.slice(h1[0].length);
    }
    const { intro, sections } = splitStatementSections(rest);
    const parts = [titleHtml, tagsHtml];
    if (!sections.length) {
      parts.push(`<div class="stmt-content markdown-body">${renderStatementMarkdown(rest)}</div>`);
    } else {
      if (intro) parts.push(`<div class="stmt-intro markdown-body">${renderStatementMarkdown(intro)}</div>`);
      sections.forEach((sec) => {
        let bodyHtml;
        if (/样例/.test(sec.title)) {
          const samples = parseStatementSamples(sec.body);
          bodyHtml = samples.length
            ? renderSampleCards(samples)
            : `<div class="markdown-body">${renderStatementMarkdown(sec.body)}</div>`;
        } else {
          bodyHtml = `<div class="markdown-body">${renderStatementMarkdown(sec.body)}</div>`;
        }
        parts.push(
          `<section class="${statementSectionClass(sec.title)}"><div class="stmt-head" role="heading" aria-level="2">${statementSectionBadge(sec.title)}<span class="stmt-head-text">${esc(sec.title)}</span></div>${bodyHtml}</section>`,
        );
      });
    }
    el.innerHTML = parts.join('');
  }

  // ===== AI =====

  const isAnalysis = action => action === 'complexity' || action === 'review';
  const { isCoach } = window.ATTIdeaCoach;

  function mountCoach() {
    coach ??= window.ATTIdeaCoach.create(S, askAi, icon);
    const slot = S.empty ? $('empty') : $('tab-ai');
    slot.querySelector('[data-coach-slot]').replaceWith(coach.root);
    coach.update(ai);
  }

  function renderAiTab() {
    const el = $('tab-ai');
    if (!S || S.empty) {
      el.innerHTML = '';
      return;
    }
    const key = `${S.key}|${S.aiConfigured ? 1 : 0}|${S.needsStatement}`;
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
                <div class="ai-callout-body">${icon('sparkles', 15)}<span>尚未配置 AI 服务。配置后可使用提示、翻译、代码分析与审查等功能。</span></div>
                <button class="btn small primary" data-cmd="att.ai.setApiKey">设置 API Key</button>
              </div>`
        }
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-icon">${icon('bulb', 15)}</span>
            <div class="ai-group-text">
              <div class="ai-group-title">读题与解题</div>
              <div class="ai-group-desc">分级提示由浅入深，需要完整做法时再看题解</div>
            </div>
          </div>
          <div class="segmented" role="group" aria-label="提示级别">
            <button class="seg-btn" data-ai="hint" data-level="1" title="只给关键观察与算法方向">方向</button>
            <button class="seg-btn" data-ai="hint" data-level="2" title="给出状态定义 / 转移 / 贪心策略等步骤">步骤</button>
            <button class="seg-btn" data-ai="hint" data-level="3" title="给出伪代码，仍不给完整可提交代码">伪代码</button>
          </div>
          <div class="ai-row">
            <button class="btn small" data-ai="translate" title="把题面翻译为简体中文并写回题目">${icon('globe', 13)}AI 翻译题面</button>
            <button class="btn small" data-ai="editorial" title="题意 / 关键观察 / 算法 / 正确性 / 复杂度 / 易错点 / 参考代码">${icon('book', 13)}AI 题解</button>
          </div>
        </section>
        <div data-coach-slot></div>
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-icon">${icon('zap', 15)}</span>
            <div class="ai-group-text">
              <div class="ai-group-title">代码检查与测试</div>
              <div class="ai-group-desc">分析与审查会发送题面和当前源码（含未保存修改，最多 3 万字符），不会改写代码。造数据可另选是否发送源码。</div>
            </div>
          </div>
          <div class="ai-row">
            <button class="btn small" data-ai="complexity" title="估算整体和关键段的时间、空间与超限风险">${icon('clock', 13)}复杂度分析</button>
            <button class="btn small" data-ai="review" title="按严重程度检查竞赛代码并定位问题">${icon('code', 13)}竞赛代码审查</button>
            <button class="btn small" data-ai="generateTests" title="选择类型与规模，先预览再决定是否追加">${icon('flask', 13)}AI 造测试数据</button>
          </div>
        </section>
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-icon">${icon('message', 15)}</span>
            <div class="ai-group-text">
              <div class="ai-group-title">提问 / 找错</div>
              <div class="ai-group-desc">问 AI 会发送题面、当前源码（含未保存修改）、近期问答和勾选的引用。找错和找反例单独使用输入框中的症状。</div>
            </div>
          </div>
          <div id="ai-chat"></div>
          <div class="ai-row ask-row">
            <input id="ai-input" class="text-input" placeholder="想问 AI 的问题，或错误症状…（回车直接提问）" spellcheck="false" />
            <button class="btn small primary" data-ai="ask" title="结合题面与当前代码提问">${icon('send', 12)}问 AI</button>
            <button class="btn small" data-ai="debug" title="结合错误症状定位 bug、给反例与最小修改">${icon('alert', 13)}AI 找错</button>
            <button class="btn small" data-ai="findCounterexamples" title="根据症状和源码找输入，用本地程序验证">${icon('flask', 13)}AI 找反例</button>
          </div>
        </section>
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-icon">${icon('pen', 15)}</span>
            <div class="ai-group-text">
              <div class="ai-group-title">口胡通道（独立面板）</div>
              <div class="ai-group-desc">口述思路 → 按口述生成代码 + 独立审查；已拆分到独立面板，支持历史记录与写入源文件</div>
            </div>
          </div>
          <div class="ai-row">
            <button class="btn small tonal" data-cmd="att.kouhu.open" title="打开独立的口胡通道面板">${icon('sparkles', 13)}打开口胡通道</button>
          </div>
        </section>
      </div>
      <div id="ai-output" class="ai-output"></div>`;
    conversation = window.ATTConversation($('ai-chat'), askAi, addToast);
    mountCoach();
    updateAiOutput();
  }

  function progressLabel(progress) {
    if (!progress) return '准备编译…';
    return (progress.role === 'reference' ? '参考程序' : '待测程序') + ' · 已完成 ' + progress.completed + '/' + progress.total + ' 次';
  }

  const findings = {
    pending: '候选 · 尚未核验', unverified: '仅试跑 · 未验证', notReproduced: '未复现 · 与可靠参考一致',
    wa: '实测 WA · 与可靠参考不符', actualFailed: '实测错误 · 待测程序失败，未验证答案',
    actualTimeout: '实测超时 · 待测程序，未验证答案', referenceFailed: '参考失败 · 未验证',
    referenceTimeout: '参考超时 · 未验证', cancelled: '已取消 · 本轮未核验',
  };
  const diffViews = new WeakMap();
  function renderCandidateDiff(box) {
    const check = ai.candidates[box.dataset.candidateDiff].check;
    if (!diffViews.has(check)) diffViews.set(check, { debug: false });
    box.innerHTML = window.ATTOutputDiff.render({
      ...check.compared, diff: check.diff,
    }, diffViews.get(check));
    window.ATTOutputDiff.center(box);
  }

  function checkDetails(item, index) {
    const check = item.check;
    if (!check) return '';
    const labels = { verified: '可靠参考已核验', unverified: '仅试跑 · 未验证', failed: '运行失败',
      conflict: '参考冲突 · 未验证', cancelled: '已取消' };
    const previous = item.evidence && !['verified', 'conflict'].includes(check.status);
    const output = (role, label) => {
      const row = check[role];
      if (!row) return '';
      const name = esc(row.name) + ' @ ' + row.version.slice(0, 10);
      if (row.error) return `<div class="candidate-reason conflict">${label} · ${name} · ${esc(row.error)}</div>`;
      const note = row.preview !== undefined ? '（仅展示开头，按全文比较，超出候选上限）' : row.output === '' ? '（空输出）' : '';
      return `<div>${label} · ${name} · ${row.timeMs} ms${note}</div><pre data-result="${index}" data-role="${role}"></pre>`;
    };
    const location = point => point.line + ' 行 ' + point.column + ' 列 ' +
      (point.eof ? '⟂' : point.fragment ? esc(JSON.stringify(point.fragment)) + (point.truncated ? '…' : '') : '∅');
    const difference = (title, diff) => {
      if (!diff) return '';
      const point = diff.firstDifference;
      return diff.equal ? `<div>${title} · 一致</div>` :
        `<div class="candidate-diff">${title} · 首差<br>${location(point.expected)} → ${location(point.actual)}</div>`;
    };
    const adopted = item.answerSource === 'reference';
    const canAccept = check.reliable && ['verified', 'conflict'].includes(check.status) &&
      typeof check.reference?.output === 'string' && (!adopted || item.output !== check.reference.output);
    return `<div class="candidate-check">
      ${previous ? `<div>上次可靠参考 · ${esc(item.evidence.name)} @ ${item.evidence.version.slice(0, 10)} · ${item.verified ? '已核验' : '冲突'}</div>` : ''}
      <strong>${check.finding ? '候选答案' : '本次'} · ${labels[check.status]}</strong>
      ${adopted ? '<div>原 AI 候选' + (item.aiOutput == null ? '（缺失）' : '') + '</div><pre data-original="' + index + '"></pre>' : ''}
      ${output('reference', check.reliable ? '可靠参考' : '对照程序（未认可）')}
      ${difference(check.adopted ? '原候选 / 参考' : '候选 / 参考', check.candidateDiff)}
      ${output('actual', '待测实际输出')}
      ${difference(check.reference ? '参考 / 实际' : '候选 / 实际', check.actualDiff)}
      ${check.diff ? '<div class="output-diff" data-candidate-diff="' + index + '"></div>' : ''}
      ${canAccept ? '<button class="btn small tonal" data-generation="accept" data-index="' + index + '">采用参考值…</button>' : ''}
    </div>`;
  }

  function renderGeneration(el) {
    if (el.firstElementChild?.dataset.preview === String(ai.requestId)) return;
    const { status, options, kinds, limits, candidates = [], issues = [] } = ai;
    const hunt = options.hunt;
    const label = kinds.find(item => item.id === options.kind).label;
    const summary = `${label} · 目标规模 ${options.scale} · ${options.includeCode ? '题面与源码' : '仅题面'}`;
    const button = (op, title, primary = false) =>
      `<button class="btn small ${primary ? 'primary' : ''}" data-generation="${op}">${title}</button>`;
    const dismiss = button('dismiss', '关闭');
    let body = '';
    if (status === 'reviewCode') {
      body = `<strong>运行前核对完整源码 · 输入 #${ai.indices.map(i => i + 1).join('、#')}</strong>
        <span>在本机编译和运行以下版本，可能访问本机文件。请先审阅全部内容。AI 生成的参考程序仅供试跑。</span>
        ${ai.sources.map((source, i) => `<div>${i ? '参考程序' : '待测程序'} · ${esc(source.name)} @ ${source.version.slice(0, 10)}</div>
          <pre tabindex="0" data-source="${i}"></pre>`).join('')}
        <div class="ai-row">${button('back', '返回预览')}${button('execute', '确认运行方式…', true)}</div>`;
    } else if (status === 'start' && ai.checking) {
      body = `<div class="ai-row"><span class="spinner"></span><span role="status" id="check-progress">${progressLabel(ai.progress)}</span>
        ${button('cancel', '取消运行')}${dismiss}</div>`;
    } else if (status === 'start' || status === 'confirm') {
      const progress = ai.similar ? '正在寻找同类输入…' : ai.replacing === undefined ? '正在生成 ' + options.count + ' 组候选…' : '正在重生成 #' + (ai.replacing + 1) + '…';
      body = `<div role="status" class="ai-row"><span class="spinner"></span>${status === 'start'
        ? progress + button('cancel', '取消生成') : esc(ai.prompt || '等待确认追加…')}</div>`;
    } else if (status === 'imported') {
      body = `<div role="status">已追加 ${ai.added} 组测试（#${ai.imported.join('、#')}），未导入 ${ai.skipped} 组。
        可靠参考已核验 ${ai.verified} 组，未验证 ${ai.added - ai.verified} 组。请在「测试」侧栏核对。</div><div class="ai-row">${dismiss}</div>`;
    } else if (status === 'done') {
      body = `<strong>${candidates.length} 组候选 · ${candidates.some(item => item.check) ? candidates.filter(item => item.verified).length + ' 组已核验' : '期望值未验证'}</strong>
        ${hunt ? '<span>本批可靠参考确认 WA ' + candidates.filter(item => item.check?.finding === 'wa').length +
          ' 组。请核对输入是否满足题面，模型猜测不作为判错依据。</span>' : ''}
        <span>只追加勾选的新测试。重复、答案冲突或缺少输出的候选不能导入。</span>
        <div class="ai-row">${button('all', '全选可导入项')}${button('none', '取消全选')}${button('refresh', '重新核对')}</div>
        <span id="gen-selection" role="status"></span>
        <div class="ai-row">${button('verify', '选择参考解核验…', true)}${button('trial', '无参考试跑…')}</div>
        <span class="ai-group-desc">运行勾选的输入，不记成绩。无法导入的项目可单独勾选「仅运行」。试跑一致仍属未验证。</span>
        ${candidates.map((item, index) => `<section class="ai-candidate">
          <div class="ai-row"><label><input type="checkbox" data-select="${index}"
            ${ai.review[index].status !== 'new' ? 'disabled' : ''} ${ai.selected.includes(index) ? 'checked' : ''}>
            <strong>#${index + 1} · ${esc(item.source.provider)} · ${esc(label)}</strong></label>
            <button class="btn small tonal" data-generation="regenerate" data-index="${index}"
              aria-label="重生成第 ${index + 1} 组">重生成</button></div>
          <div class="candidate-reason ${ai.review[index].status}">${esc(ai.review[index].reason)}</div>
          ${ai.review[index].status === 'new' ? '' : `<label><input type="checkbox" data-extra="${index}"
            ${ai.extra?.includes(index) ? 'checked' : ''}> 仅运行 #${index + 1}</label>`}
          ${hunt ? '<strong class="candidate-finding" data-finding="' + (item.check?.finding || 'pending') + '">' +
            findings[item.check?.finding || 'pending'] + '</strong>' : ''}
          <div>${hunt ? '可能的触发原因' : '设计意图'}　${esc(item.intent)}</div>
          <div>输入${item.input === '' ? '（空输入）' : ''}</div><pre data-input="${index}"></pre>
          <div>${item.answerSource === 'reference' ? '已采用的参考值' : 'AI 候选输出'}${item.output === null ? '（缺失）' : item.output === '' ? '（空输出）' : ''} · ${item.verified ? '已核验' : '未验证'}</div>
          ${item.output === null ? '' : `<pre data-output="${index}"></pre>`}
          ${checkDetails(item, index)}
          ${hunt ? `<div class="ai-row">
            <button class="btn small" data-generation="stress" data-index="${index}" title="用本组输入重新审阅并运行独立参考解和待测程序">送入对拍复测…</button>
            <button class="btn small" data-generation="similar" data-index="${index}" ${candidates.length >= limits.count ? 'disabled' : ''}
              title="再次发送当前源码、本组输入、触发原因和本次状态，保留原候选">继续找同类</button></div>` : ''}
        </section>`).join('')}
        <div class="ai-row">${button('import', '追加', true)}${button('edit', '调整参数')}${dismiss}</div>`;
    } else {
      body = `<div class="generation-fields">
        <label>类型<select id="gen-kind" class="text-input" ${hunt ? 'disabled' : ''}>${kinds.map(item =>
          `<option value="${item.id}" ${item.id === options.kind ? 'selected' : ''}>${esc(item.label)}</option>`).join('')}</select></label>
        <label>数量（1～${limits.count}）<input class="text-input" id="gen-count" type="number" min="1" max="${limits.count}" required value="${options.count}"></label>
        <label>规模（1～${limits.scale}）<input class="text-input" id="gen-scale" type="number" min="1" max="${limits.scale}" required value="${options.scale}"></label>
        </div>
        <span class="ai-group-desc">规模指 n、序列长度等主要数据量。题目约束优先，压力输入每组最多 32 KiB，可能缩小。</span>
        ${hunt && options.observation ? '<div>将发送本题上次失败摘录</div><pre>' + esc(JSON.stringify(options.observation, null, 2)) + '</pre>' : ''}
        <label>${hunt ? '错误症状与补充描述' : '补充要求'}（选填）<textarea class="text-input" id="gen-extra" maxlength="${limits.requirements}" rows="2" placeholder="例如，包含重复值和负数"></textarea></label>
        <label><input type="checkbox" id="gen-code" ${options.includeCode ? 'checked' : ''}> 向 AI 发送当前源码（含未保存内容，最多 3 万字符，代码弱点必选）</label>
        <span class="ai-group-desc">将发送题面与最多 3 组样例。生成后先预览，确认前不会修改测试。</span>
        <div class="ai-row">${button('generate', status === 'error' ? '重试生成' : '生成候选', true)}${dismiss}</div>`;
    }
    el.innerHTML = `<div class="ai-group ai-generation" data-preview="${ai.requestId}">
      <div class="ai-group-head"><span class="ai-icon">${icon('flask', 15)}</span>
        <div class="ai-group-text"><div class="ai-group-title">${hunt ? 'AI 找反例' : 'AI 测试候选'}</div>
        ${['configure', 'error'].includes(status) ? '' : `<div class="ai-group-desc">${esc(summary)}</div>`}</div>
      </div>
      ${ai.error ? `<div role="alert" class="error-box">${esc(ai.error)}</div>` : ''}
      ${ai.notice ? `<div role="status">${esc(ai.notice)}</div>` : ''}
      ${issues.length ? `<ul class="generation-issues">${issues.map(issue => `<li>${esc(issue)}</li>`).join('')}</ul>` : ''}
      ${body}</div>`;
    // 使用文本节点，避免 Markdown、HTML 和 <pre> 首行换行折叠。
    el.querySelectorAll('[data-source]').forEach(node => { node.textContent = ai.sources[node.dataset.source].sourceCode; });
    el.querySelectorAll('[data-original]').forEach(node => { node.textContent = candidates[node.dataset.original].aiOutput ?? ''; });
    el.querySelectorAll('[data-result]').forEach(node => {
      const row = candidates[node.dataset.result].check[node.dataset.role];
      node.textContent = row.output ?? row.preview;
    });
    el.querySelectorAll('[data-input]').forEach(node => { node.textContent = candidates[node.dataset.input].input; });
    el.querySelectorAll('[data-output]').forEach(node => { node.textContent = candidates[node.dataset.output].output; });
    if (status === 'done') {
      el.querySelectorAll('[data-candidate-diff]').forEach(renderCandidateDiff);
      el.querySelectorAll('[data-select], [data-extra]').forEach(node => node.addEventListener('change', () => updateSelection(true)));
      updateSelection(false);
    }
    if ($('gen-extra')) {
      $('gen-extra').value = options.requirements;
      $('gen-kind').addEventListener('change', () => {
        if ($('gen-kind').value === 'stress' && $('gen-scale').value === '10') $('gen-scale').value = '1000';
      });
    }
    el.scrollIntoView({ block: 'start' });
  }

  function updateSelection(notify) {
    const selected = Array.from(document.querySelectorAll('[data-select]:checked:not(:disabled)'), node => Number(node.dataset.select));
    ai.selected = selected;
    const submit = document.querySelector('[data-generation="import"]');
    submit.disabled = !selected.length || selected.length > ai.remaining;
    submit.textContent = '追加 ' + selected.length + ' 组…';
    $('gen-selection').textContent = `已选 ${selected.length} 组` +
      (selected.length > ai.remaining ? `，最多还可追加 ${ai.remaining} 组，请减少选择。` : '');
    const extra = Array.from(document.querySelectorAll('[data-extra]:checked'), node => Number(node.dataset.extra));
    if (notify) askAi('generateTests', { op: 'select', requestId: ai.requestId, selected, extra });
  }

  function generationAction(op, index) {
    if (ai?.action !== 'generateTests') return;
    if (op === 'all' || op === 'none') {
      document.querySelectorAll('[data-select]:not(:disabled)').forEach(node => { node.checked = op === 'all'; });
      if (op === 'none') document.querySelectorAll('[data-extra]').forEach(node => { node.checked = false; });
      return updateSelection(true);
    }
    const payload = { op, requestId: ai.requestId };
    if (op === 'verify' || op === 'trial') {
      payload.extra = Array.from(document.querySelectorAll('[data-extra]:checked'), node => Number(node.dataset.extra));
    }
    if (['regenerate', 'accept', 'stress', 'similar'].includes(op)) payload.index = Number(index);
    if (ai.status === 'done') payload.selected = ai.selected;
    if (op === 'generate') {
      const kind = $('gen-kind').value;
      $('gen-code').required = kind === 'weakness';
      if (!['gen-count', 'gen-scale', 'gen-code'].every(id => $(id).reportValidity())) return;
      payload.options = {
        kind, count: $('gen-count').valueAsNumber, scale: $('gen-scale').valueAsNumber,
        requirements: $('gen-extra').value, includeCode: $('gen-code').checked,
      };
    }
    askAi('generateTests', payload);
  }

  function renderAnalysis(el) {
    const { report, status, requestId, stale } = ai;
    const id = requestId + '-' + status + (stale ? '-old' : '');
    if (el.firstElementChild?.dataset.report === id) return;
    const busy = status === 'start';
    const complexity = ai.action === 'complexity';
    const field = (label, text) => `<div class="analysis-field"><strong>${label}</strong>${esc(text)}</div>`;
    const costs = item => field('时间', item.time) + field('空间', item.space);
    function finding(item, index) {
      const level = complexity ? '' : `<span class="analysis-level" data-level="${esc(item.severity)}">${esc(item.severity)}风险</span>`;
      const location = item.line && !stale
        ? `<button class="btn small" data-analysis="locate" data-index="${index}" title="在当前源文件中定位">第 ${item.line} 行</button>`
        : `<span class="ai-group-desc">${stale ? '旧版本' : '无法定位'}</span>`;
      return `<section class="analysis-item">
        <div class="ai-row">${level}<strong>${esc(item.title)}</strong>${location}</div>
        ${complexity ? costs(item) : ''}
        ${field('依据', item.evidence)}
        ${complexity ? '' : field('触发条件', item.trigger)}
        ${field(complexity ? '优化方案' : '修改建议', item.suggestion)}
      </section>`;
    }
    let body;
    if (busy) body = '<div class="ai-row" role="status"><span class="spinner"></span>正在分析当前源码…</div>';
    else if (status === 'error') body = `<div class="error-box" role="alert">${esc(ai.error)}</div>`;
    else if (status === 'cancelled') body = '<div role="status">已停止分析。</div>';
    else body = `
      ${stale ? '<div class="analysis-stale" role="status">源码已变化或无法核对。以下仅为旧版本说明，请重新分析。</div>' : ''}
      ${field('结论', report.summary)}
      ${field('条件与假设', report.assumptions)}
      ${complexity ? costs(report) + field('超时风险', report.timeRisk) + field('超内存风险', report.spaceRisk) : ''}
      <div class="ai-group-title">${complexity ? '关键代码段' : '审查发现'} · ${report.items.length}</div>
      ${report.items.map(finding).join('')}
      <div class="ai-group-desc">AI 判断可能有误，请结合题面和本地测试核实。</div>`;
    el.innerHTML = `<div class="ai-result-card ai-analysis" data-report="${id}">
      <div class="ai-result-head">
        <span class="ai-result-title">${esc(ai.title)}</span>
        <button class="btn small" data-analysis="${busy ? 'cancel' : 'retry'}">${busy ? '停止' : status === 'done' ? '重新分析' : '重试'}</button>
      </div>${body}</div>`;
    if (busy) el.scrollIntoView({ block: 'start' });
  }

  function updateAiOutput() {
    const el = $('ai-output');
    conversation?.update(S?.chat, ['start', 'confirm', 'reviewCode'].includes(ai?.status));
    coach?.update(ai);
    if (el && !ai && S?.chat?.turns.length) {
      el.replaceChildren();
      return;
    }
    if (el && isCoach(ai?.action)) {
      el.replaceChildren();
      return;
    }
    if (el && isAnalysis(ai?.action)) return renderAnalysis(el);
    if (el && ai?.action === 'generateTests') return renderGeneration(el);
    if (!el) return;
    if (!ai) {
      el.innerHTML =
        '<div class="placeholder"><div class="placeholder-title">AI 输出会显示在这里</div><div class="placeholder-sub">卡住时先点「方向」，还不够再逐级升级到步骤与伪代码；口胡生成已拆分到独立的「口胡通道」面板，支持历史记录与一键写入源文件。</div></div>';
      return;
    }
    if (ai.status === 'start') {
      el.innerHTML = `<div class="ai-status"><span class="spinner"></span>${esc(ai.title || 'AI 处理中…')}</div>`;
      return;
    }
    if (ai.status === 'error') {
      el.innerHTML = `<div class="ai-result-card"><div class="ai-result-head"><span class="ai-icon">${icon('alert', 15)}</span><span class="ai-result-title">${esc(ai.title || 'AI')}</span></div><div class="error-box"><strong>失败：</strong>${esc(ai.error || '未知错误')}</div></div>`;
      return;
    }
    const markdown = String(ai.markdown || '');
    const html = window.ATTRichText && typeof window.ATTRichText.render === 'function' ? window.ATTRichText.render(markdown) : `<pre class="code-block">${esc(markdown)}</pre>`;
    const actions = ai.code
      ? `<div class="ai-code-actions"><button class="btn primary small" data-apply="1">${icon('file', 13)}应用到新文件</button><button class="btn small" data-copy="1">${icon('copy', 13)}复制代码</button></div>`
      : '';
    el.innerHTML = `<div class="ai-result-card"><div class="ai-result-head"><span class="ai-icon">${icon('sparkles', 15)}</span><span class="ai-result-title">${esc(ai.title || 'AI')}</span></div><div class="markdown-body">${html}</div>${actions}</div>`;
  }

  // ===== 空状态 =====

  function renderEmpty() {
    const s = (S && S.stats) || { solved: 0, total: 0, todayRuns: 0, streakDays: 0 };
    const comp = (S && S.companion) || { running: false, port: 27121, error: '' };
    const compClass = comp.running ? 'ok' : comp.error ? 'bad' : 'muted';
    const compText = comp.status || '未启动';

    $('empty').innerHTML = `
      <div class="hero">
        <div class="hero-brand">
          <div class="hero-logo">ATT</div>
          <div class="hero-titles">
            <h1>算法训练助手</h1>
            <p class="hero-sub">Companion 拉题 · 样例与自定义测试 · Cookie 自动提交 · 多 OJ 爬题 · AI 教练</p>
          </div>
        </div>
        <div class="hero-actions">
          <button class="btn primary" data-cmd="att.crawl">${icon('plus', 15)}爬取题目</button>
          <button class="btn" data-cmd="att.openProblem">${icon('folder', 14)}打开题目</button>
          <button class="btn" data-cmd="att.randomProblem">${icon('shuffle', 14)}随机一题</button>
          <button class="btn ghost" data-cmd="att.importProblems">${icon('download', 14)}导入 JSON</button>
        </div>
        <div data-coach-slot></div>
        <div class="hero-stats">
          <div class="stat"><b>${esc(s.total)}</b><span>我的题目</span></div>
          <div class="stat"><b>${esc(s.solved)}</b><span>已通过</span></div>
          <div class="stat"><b>${esc(s.todayRuns)}</b><span>今日运行</span></div>
          <div class="stat"><b>${esc(s.streakDays)}</b><span>连续天数</span></div>
        </div>
        <div class="hero-companion ${compClass}"><span class="dot ${compClass}"></span><span class="comp-label">Companion 接收器</span><span class="comp-text">${esc(compText)}</span></div>
        <div class="hero-tips">
          <div class="tip"><b>1</b><span>浏览器安装 Competitive Companion，打开题目页点「＋」即可接入题目与样例。</span></div>
          <div class="tip"><b>2</b><span>按 <kbd>Ctrl+Alt+R</kbd> 运行测试，<kbd>Ctrl+Alt+Enter</kbd> 提交判题，<kbd>Ctrl+Alt+H</kbd> 获取一级提示。</span></div>
          <div class="tip"><b>3</b><span>没有 Companion 也能直接爬题：Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge。</span></div>
        </div>
      </div>`;
    mountCoach();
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
    applyStatementZoom();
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
    if (!testCount) return;
    post({ type: 'run' });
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
      if (btn.id === 'btn-tests') post({ type: 'command', name: 'att.tests.open' });
      else if (btn.id === 'btn-run') runAll();
      else if (btn.id === 'btn-submit') post({ type: 'submit', method: 'auto' });
      else if (btn.id === 'btn-browser') post({ type: 'submit', method: 'browser' });
    });

    document.addEventListener('click', (event) => {
      if (!event.target || !event.target.closest || !event.target.closest('.menu-wrap')) closeMenu();
    });

    $('tabs').addEventListener('click', (event) => {
      const zoomBtn = event.target.closest('#stmt-zoom-in, #stmt-zoom-out, #stmt-zoom-reset');
      if (zoomBtn) {
        if (zoomBtn.id === 'stmt-zoom-in') zoomBy(ZOOM_STEP);
        else if (zoomBtn.id === 'stmt-zoom-out') zoomBy(-ZOOM_STEP);
        else setStatementZoom(1);
        return;
      }
      const tab = event.target.closest('button[data-tab]');
      if (!tab) return;
      activeTab = tab.dataset.tab;
      renderTabs();
      renderActivePanel();
    });

    // Ctrl + 鼠标滚轮调整题面字号（阻止浏览器默认整页缩放）
    document.addEventListener(
      'wheel',
      (event) => {
        if (!event.ctrlKey || activeTab !== 'statement' || !S || S.empty) return;
        event.preventDefault();
        const raw = Number(event.deltaY) || 0;
        const delta = event.deltaMode === 1 ? raw * 33 : event.deltaMode === 2 ? raw * 400 : raw;
        wheelZoomAcc += delta;
        if (Math.abs(wheelZoomAcc) < 20) return;
        const dir = wheelZoomAcc < 0 ? 1 : -1;
        wheelZoomAcc = 0;
        zoomBy(dir * ZOOM_STEP);
      },
      { passive: false },
    );

    // Ctrl + '+' / '-' / '0' 键盘缩放与重置；阻止冒泡到 VS Code webview 容器，避免同时触发整个 VS Code 窗口缩放
    document.addEventListener('keydown', (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (activeTab !== 'statement' || !S || S.empty) return;
      if (event.key === '=' || event.key === '+') {
        event.preventDefault();
        event.stopPropagation();
        zoomBy(ZOOM_STEP);
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        event.stopPropagation();
        zoomBy(-ZOOM_STEP);
      } else if (event.key === '0') {
        event.preventDefault();
        event.stopPropagation();
        setStatementZoom(1);
      }
    });

    $('tab-statement').addEventListener('click', (event) => {
      const anchor = event.target.closest('a[href]');
      if (!anchor) return;
      event.preventDefault();
      post({ type: 'openExternal', url: anchor.href });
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
      if (btn.dataset.generation) return generationAction(btn.dataset.generation, btn.dataset.index);
      if (btn.dataset.diff && ai?.options?.hunt) {
        const box = btn.closest('[data-candidate-diff]');
        if (!box) return;
        const index = Number(box.dataset.candidateDiff);
        const check = ai.candidates[index].check;
        const op = btn.dataset.diff;
        if (window.ATTOutputDiff.change(diffViews.get(check), op)) return renderCandidateDiff(box);
        if (op === 'next' || op === 'copy') askAi('generateTests', { op, index, requestId: ai.requestId, cursor: check.diff.cursor });
        return;
      }
      if (btn.dataset.analysis && isAnalysis(ai?.action)) {
        const op = btn.dataset.analysis;
        const payload = { op, requestId: ai.requestId };
        if (op === 'locate') payload.index = Number(btn.dataset.index);
        return askAi(ai.action, payload);
      }
      if (btn.dataset.apply) {
        post({ type: 'applyCode', code: (ai && ai.code) || '', language: S ? S.language : 'cpp' });
        return;
      }
      if (btn.dataset.copy) {
        post({ type: 'copy', text: (ai && ai.code) || '' });
        return;
      }
      const action = btn.dataset.ai;
      if (!action) return;
      if (action === 'hint') {
        askAi('hint', { level: Number(btn.dataset.level) || 1 });
      } else if (action === 'findCounterexamples') {
        askAi(action, { symptom: $('ai-input').value.trim() });
      } else if (action === 'debug') {
        askAi('debug', { symptom: ($('ai-input') && $('ai-input').value.trim()) || '' });
      } else if (action === 'ask') {
        conversation.submit();
      } else if (action === 'editorial' || action === 'translate' || isAnalysis(action)) {
        askAi(action);
      } else if (action === 'generateTests') {
        if (ai?.action === 'generateTests') $('ai-output').scrollIntoView({ block: 'start' });
        askAi('generateTests');
      }
    });
    aiEl.addEventListener('keydown', (event) => {
      const target = event.target;
      if (!target || target.id !== 'ai-input' || event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      conversation.submit();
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
        const needsStatement = S?.needsStatement;
        const prevOj = S ? S.oj : '';
        S = message.state;
        testCount = S.testCount ?? S.tests?.length ?? 0;
        const newKey = S.empty ? '__empty__' : S.key;
        if (newKey !== prevKey || S.needsStatement !== needsStatement) {
          coach?.root.remove();
          coach = null;
        }
        if (newKey !== prevKey) {
          activeTab = S.chat?.turns.length || S.ai?.fromDiff || S.ai?.action === 'generateTests' || isAnalysis(S.ai?.action) || isCoach(S.ai?.action) ? 'ai' : 'statement';
          conversation = null;
          $('tab-ai').replaceChildren();
          statementKey = null;
          statementSource = null;
          aiControlsKey = null;
        }
        ai = S.ai || null;
        if (prevOj && prevOj !== S.oj) aiControlsKey = null;
        if (typeof S.statementZoom === 'number') statementZoom = clampZoom(S.statementZoom);
        busy = S.busy || '';
        renderAll();
        break;
      }
      case 'tests':
        testCount = message.tests?.length || 0;
        renderHeader();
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
      case 'busy':
        busy = message.busy || '';
        renderBusy();
        break;
      case 'candidateDiff': {
        if (!ai?.options?.hunt || ai.requestId !== message.requestId) break;
        const check = ai.candidates[message.index]?.check;
        if (!check?.diff || check.diff.cursor !== message.cursor) break;
        const box = document.querySelector('[data-candidate-diff="' + message.index + '"]');
        if (!box) break;
        diffViews.get(check).wrapped = message.diff.number === 1 ? check.diff.number : 0;
        check.diff = message.diff;
        renderCandidateDiff(box);
        break;
      }
      case 'verificationProgress':
        if (ai?.checking && ai.requestId === message.requestId) {
          ai.progress = message.progress;
          if ($('check-progress')) $('check-progress').textContent = progressLabel(ai.progress);
        }
        break;
      case 'chat':
        if (!message.chat || S?.key !== message.key || message.chat.revision < S.chat?.revision) break;
        S.chat = message.chat;
        if (activeTab === 'ai') updateAiOutput();
        break;
      case 'ai':
        ai = message.ai;
        if (ai && ai.status === 'start' && S && !S.empty) {
          activeTab = 'ai';
          renderTabs();
        }
        renderBusy();
        if (S?.empty) coach?.update(ai);
        else if (activeTab === 'ai') updateAiOutput();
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

  try {
    const savedPanelState = vscode.getState();
    if (savedPanelState && typeof savedPanelState.statementZoom === 'number') statementZoom = clampZoom(savedPanelState.statementZoom);
  } catch (_) {}
  bindEvents();
  post({ type: 'ready' });
})();
