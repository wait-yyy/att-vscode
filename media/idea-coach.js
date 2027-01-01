/* 思路草稿只属于当前题面的 DOM。页面不保存文件路径、源码或历史请求。 */
(function () {
  'use strict';

  const esc = value => window.ATTUtil.escapeHtml(value);
  const isCoach = action => action === 'evaluateIdea' || action === 'compareSolutions';
  const levels = ['仅提示问题', '提供修改方向', '完整分析'];
  const checks = { direction: '方向', logic: '逻辑完整性', proof: '正确性证明', cost: '复杂度与限制', boundary: '遗漏边界' };
  const dimensions = {
    principle: '原理与正确性', time: '时间', space: '空间', difficulty: '实现难度', scenario: '适用场景',
    pros: '优点', cons: '缺点', risk: '风险', evidence: '判断依据',
  };

  function renderReport(state) {
    const { report, labels, warning, level } = state;
    const field = (label, value) => `<div class="analysis-field"><strong>${label}</strong>${esc(value)}</div>`;
    const list = (title, items) => `<section class="analysis-item"><strong>${title}</strong>${items.length
      ? '<ul>' + items.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul>' : ' · 暂无'}</section>`;
    const pair = (label, row) => `<section class="analysis-item">
      <strong>${label}</strong><div class="coach-pair">${['A', 'B'].map(side =>
        `<div><b>${side}</b>${esc(row(side))}</div>`).join('')}</div></section>`;
    const comparison = labels && pair('输入来源', side => labels[side]) +
      field('共同条件与假设', report.assumptions) +
      Object.entries(dimensions).map(([key, label]) => pair(label, side => report[side][key])).join('') +
      field('取舍与更优解', report.better);
    return `<div class="ai-group-title">${esc(state.title)}${level ? ' · ' + levels[level - 1] : ''}</div>
      ${warning ? `<p class="analysis-stale">${esc(warning)}</p>` : ''}
      ${comparison || Object.entries(checks).map(([key, label]) => field(label, report.checks[key])).join('')}
      ${list('关键待确认问题', report.questions)}
      ${report.suggestions ? list('AI 建议', report.suggestions) : ''}
      ${report.counterexample ? field('候选反例 · 未经运行验证', report.counterexample) : ''}
      <div class="ai-group-desc">仅供自查。AI 推测的反例未经运行验证，评估不计成绩。</div>`;
  }

  function create(state, ask, icon) {
    const root = document.createElement('section');
    root.className = 'ai-group idea-coach';
    const source = side => `<div class="coach-source" data-side="${side}">
      <label class="coach-kind">${side} 来源
        <select class="text-input" aria-label="${side} 来源">
          <option value="text">文字思路</option>
          ${state.empty ? '' : `<option value="current">当前代码 · ${esc(state.fileName)}</option>`}
          <option value="file">选择本地文件…</option>
        </select>
      </label>
      <textarea class="text-input" rows="4" placeholder="描述算法、证明或复杂度…" maxlength="8000"></textarea>
    </div>`;
    root.innerHTML = `
      <div class="ai-group-head"><span class="ai-icon">${icon('bulb', 15)}</span>
        <div class="ai-group-text"><div class="ai-group-title">思路训练</div>
          <div class="ai-group-desc">先写思路，按需获取提示，或比较同题的两种解法。</div></div>
      </div>
      <div class="ai-row">
        <button class="btn small" data-ai="evaluateIdea" aria-expanded="false">思路分级评估</button>
        <button class="btn small" data-ai="compareSolutions" aria-expanded="false">双解法对比</button>
      </div>
      <div class="coach-body" hidden>
        <fieldset>
          ${state.empty || state.needsStatement ? `<label>题意与已知限制
            <textarea class="text-input" rows="3" data-statement maxlength="8000" placeholder="说明题目目标、输入输出与数据范围…"></textarea>
          </label>` : ''}
          <label class="coach-level">提示等级
            <select class="text-input" data-level>${levels.map((name, i) =>
              `<option value="${i + 1}">${i + 1} · ${name}</option>`).join('')}</select>
          </label>
          <div class="coach-inputs">${source('A')}${source('B')}</div>
          <div class="ai-group-desc" data-privacy></div>
          <button class="btn small primary" data-coach="run"></button>
        </fieldset>
        <div class="coach-output" aria-live="polite" hidden></div>
      </div>`;
    const find = selector => root.querySelector(selector);
    const output = find('.coach-output');
    const buttons = root.querySelectorAll('[data-ai]');
    const level = find('[data-level]');
    const statement = find('[data-statement]');
    const row = side => find('[data-side="' + side + '"]');
    const kind = side => row(side).querySelector('select').value;
    const input = side => row(side).querySelector('textarea');
    const run = find('[data-coach="run"]');
    let action, last, pending;

    function showForm(mode) {
      action = mode;
      const compare = action === 'compareSolutions';
      for (const button of buttons) {
        const selected = button.dataset.ai === mode;
        button.setAttribute('aria-expanded', String(selected));
        button.classList.toggle('tonal', selected);
      }
      find('.coach-body').hidden = !mode;
      find('.coach-level').hidden = compare;
      row('B').hidden = !compare;
      row('A').querySelector('label').hidden = !compare;
      input('A').setAttribute('aria-label', compare ? 'A 的思路' : '我的思路');
      input('B').setAttribute('aria-label', 'B 的思路');
      for (const side of ['A', 'B']) input(side).hidden = compare && kind(side) !== 'text';
      const files = compare && ['A', 'B'].some(side => kind(side) === 'file');
      run.textContent = files ? '选文件并对比…' : compare ? '开始对比' : '评估思路';
      find('[data-privacy]').textContent = compare
        ? '将向 AI 发送题面和 A、B 输入。源码含未保存修改，每份限 3 万字符。每次提交均重新选文件，请核对同题并排除敏感内容。'
        : '只向 AI 发送题面与文字思路，不读取源码。先试第 1 档，需要时再提高等级。';
      output.hidden = true;
      output.replaceChildren();
    }

    function submit() {
      const payload = statement ? { statement: statement.value } : {};
      if (action === 'evaluateIdea') {
        payload.level = Number(level.value);
        payload.idea = input('A').value;
      } else {
        for (const side of ['A', 'B']) {
          payload[side] = { kind: kind(side) };
          if (kind(side) === 'text') payload[side].text = input(side).value;
        }
      }
      ask(action, payload);
    }

    root.addEventListener('input', () => showForm(action));
    root.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.ai) {
        showForm(action === button.dataset.ai ? null : button.dataset.ai);
        if (action) (statement || (action === 'evaluateIdea' ? input('A') : find('.coach-kind select'))).focus();
      } else if (button.dataset.coach === 'run') submit();
      else if (button.dataset.coach === 'cancel' && pending) ask(action, { op: 'cancel', requestId: pending });
    });

    function update(ai) {
      const own = isCoach(ai?.action);
      const id = own ? ai.requestId + '-' + ai.status : null;
      run.disabled = !own && ['start', 'confirm', 'reviewCode'].includes(ai?.status);
      if (last === id) return;
      last = id;
      pending = own && ai.status === 'start' ? ai.requestId : null;
      find('fieldset').disabled = !!pending;
      for (const button of buttons) button.disabled = !!pending;
      if (!own) {
        output.hidden = true;
        return;
      }
      if (action !== ai.action) showForm(ai.action);
      output.hidden = false;
      if (pending) {
        output.innerHTML = `<div role="status" class="ai-row"><span class="spinner"></span>正在准备或分析…
          <button class="btn small" data-coach="cancel">停止</button></div>`;
        output.scrollIntoView({ block: 'nearest' });
      } else if (ai.status === 'done') {
        output.innerHTML = renderReport(ai);
        run.textContent = ai.level ? '重新评估' : '重新对比';
      } else {
        output.innerHTML = ai.status === 'error' ? `<div class="error-box" role="alert">${esc(ai.error)}</div>`
          : '<div role="status">已取消。' + (ai.level ? '可修改思路后重试。' : '重试时请重新选择所需文件。') + '</div>';
        run.textContent = '重试';
      }
    }
    return { root, update };
  }

  window.ATTIdeaCoach = { isCoach, create };
})();
