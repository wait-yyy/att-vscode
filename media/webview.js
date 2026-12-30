/* ATT 题目面板前端逻辑：题面 / 测试 / 结果 / AI 四个标签页。无框架、无构建。 */
(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const post = (message) => vscode.postMessage(message);

  const VERDICTS = {
    AC: { label: 'AC', text: '全部通过', cls: 'ok', icon: 'check' },
    WA: { label: 'WA', text: '答案错误', cls: 'bad', icon: 'x' },
    TLE: { label: 'TLE', text: '超出时限', cls: 'warn', icon: 'clock' },
    RE: { label: 'RE', text: '运行错误', cls: 'warn', icon: 'alert' },
    CE: { label: 'CE', text: '编译错误', cls: 'bad', icon: 'x' },
    SKIPPED: { label: '—', text: '没有测试', cls: 'muted', icon: 'minus' },
  };
  const LANG_NAMES = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };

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
  let tests = [];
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

    const diffKey = String(S.difficulty || '');
    const diffLabel = S.difficultyLabel || diffs[diffKey] || '未分级';
    const diffClass = diffs[diffKey] ? `diff-${diffKey}` : '';

    const sourceChips = [];
    if (S.group) sourceChips.push(S.group);
    if (S.ojLabel && S.ojLabel !== S.group) sourceChips.push(S.ojLabel);
    const sourceHtml = sourceChips.map((name) => `<span class="meta-chip">${esc(name)}</span>`).join('');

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
        ? `<button class="btn tonal" id="btn-submit" title="用已保存的 Cookie 自动提交到 ${esc(ojName)} 并轮询判题结果（Ctrl+Alt+Enter）">${icon('send', 14)}<span>提交判题</span></button>`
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
            <button class="icon-btn" id="btn-tests" title="在侧边栏管理测试（${tests.length} 组）" aria-label="在侧边栏管理测试">${icon('flask', 17)}</button>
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
          <button class="btn primary" id="btn-run" ${canRun ? '' : 'disabled'} title="编译并运行全部测试（Ctrl+Alt+R）">${icon('play', 13)}<span>运行测试</span>${tests.length ? `<span class="btn-count">${tests.length}</span>` : ''}</button>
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
      { id: 'statement', label: '题面', icon: 'book' },
      { id: 'result', label: '结果', icon: 'activity', dot: verdictDot && verdictDot !== 'muted' ? verdictDot : '' },
      {
        id: 'ai',
        label: 'AI 助手',
        icon: 'sparkles',
        dot: ai && ai.status === 'done' ? 'ok' : ai && ai.status === 'error' ? 'bad' : '',
      },
    ];
    tabsEl.hidden = false;
    tabsEl.innerHTML = `<div class="tabs-inner">${tabs
      .map(
        (tab) =>
          `<button class="tab ${activeTab === tab.id ? 'active' : ''}" data-tab="${tab.id}">${icon(tab.icon, 15)}<span>${esc(tab.label)}</span>${
            tab.badge ? `<span class="tab-badge">${esc(tab.badge)}</span>` : ''
          }${tab.dot ? `<span class="dot ${tab.dot}"></span>` : ''}</button>`,
      )
      .join('')}</div>`;
  }

  function renderActivePanel() {
    const map = { statement: 'tab-statement', result: 'tab-result', ai: 'tab-ai' };
    Object.keys(map).forEach((name) => {
      $(map[name]).hidden = name !== activeTab;
    });
    if (activeTab === 'statement') ensureStatement();
    else if (activeTab === 'result') renderResult();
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
    const markdown = String(S.statementMarkdown || '');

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
    if (intro) parts.push(`<div class="stmt-intro markdown-body">${renderStatementMarkdown(intro)}</div>`);
    if (!sections.length) {
      parts.push(`<div class="stmt-content markdown-body">${renderStatementMarkdown(rest)}</div>`);
    } else {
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
    const info = VERDICTS[result.verdict] || { label: result.verdict || '—', text: '', cls: 'muted', icon: 'minus' };
    const kindLabel = result.kind === 'compile' ? '编译检查' : result.singleIndex != null ? `单测 #${result.singleIndex + 1}` : '运行全部测试';
    const isCompile = result.kind === 'compile';
    const metric = (key, value) => `<div class="metric"><span class="metric-k">${esc(key)}</span><span class="metric-v">${esc(value)}</span></div>`;
    const metrics = [];
    if (!isCompile) {
      metrics.push(metric('通过', `${result.passed}/${result.total}`));
      metrics.push(metric('总耗时', `${result.timeMs} ms`));
    }
    metrics.push(metric('语言', LANG_NAMES[result.language] || result.language || '—'));
    if (Number(result.timeLimitMs) > 0) metrics.push(metric('时间限制', `${result.timeLimitMs} ms`));
    if (Number(result.memoryLimitMB) > 0) metrics.push(metric('内存限制', `${result.memoryLimitMB} MB`));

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
        <button class="btn small tonal" id="r-run" title="重新运行全部测试">${icon('refresh', 13)}再运行</button>
      </div>
      <div class="result-metrics">${metrics.join('')}</div>
    </div>`);
    if (result.compileError) {
      parts.push(`<div class="card error-card"><div class="card-title">${icon('alert', 14)}编译错误</div><pre class="code-block error-text">${esc(result.compileError)}</pre></div>`);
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
                <div class="ai-callout-body">${icon('sparkles', 15)}<span>尚未配置 AI API Key。配置后可使用提示、题解、找错、造数据、口胡生成，爬题时也会优先用 AI 翻译成中文。</span></div>
                <button class="btn small primary" data-cmd="att.ai.setApiKey">设置 API Key</button>
              </div>`
        }
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-icon">${icon('bulb', 15)}</span>
            <div class="ai-group-text">
              <div class="ai-group-title">分级提示</div>
              <div class="ai-group-desc">由浅入深，尽量不直接剧透完整做法</div>
            </div>
          </div>
          <div class="segmented" role="group" aria-label="提示级别">
            <button class="seg-btn" data-ai="hint" data-level="1" title="只给关键观察与算法方向">方向</button>
            <button class="seg-btn" data-ai="hint" data-level="2" title="给出状态定义 / 转移 / 贪心策略等步骤">步骤</button>
            <button class="seg-btn" data-ai="hint" data-level="3" title="给出伪代码，仍不给完整可提交代码">伪代码</button>
          </div>
        </section>
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-icon">${icon('zap', 15)}</span>
            <div class="ai-group-text">
              <div class="ai-group-title">一键生成</div>
              <div class="ai-group-desc">题解、造测试数据、翻译题面</div>
            </div>
          </div>
          <div class="ai-row">
            <button class="btn small" data-ai="editorial" title="题意 / 关键观察 / 算法 / 正确性 / 复杂度 / 易错点 / 参考代码">${icon('book', 13)}AI 题解</button>
            <button class="btn small" data-ai="generateTests" title="让 AI 追加 5 组可核对的测试到「测试」标签页">${icon('flask', 13)}AI 造测试数据</button>
            <button class="btn small" data-ai="translate" title="把题面翻译为简体中文并写回题目">${icon('globe', 13)}AI 翻译题面</button>
          </div>
        </section>
        <section class="ai-group">
          <div class="ai-group-head">
            <span class="ai-icon">${icon('message', 15)}</span>
            <div class="ai-group-text">
              <div class="ai-group-title">提问 / 找错</div>
              <div class="ai-group-desc">结合题面与当前代码回答，或按错误症状定位 bug</div>
            </div>
          </div>
          <div class="ai-row ask-row">
            <input id="ai-input" class="text-input" placeholder="想问 AI 的问题，或错误症状…（回车直接提问）" spellcheck="false" />
            <button class="btn small primary" data-ai="ask" title="结合题面与当前代码提问">${icon('send', 12)}问 AI</button>
            <button class="btn small" data-ai="debug" title="结合错误症状定位 bug、给反例与最小修改">${icon('alert', 13)}AI 找错</button>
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
    updateAiOutput();
  }

  function updateAiOutput() {
    const el = $('ai-output');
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
    const compText = comp.running
      ? `运行中 · http://127.0.0.1:${comp.port}/`
      : comp.error
        ? `启动失败（端口 ${comp.port}）：${comp.error}`
        : '未启动（可在设置 att.companion.enabled 中开启）';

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
    post({ type: 'run' });
  }

  function runSingle(index) {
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
      if (btn.id === 'btn-tests') post({ type: 'command', name: 'att.tests.open' });
      else if (btn.id === 'btn-run') runAll();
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
          result = S.result || null;
          ai = S.ai || null;
        } else if (!S.empty) {
          tests = cloneTests(S.tests);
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
