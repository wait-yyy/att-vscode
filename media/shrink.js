'use strict';

window.ATTStressShrink = function ({ $, button, set, send }) {
  const bounds = [
    ['minN', '最小 n', 1, 100000], ['maxN', '最大 n', 1, 100000],
    ['min', '元素下界', -2147483648, 2147483647], ['max', '元素上界', -2147483648, 2147483647],
  ];
  const settings = $('shrink-settings');
  const progress = $('shrink-progress');
  let selected;
  settings.innerHTML = `
    <summary>自动缩减失败输入</summary>
    <p>仅缩减稳定 WA。原件与候选均需两次输出一致，无法确认时保留原件。不保证全局最小。</p>
    <label>声明输入格式<select id="shrink-format">
      <option value="">请选择格式与约束</option>
      <option value="array">首行 n，随后 n 个整数</option>
      <option value="custom">自定义缩减器与校验器</option>
    </select></label>
    <div id="shrink-array" hidden>
      <p>仅适用于长度和元素范围是全部约束的数组。1 ≤ n ≤ 100000，元素为 32 位有符号整数。</p>
      <div class="fields">${bounds.map(([key, label, min, max]) =>
        `<label>${label}<input type="number" required step="1" id="shrink-${key}" min="${min}" max="${max}"></label>`).join('')}</div>
    </div>
    <p id="shrink-custom" hidden>下一步手动选择并审阅本地源码。仅在你认可其 check 校验完整时使用。程序可访问本机文件和网络。协议见 README。</p>
    <div class="fields">
      <label>次数（含原件）<input type="number" required id="shrink-attempts" min="1" max="256" value="64"></label>
      <label>总限时 (ms)<input type="number" required id="shrink-timeMs" min="1" max="60000" value="60000"></label>
    </div>
    ${button('history-shrink', '审阅并缩减', 'primary')}`;
  progress.innerHTML = `
    <header><b id="shrink-status" role="status"></b>${button('shrink-stop', '取消缩减', 'small danger')}</header>
    <div class="shrink-pair">
      <div>原始反例<pre tabindex="0" id="shrink-original"></pre></div>
      <div>当前最佳<pre tabindex="0" id="shrink-best"></pre></div>
    </div>`;
  $('shrink-stop').onclick = () => send('stop');
  $('history-shrink').onclick = () => {
    const options = { format: $('shrink-format').value };
    for (const key of ['attempts', 'timeMs', ...bounds.map(([key]) => key)]) options[key] = $('shrink-' + key).valueAsNumber;
    send('history', { op: 'shrink', id: selected, options });
  };

  function controls({ run, history }, busy, locked) {
    const format = $('shrink-format').value;
    $('shrink-array').hidden = format !== 'array';
    $('shrink-custom').hidden = format !== 'custom';
    $('shrink-stop').hidden = run.phase !== 'shrinking';
    $('shrink-stop').disabled = locked || run.phase !== 'shrinking';
    $('history-shrink').disabled = busy || !history?.detail?.difference || !history.detail.reliable || !format ||
      !$('shrink-attempts').validity.valid || !$('shrink-timeMs').validity.valid ||
      (format === 'array' && bounds.some(([key]) => !$('shrink-' + key).validity.valid));
  }

  function render({ run, history }) {
    const detail = history?.detail;
    if (history) {
      settings.hidden = !detail?.difference || !detail.reliable || detail.id === history.unsaved;
      if (selected !== detail?.id) {
        selected = detail?.id;
        settings.open = false;
        $('shrink-format').value = '';
        for (const [key] of bounds) $('shrink-' + key).value = '';
      }
    }
    const r = run.reduction;
    progress.hidden = !r || (run.selectId && detail?.id !== run.selectId);
    set('shrink-original', r?.original);
    set('shrink-best', r?.best);
    if (!r) return;
    set('shrink-status', '尝试 ' + r.attempts + ' / ' + r.limit + ' · 接受 ' + r.accepted + ' · ' +
      r.timeMs + ' / ' + r.totalMs + ' ms · ' + (r.stopped || (r.attempts ? '验证中' : '准备程序')));
    set('latest', $('shrink-status').textContent);
    if (r.stopped) set('phase', '缩减结束');
    else set('summary', '仅接受两次稳定 WA，终止将放弃本次缩减。');
    set('roundTitle', '尝试 / 上限');
    set('round', r.attempts + ' / ' + r.limit);
    $('progress').max = r.limit;
    $('progress').value = r.attempts;
    set('percent', Math.floor($('progress').position * 100) + '%');
  }
  return { controls, render };
};
