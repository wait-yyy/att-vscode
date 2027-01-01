/* global window, document */
'use strict';

window.ATTConversation = function createConversation(root, send, warn) {
  const esc = window.ATTUtil.escapeHtml;
  const input = document.getElementById('ai-input');
  const ask = document.querySelector('[data-ai="ask"]');
  let state;
  const action = (op, extra) => send('ask', { op, revision: state.revision, ...extra });
  const checked = () => [...root.querySelectorAll('[data-ref]:checked')].map(node => node.value);

  function submit() {
    if (!state || state.busy || ask.disabled) return;
    const question = input.value.trim();
    if (!question || question.length > state.limits.question) {
      input.focus();
      return warn('warn', `请输入 1 到 ${state.limits.question} 字符的问题。`);
    }
    action('send', { question, refs: checked() });
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-chat]');
    if (!button) return;
    const op = button.dataset.chat;
    if (op === 'regenerate') return action(op, { turnId: Number(button.dataset.turn) });
    if (op === 'confirm') {
      button.hidden = true;
      root.querySelector('[data-clear]').hidden = false;
      root.querySelector('[data-chat="cancelClear"]').focus();
    } else if (op === 'cancelClear') {
      root.querySelector('[data-clear]').hidden = true;
      root.querySelector('[data-chat="confirm"]').hidden = false;
    } else action(op);
  });
  root.addEventListener('change', ({ target }) => {
    if (target.matches('[data-thread]')) action('select', { threadId: Number(target.value) });
    if (target.matches('[data-ref]') && checked().length > state.limits.references) {
      target.checked = false;
      warn('warn', `每次最多选 ${state.limits.references} 个引用。`);
    }
  });

  // 历史恢复时不加载模型给出的外链图片，也不激活命令链接。
  function renderAnswer(text) {
    const template = document.createElement('template');
    template.innerHTML = window.ATTRichText.render(text);
    for (const node of template.content.querySelectorAll('img, a')) {
      node.replaceWith(document.createTextNode(node.alt || node.textContent || ''));
    }
    return template.innerHTML;
  }

  function renderTurn(turn, busy) {
    const labels = [turn.code, ...turn.refs.map(label => '引用 ' + label)].filter(Boolean);
    const answer = turn.answer ? renderAnswer(turn.answer) : '';
    return `<article class="chat-turn" data-turn-id="${turn.id}">
      <div class="chat-question"><strong>问 ${turn.id}　</strong>${esc(turn.question)}</div>
      <div class="ai-group-desc">${labels.map(esc).join('<br>')}</div>
      ${answer ? `<div class="markdown-body">${answer}</div>` : ''}
      ${turn.status === 'stopped' ? '<div role="status">已停止</div>' : ''}
      ${turn.error ? `<div class="error-box" role="alert">${esc(turn.error)}</div>` : ''}
      <button class="btn small" data-chat="regenerate" data-turn="${turn.id}" ${busy ? 'disabled' : ''}
        title="沿用本轮快照和选中引用，仅替换本条回答">${answer ? '重新生成' : '重试'}</button>
    </article>`;
  }

  function update(next, blocked) {
    if (!next) return;
    const { busy, threads, turns, choices, limits } = next;
    ask.disabled = busy || blocked;
    if (state?.revision === next.revision && JSON.stringify(state.choices) === JSON.stringify(choices)) return;
    const changed = state && (state.scope !== next.scope || state.threadId !== next.threadId);
    const sent = busy && !state?.busy && turns.at(-1)?.id !== state?.turns.at(-1)?.id;
    if (changed || (sent && input.value.trim() === turns.at(-1)?.question)) input.value = '';
    const selected = changed || sent ? [] : checked();
    const previousScroll = root.querySelector('.chat-history')?.scrollTop;
    const refresh = state?.revision !== next.revision;
    state = next;
    const disabled = busy ? 'disabled' : '';
    const empty = turns.length ? '' : 'disabled';
    root.innerHTML = `
      <div class="chat-tools">
        <select data-thread class="text-input" aria-label="当前题的对话" ${disabled}>
          ${threads.map(t => `<option value="${t.id}">对话 ${t.id} · ${esc(t.title)}</option>`).join('')}
        </select>
        <button class="btn small" data-chat="new" ${empty}>新建对话</button>
        <button class="btn small" data-chat="confirm" ${empty}>清空本对话</button>
        <span data-clear hidden>清空后无法恢复。
          <button class="btn small" data-chat="clear">确认清空</button>
          <button class="btn small" data-chat="cancelClear">取消</button>
        </span>
      </div>
      <details class="ai-group-desc"><summary>保存范围与裁剪规则</summary>
        仅本窗口内存，关面板可恢复，重载窗口即清除。最近 ${limits.targets} 题，每题 ${limits.threads} 个对话，每个保留最近 ${limits.turns} 轮。
        问题限 ${limits.question} 字符，回答保留前 ${limits.answer} 字符。优先本轮、题面（${limits.statement}）和源码（${limits.code}），可另选 ${limits.references} 项，每项 ${limits.excerpt} 字符。
        再从近到远加入完整问答（共 ${limits.history} 字符），不重复附带旧材料。重新生成只替换所选回答，后续回答保持原文。
      </details>
      ${turns.length ? `<div class="chat-history" tabindex="0" aria-label="对话记录">${turns.map(t => renderTurn(t, busy)).join('')}</div>` : ''}
      ${busy ? '<div class="chat-tools" role="status"><span class="spinner"></span>正在回答… <button class="btn small" data-chat="stop">停止</button></div>' : ''}
      ${choices.length ? `<details class="chat-refs" ${selected.length ? 'open' : ''}>
        <summary>引用源码、错误或测试结果（最多 ${limits.references} 项）</summary>
        <div>${choices.map(item => `<label><input type="checkbox" data-ref value="${esc(item.id)}"
          ${selected.includes(item.id) ? 'checked' : ''} ${disabled}>${esc(item.label)}</label>`).join('')}</div>
      </details>` : ''}`;
    const history = root.querySelector('.chat-history');
    if (history) history.scrollTop = refresh ? history.scrollHeight : previousScroll;
    if (sent) root.querySelector('[data-chat="stop"]').scrollIntoView({ block: 'nearest' });
  }
  return { update, submit };
};
