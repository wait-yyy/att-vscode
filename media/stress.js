'use strict';

(() => {
  const api = acquireVsCodeApi();
  const $ = id => document.getElementById(id);
  const roles = { actual: '待测程序', reference: '参考程序', generator: '生成器' };
  const phases = { review: '等待审阅', running: '运行中', shrinking: '缩减中', debugging: '反例调试', pausing: '将在下轮前暂停', paused: '已暂停',
    stopping: '终止中', completed: '已完成', cancelled: '已终止', error: '执行出错', stopped: '遇错停止' };
  const numbers = [
    ['rounds', '总轮数', 1, 1000000], ['seed', '主种子', 0, 4294967295],
    ['size', '规模', 1, 1000000000], ['timeoutMs', '单次限时 (ms)', 200, 15000],
  ];
  const set = (id, text) => { $(id).textContent = text ?? ''; };
  const button = (id, text, kind = '') => `<button type="button" id="${id}" class="btn ${kind}" disabled>${text}</button>`;
  // 仅生成扩展内置的静态结构。路径、诊断、状态和计数一律用 textContent。
  $('app').innerHTML = `
    <main>
      <header><h1>自动对拍</h1><span id="phase" role="status"></span></header>
      <section class="monitor" aria-label="运行概览">
        <div class="metrics">
          <div><span id="roundTitle">当前轮 / 总轮</span><strong id="round"></strong></div>
          <div><span>通过</span><strong id="passed"></strong></div>
          <div><span>失败</span><strong id="failed"></strong></div>
          <div><span>本轮种子</span><strong id="roundSeed"></strong></div>
          <div><span>已用时间</span><strong id="elapsed"></strong></div>
        </div>
        <div class="meter"><progress aria-label="已完成轮数" id="progress" max="1" value="0"></progress><span id="percent"></span></div>
        <div class="recent"><b id="latest"></b><span id="times"></span></div>
        <div id="summary" role="status"></div>
        <pre id="diagnostic" role="alert"></pre>
        <div class="controls">
          ${button('start', '开始对拍', 'primary')}${button('pause', '暂停')}${button('resume', '继续')}
          ${button('stop', '终止', 'danger')}${button('failure', '查看首次失败', 'ghost')}
        </div>
      </section>
      <section id="performance" aria-labelledby="performance-heading" hidden></section>
      <section id="history" aria-labelledby="history-heading">
        <header><h2 id="history-heading">反例历史</h2>${button('history-refresh', '刷新', 'small ghost')}</header>
        <p id="history-file"></p>
        <div id="history-warning" role="alert"></div>
        <div id="history-list" aria-label="选择历史记录"></div>
        <div id="shrink-progress" hidden></div>
        <div id="history-detail" hidden>
          <div class="controls">
            ${button('history-input', '原始输入重跑', 'primary')}${button('history-seed', '按种子重放')}
            ${button('history-debug', '调试待测程序')}
            ${button('history-analyze', 'AI 分析失败')}
            ${button('history-append', '加入本题测试')}${button('history-retry', '重试保存')}
          </div>
          <p id="history-note"></p>
          <div id="history-feedback" role="status"></div>
          <details id="shrink-settings" hidden></details>
          <div id="history-diff" class="output-diff"></div>
          ${[['input', '原始输入'], ['reference', '参考输出'], ['actual', '实际输出']].map(([key, label]) =>
            `<header><b>${label}</b>${button('copy-' + key, '复制' + label, 'small ghost')}</header>
            <pre tabindex="0" id="raw-${key}"></pre>`).join('')}
          <details><summary>参数、程序版本与诊断</summary><pre id="history-description"></pre></details>
          <section id="history-analysis" hidden><h3>AI 分析</h3><pre id="history-analysis-text"></pre></section>
        </div>
      </section>
      <section id="ai-programs" aria-labelledby="ai-programs-heading">
        <h2 id="ai-programs-heading">AI 对拍程序草稿</h2>
        <p>按当前题面、轮数、主种子和规模生成。草稿仅在当前面板保留，确认源码后才能试跑。AI 参考输出未经验证。</p>
        <div class="ai-fields">
          <label>生成角色<select id="ai-role"><option value="both">参考解 + 生成器</option><option value="reference">仅参考解</option><option value="generator">仅生成器</option></select></label>
          <label>语言<select id="ai-language"><option value="python">Python</option><option value="cpp">C++</option><option value="c">C</option><option value="java">Java</option></select></label>
          <label class="wide">补充要求<input id="ai-requirements" maxlength="2000" placeholder="例如：规模很小时优先覆盖重复值和空结构"></label>
        </div>
        <div class="controls">${button('ai-generate', '生成或重新生成草稿', 'primary')}${button('ai-cancel', '取消生成')}${button('ai-tests', '按范围造测试…', 'ghost')}</div>
        <div id="ai-status" role="status"></div><div id="ai-draft"></div>
      </section>
      <section aria-labelledby="programs">
        <h2 id="programs">程序</h2><p id="current"></p>
        ${Object.entries(roles).map(([role, label]) => `
          <div class="program">
            <div class="source"><b>${label}</b><span class="language" id="${role}-language"></span>
            <div class="path" id="${role}-file"></div></div>
            <div class="choices" role="group" aria-label="${label}">
              ${button(role + '-current', '当前源', 'small')}${button(role + '-pick', '选文件', 'small')}
              ${button(role + '-template', '新建模板', 'small')}
            </div>
          </div>`).join('')}
        <p>生成器从标准输入读取一行「主种子 轮次 规模 本轮种子」，输出一组测试数据。两解读取相同的输入。</p>
      </section>
      <section aria-labelledby="settings">
        <h2 id="settings">运行设置</h2>
        <form id="config">
          <div class="fields">
            ${numbers.map(([key, label, min, max]) => `<label>${label}
              <input id="${key}" type="number" min="${min}" max="${max}" step="1" required title="${min} ～ ${max}"></label>`).join('')}
          </div>
          <label class="sizes">多规模比较（可选）
            <input type="text" id="sizes" maxlength="160" placeholder="例如 100, 1000, 10000" aria-describedby="sizes-hint sizes-error">
          </label>
          <p id="sizes-hint">填写 2～12 个不同的整数（1～10 亿），用逗号或空格分隔。按升序循环分配总轮数，留空使用单个规模。建议每个规模至少跑 3 轮。</p>
          <div id="sizes-error" role="alert"></div>
          <div class="options">
            <label>比较方式<select id="mode"><option value="cph">CPH · 忽略行尾空白和首尾空行</option>
              <option value="strict">严格 · 保留空白</option></select></label>
            <label class="check"><input type="checkbox" id="stopOnFailure">遇错即停</label>
          </div>
        </form>
        <div class="replay"><label>指定轮次<input id="replayRound" type="number" min="1" max="1000000" step="1" value="1" required></label>
          ${button('replay', '仅重放此轮')}<span>使用上方主种子和设置</span></div>
        <p>每次运行前都要审阅三份源码。整项限时 60 秒，含编译和暂停。切题、切库、关闭审阅或本面板会取消面板任务。隐藏面板可继续运行。</p>
      </section>
    </main>`;
  let model;
  const showPerformance = window.ATTStressPerformance($('performance'));
  let clock;
  let waiting = false;
  let editing;
  let renderedRevision;
  const time = value => Number.isFinite(value) ? value + ' ms' : '—';
  const allFiles = () => Object.keys(roles).every(role => model.files[role] || model.ai?.selected?.includes(role));
  const valid = () => $('config').checkValidity();
  let diffOptions;
  const kind = { first: '首次失败', input: '原始输入', seed: '种子重放', shrink: '缩减结果' };
  const shrink = window.ATTStressShrink({ $, button, set, send });

  function showDiff() {
    const box = $('history-diff');
    const diff = model.history?.detail?.difference;
    box.innerHTML = diff ? window.ATTOutputDiff.render(diff, diffOptions) : '';
    if (diff) window.ATTOutputDiff.center(box);
  }

  function showHistory(history, previous) {
    if (!history) return;
    const { detail, list, warning, damaged, unsaved, file } = history;
    set('history-file', file ? file + (list.length ? '' : ' · 暂无反例') : '打开题目或选择待测程序查看历史。');
    set('history-warning', [warning, detail?.warning, damaged && '已跳过 ' + damaged + ' 条损坏的记录，原文件保留。',
      unsaved && '有反例未能写入磁盘，请复制或重试保存。'].filter(Boolean).join(' '));
    $('history-list').replaceChildren(...list.map(row => {
      const node = document.createElement('button');
      node.className = 'btn small ghost';
      node.textContent = (row.id === unsaved ? '未保存 · ' : '') + new Date(row.savedAt).toLocaleString() + ' · ' + kind[row.kind] +
        ' · 第 ' + row.round + ' 轮 · ' + row.verdict + ' · ' + row.id.slice(0, 8);
      node.setAttribute('aria-pressed', row.id === detail?.id);
      node.onclick = () => send('history', { op: 'view', id: row.id });
      return node;
    }));
    $('history-detail').hidden = !detail;
    if (!detail) {
      for (const id of ['raw-input', 'raw-reference', 'raw-actual', 'history-description', 'history-feedback', 'history-diff', 'history-analysis-text']) set(id, '');
      $('history-analysis').hidden = true;
      return;
    }
    const same = detail.id === previous?.id;
    if (!same) diffOptions = { debug: false };
    const selected = detail.difference?.diff;
    const last = previous?.difference?.diff;
    if (same && selected && selected.cursor !== last?.cursor) diffOptions.wrapped = selected.number === 1 ? last?.number : 0;
    set('history-description', detail.description);
    set('history-feedback', history.feedback);
    const analysis = detail.analysis;
    $('history-analysis').hidden = !analysis;
    if (analysis) {
      const lines = analysis.status === 'pending' ? ['正在分析，可在进度通知中取消。'] : [];
      if (analysis.error) lines.push(analysis.error);
      if (analysis.summary) lines.push('失败原因摘要\n' + analysis.summary);
      if (analysis.facts?.length) lines.push('观测事实\n' + analysis.facts.map(item => '• ' + item).join('\n'));
      if (analysis.hypotheses?.length) lines.push('推测原因\n' + analysis.hypotheses.map(item => '• ' + item.reason + (item.location ? '（位置：' + item.location + '）' : '')).join('\n'));
      if (analysis.verification?.length) lines.push('验证建议\n' + analysis.verification.map(item => '• ' + item).join('\n'));
      set('history-analysis-text', lines.join('\n\n'));
    }
    $('history-analyze').title = '将题面、匹配版本的源码、输入输出和诊断发送给当前模型';
    set('history-note', !detail.usable ? '无有效完整输入，仅可按种子重放。' :
      detail.trial ? 'AI 参考解仅供试跑，请独立核验差异。' :
      !detail.reliable ? '参考输出不可用或不完整，不能加入测试。' : detail.reduction ?
        detail.reduction + ' 原始输入重跑使用本条缩减输入，按种子重放会重新生成。' : '重跑将跳过生成器。加入测试前需确认参考答案。');
    $('history-retry').hidden = detail.id !== unsaved;
    if (!same) {
      for (const [key, text] of Object.entries(detail.texts)) set('raw-' + key, text ?? '（未运行）');
    }
    showDiff();
  }

  function showAiDraft(ai) {
    const box = $('ai-draft');
    const status = ai?.status || '';
    set('ai-status', model.error || ai?.error || (status === 'generating' ? '正在请求模型，尚未运行任何程序。' : status === 'review' ? '草稿待审阅，修改或重新生成后必须重新确认。' : ''));
    if (renderedRevision === ai?.revision) return;
    renderedRevision = ai?.revision;
    editing = undefined;
    if (!ai?.programs) { box.replaceChildren(); return; }
    box.replaceChildren(...Object.entries(ai.programs).map(([role, program]) => {
      const wrap = document.createElement('section');
      wrap.className = 'ai-draft';
      const title = document.createElement('h3');
      title.textContent = (role === 'reference' ? '参考解 / 暴力解' : '随机生成器') + ' · ' + program.language;
      const use = document.createElement('input');
      use.type = 'checkbox'; use.checked = ai.selected?.includes(role); use.id = 'ai-use-' + role;
      use.onchange = () => send('ai', { op: 'use', role, enabled: use.checked, revision: ai.revision });
      const label = document.createElement('label'); label.append(use, document.createTextNode('用于本次对拍'));
      const regen = document.createElement('button'); regen.type = 'button'; regen.className = 'btn small'; regen.textContent = '重新生成此角色';
      regen.id = 'ai-regenerate-' + role;
      regen.onclick = () => requestAi('regenerate', role, program.language);
      const head = document.createElement('div'); head.className = 'ai-draft-head'; head.append(title, label, regen);
      const code = document.createElement('textarea');
      code.id = 'ai-code-' + role;
      code.setAttribute('aria-label', title.textContent + '完整源码');
      code.value = program.code;
      const original = code.value;
      code.spellcheck = false;
      code.oninput = () => { editing = code.value === original ? undefined : role; };
      const apply = document.createElement('button');
      apply.id = 'ai-apply-' + role;
      apply.className = 'btn small';
      apply.textContent = '应用修改';
      apply.onclick = () => send('ai', { op: 'edit', role, code: code.value, revision: ai.revision });
      const undo = document.createElement('button');
      undo.className = 'btn small ghost';
      undo.textContent = '放弃修改';
      undo.onclick = () => { code.value = original; editing = undefined; controls(); };
      const buttons = document.createElement('div');
      buttons.className = 'controls';
      buttons.append(apply, undo);
      wrap.append(head, code, buttons);
      return wrap;
    }));
  }

  function selectedSizes() {
    const text = $('sizes').value.trim();
    return text ? text.split(/\s*[,，]\s*|\s+/).map(s => /^\d+$/.test(s) ? Number(s) : NaN) : [];
  }

  function controls() {
    if (!model) return;
    const phase = model.run.phase;
    const locked = waiting || !model.trusted || model.picking;
    const generating = model.ai?.status === 'generating';
    const disabled = locked || phase !== 'idle' || generating;
    const busy = disabled || !!editing;
    for (const input of document.querySelectorAll('input,select')) input.disabled = busy;
    const sizes = selectedSizes();
    $('size').disabled = busy || sizes.length > 0;
    const error = sizes.length === 0 ? '' :
      sizes.length < 2 || sizes.length > 12 || sizes.some(n => !Number.isInteger(n) || n < 1 || n > 1e9) ?
        '请填入 2～12 个 1 到 10 亿之间的整数。' :
        new Set(sizes).size !== sizes.length ? '规模不能重复。' :
        $('rounds').valueAsNumber < sizes.length ? '总轮数不能少于规模数。' : '';
    $('sizes').setCustomValidity(error);
    set('sizes-error', error);
    for (const option of document.querySelectorAll('.choices button')) {
      option.disabled = busy || (option.id.endsWith('-current') && !model.current);
    }
    $('ai-generate').disabled = $('ai-tests').disabled = busy || !model.current || !valid();
    $('ai-cancel').disabled = locked || !generating;
    for (const role of Object.keys(model.ai?.programs || {})) {
      const code = $('ai-code-' + role);
      code.readOnly = disabled || (!!editing && editing !== role);
      $('ai-regenerate-' + role).disabled = busy || !valid();
      for (const button of code.nextElementSibling.children) button.disabled = disabled || editing !== role;
    }
    $('start').disabled = busy || !allFiles() || !valid();
    $('replay').disabled = $('start').disabled || !$('replayRound').validity.valid;
    $('pause').disabled = locked || phase !== 'running';
    $('resume').disabled = locked || !['paused', 'pausing'].includes(phase);
    $('stop').disabled = locked || !['review', 'running', 'pausing', 'paused', 'shrinking', 'debugging'].includes(phase);
    $('failure').hidden = !model.run.hasFailure;
    $('failure').disabled = busy;
    const detail = model.history?.detail;
    for (const node of $('history').querySelectorAll('button')) node.disabled = busy;
    shrink.controls(model, busy, locked);
    $('history-input').disabled = busy || !detail?.usable;
    $('history-seed').hidden = detail?.inputOrigin === 'ai';
    $('history-debug').disabled = busy || !detail?.usable || detail.id === model.history.unsaved;
    $('history-analyze').disabled = busy || !detail || detail.id === model.history.unsaved;
    $('history-append').disabled = busy || !detail?.reliable;
    for (const key of ['input', 'reference', 'actual']) $('copy-' + key).disabled = busy || detail?.texts[key] == null;
    if (!model.run.stats && !model.run.reduction) set('round', '— / ' + ($('rounds').value || '—'));
  }

  function render(data) {
    const { run, files, current } = data;
    const stats = run.stats || {};
    if (!model) {
      for (const [key, value] of Object.entries(data.defaults)) {
        if (key === 'stopOnFailure') $(key).checked = value;
        else $(key).value = value;
      }
    }
    if (stats.first && !stats.replay && model?.run.phase !== 'idle' && run.phase === 'idle') $('replayRound').value = stats.first;
    const previous = model?.history?.detail;
    if (data.history?.unchanged) {
      if (data.history.unchanged !== previous?.id) return api.postMessage({ type: 'ready' });
      const { feedback, diff, analysis } = data.history;
      const difference = diff && { ...previous.difference, diff };
      data.history = { ...model.history, feedback, detail: { ...previous, difference, analysis } };
    }
    // 对拍高频进度不重传整份草稿，恢复页面时等待空闲状态重新下发。
    if (data.run.phase !== 'idle' && model?.current === data.current && model?.ai) data.ai = model.ai;
    if (model?.current !== data.current) $('ai-requirements').value = '';
    model = data;
    showPerformance(stats.performance, run.phase);
    showHistory(data.history, previous);
    showAiDraft(data.ai);
    waiting = false;
    for (const role of Object.keys(roles)) {
      set(role + '-file', files[role]?.file || '未选择');
      set(role + '-language', files[role]?.language);
    }
    set('current', current ? '当前源 · ' + current : '可打开本地源文件，或直接选择文件、新建模板。');
    const status = run.phase === 'idle' ? stats.state : run.phase;
    set('phase', data.analyzing ? '分析反例中' : data.picking ? '选择文件中' : stats.preparing ? '准备程序' : phases[status] || (allFiles() ? '就绪' : '待配置'));
    set('roundTitle', (stats.replay ? '重放轮次' : '当前轮 / 总轮') + (stats.size ? ' · 规模 ' + stats.size : ''));
    set('round', stats.replay ? stats.round : (stats.round ?? '—') + ' / ' + (stats.total ?? '—'));
    set('passed', stats.passed || 0);
    set('failed', stats.failed || 0);
    set('roundSeed', stats.roundSeed ?? '—');
    $('progress').max = stats.total || 1;
    $('progress').value = stats.completed || 0;
    set('percent', Math.floor($('progress').position * 100) + '%');
    set('latest', stats.latest || (run.phase === 'review' ? '请在只读预览中审阅并确认运行' : '暂无结果'));
    set('times', '待测 ' + time(stats.actualMs) + '　参考 ' + time(stats.referenceMs));
    const owner = run.fromPanel === false ? '命令任务 · ' : '';
    const seed = stats.seed == null ? '' : '主种子 ' + stats.seed + ' · ';
    set('summary', owner + seed + (run.message || (stats.first ? '首次失败在第 ' + stats.first + ' 轮' :
      run.phase === 'idle' ? '' : '准备或本轮结束后可暂停')));
    set('diagnostic', !data.trusted ? '仅可在受信任的工作区使用自动对拍。' : data.error || run.error || stats.error);
    clearInterval(clock);
    const since = performance.now();
    shrink.render(data);
    const tick = () => set('elapsed', (((run.reduction?.timeMs || stats.timeMs || 0) + performance.now() - since) / 1000).toFixed(1) + ' s');
    if ((run.stats || run.reduction) && run.phase !== 'idle') clock = setInterval(tick, 200);
    tick();
    controls();
  }

  function send(type, payload = {}) {
    const epoch = model.epoch;
    if (type !== 'failure') {
      waiting = true;
      controls();
    }
    api.postMessage({ type, epoch, ...payload });
  }
  for (const role of Object.keys(roles)) {
    for (const method of ['current', 'pick', 'template']) {
      $(role + '-' + method).onclick = () => send('select', { role, method });
    }
  }
  for (const name of ['pause', 'resume', 'stop', 'failure']) $(name).onclick = () => send(name);
  const act = (op, field) => {
    const detail = model.history?.detail;
    send('history', { op, field, id: detail?.id, cursor: detail?.difference?.diff.cursor });
  };
  for (const op of ['refresh', 'input', 'seed', 'debug', 'analyze', 'append', 'retry']) $('history-' + op).onclick = () => act(op);
  for (const key of ['input', 'reference', 'actual']) $('copy-' + key).onclick = () => act('copy', key);
  $('history-diff').onclick = event => {
    const action = event.target.closest('[data-diff]')?.dataset.diff;
    if (action === 'next' || action === 'copy') act(action, 'diff');
    else if (window.ATTOutputDiff.change(diffOptions, action)) showDiff();
  };
  function settings() {
    const config = { mode: $('mode').value, stopOnFailure: $('stopOnFailure').checked };
    for (const [key] of numbers) config[key] = $(key).valueAsNumber;
    const sizes = selectedSizes();
    if (sizes.length) {
      config.sizes = sizes;
      config.size = Math.min(...sizes);
    }
    return config;
  }
  for (const name of ['start', 'replay']) {
    $(name).onclick = () => send(name, {
      config: settings(), round: $('replayRound').valueAsNumber, revision: model.ai?.revision,
    });
  }
  $('config').onsubmit = event => event.preventDefault();
  function requestAi(op, role = $('ai-role').value, language = $('ai-language').value) {
    send('ai', { op, role, language, requirements: $('ai-requirements').value,
      config: settings(), revision: model.ai?.revision });
  }
  $('ai-generate').onclick = () => requestAi('generate');
  $('ai-tests').onclick = () => requestAi('tests');
  $('ai-cancel').onclick = () => send('ai', { op: 'cancel' });
  document.addEventListener('input', controls);
  window.addEventListener('message', ({ data }) => { if (data?.type === 'state') render(data); });
  api.postMessage({ type: 'ready' });
})();
