'use strict';

window.ATTStressPerformance = function (section) {
  const roles = { actual: '待测', reference: '参考' };
  const format = value => value == null ? '—' : String(Number(value.toFixed(2)));
  const $ = id => document.getElementById(id);
  section.innerHTML = `
    <header><h2 id="performance-heading">性能比较</h2><strong id="perf-count"></strong></header>
    <p id="perf-wall"></p>
    <div id="perf-trend">
      <div class="legend">
        <b>平均耗时 (ms) / 规模</b>
        <span class="actual">● 待测 · 实线</span><span class="reference">◇ 参考 · 虚线</span>
      </div>
      <div class="perf-scroll" id="perf-chart" tabindex="0" role="region" aria-label="按规模升序等距排列的趋势图，数值见下表"></div>
    </div>
    <div class="perf-scroll" tabindex="0" role="region" aria-label="性能数值表，可用左右键滚动">
      <table id="perf-table" aria-label="同轮同输入配对耗时，单位毫秒">
        <thead><tr>
          <th>规模</th><th>配对 / 完成</th><th>程序</th>
          <th>平均 (ms)</th><th>最小 (ms)</th><th>最大 (ms)</th><th>合计 (ms)</th>
          <th class="issues">超时</th><th class="issues">错误</th><th class="issues">计时缺失</th>
        </tr></thead>
      </table>
    </div>
    <p>仅统计同轮输入相同、输出一致且双方计时有效的样本。少于 3 对标为样本不足，无样本用 — 表示。</p>
    <details><summary>计时与异常说明</summary>
      <p>进程耗时包含启动和输入输出。墙钟从准备任务到清理，含失败与中断、暂停等待以及调度和比较等其他开销。各阶段独立取整。表内轮耗时只合计已完成轮次，不含编译和暂停。</p>
      <p>生成失败时两解跳过。超时、其他错误、计时缺失分程序计数，可能同轮出现。输出不一致单列。未完成轮次不入表。横轴按规模等距排列，无样本处断线。</p>
    </details>`;

  function notes(group) {
    const messages = ['轮耗时 ' + group.roundMs + ' ms'];
    if (!group.completed) messages.push('暂无完成轮次');
    if (group.samples < 3) messages.push(group.samples ? '样本不足' : '无可比样本');
    if (group.completed > group.samples) messages.push('排除 ' + (group.completed - group.samples) + ' 轮');
    if (group.generatorTimeouts) messages.push('生成超时 ' + group.generatorTimeouts);
    if (group.generatorErrors) messages.push('生成错误 ' + group.generatorErrors);
    if (group.wrong) messages.push('输出不一致 ' + group.wrong);
    return messages.join(' · ');
  }

  const issues = ['timeouts', 'errors', 'missing'];
  function rows(group, showIssues) {
    const body = document.createElement('tbody');
    for (const [role, label] of Object.entries(roles)) {
      const row = body.insertRow();
      if (role === 'actual') {
        for (const text of [group.size ?? '全部', group.samples + ' / ' + group.completed]) {
          const cell = row.insertCell();
          cell.rowSpan = 2;
          cell.textContent = text;
        }
      }
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.className = role;
      heading.textContent = label;
      row.append(heading);
      for (const key of ['meanMs', 'minMs', 'maxMs', 'totalMs']) {
        row.insertCell().textContent = format(group[role][key]);
      }
      if (showIssues) {
        for (const key of issues) {
          const cell = row.insertCell();
          cell.textContent = group[role][key];
          if (group[role][key]) cell.className = 'excluded';
        }
      }
    }
    const note = body.insertRow().insertCell();
    note.className = group.completed > group.samples ? 'excluded' : '';
    note.colSpan = showIssues ? 10 : 7;
    note.textContent = notes(group);
    return body;
  }

  function svgNode(name, attrs, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text != null) node.textContent = text;
    return node;
  }

  const chart = $('perf-chart');
  let visible;
  function draw() {
    if (!visible || visible.groups.length < 2) return;
    const { groups } = visible;
    const width = Math.max(chart.clientWidth, 68 + groups.length * 96);
    const svg = svgNode('svg', { width, height: 188, 'aria-hidden': true });
    const peak = Math.max(1, ...groups.flatMap(g => [g.actual.meanMs, g.reference.meanMs]));
    const top = Math.ceil(peak / 4) * 4;
    const x = i => 54 + (width - 64) * (i + 0.5) / groups.length;
    const y = value => 152 - 136 * value / top;
    for (let i = 0; i <= 4; i++) {
      const tick = i * top / 4;
      svg.append(svgNode('line', { x1: 54, x2: width - 10, y1: y(tick), y2: y(tick) }),
        svgNode('text', { x: 46, y: y(tick) + 4, 'text-anchor': 'end' }, tick));
    }
    groups.forEach((group, i) => {
      svg.append(svgNode('text', { x: x(i), y: 177, 'text-anchor': 'middle' }, group.size));
      if (!group.samples) svg.append(svgNode('text', { x: x(i), y: 88, 'text-anchor': 'middle' }, '—'));
    });
    for (const [role, label] of Object.entries(roles)) {
      const series = svgNode('g', { class: role });
      let path = '';
      groups.forEach((group, i) => {
        const value = group[role].meanMs;
        if (value == null) return;
        const cx = x(i), cy = y(value);
        path += (groups[i - 1]?.samples ? 'L' : 'M') + cx + ' ' + cy;
        const point = role === 'actual' ? svgNode('circle', { cx, cy, r: 4 }) :
          svgNode('rect', { x: cx - 5, y: cy - 5, width: 10, height: 10, transform: 'rotate(45 ' + cx + ' ' + cy + ')' });
        point.append(svgNode('title', {}, label + ' · 规模 ' + group.size + ' · ' + format(value) + ' ms'));
        series.append(point);
      });
      if (path) series.prepend(svgNode('path', { d: path }));
      svg.append(series);
    }
    chart.replaceChildren(svg);
  }
  new ResizeObserver(draw).observe(chart);

  function display(data) {
    visible = data;
    section.hidden = !data;
    if (!data) return;
    const { groups, all, wallMs, phases: p } = data;
    $('perf-count').textContent = all.samples + ' 对 / 已完成 ' + all.completed + ' 轮';
    $('perf-wall').textContent = '墙钟 ' + wallMs + ' ms · 准备与编译 ' + p.prepare + ' · 生成 ' + p.generator +
      ' · 参考 ' + p.reference + ' · 待测 ' + p.actual + ' · 暂停等待 ' + p.wait + ' · 其他 ' + p.other + '（ms）';
    $('perf-trend').hidden = groups.length < 2;
    draw();
    const table = $('perf-table');
    const list = groups.length > 1 ? [all, ...groups] : groups;
    const showIssues = issues.some(key => all.actual[key] || all.reference[key]);
    for (const cell of table.tHead.querySelectorAll('.issues')) cell.hidden = !showIssues;
    table.replaceChildren(table.tHead, ...list.map(group => rows(group, showIssues)));
  }

  // 合并相邻的轮次和进度消息。暂停、结束与清空立即刷新，旧定时器不能覆盖新任务。
  let last = -Infinity, timer;
  return (data, phase) => {
    clearTimeout(timer);
    const update = () => {
      last = performance.now();
      display(data);
    };
    const delay = last + 150 - performance.now();
    if (data && visible && phase === 'running' && delay > 0) timer = setTimeout(update, delay);
    else update();
  };
};
