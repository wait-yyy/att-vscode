(() => {
  'use strict';

  const api = acquireVsCodeApi();
  const esc = window.ATTUtil.escapeHtml;
  const post = (type, values = {}) => api.postMessage({ type, ...values });
  const $ = selector => document.querySelector(selector);
  const labels = { cpp: 'C++', c: 'C', python: 'Python', java: 'Java' };
  const nav = ['全部内容','代码模板','算法片段','我的收藏','最近使用','我的创建'];
  const kinds = ['', 'template', 'snippet'];
  const choices = (values, current) => Object.entries(values).map(([value, name]) =>
    `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(name)}</option>`).join('');
  const menu = values => Object.fromEntries(values.map(name => [name, name]));
  const button = (action, name, primary = false) =>
    `<button type="button" data-action="${action}" class="${primary ? 'primary' : ''}">${name}</button>`;
  const list = value => value.split(/[,，]/).map(s => s.trim()).filter(Boolean);
  const selected = new Set();
  let state, item, id, filters = {}, preferred, initial, timer, toastTimer, editing;
  $('#library').innerHTML = `
    <header><h1>模板与算法库</h1>
      <input id="search" type="search" aria-label="搜索代码库" placeholder="搜索算法、模板、前缀或标签…" autocomplete="off">
      ${button('create','＋ 新建',true)}${button('import','导入')}${button('backup','备份')}
    </header>
    <div id="warning" role="alert" hidden></div>
    <div class="columns">
      <nav aria-label="代码库导航">
        <div id="views"></div>
        <div class="caption">分类管理</div><div id="categories"></div>
      </nav>
      <section class="results" aria-label="检索结果">
        <div id="filters"></div>
        <div class="tools"><strong id="total" aria-live="polite"></strong>
          ${button('resetFilters','清空筛选')}${button('filtered','导出结果')}
        </div>
        <div id="batch" hidden></div><div id="rows">正在加载…</div>
      </section>
      <article aria-label="代码详情" tabindex="0"></article>
    </div>
    <dialog aria-labelledby="edit-title"><form id="edit"></form></dialog>
    <output role="status" hidden></output>`;

  function notify(message) {
    const el = $('output');
    el.hidden = false;
    el.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }

  function query(reset = true) {
    if (reset) { filters.limit = 80; selected.clear(); }
    post('list', { filters });
  }

  function batch() {
    const el = $('#batch');
    el.hidden = !selected.size;
    el.innerHTML = `已选 ${selected.size} 项 ${button('exportSelected','导出')}${button('move','分类')}
      ${button('tags','标签')}${button('deleteSelected','删除')}${button('unselect','取消')}`;
  }

  function pick(next) {
    id = next;
    item = null;
    for (const el of document.querySelectorAll('[data-row]')) el.setAttribute('aria-pressed', String(el.dataset.row === id));
    $('article').textContent = next ? '加载详情…' : '没有匹配的内容。请调整筛选，或新建个人条目。';
    if (id) post('detail', { id });
  }

  function render() {
    const { categories, custom, tags, rows, counts, total, invalid } = state;
    $('#warning').hidden = !invalid;
    $('#warning').textContent = `有 ${invalid} 条记录异常，当前只读。请备份并修复 code-library/index.json。`;
    $('#views').innerHTML = nav.map((name, index) => {
      const active = [!filters.kind && !filters.favorite && !filters.recent && !filters.origin,
        filters.kind === 'template',filters.kind === 'snippet',filters.favorite,filters.recent,filters.origin === 'mine'][index];
      return `<button data-view="${index}" aria-pressed="${!!active}">${name}<small>${counts[index]}</small></button>`;
    }).join('') + (filters.recent ? button('clear','清空最近记录') : '');
    $('#categories').innerHTML = button('category','＋ 分类') + custom.map(name =>
      `<div class="cat"><button data-category="${esc(name)}">${esc(name)}</button>
        <button data-rename="${esc(name)}" aria-label="重命名 ${esc(name)}">改名</button>
        <button data-remove="${esc(name)}" aria-label="删除 ${esc(name)}">删除</button></div>`).join('');
    if (!categories.includes(filters.category)) filters.category = '';
    const select = (key, name, values) =>
      `<select aria-label="${name}" data-filter="${key}">${choices({ '': name, ...values }, filters[key])}</select>`;
    $('#filters').innerHTML = select('language','全部语言',labels) + select('category','全部分类',menu(categories)) +
      select('tag','全部标签',menu(tags)) + select('origin','全部来源',{ mine:'我的创建', builtin:'内置' }) +
      select('sort','按相关度',{ uses:'最常使用', recent:'最近使用', name:'按名称' });
    $('#total').textContent = total + ' 项';
    $('#rows').innerHTML = rows.map(row => `<div class="result">
      <input type="checkbox" aria-label="选择 ${esc(row.name)}" data-check="${esc(row.id)}" ${selected.has(row.id) ? 'checked' : ''}>
      <button data-row="${esc(row.id)}">
        <span class="headline"><b>${row.favorite ? '★ ' : ''}${esc(row.name)}</b><small>${labels[row.language]}</small></span>
        <span class="description">${esc(row.description || row.category)}</span>
        <small>${row.builtin ? '内置' : '个人'} · ${row.kind === 'template' ? '模板' : '片段'} · ${row.uses} 次 ${row.isDefault ? ' · 默认' : ''}</small>
      </button></div>`).join('') + (total > rows.length ? button('more','加载更多') : '');
    batch();
    const next = [state.focus, id].find(key => rows.some(row => row.id === key)) || rows[0]?.id;
    pick(next);
    if (initial) {
      if (initial.draft) edit(initial.draft.item, initial.draft);
      else if (initial.create) create(initial.create);
      initial = null;
    }
  }

  function detail(row, preview) {
    const template = row.kind === 'template';
    const meta = [['使用说明',row.usage],['依赖',row.dependencies],['注意事项',row.notes],['别名',row.aliases.join(' · ')]];
    $('article').innerHTML = `<div class="eyebrow">${labels[row.language]}　/　${esc(row.category)}　/　${row.builtin ? '内置只读' : '个人'}</div>
      <h2>${esc(row.name)}</h2><p>${esc(row.description)}</p>
      <div class="chips">${[row.time && '时间 ' + row.time,row.space && '空间 ' + row.space, ...row.tags].filter(Boolean)
        .map(value => `<span>${esc(value)}</span>`).join('')}</div>
      <div class="tools">
        ${template ? button('newFile','新建文件',true) : button('insert','插入代码',true)}
        ${button('clipboard','复制代码') + button('favorite',row.favorite ? '★ 已收藏' : '☆ 收藏')}
        ${!row.builtin ? button('edit','编辑') : ''}
      </div>
      <small>${template ? (row.isDefault ? '当前语言的默认模板' : '完整源码') : '目标 · ' + esc(state.target || '插入时选择')}
        ${row.prefix ? '　前缀 · ' + esc(row.prefix) : ''}${row.snippetMode ? ' · Snippet 模式' : ''}</small>
      <pre tabindex="0" aria-label="代码预览"><code>${esc(row.code)}</code></pre>
      ${preview !== undefined ? `<details><summary>查看变量展开结果</summary><pre>${esc(preview)}</pre></details>` : ''}
      <dl>${meta.filter(([,v]) => v).map(([k,v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${row.example ? `<h3>调用示例</h3><pre>${esc(row.example)}</pre>` : ''}
      <div class="tools">
        ${template ? (row.isDefault ? button('reset','取消库默认') : button('default','设为默认模板')) : ''}
        ${button('copy','复制为个人版本') + button('export','导出')}
        ${!row.builtin ? button('delete','删除') : ''}
      </div><small>使用 ${row.uses} 次 · ${row.lastUsed ? '最近 ' + new Date(row.lastUsed).toLocaleString() : '尚未使用'}</small>`;
    $('article').scrollTop = 0;
  }

  function create(kind) {
    edit({ kind, language: preferred, category: kind === 'template' ? '竞赛模板' : '其他', code: '' });
  }

  function edit(value, saved) {
    const template = value.kind === 'template';
    editing = saved || { id: value.id, version: state.version, crlf: value.code.includes('\r\n') };
    const field = (key, name, long = false) => {
      const text = Array.isArray(value[key]) ? value[key].join(', ') : value[key] || '';
      return `<label class="${long ? 'wide' : ''}">${name}${long
        ? `<textarea name="${key}"></textarea>`
        : `<input name="${key}" value="${esc(text)}" ${key === 'name' ? 'required maxlength="100"' : ''}>`}</label>`;
    };
    const mode = template ? 'variables' : 'snippetMode';
    $('#edit').innerHTML = `<h2 id="edit-title">${editing.id ? '编辑' : '新建'}${template ? '代码模板' : '算法片段'}</h2>
      <div class="formgrid">
        ${field('name','名称 *')}
        <label>语言 *<select name="language">${choices(labels,value.language)}</select></label>
        <label>分类<select name="category">${choices(menu(state.categories),value.category)}</select></label>
        ${field('tags','标签（逗号分隔）')}
        ${field('code','源码 *',true)}
        <label class="wide mode"><input type="checkbox" name="${mode}" ${value[mode] ? 'checked' : ''}>
          ${template ? '展开模板变量（在注释中使用）' : '启用 VS Code Snippet 占位符（默认纯文本）'}</label>
        ${template ? `<div class="wide"><small>{{problemId}} {{problemTitle}} {{problemUrl}} {{oj}} {{date}} {{time}} {{language}} {{fileName}} {{cursor}}</small> ${button('preview','预览展开')}<pre id="preview" hidden></pre></div>` : field('prefix','快捷前缀')}
        ${field('description','简短描述') + field('aliases','别名（逗号分隔）')}
        ${template ? '' : field('time','时间复杂度') + field('space','空间复杂度') + field('dependencies','依赖') +
            field('usage','使用说明',true) + field('example','调用示例',true) + field('notes','注意事项',true)}
      </div>
      <footer><button class="primary" type="submit">保存</button>${editing.id ? button('saveCopy','另存为新条目') : ''}${button('cancel','取消')}</footer>`;
    for (const el of $('#edit').querySelectorAll('textarea')) el.value = value[el.name] || '';
    editing.kind = value.kind;
    if (!$('dialog').open) $('dialog').showModal();
    $('[name=name]').focus();
  }

  function formData() {
    const data = Object.fromEntries(new FormData($('#edit')));
    data.kind = editing.kind;
    data.tags = list(data.tags);
    data.aliases = list(data.aliases);
    data.variables = !!data.variables;
    data.snippetMode = !!data.snippetMode;
    if (editing.crlf) data.code = data.code.replace(/\r?\n/g, '\r\n');
    return data;
  }

  function save(copy) {
    if (!$('#edit').reportValidity()) return;
    post('save', { item: formData(), id: copy ? undefined : editing.id, version: copy ? state.version : editing.version });
  }

  function cancel() {
    if (editing.dirty) {
      $('footer').innerHTML = button('discard','放弃未保存的修改') + button('continue','继续编辑',true);
    } else close();
  }

  function close() {
    editing = null;
    $('dialog').close();
    post('draft', { draft: null });
  }

  $('#edit').onsubmit = event => { event.preventDefault(); save(false); };
  $('dialog').oncancel = event => { event.preventDefault(); cancel(); };
  $('#edit').oninput = () => {
    editing.dirty = true;
    post('draft', { draft: { ...editing, item: formData() } });
  };
  $('#search').oninput = () => {
    filters.query = $('#search').value;
    clearTimeout(timer);
    timer = setTimeout(query, 85);
  };

  document.addEventListener('change', event => {
    const { filter, check } = event.target.dataset;
    if (filter) { filters[filter] = event.target.value; query(); }
    if (check) { if (event.target.checked) selected.add(check); else selected.delete(check); batch(); }
  });

  document.addEventListener('click', event => {
    const el = event.target.closest('button');
    if (!el || !state) return;
    const { action, view, row, category, rename, remove } = el.dataset;
    const version = state.version;
    const ids = [...selected];
    if (row) return pick(row);
    if (view) {
      const i = Number(view);
      if (!i) { filters = {}; $('#search').value = ''; }
      if (i === 1 || i === 2) filters.kind = filters.kind === kinds[i] ? '' : kinds[i];
      if (i === 3) filters.favorite = !filters.favorite;
      if (i === 4) filters.recent = !filters.recent;
      if (i === 5) filters.origin = filters.origin === 'mine' ? '' : 'mine';
      return query();
    }
    if (category) { filters.category = category; return query(); }
    if (rename || remove) return post('category', { version, from: rename || remove, remove: !!remove });
    switch (action) {
      case 'create': {
        if (filters.kind) return create(filters.kind);
        el.outerHTML = button('addTemplate','新建模板',true) + button('addSnippet','新建片段',true);
        return;
      }
      case 'addTemplate': return create('template');
      case 'addSnippet': return create('snippet');
      case 'edit': return edit(item);
      case 'preview': return post('preview', { item: formData() });
      case 'cancel': return cancel();
      case 'discard': return close();
      case 'continue': return edit(formData(), editing);
      case 'saveCopy': return save(true);
      case 'more': filters.limit = (filters.limit || 80) + 80; return query(false);
      case 'unselect': selected.clear(); return render();
      case 'resetFilters': filters = {}; $('#search').value = ''; return query();
      case 'move': case 'tags': return post('batch', { version, ids, tags: action === 'tags' });
      case 'deleteSelected': case 'delete': return post('delete', { version, ids: action === 'delete' ? [id] : ids });
      case 'backup': case 'export': case 'exportSelected': case 'filtered':
        return post('export', { version, filtered: action === 'filtered', ids: action === 'export' ? [id] : action === 'exportSelected' ? ids : undefined });
      default: if (action) post(action, { version, id, language: item?.language });
    }
  });

  window.addEventListener('message', ({ data }) => {
    switch (data.type) {
      case 'init':
        preferred = data.language;
        filters = data.filters || {};
        $('#search').value = '';
        initial = data;
        selected.clear();
        break;
      case 'list':
        if (state?.version !== data.version) selected.clear();
        state = data;
        render();
        break;
      case 'detail':
        if (data.item.id === id && state.version === data.version) {
          item = data.item;
          detail(item, data.preview);
        }
        break;
      case 'saved':
        if (editing) close();
        filters = {};
        $('#search').value = '';
        notify('已保存到个人代码库');
        break;
      case 'preview':
        if ($('#preview')) { $('#preview').hidden = false; $('#preview').textContent = data.text; }
        break;
      case 'toast': notify(data.message); break;
    }
  });
  post('ready');
})();
