'use strict';

const { MAX_RUNS } = require('./progress');

// 历史题名可以来自网页或导入文件。限制在一行内，并转义 Markdown 与 HTML。
function literal(value) {
  return value.slice(0, 300).replace(/[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/gu, ' ')
    .replace(/[\\\x60*_[\]{}()#!|~$+]/g, '\\$&')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function instant(time) {
  const date = new Date(time);
  return Number.isFinite(date.getTime()) ? date.toISOString().replace('T', ' ').replace('Z', '') : '未知';
}

function elapsed(ms) {
  const seconds = Math.ceil(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

function counts(values) {
  return Object.entries(values).map(([key, count]) => key + ' × ' + count).join('、');
}

function events(list) {
  const values = {};
  for (const event of list) {
    const key = event.source + ' ' + event.verdict;
    values[key] = (values[key] || 0) + 1;
  }
  return counts(values);
}

function detail(row, start) {
  const { letter, title, attempts, covered, solved, acTime, failures, firstSource, oj, last } = row;
  const result = solved ? '通过' : '未通过';
  const lines = ['### ' + letter + ' · ' + literal(title) + '（' + result + '）', '',
    '- 赛内尝试 ' + attempts + ' 次，最近结果 ' + last + '。'];
  if (solved) {
    const time = acTime == null ? '时间未知' : instant(acTime) + '，开赛后 ' + elapsed(acTime - start);
    lines.push('- 首次 AC ' + time + '，来源' + firstSource +
      (firstSource === '本地' && oj ? '，后获 OJ AC' : '') + '，通过前失败 ' + (failures == null ? '未知' : failures + ' 次') + '。');
  }
  if (attempts) {
    const partial = covered < attempts;
    const coverage = row.conflict ? '与快照冲突，未采用' : partial ? (covered ? '部分覆盖' : '缺失') : '完整';
    lines.push('- 计分明细 ' + covered + '/' + attempts + '（' + coverage + '），来源分布 ' + (counts(row.sources) || '未知') + '。');
    const errors = counts(row.errors);
    const missing = partial || row.unknown;
    lines.push('- 已核实错误 ' + (errors || (missing ? '未知' : '无')) +
      (!covered && errors ? '（仅快照末次）' : '') + (missing && errors ? '，其余未知' : '') + '。');
    const span = !covered ? '未知' : '开赛后 ' + elapsed(row.earliest - start) + ' 至 ' +
      elapsed(row.latest - start) + '，前 / 中 / 后段各 ' + row.phases.join(' / ') + ' 次';
    lines.push('- ' + (partial ? '已覆盖' : '赛内') + '回执时间分布 ' + span + '。');
  }
  if (row.uncertain.length) lines.push('- 窗口内另有归属未知的回执 ' + events(row.uncertain) + '，不据此重算成绩。');
  if (row.late.length) lines.push('- 赛内发起、截止后返回（不计分）' + events(row.late) + '。');
  if (row.practice.length) lines.push('- 可核实的赛后补练（不计分）' + events(row.practice) + '。');
  if (row.after.length) lines.push('- 结束后收到、发起时间未知 ' + events(row.after) + '，无法判定是否补练。');
  return lines.join('\n');
}

function reviewMarkdown(facts, advice) {
  const { name, start, end, early, solved, oj, attempts, untouched, covered, rows } = facts;
  const lines = [
    '# 模拟赛复盘 · ' + literal(name), '',
    '## 记录事实', '',
    instant(start) + ' 至 ' + instant(end) + '（UTC，' + (early ? '提前结束' : '到时结束') +
      '），比赛时长 ' + elapsed(end - start) + '。', '',
    '**通过 ' + solved + ' / ' + rows.length + ' 题** · OJ 通过 ' + oj + ' 题 · 总尝试 ' +
      attempts + ' 次 · 未尝试 ' + untouched + ' 题。', '',
    '按本场快照计分。赛前通过不抵扣，只有赛内发起、截止前返回的本地全测和 OJ 最终回执计分。', '',
    '全场已核实错误分布 ' + (counts(facts.errors) || (covered < attempts || rows.some(r => r.unknown) ? '未知' : '无')) +
      '。已核实计分回执按前 / 中 / 后段分布 ' + (covered ? facts.phases.join(' / ') + ' 次' : attempts ? '未知' : '无') + '。', '',
    '## 数据覆盖与缺口', '',
    '本场可核实的计分明细 ' + covered + '/' + attempts + (covered < attempts ? '（部分覆盖或缺失）' : '') +
      '。全库只留最近 ' + MAX_RUNS + ' 条明细。旧记录或迁入回执可能无法归属，错误与赛外记录仅列可核实部分，未列不代表没有。', '',
    '时间从开赛起算，按面板规则向上取整到秒。前、中、后段按实际赛程三等分，统计回执次数。各题实际思考、编码用时未知。', '',
    '## 逐题事实', '',
    rows.map(row => detail(row, start)).join('\n\n'), '',
    '## AI 推测与建议', '',
    advice || '未生成。以上事实可独立使用。', '',
  ];
  return lines.join('\n');
}

module.exports = { reviewMarkdown };
