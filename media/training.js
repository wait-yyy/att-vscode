'use strict';

(() => {
  const api = acquireVsCodeApi();
  const post = (type, data = {}) => api.postMessage({ type, ...data });
  const esc = window.ATTUtil.escapeHtml;
  const $ = id => document.getElementById(id);
  const app = $('app');
  const tabs = { stats: '训练统计', recommend: '专项训练', filter: '题库筛选', contest: '模拟比赛', guide: '使用向导' };
  const filters = window.ATTProblemFilter?.(app, post);
  const recommendations = window.ATTRecommendations?.(app, post);
  const languages = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };
  let state, report, timer, pickedDay, reviewId, preview;
  const markdown = window.markdownit?.({ html: false, linkify: false }).disable(['image', 'link', 'autolink']);
  let tab = 'stats', metric = 'runs', checking = false;
  let name = '', minutes = '120';
  const button = (action, text, style = '') =>
    `<button type="button" class="btn ${style}" data-act="${action}">${text}</button>`;
  const option = (value, text, active) => `<option value="${esc(value)}" ${active ? 'selected' : ''}>${esc(text)}</option>`;
  const stat = (label, value) => `<div><span>${label}</span><strong>${esc(value)}</strong></div>`;
  const title = (id, text) => `<button class="problem" data-act="open" data-id="${esc(id)}">${esc(text)}</button>`;
  const localTime = value => new Date(value).toLocaleString('zh-CN', { hour12: false });
  const table = (headers, rows) => `<div class="scroll"><table><thead><tr>${headers.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;

  function calendar() {
    const { year, days, offset } = state.calendar;
    const columns = Math.ceil((days.length + offset) / 7);
    const months = [];
    const cells = days.map((day, index) => {
      const col = Math.floor((index + offset) / 7) + 1;
      if (day.date.endsWith('-01')) months.push(`<span style="grid-column:${col} / span 2">${months.length + 1}月</span>`);
      const label = `${day.date} · 尝试 ${day.runs} 次 · 首次通过 ${day.solved} 题`;
      const future = day.date > state.today;
      const level = [1, 2, 4, 8].filter(n => n <= day[metric]).length;
      const picked = pickedDay === day.date;
      return `<button class="cell l${level}" data-act="day" data-index="${index}"
        title="${label}" aria-label="${label}" aria-pressed="${picked}" tabindex="${picked ? 0 : -1}"
        ${future ? 'disabled' : ''} ${index === 0 ? 'style="grid-row:' + (offset + 1) + '"' : ''}></button>`;
    });
    return `<section>
      <div class="line"><h2>年度热力图</h2><div class="actions">
        <select id="year" aria-label="统计年份">${state.years.map(y => option(y, y + ' 年', y === year)).join('')}</select>
        <select id="metric" aria-label="热力图指标">${option('runs', '尝试次数', metric === 'runs')}${option('solved', '首次通过', metric === 'solved')}</select>
      </div></div>
      <div class="scroll"><div class="heat" style="--weeks:${columns}">
        <div class="months">${months.join('')}</div>
        <div class="weekdays"><span>一</span><span>三</span><span>五</span><span>日</span></div>
        <div class="cells">${cells.join('')}</div>
      </div></div>
      <div class="line legend"><span>选择日期查看明细 · 方向键可移动</span><div class="actions">
        ${['0', '1', '2–3', '4–7', '8+'].map((text, i) => `<i class="l${i}"></i>${text}`).join('')}
      </div></div>
      <div id="daily">${daily()}</div>
    </section>`;
  }

  function daily() {
    const day = state.calendar.days.find(d => d.date === pickedDay);
    if (!day) return '';
    const records = state.recent.filter(r => r.date === pickedDay);
    return `<div class="line"><h3>${day.date}</h3><span>尝试 ${day.runs} 次 · 首次通过 ${day.solved} 题</span></div>
      ${records.length ? table(['时间', '题目', '语言', '来源', '结果'], records.map(r => `<tr>
        <td>${esc(new Date(r.at).toLocaleTimeString('zh-CN', { hour12: false }))}</td><td>${title(r.id, r.title || '#' + r.id)}</td>
        <td>${esc(languages[r.language] || r.language)}</td><td>${r.channel === 'oj' ? 'OJ' : r.channel === 'local' ? '本地' : '历史'}</td>
        <td class="${r.verdict === 'AC' ? 'pass' : ''}">${esc(r.verdict)}</td></tr>`).join('')) : ''}
      ${!day.runs ? '<p>当天没有训练记录。</p>' : day.runs > records.length ? '<p>明细只保留最近 500 次记录，日统计保留全部尝试。</p>' : ''}`;
  }

  function stats() {
    const { summary: s, calendar: c } = state;
    if (!c.days.some(d => d.date === pickedDay)) {
      pickedDay = c.days.find(d => d.date === state.today && d.runs)?.date ||
        [...c.days].reverse().find(d => d.runs)?.date || (c.year === Number(state.today.slice(0, 4)) ? state.today : c.days[0].date);
    }
    const rows = c.months.map(m => {
      const month = String(m.month).padStart(2, '0');
      const future = `${c.year}-${month}` > state.today.slice(0, 7);
      return `<tr><th scope="row">${m.month} 月</th>
        <td>${future ? '—' : m.activeDays}</td><td>${future ? '—' : m.runs}</td><td>${future ? '—' : m.solved}</td>
        <td>${m.activeDays ? (m.runs / m.activeDays).toFixed(1) : '—'}</td></tr>`;
    }).join('');
    return `<div class="line"><div><h1>训练统计</h1>
      <p>题库通过 ${s.solved} / ${s.total}　·　今天尝试 ${s.todayRuns} 次，首次通过 ${s.todaySolved} 题</p></div>
      ${button('refresh', '刷新')}</div>
      <div class="metrics">${stat(c.year + ' 年活跃天数', c.totals.activeDays)}${stat('全年尝试', c.totals.runs)}
      ${stat('全年首次通过', c.totals.solved)}${stat('当前连续天数', s.streakDays)}</div>
      ${!s.total ? `<div class="line intro">从一道离线练习开始，跑完全部测试后就会留下记录。${button('guide', '使用向导', 'primary')}</div>` : ''}
      ${calendar()}
      <section><h2>月度统计表 · ${c.year}</h2>
        ${table(['月份', '活跃天数', '尝试次数', '首次通过', '每活跃日尝试'], rows)}
        <p>计入 ATT 题库的本地全测和 OJ 最终回执。首次通过按题目去重，本地通过只代表当前用例全部通过。</p>
      </section>`;
  }

  function duration(ms) {
    const seconds = Math.ceil(Math.max(ms, 0) / 1000);
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  }

  function scoreboard(c, live) {
    const solved = c.problems.filter(p => p.solvedAt != null).length;
    const rows = c.problems.map((p, index) => {
      const ac = p.solvedAt != null;
      const kind = p.firstAc === 'oj' ? 'OJ' : p.ojAccepted ? '本地，后获 OJ AC' : '本地';
      return `<tr><td>${String.fromCharCode(65 + index)}</td><td>${title(p.id, p.title)}</td>
        <td>${p.attempts}</td><td class="${ac ? 'pass' : ''}">${ac ? duration(p.solvedAt - c.start) + ' · ' + kind : '—'}</td>
        <td>${ac ? esc(p.beforeAc) : '—'}</td><td>${esc(p.lastVerdict || '未尝试')}</td></tr>`;
    }).join('');
    const next = c.problems.find(p => p.solvedAt == null && p.attempts) || c.problems.find(p => p.solvedAt == null);
    return `<div class="line"><div><h2>${esc(c.name)}</h2><p>${localTime(c.start)} 开始 · ${live ? '预计' : c.ended ? '提前' : '到时'} ${localTime(c.ended || c.deadline)} 结束</p></div>
      ${live ? `<div class="actions"><strong id="countdown" role="timer">${duration(c.deadline - Date.now())}</strong>
        <button class="btn danger" data-act="finish" data-id="${c.id}">提前结束</button></div>` : ''}</div>
      <div class="metrics">${stat('已通过', solved + ' / ' + c.problems.length)}${stat('OJ 通过', c.problems.filter(p => p.ojAccepted).length)}
        ${stat('总尝试次数', c.problems.reduce((s, p) => s + p.attempts, 0))}${stat('未尝试', c.problems.filter(p => !p.attempts).length)}</div>
      ${table(['编号', '题目', '尝试', '首次通过用时', '通过前失败', '最近结果'], rows)}
      ${live ? '<p>点击题名打开源码。切换编辑器或关闭页面后，倒计时仍在状态栏显示。</p>' :
        next ? `<p>建议先补练 ${title(next.id, next.title)} · ${next.attempts ? '上次结果 ' + esc(next.lastVerdict) : '本场未尝试'}。赛后练习不改变成绩。</p>` :
        '<p class="pass">本场全部通过。可回看通过前失败次数较多的题目。</p>'}`;
  }

  function startForm(enabled) {
    return `<form id="start">
      <label>比赛名称<input id="name" maxlength="50" placeholder="模拟赛" value="${esc(name)}"></label>
      <label>时长（分钟）<input id="minutes" type="number" min="1" max="600" step="1" value="${esc(minutes)}" required></label>
      <button type="submit" class="btn primary" ${enabled ? '' : 'disabled'}>选题并开始</button>
    </form>`;
  }

  function closePreview() {
    if (preview) post('closeReview', { token: preview.token });
    preview = null;
  }

  function reviewPanel(id) {
    if (preview?.id !== id) return `<div class="actions">${button('previewReview', '预览 Markdown 复盘', 'primary')}</div>`;
    const { busy, note, markdown: text } = preview;
    const body = markdown ? markdown.render(text) : `<pre>${esc(text)}</pre>`;
    return `<div class="review-panel">
      <div class="actions">
        ${busy === 'ai' ? button('cancelReview', '取消 AI 分析', 'danger') :
          `<button class="btn" data-act="analyzeReview" ${busy ? 'disabled' : ''}>生成 AI 建议</button>`}
        <button class="btn primary" data-act="saveReview" ${busy ? 'disabled' : ''}>另存为 Markdown…</button>
        ${button('closeReview', '关闭预览')}
      </div>
      <p>仅在生成建议时发送本场题号和计分统计，不发送题名、题面或源码。保存时请选择新文件名。</p>
      <p class="review-note" role="status">${esc(note)}</p>
      <article aria-label="Markdown 复盘预览" tabindex="0">${body}</article>
    </div>`;
  }

  function contest() {
    const current = state.contests[0];
    const active = current && current.ended == null && current.deadline > Date.now();
    const history = state.contests.slice(active ? 1 : 0);
    const review = history.find(c => c.id === reviewId) || history[0];
    if (active) {
      timer = setInterval(() => {
        if (current.deadline <= Date.now()) {
          closePreview();
          reviewId = current.id;
          render();
          post('refresh');
        } else $('countdown').textContent = duration(current.deadline - Date.now());
      }, 1000);
    }
    return `<h1>模拟比赛</h1><p>每题首次通过计 1 题。只统计本场开始后发起、截止前返回的本地全测和 OJ 最终回执。单测和仅编译不计分。</p>
      <section>${active ? scoreboard(current, true) : `
        <h2>创建模拟赛</h2>
        ${startForm(state.summary.total)}
        <p>${state.summary.total ? '从题库选择 1 至 26 题，可搜索题单名称。确认选题后开始计时。' : '题库暂无题目，请从使用向导添加题目。'}</p>
      `}</section>
      <section><div class="line"><h2>比赛复盘</h2>
        ${review ? `<select id="review" aria-label="选择历史比赛">${history.map(c => option(c.id, localTime(c.start) + ' · ' + c.name, c.id === review.id)).join('')}</select>` : ''}
      </div>
      ${review ? scoreboard(review, false) : '<p>比赛结束后可在此回顾每题耗时、失败次数和未完成题目。</p>'}
      <p>当前题库保留最近 20 场比赛。通过用时从开赛时刻算起。</p>
      ${review ? reviewPanel(review.id) : ''}</section>`;
  }

  function guide() {
    const options = Object.entries(languages).map(([key, label]) => option(key, label, key === state.language));
    return `<h1>首次使用 ATT</h1><p>只需安装所选语言的工具链。例题、样例测试和训练统计都可以离线使用。</p>
      <section><h2>01　选择默认语言，检查环境</h2>
        <p>语言选择保存到用户设置，用于新建源码。已有源码保留原语言。</p>
        <div class="actions"><select id="language" aria-label="默认语言">${options.join('')}</select>
          <button class="btn primary" data-act="diagnose" ${checking ? 'disabled' : ''}>${checking ? '正在检测…' : '一键诊断'}</button>
          ${button('settings', 'ATT 设置')}${button('codes', '模板与算法库')}${button('receiver', '接收器状态')}</div>
        <p>诊断会编译运行四种语言的内置示例，跳过自定义附加参数。不会执行当前源码、访问 OJ 或读取登录信息。</p>
        <div aria-live="polite">${report ? table(['检查项', '状态', '说明'], report.map(r => `<tr><td>${esc(r.name)}</td>
          <td class="${r.ok ? 'pass' : 'attention'}">${r.ok ? '正常' : '请检查'}</td><td class="detail">${esc(r.detail)}</td></tr>`).join('')) : ''}</div>
      </section>
      <section><h2>02　加入第一道题</h2>
        <p>从 A + B 开始，或选择已有题目。打开 CPH 源文件后，可把当前样例存入 ATT；外部文件保持原样。需要 ATT 接收浏览器题目时，请先检查接收器状态。</p>
        <div class="actions">${button('example', '打开离线例题', 'primary')}${button('crawl', '爬取题目')}${button('import', '导入 JSON')}${button('importCph', '从 CPH 存入')}</div>
      </section>
      <section><h2>03　运行全部测试</h2>
        <p>写好代码后按 Ctrl+Alt+R 或点击测试侧栏的「运行全部」。测试以你的系统权限执行，能访问文件和网络，请只运行可信代码。本地通过后仍需到原站确认正式成绩。</p>
        <div class="actions">${button('tests', '打开测试侧栏')}${button('stats', '查看热力图')}${button('contest', '模拟比赛')}</div>
      </section>`;
  }

  function render() {
    if (!state) return;
    clearInterval(timer);
    const content = tab === 'recommend' ? '<div id="recommend"></div>' : tab === 'filter' ? '<div id="filter"></div>' :
      tab === 'guide' ? guide() : tab === 'contest' ? contest() : stats();
    app.innerHTML = `<main><nav aria-label="训练中心">${Object.entries(tabs).map(([id, label]) =>
      `<button data-act="${id}" ${id === tab ? 'aria-current="page"' : ''}>${label}</button>`).join('')}</nav>
      <div id="notice" role="alert" hidden></div>${content}</main>`;
    if (tab === 'filter') filters.enter(startForm);
    if (tab === 'recommend') recommendations.enter();
  }

  function selectDay(index, focus) {
    const day = state.calendar.days[index];
    if (!day || day.date > state.today) return;
    const selected = app.querySelector('.cell[aria-pressed="true"]');
    if (selected) {
      selected.setAttribute('aria-pressed', 'false');
      selected.tabIndex = -1;
    }
    const cell = app.querySelector(`[data-index="${index}"]`);
    cell.setAttribute('aria-pressed', 'true');
    cell.tabIndex = 0;
    if (focus) cell.focus();
    pickedDay = day.date;
    $('daily').innerHTML = daily();
  }

  app.addEventListener('keydown', event => {
    if (event.target.dataset.act !== 'day') return;
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (step) {
      event.preventDefault();
      selectDay(Number(event.target.dataset.index) + step, true);
    }
  });
  app.addEventListener('click', event => {
    const btn = event.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    if (Object.hasOwn(tabs, act)) {
      if (act !== 'contest') closePreview();
      if (tab === 'filter') filters.leave();
      if (tab === 'recommend') recommendations.leave();
      tab = act;
      render();
      post('refresh');
    } else if (act === 'previewReview') post(act, { id: Number($('review').value) });
    else if (['analyzeReview', 'cancelReview', 'saveReview', 'closeReview'].includes(act)) {
      if (preview) post(act, { token: preview.token });
    } else if (act === 'day') selectDay(Number(btn.dataset.index), false);
    else if (act === 'finish' || act === 'open') post(act, { id: Number(btn.dataset.id) });
    else post(act);
  });
  app.addEventListener('change', ({ target }) => {
    if (target.id === 'language') post('language', { value: target.value });
    if (target.id === 'year') post('refresh', { year: Number(target.value) });
    if (target.id === 'metric') { metric = target.value; render(); }
    if (target.id === 'review') { closePreview(); reviewId = Number(target.value); render(); }
  });
  app.addEventListener('input', ({ target }) => {
    if (target.id === 'name') name = target.value;
    if (target.id === 'minutes') minutes = target.value;
  });
  app.addEventListener('submit', event => {
    event.preventDefault();
    if (event.target.id === 'start') {
      const options = { name, minutes: Number(minutes) };
      if (tab === 'filter') filters.start(options);
      else post('start', options);
    }
  });
  window.addEventListener('message', ({ data }) => {
    switch (data.type) {
      case 'reviewState':
        if (data.preview && (tab !== 'contest' || Number($('review')?.value) !== data.preview.id)) {
          post('closeReview', { token: data.preview.token });
          return;
        }
        preview = data.preview;
        if (tab !== 'contest') return;
        break;
      case 'recommend':
        if (tab === 'recommend') recommendations.receive(data);
        return;
      case 'filter':
        if (tab === 'filter') filters.receive(data);
        return;
      case 'state':
        if (state?.contests[0]?.id !== data.state.contests[0]?.id || state?.contests[0]?.ended !== data.state.contests[0]?.ended) {
          closePreview();
          reviewId = undefined;
        }
        if (data.tab && data.tab !== 'contest') closePreview();
        state = data.state;
        if ((tab === 'filter' || tab === 'recommend') && !data.tab) return;
        if (Object.hasOwn(tabs, data.tab)) tab = data.tab;
        break;
      case 'checking':
        checking = true;
        report = null;
        if (tab === 'filter' || tab === 'recommend') return;
        break;
      case 'report':
        checking = false;
        report = data.rows;
        if (tab === 'filter' || tab === 'recommend') return;
        break;
      case 'toast':
        if ($('notice')) {
          $('notice').textContent = data.message;
          $('notice').hidden = false;
        }
        return;
      default: return;
    }
    render();
  });
  post('ready');
})();
