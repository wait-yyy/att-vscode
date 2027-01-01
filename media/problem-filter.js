'use strict';

// 只保留当前表单和一页摘要。题目身份、抽签和比赛范围由宿主持有。
window.ATTProblemFilter = (app, post) => {
  const $ = id => document.getElementById(id);
  const esc = window.ATTUtil.escapeHtml;
  const fields = { oj: 'OJ', lists: '比赛或题单', tags: '算法标签', difficulties: '难度',
    categories: '分类', folders: '文件夹' };
  const levels = [['easy', '简单'], ['medium', '中等'], ['hard', '困难']];
  const labels = new Map(levels);
  const option = (value, label, current) =>
    `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;
  const options = (items, current) => items.map(([v, text]) => option(v, text, current)).join('');
  const button = (action, text, attrs = '') =>
    `<button type="button" class="btn" data-filter="${action}" ${attrs}>${esc(text)}</button>`;
  const select = (key, label, items, current, placeholder = '不限') =>
    `<label>${label}<select id="f-${key}">${option('', placeholder)}${options(items, current)}</select></label>`;
  const toggle = (key, label, yes, no, current) =>
    select(key, label, [['true', yes], ['false', no]], String(current));
  let request = 0, revision, query, choices, result, startForm, plans, selected;
  let dirty, busy, removals;

  function status(text, error = false) {
    $('f-status').textContent = text;
    $('f-status').classList.toggle('attention', error);
  }

  function send(action, extra = {}) {
    busy = !['cancel', 'leave'].includes(action);
    if (action !== 'leave') {
      $('f-cancel').hidden = !busy;
      $('f-body').disabled = busy;
      status(busy ? '正在处理…' : '已取消。');
    }
    post('filter', { request: ++request, revision, action, ...extra });
  }

  function enter(form) {
    startForm = form;
    revision = result = undefined;
    selected = '';
    plans = [];
    dirty = false;
    $('filter').innerHTML = `<div class="line"><h1>题库高级筛选</h1>${button('back', '返回题库')}</div>
      <div class="actions"><span id="f-status" role="status"></span>${button('cancel', '取消', 'id="f-cancel" hidden')}</div>
      <fieldset id="f-body"><div id="f-editor"></div><div id="f-output"></div></fieldset>`;
    send('init');
  }

  function range(key, title, type, value) {
    const bounds = ['min', 'max'].map((side, i) => {
      const label = title + (i ? '上限' : '下限');
      const attrs = `id="f-${key}-${side}" aria-label="${label}"`;
      const val = value?.[side];
      if (type === 'level') return `<select ${attrs}>${option('', '不限')}${options(levels, val)}</select>`;
      const step = key === 'attempts' ? 'min="0" step="1"' : type === 'number' ? 'step="any"' : '';
      return `<input ${attrs} type="${type}" ${step} value="${esc(val ?? '')}" placeholder="${i ? '最高' : '最低'}">`;
    });
    return `<div class="f-range"><span>${title}</span><div>${bounds.join('<span>至</span>')}</div></div>`;
  }

  function editor() {
    const q = query;
    const facets = Object.entries(fields).map(([key, label]) => {
      const rows = choices[key].map(([, text], index) => [index, text]);
      return select(key, label, rows, '', '添加选项…');
    });
    $('f-editor').innerHTML = `<section>
      <div class="actions f-plans">
        <select id="f-plan" aria-label="已保存方案"></select>
        ${button('load', '加载')}${button('update', '更新')}${button('delete', '删除')}
        <input id="f-name" maxlength="48" aria-label="新方案名称" placeholder="新方案名称">
        ${button('save', '保存为新方案')}
      </div>
      <form id="f-form">
        <div class="f-grid">
          <label class="f-wide">关键词<input id="f-text" type="search" placeholder="题名、原站题号、题面或 #编号" value="${esc(q.text)}"></label>
          ${facets.join('')}
          ${toggle('solved', '通过状态', '已通过', '未通过', q.solved)}
          ${toggle('hasTests', '测试用例', '有测试', '无测试', q.hasTests)}
          ${range('attempts', '尝试次数', 'number', q.attempts)}
          ${select('site', '难度区间类型', choices.oj.slice(1), q.difficultyRange?.site, '按分级')}
          <div id="f-bounds">${range('difficultyRange', '难度区间', q.difficultyRange?.site ? 'number' : 'level', q.difficultyRange)}</div>
          <div class="f-wide" id="f-dates">${range('lastPractice', '最近练习日期（含首尾）', 'date', q.lastPractice)}</div>
          <label class="f-check"><input type="checkbox" id="f-never" ${q.lastPractice === null ? 'checked' : ''}>无练习时间</label>
        </div>
        <p>同一多选条件满足任一项即可，不同条件须同时满足。文件夹包含子目录。</p>
        <div id="f-chips" class="actions"></div>
        <div class="actions"><button class="btn primary" id="f-apply" type="submit">应用筛选</button>
          ${button('clear', '清空全部')}<span id="f-hint"></span></div>
      </form>
    </section>`;
    $('f-dates').hidden = q.lastPractice === null;
    planOptions();
    chips();
  }

  function planOptions() {
    if (!plans.includes(selected)) selected = '';
    $('f-plan').innerHTML = option('', '已保存方案') + options(plans.map(n => [n, n]), selected);
    lock();
  }

  function lock() {
    const unavailable = dirty || !result;
    $('f-output').hidden = unavailable;
    $('f-hint').textContent = dirty ? '条件已修改，应用后查看结果。' : '';
    for (const action of ['save', 'load', 'update', 'delete']) {
      const btn = app.querySelector(`[data-filter="${action}"]`);
      btn.disabled = (['save', 'update'].includes(action) && unavailable) || (action !== 'save' && !selected);
    }
  }

  function collect() {
    const q = {};
    const value = key => $('f-' + key).value;
    if (value('text').trim()) q.text = value('text').trim();
    for (const key of Object.keys(fields)) if (query[key]?.length) q[key] = query[key];
    for (const key of ['solved', 'hasTests']) if (value(key)) q[key] = value(key) === 'true';
    for (const key of ['attempts', 'lastPractice', 'difficultyRange']) {
      const site = key === 'difficultyRange' && value('site');
      for (const side of ['min', 'max']) {
        const raw = value(key + '-' + side);
        if (!raw) continue;
        q[key] ??= site ? { site } : {};
        q[key][side] = key === 'attempts' || site ? Number(raw) : raw;
      }
    }
    if ($('f-never').checked) q.lastPractice = null;
    return q;
  }

  function chips() {
    const q = query;
    const rows = [];
    removals = [];
    const add = (key, text, index) => {
      const i = removals.push(() => {
        const next = { ...q };
        if (index === undefined || q[key].length === 1) delete next[key];
        else next[key] = q[key].filter((_, i) => i !== index);
        return next;
      }) - 1;
      rows.push(button('remove', text + ' ×', `data-index="${i}" aria-label="移除${esc(text)}"`));
    };
    if (q.text) add('text', '关键词 · ' + q.text);
    for (const [key, title] of Object.entries(fields)) {
      q[key]?.forEach((v, i) => {
        const label = choices[key].find(row => row[0] === v)?.[1] ?? `${v}（当前库未找到）`;
        add(key, title + ' · ' + label, i);
      });
    }
    if ('solved' in q) add('solved', q.solved ? '已通过' : '未通过');
    if ('hasTests' in q) add('hasTests', q.hasTests ? '有测试' : '无测试');
    if (q.lastPractice === null) add('lastPractice', '无练习时间');
    for (const [key, title] of [['attempts', '尝试'], ['lastPractice', '最近练习'], ['difficultyRange', '难度']]) {
      const r = q[key];
      if (!r) continue;
      const label = v => labels.get(v) ?? v ?? '不限';
      add(key, `${r.site || title} · ${label(r.min)} 至 ${label(r.max)}`);
    }
    $('f-chips').innerHTML = rows.join('') || '<span>全库 · 未设条件</span>';
  }

  function output() {
    const { count, total, unknownTests, rows, page, pages } = result;
    $('f-output').innerHTML = `<section>
      <div class="line"><h2 id="f-count" aria-live="polite">匹配 ${count} / ${total} 题</h2>
        ${button('random', '随机抽一题', count ? '' : 'disabled')}</div>
      ${unknownTests ? `<p class="attention">${unknownTests} 题无法核对测试，已排除。</p>` : ''}
      ${count ? `<details><summary>从结果创建模拟赛</summary>
        <p>从全部 ${count} 题中选择 1 至 26 题，确认选题后开始计时。</p>${startForm(true)}</details>
        <ol id="f-rows">${rows.map(p => `<li>
          <button type="button" class="problem" data-filter="open" data-id="${p.id}">#${p.id}　${esc(p.title)}</button>
          <span>${esc(p.group)} · ${labels.get(p.difficulty) || '未分级'} · ${p.solved ? '已通过' : '未通过'}${p.testCount == null ? '' : ` · ${p.testCount} 组用例`}</span>
        </li>`).join('')}</ol>` :
        `<p>${total ? '没有符合条件的题目。请移除条件或清空全部。' : '题库为空，请返回题库导入题目。'}</p>`}
      ${pages > 1 ? `<div class="actions">${button('prev', '上一页', page ? '' : 'disabled')}第 ${page + 1} / ${pages} 页${button('next', '下一页', page + 1 < pages ? '' : 'disabled')}</div>` : ''}
    </section>`;
  }

  function receive(data) {
    if (data.request !== request) return;
    if (data.progress) return status(data.progress);
    busy = false;
    $('f-cancel').hidden = true;
    $('f-body').disabled = false;
    if (data.plans) plans = data.plans;
    if ('selected' in data) selected = data.selected;
    if (data.result) result = data.result;
    if (data.choices) {
      choices = { ...data.choices, difficulties: [...levels] };
      for (const [key, rows] of Object.entries(choices)) {
        rows.unshift([null, key === 'oj' ? '未知 OJ' : '未设置']);
      }
      revision = data.revision;
      query = data.query || {};
      dirty = false;
      editor();
    } else if ($('f-plan')) planOptions();
    if (data.result) {
      output();
      if (!data.choices) $('f-count').scrollIntoView({ block: 'nearest' });
    }
    if (!$('f-plan')) $('f-editor').innerHTML = button('retry', '重新加载');
    status(data.error || data.message || '', Boolean(data.error));
  }

  app.addEventListener('input', e => {
    if (e.target.form?.id !== 'f-form') return;
    const key = e.target.id.slice(2);
    if (Object.hasOwn(fields, key) && e.target.value !== '') {
      const value = choices[key][Number(e.target.value)][0];
      const values = query[key] ??= [];
      if (!values.includes(value)) values.push(value);
      e.target.value = '';
    } else if (key === 'site') {
      $('f-bounds').innerHTML = range('difficultyRange', '难度区间', e.target.value ? 'number' : 'level');
    } else if (key === 'never') $('f-dates').hidden = e.target.checked;
    dirty = true;
    query = collect();
    chips();
    lock();
    status('');
  });
  app.addEventListener('change', e => {
    if (e.target.id === 'f-plan') {
      selected = e.target.value;
      lock();
    }
  });
  app.addEventListener('submit', e => {
    if (e.target.id !== 'f-form') return;
    e.preventDefault();
    if (!busy) send('apply', { query: collect() });
  });
  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-filter]');
    if (!btn || btn.disabled) return;
    const { filter, index, id } = btn.dataset;
    if (filter === 'back') return post('backToLibrary');
    if (filter === 'cancel') return send('cancel');
    if (busy) return;
    switch (filter) {
      case 'retry': return send('init');
      case 'clear': return send('apply', { query: {} });
      case 'remove': return send('apply', { query: removals[Number(index)]() });
      case 'save': return send('save', { name: $('f-name').value });
      case 'load': case 'update': case 'delete': return send(filter, { name: selected });
      case 'prev': case 'next': return send('page', { page: result.page + (filter === 'next' ? 1 : -1) });
      case 'random': case 'open': return send(filter, { id: Number(id) });
    }
  });

  return { enter, receive, leave: () => send('leave'), start: options => send('contest', options) };
};
