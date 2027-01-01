/* ATT 设置面板前端：集中编辑界面 / 文字颜色、AI、编译、爬题、提交与账号设置。 */
(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const post = (message) => vscode.postMessage(message);
  const esc = (value) => window.ATTUtil.escapeHtml(value);
  const $ = (id) => document.getElementById(id);

  const ICON_PATHS = {
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1z"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M7 3v6h7V3"/><path d="M7 21v-7h10v7"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    palette: '<circle cx="13.5" cy="6.5" r="1" fill="currentColor"/><circle cx="17.5" cy="10.5" r="1" fill="currentColor"/><circle cx="8.5" cy="7.5" r="1" fill="currentColor"/><circle cx="6.5" cy="12.5" r="1" fill="currentColor"/><path d="M12 2a10 10 0 0 0 0 20c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.3A4.7 4.7 0 0 0 22 10.7C22 6 17.5 2 12 2z"/>',
    sparkles: '<path d="M12 3.5l1.8 4.7 4.7 1.8-4.7 1.8L12 16.5l-1.8-4.7L5.5 10l4.7-1.8z"/>',
    code: '<path d="m8 8-5 4 5 4"/><path d="m16 8 5 4-5 4"/><path d="m13.5 5-3 14"/>',
    cloud: '<path d="M18 16.5a4 4 0 0 0-.6-8 6 6 0 0 0-11.4 1.6A3.5 3.5 0 0 0 6.5 17"/>',
    send: '<path d="M21.5 2.5 10.8 13.2"/><path d="M21.5 2.5 14.8 21.5l-4-8.3-8.3-4z"/>',
    layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1" fill="currentColor"/><circle cx="3.5" cy="12" r="1" fill="currentColor"/><circle cx="3.5" cy="18" r="1" fill="currentColor"/>',
    fileCode: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="m10 13-2 2 2 2"/><path d="m14 13 2 2-2 2"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4"/><path d="M19.1 4.9a10 10 0 0 1 0 14.2"/><path d="M4.9 19.1a10 10 0 0 1 0-14.2"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v5"/><path d="M8 22h8"/>',
    terminal: '<path d="m5 8 4 4-4 4"/><path d="M12 16h7"/>',
  };

  function icon(name, size) {
    const s = size || 15;
    return `<svg class="ico" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
  }

  const SECTION_ICONS = {
    ui: 'palette',
    layout: 'layout',
    problems: 'list',
    templates: 'fileCode',
    compile: 'terminal',
    crawl: 'cloud',
    companion: 'radio',
    ai: 'sparkles',
    kouhu: 'mic',
    submit: 'send',
    misc: 'settings',
  };
  const SCHEMA = window.ATTSettingsSchema || [];
  const FIELDS = {};
  SCHEMA.forEach((section) => (section.fields || []).forEach((field) => { FIELDS[field.key] = field; }));
  let S = null;
  let dirty = false;
  let previewCss = '';

  const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|(?:rgb|hsl)a?\(\s*[\d.]+%?\s*[, ]\s*[\d.]+%?\s*[, ]\s*[\d.]+%?(?:\s*[,/]\s*[\d.]+%?)?\s*\))$/;

  function isColor(value) {
    return COLOR_RE.test(String(value || '').trim());
  }

  function toHexForPicker(value) {
    const text = String(value || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(text)) return text;
    if (/^#[0-9a-fA-F]{3}$/.test(text)) {
      return '#' + text[1] + text[1] + text[2] + text[2] + text[3] + text[3];
    }
    return '#888888';
  }

  function formatValue(field, value) {
    if (field.type === 'list') return Array.isArray(value) ? value.join(' ') : String(value || '');
    if (field.type === 'number') return value === undefined || value === null || value === '' ? '' : String(value);
    if (field.type === 'boolean') return value === true ? 'true' : 'false';
    return value === undefined || value === null ? '' : String(value);
  }

  function renderField(field) {
    const value = S && S.values ? S.values[field.key] : '';
    let control = '';
    if (field.type === 'action') {
      control = `<button class="btn tonal small" data-cmd="${esc(field.action)}">${esc(field.button || '执行')}</button>`;
    } else if (field.type === 'boolean') {
      control = `<label class="st-switch"><input type="checkbox" data-key="${esc(field.key)}" ${value ? 'checked' : ''}><span class="st-switch-track" aria-hidden="true"></span><span class="st-switch-text" data-bool-text="${esc(field.key)}">${value ? '已开启' : '已关闭'}</span></label>`;
    } else if (field.type === 'select') {
      control = `<select data-key="${esc(field.key)}" class="st-select">${(field.options || [])
        .map(([optValue, optLabel]) => `<option value="${esc(optValue)}" ${String(value) === String(optValue) ? 'selected' : ''}>${esc(optLabel)}</option>`)
        .join('')}</select>`;
    } else if (field.type === 'number') {
      control = `<input type="number" class="st-input st-number" data-key="${esc(field.key)}" value="${esc(formatValue(field, value))}" ${field.min !== undefined ? `min="${field.min}"` : ''} ${field.max !== undefined ? `max="${field.max}"` : ''} ${field.step !== undefined ? `step="${field.step}"` : ''}>`;
    } else if (field.type === 'color') {
      const text = value === undefined || value === null ? '' : String(value);
      control = `<div class="st-color">
        <input type="color" class="st-color-picker" data-color-picker="${esc(field.key)}" value="${toHexForPicker(text)}" title="选择颜色">
        <input type="text" class="st-input st-mono" data-key="${esc(field.key)}" value="${esc(text)}" placeholder="${esc(field.placeholder || '#rrggbb')}" spellcheck="false">
        <span class="st-swatch" data-swatch="${esc(field.key)}" style="background:${isColor(text) ? esc(text) : 'transparent'}"></span>
      </div>`;
    } else if (field.type === 'list') {
      control = `<input type="text" class="st-input st-mono" data-key="${esc(field.key)}" data-list="1" value="${esc(formatValue(field, value))}" placeholder="${esc(field.placeholder || '')}" spellcheck="false">`;
    } else {
      control = `<input type="text" class="st-input" data-key="${esc(field.key)}" value="${esc(formatValue(field, value))}" placeholder="${esc(field.placeholder || '')}" spellcheck="false">`;
    }
    return `<div class="st-field" data-field="${esc(field.key)}">
      <div class="st-label">${esc(field.label || field.key)}</div>
      <div class="st-control">${control}${field.hint ? `<div class="st-hint">${esc(field.hint)}</div>` : ''}</div>
    </div>`;
  }

  function renderExtra(sectionId) {
    const meta = (S && S.meta) || {};
    if (sectionId === 'ui') {
      return `<div class="st-preview" id="st-preview">
        <div class="st-preview-head">实时预览</div>
        <div class="st-preview-body">
          <div class="st-preview-title">两数之和 · A + B Problem</div>
          <div class="st-preview-text">给定两个整数 a 和 b，请输出它们的和。</div>
          <div class="st-preview-muted">时间限制 1000 ms · 内存限制 256 MB · 样例 2 组</div>
          <div class="st-preview-row"><button class="btn primary small" type="button">运行测试</button><button class="btn tonal small" type="button">提交判题</button><code>cin >> a >> b;</code></div>
        </div>
      </div>`;
    }
    if (sectionId === 'ai') {
      return `<div class="st-status-row"><span class="chip ${meta.aiConfigured ? 'ok' : 'warn'}">${meta.aiConfigured ? 'API Key 已配置' : '尚未配置 API Key'}</span><span class="st-hint">当前模型：${esc(meta.aiModel || '—')}</span></div>`;
    }
    if (sectionId === 'submit') {
      const accounts = Array.isArray(meta.accounts) ? meta.accounts : [];
      const rows = accounts.length
        ? accounts
            .map(
              (item) => `<div class="st-account ${item.active ? 'active' : ''}">
                <span class="st-account-oj" data-oj="${esc(item.label || item.oj)}">${esc(item.label || item.oj)}</span>
                <span class="st-account-name">${esc(item.username || '（未命名）')}</span>
                <span class="st-account-tags">${item.active ? '<span class="chip ok">当前</span>' : ''}${item.hasCookie ? '<span class="chip muted">已存 Cookie</span>' : '<span class="chip warn">无 Cookie</span>'}</span>
              </div>`,
            )
            .join('')
        : '<div class="st-hint">还没有保存的 OJ 账号。点击上方「账号与登录管理」添加账号或粘贴 Cookie。</div>';
      return `<div class="st-block"><div class="st-block-title">已保存的 OJ 账号</div><div class="st-accounts">${rows}</div>${
        meta.hduUsername ? `<div class="st-hint">当前 HDU 用户名：${esc(meta.hduUsername)}</div>` : ''
      }</div>`;
    }
    if (sectionId === 'layout') {
      const labels = { right: '代码在左、题面在右', left: '题面在左、代码在右', same: '题面与代码同一标签组' };
      return `<div class="st-status-row"><span class="chip muted">当前布局：${esc(labels[meta.layout] || labels.right)}</span><span class="st-hint">修改后打开题目即生效；也可点上方按钮立即切换</span></div>`;
    }
    if (sectionId === 'templates') {
      const list = Array.isArray(meta.templates) ? meta.templates : [];
      const rows = list
        .map(
          (item) => `<div class="st-tpl-row ${item.custom ? 'active' : ''}">
            <span class="st-account-oj">${esc(item.label)}</span>
            <span class="st-account-name">${esc(item.path || '内置模板')}</span>
            <span class="st-account-tags">${item.custom ? '<span class="chip ok">自定义</span>' : item.path ? '<span class="chip warn">文件不存在</span>' : '<span class="chip muted">内置</span>'}</span>
          </div>`,
        )
        .join('');
      return `<div class="st-block"><div class="st-block-title">各语言模板状态</div><div class="st-accounts">${rows}</div><div class="st-hint">模板文件默认放在全局数据目录的 templates/ 下；修改并保存模板后，新建题目会直接使用。</div></div>`;
    }
    if (sectionId === 'misc' && meta.dataDir) {
      return `<div class="st-block"><div class="st-block-title">数据目录</div><div class="st-path">${esc(meta.dataDir)}</div><div class="st-hint">所有项目和空窗口共用这里的题目、代码、测试与做题记录。旧项目请通过迁移命令合并。</div></div>`;
    }
    return '';
  }

  function render() {
    const app = $('app');
    if (!S) {
      app.innerHTML = '<div class="st-loading"><span class="spinner"></span><span>正在读取设置…</span></div>';
      return;
    }
    const meta = S.meta || {};
    const sections = SCHEMA.map((section) => {
      const fields = section.fields.map(renderField).join('');
      return `<section class="st-section" id="st-${esc(section.id)}">
        <div class="st-section-head">
          <span class="st-section-icon">${icon(SECTION_ICONS[section.id] || 'settings', 17)}</span>
          <div><h2>${esc(section.title)}</h2>${section.desc ? `<p>${esc(section.desc)}</p>` : ''}</div>
        </div>
        <div class="st-fields">${fields}</div>
        ${renderExtra(section.id)}
      </section>`;
    }).join('');

    app.innerHTML = `<div class="st">
      <header class="st-top">
        <div class="st-brand">
          <span class="st-logo">${icon('settings', 19)}</span>
          <div>
            <h1>ATT 设置</h1>
            <p>ATT 算法训练助手${meta.version ? ` · v${esc(meta.version)}` : ''}${meta.companion ? ` · Companion ${esc(meta.companion.status)}` : ''}</p>
          </div>
        </div>
        <div class="st-top-actions">
          <span class="st-dirty" id="st-dirty" hidden>有未保存的修改</span>
          <button class="btn ghost small" id="st-json">${icon('external', 13)}settings.json</button>
          <button class="btn ghost small" id="st-reset">${icon('refresh', 13)}恢复默认</button>
          <button class="btn primary" id="st-save">${icon('save', 14)}<span>保存设置</span></button>
        </div>
      </header>
      <nav class="st-nav">${SCHEMA.map((section) => `<a href="#st-${esc(section.id)}" class="st-nav-link">${icon(SECTION_ICONS[section.id] || 'settings', 13)}<span>${esc(section.title)}</span></a>`).join('')}</nav>
      <main class="st-sections">${sections}</main>
      <footer class="st-foot">
        <span>更多数据操作：</span>
        <button class="btn ghost small" data-cmd="att.openWorkDir">打开全局数据目录</button>
        <button class="btn ghost small" data-cmd="att.refresh">刷新题库</button>
        <button class="btn ghost small" data-cmd="att.ai.test">测试 AI 连接</button>
      </footer>
    </div>`;
    applyPreview();
    updateDirtyUi();
  }

  let fieldTypeCache = null;

  function fieldTypeOf(key) {
    if (!fieldTypeCache) {
      fieldTypeCache = {};
      const schema = Array.isArray(window.ATTSettingsSchema) ? window.ATTSettingsSchema : [];
      schema.forEach((section) => {
        (section.fields || []).forEach((field) => {
          if (field && field.key) fieldTypeCache[field.key] = field.type;
        });
      });
    }
    return fieldTypeCache[key] || '';
  }

  function readFieldValue(input) {
    if (input.type === 'checkbox') return input.checked;
    if (input.dataset.list) return input.value;
    const key = input.dataset.key || '';
    const type = fieldTypeOf(key);
    const numeric = type === 'number' || (!type && /\.(fontSize|codeFontSize|lineHeight|contentMaxWidth|temperature|stackSizeMb|port|pollTimeoutSec|pollIntervalSec|timeoutSec|languageId)$/.test(key));
    if (numeric) {
      const raw = input.value;
      if (raw === '' || raw == null) return raw;
      const n = Number(raw);
      return Number.isFinite(n) ? n : raw;
    }
    return input.value;
  }

  function collectValues() {
    const values = {};
    document.querySelectorAll('#app [data-key]').forEach((input) => {
      if (input.type === 'color') return;
      values[input.dataset.key] = readFieldValue(input);
    });
    return values;
  }

  function previewCssFrom(values) {
    const lines = [];
    const fontSize = Number(values['ui.fontSize']);
    const codeSize = Number(values['ui.codeFontSize']);
    const lineHeight = Number(values['ui.lineHeight']);
    const maxWidth = Number(values['ui.contentMaxWidth']);
    if (Number.isFinite(fontSize)) lines.push(`--att-font-size:${fontSize}px`, `--att-md-size:${Math.round((fontSize + 1) * 100) / 100}px`);
    if (Number.isFinite(codeSize)) lines.push(`--att-code-size:${codeSize}px`);
    if (Number.isFinite(lineHeight)) lines.push(`--att-line-height:${lineHeight}`);
    if (Number.isFinite(maxWidth)) lines.push(`--att-content-max:${maxWidth}px`);
    const style = values['ui.textStyle'] || 'auto';
    if (style === 'high-contrast') lines.push('--att-text:var(--att-fg)', '--att-muted:color-mix(in srgb, var(--att-fg) 84%, var(--att-bg))');
    else if (style === 'soft') lines.push('--att-text:color-mix(in srgb, var(--att-fg) 86%, #e8d8b8 14%)', '--att-muted:color-mix(in srgb, var(--att-fg) 62%, var(--att-bg))');
    if (isColor(values['ui.textColor'])) lines.push(`--att-text:${String(values['ui.textColor']).trim()}`);
    if (isColor(values['ui.mutedColor'])) lines.push(`--att-muted:${String(values['ui.mutedColor']).trim()}`);
    if (isColor(values['ui.accentColor'])) lines.push(`--att-accent:${String(values['ui.accentColor']).trim()}`);
    return lines.join(';');
  }

  function applyPreview() {
    if (!S) return;
    previewCss = previewCssFrom(collectValues());
    let style = $('st-preview-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'st-preview-style';
      document.head.appendChild(style);
    }
    style.textContent = `:root{${previewCss}}`;
  }

  function updateDirtyUi() {
    const el = $('st-dirty');
    if (el) el.hidden = !dirty;
    const save = $('st-save');
    if (save) save.classList.toggle('has-changes', dirty);
  }

  function markDirty() {
    dirty = true;
    updateDirtyUi();
  }

  function save() {
    if (!S) return;
    const values = collectValues();
    const errors = [];
    document.querySelectorAll('#app [data-key]').forEach((input) => {
      const key = input.dataset.key || '';
      const field = FIELDS[key];
      if (!field || field.type !== 'color') return;
      const value = String(input.value || '').trim();
      if (value && !isColor(value)) errors.push(`${field.label || key}：颜色格式不正确（示例 #d4d4d4 / rgb(200, 200, 200)）`);
    });
    if (errors.length) {
      toast('error', errors[0]);
      return;
    }
    post({ type: 'save', values });
  }

  function toast(level, message) {
    const container = $('toasts');
    const el = document.createElement('div');
    el.className = `toast ${level || 'ok'}`;
    el.textContent = String(message || '');
    container.appendChild(el);
    window.setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 2800);
  }

  document.addEventListener('input', (event) => {
    const target = event.target;
    if (!target) return;
    if (target.dataset && target.dataset.colorPicker) {
      const key = target.dataset.colorPicker;
      const textInput = document.querySelector(`#app input[data-key="${key}"]`);
      if (textInput) textInput.value = target.value;
      markDirty();
      applyPreview();
      return;
    }
    if (target.dataset && target.dataset.key) {
      if (target.type === 'checkbox') {
        const text = document.querySelector(`[data-bool-text="${target.dataset.key}"]`);
        if (text) text.textContent = target.checked ? '已开启' : '已关闭';
      }
      if (target.parentElement && target.parentElement.classList.contains('st-color')) {
        const picker = target.parentElement.querySelector('[data-color-picker]');
        const swatch = target.parentElement.querySelector('[data-swatch]');
        const valid = isColor(target.value);
        if (swatch) swatch.style.background = valid ? target.value.trim() : 'transparent';
        if (picker && valid && /^#[0-9a-fA-F]{6}$/.test(target.value.trim())) picker.value = target.value.trim();
      }
      markDirty();
      applyPreview();
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target && target.dataset && target.dataset.key) {
      markDirty();
      applyPreview();
    }
  });

  document.addEventListener('click', (event) => {
    const cmd = event.target.closest('[data-cmd]');
    if (cmd) {
      post({ type: 'command', name: cmd.dataset.cmd });
      return;
    }
    const anchor = event.target.closest('a[href^="#st-"]');
    if (anchor) {
      event.preventDefault();
      const section = document.querySelector(anchor.getAttribute('href'));
      if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const btn = event.target.closest('button');
    if (!btn) return;
    if (btn.id === 'st-save') save();
    else if (btn.id === 'st-json') post({ type: 'openSettingsJson' });
    else if (btn.id === 'st-reset') {
      if (window.confirm('将 ATT 的全部设置恢复为默认值（不影响已保存的 OJ 账号与 AI Key）？')) { dirty = false; post({ type: 'reset' }); }
    }
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 's') {
      event.preventDefault();
      save();
    }
  });

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'state':
        if (dirty) break;
        S = message.state;
        dirty = false;
        render();
        break;
      case 'saved':
        dirty = !!message.result?.errors?.length;
        updateDirtyUi();
        break;
      case 'toast':
        toast(message.level, message.message);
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
      default:
        break;
    }
  });

  render();
  post({ type: 'ready' });
})();
