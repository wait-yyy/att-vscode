'use strict';

window.ATTRecommendations = (app, post) => {
  const $ = id => document.getElementById(id);
  const esc = window.ATTUtil.escapeHtml;
  let request = 0, revision, limit;

  function status(text = '', error = false) {
    $('r-status').textContent = text;
    $('r-status').classList.toggle('attention', error);
  }

  function clear() {
    revision = undefined;
    $('r-output').replaceChildren();
  }

  function send(action, data = {}) {
    if (action !== 'leave') {
      $('r-body').disabled = true;
      $('r-cancel').hidden = action !== 'generate';
      status('正在处理…');
    }
    post('recommend', { action, request: ++request, revision, ...data });
  }

  function enter() {
    revision = undefined;
    $('recommend').innerHTML = `
      <h1>专项训练</h1>
      <p>从当前题库选题。填写一个算法标签，或留空综合练习记录推荐。难度只影响排序。</p>
      <fieldset id="r-body">
        <form id="r-form">
          <div class="f-grid">
            <label>专项方向<input id="r-topic" list="r-tags" placeholder="自动 · 例如图论" maxlength="80" autocomplete="off"></label>
            <datalist id="r-tags"></datalist>
            <label>目标题数<input id="r-count" type="number" min="1" max="50" value="5" required></label>
            <label>难度倾向<select id="r-difficulty"><option value="any">不限</option>
              <option value="easy">简单优先</option><option value="medium">中等优先</option><option value="hard">困难优先</option>
            </select></label>
          </div>
          <div class="actions">
            <button type="submit" class="btn primary">生成推荐</button>
            <label class="f-check"><input id="r-ai" type="checkbox">请 AI 辅助排序</label>
          </div>
          <p>默认仅在本地计算。启用 AI 会发送候选编号、难度、数量和练习统计。</p>
        </form>
        <div id="r-output"></div>
      </fieldset>
      <div class="actions"><p id="r-status" role="status"></p>
        <button id="r-cancel" class="btn" data-rec="cancel" hidden>取消推荐</button></div>`;
    send('init');
  }

  const selected = () => [...$('r-rows').querySelectorAll('input:checked')].map(el => Number(el.value));

  function update() {
    const n = selected().length;
    $('r-picked').textContent = '已选 ' + n + ' / ' + limit + ' 题';
    for (const el of $('r-rows').querySelectorAll('input')) el.disabled = !el.checked && n >= limit;
    $('r-list').disabled = !n;
    $('r-contest').disabled = !n || n > 26;
  }

  function show({ count, total, rows, notes }) {
    limit = count;
    $('r-output').innerHTML = `<section>
      <div class="line"><h2>本地匹配 ${total} 题</h2><strong id="r-picked" aria-live="polite"></strong></div>
      ${notes.map(note => '<p>' + esc(note) + '</p>').join('')}
      ${rows.length ? `
        <p>按推荐顺序预选前 ${Math.min(total, count)} 题${rows.length > count ? '，可取消勾选后换入下方备选题' : ''}。点击题名可打开本地题目，切题后需重新推荐。</p>
        <ol id="r-rows">${rows.map(({ id, title, reason }, i) => `
          <li><input type="checkbox" value="${id}" aria-label="选择第 ${id} 题" ${i < count ? 'checked' : ''}>
            <div><button type="button" class="problem" data-rec="open" data-id="${id}">#${id} · ${esc(title)}</button>
            <p>${esc(reason)}</p></div></li>`).join('')}</ol>
        <div class="f-grid">
          <label>题单或比赛名称<input id="r-name" maxlength="50" value="${esc((($('r-topic').value.trim() || '综合') + '专项训练').slice(0, 50))}"></label>
          <label>比赛时长（分钟）<input id="r-minutes" type="number" min="1" max="600" value="120" required></label>
        </div>
        <div class="actions">
          <button id="r-list" class="btn primary" data-rec="list">创建新题单</button>
          <button id="r-contest" class="btn" data-rec="contest">选题并开始模拟赛</button>
        </div>
        <p>仅追加额外题单归属。模拟赛需勾选 1 至 26 题，在选题框确认后计时。</p>` : ''}
      </section>`;
    if (rows.length) update();
  }

  function receive(data) {
    if (data.request !== request) return;
    if (data.progress) return status(data.progress);
    $('r-cancel').hidden = true;
    $('r-body').disabled = false;
    if (data.topics) $('r-tags').innerHTML = data.topics.map(tag => '<option value="' + esc(tag) + '"></option>').join('');
    if (data.reset) clear();
    if (data.preview) {
      revision = data.revision;
      show(data.preview);
    }
    status(data.error || data.message, !!data.error);
  }

  app.addEventListener('submit', event => {
    if (event.target.id !== 'r-form') return;
    event.preventDefault();
    clear();
    send('generate', { topic: $('r-topic').value, count: Number($('r-count').value),
      difficulty: $('r-difficulty').value, ai: $('r-ai').checked });
  });
  app.addEventListener('input', ({ target }) => {
    if (target.closest('#r-form') && revision) {
      clear();
      status('条件已修改，请重新生成推荐。');
    }
    if (target.closest('#r-rows')) update();
  });
  app.addEventListener('click', event => {
    const button = event.target.closest('[data-rec]');
    if (!button || button.matches(':disabled')) return;
    const action = button.dataset.rec;
    if (action === 'cancel') return send(action);
    if (action === 'open') return send(action, { id: Number(button.dataset.id) });
    if (action === 'contest' && !$('r-minutes').reportValidity()) return;
    send(action, { ids: selected(), name: $('r-name').value, minutes: Number($('r-minutes').value) });
  });
  return { enter, receive, leave: () => send('leave') };
};
