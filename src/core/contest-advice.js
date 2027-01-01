'use strict';

const { parseJsonResponse } = require('./ai');

// 模型只选择有依据的假设、优先级和练习方式。自由文本、数字和额外字段不进入报告。
const hypotheses = {
  boundary: ['WA', '边界条件', '可能漏掉空集、极值或相等情形', '逐一手算最小输入和临界值'],
  modeling: ['WA', '题意建模', '可能误读了条件或目标', '写出约束与不变量，再用小规模暴力核对'],
  state: ['WA', '状态维护', '可能没有正确更新或清空状态', '交换测试顺序，逐步对比中间状态'],
  complexity: ['TLE', '时间复杂度', '可能低估了最坏情况下的工作量', '按数据上界估算操作次数，再逐级扩大输入'],
  loop: ['TLE', '循环终止性', '可能存在进度停滞的分支', '检查每轮是否严格缩小剩余问题'],
  index: ['RE', '下标与内存安全', '可能访问了非法位置', '核对首尾下标和空容器访问'],
  stack: ['RE', '递归深度', '可能在深层调用中耗尽栈空间', '构造退化输入并检查递归深度'],
  memory: ['MLE', '空间复杂度', '可能低估了峰值空间', '列出各结构的最大大小与存活区间'],
  build: ['CE', '编译与类型检查', '可能存在接口或编译选项差异', '用目标编译选项重建并查看首条诊断'],
  output: ['OLE', '输出控制', '可能输出了多余内容', '检查输出循环和调试语句'],
  format: ['PE', '输出格式', '可能遗漏了格式要求', '逐项核对分隔符和换行'],
  pace: ['未尝试', '赛程安排', '可能没有为读题留出足够时间', '先限时读题，标注可用算法和放弃条件'],
  trace: ['未通过', '解法验证', '目前无法判定具体失分原因', '从最小样例开始复现，再按实际判定排查'],
  repeat: ['已通过', '解法稳定性', '仅凭通过记录无法确定薄弱点', '独立重写关键步骤，解释正确性和复杂度'],
};
const plans = {
  retry: '按建议顺序独立重做，每题先写思路和停止条件。对照失败用例修正后，再做一次完整测试。',
  pairs: '为优先题目构造正常与极端输入，手算答案并与程序比较。隔日遮住实现复写，再用同组数据复测。',
  timed: '为本场题目重新分配读题、实现与检查时间，限时重做。结束后对照这份记录核对首次通过与错误类型。',
};

function options(row, start) {
  const status = row.solved ? '已通过' : row.attempts ? '未通过' : '未尝试';
  const choices = Object.keys(hypotheses).filter(key => {
    const evidence = hypotheses[key][0];
    return row.errors[evidence] || evidence === status;
  });
  return { problem: row.letter, status, attempts: row.attempts, covered: row.covered,
    beforeAc: row.failures, errors: row.errors, phases: row.phases,
    firstAcSeconds: row.acTime == null ? null : Math.ceil((row.acTime - start) / 1000), choices };
}

function adviceMessages(facts) {
  return [
    { role: 'system', content: [
      '你是竞赛复盘教练。只分析这一场。按优先级给每题选择一个最值得核查的失分假设或复习方向，并选择后续计划。',
      '结合尝试、首过前失败、错误类型和回执时段，未过题优先补练。covered 是可核实明细数，缺失不等于没有，phases 是赛程三段回执数，不是实际投入时间。',
      '只返回 JSON，格式 {"items":[{"problem":"A","choice":"boundary"}],"plan":"retry"}。每题恰好一次，choice 必须来自该题 choices。禁止输出新事实、次数或其他字段。',
      '选项（证据、知识点、假设、练习）' + JSON.stringify(hypotheses), '计划 ' + JSON.stringify(plans),
    ].join('\n') },
    { role: 'user', content: JSON.stringify({ durationSeconds: Math.ceil((facts.end - facts.start) / 1000),
      problems: facts.rows.map(row => options(row, facts.start)) }) },
  ];
}

function parseAdvice(facts, response) {
  const result = parseJsonResponse(response);
  const rows = new Map(facts.rows.map(r => [r.letter, r]));
  if (!Array.isArray(result?.items) || result.items.length !== rows.size ||
      typeof result.plan !== 'string' || !Object.hasOwn(plans, result.plan)) return null;
  const order = [], details = [];
  for (const item of result.items) {
    const row = rows.get(item?.problem);
    if (!row || !options(row, facts.start).choices.includes(item.choice)) return null;
    rows.delete(row.letter);
    if (!row.solved) order.push(row.letter);
    const [evidence, topic, reason, action] = hypotheses[item.choice];
    details.push('- **' + row.letter + ' · ' + topic + '**（依据 ' + evidence + '）' + reason + '。建议' + action + '。');
  }
  return [
    '以下推测仅供排查。没有读取源码，不能确认具体错误或能力水平。',
    '**建议补题顺序**　' + (order.join(' → ') || '本场已全部通过，可按下列方向复习。'),
    '### 可能的失分原因与薄弱点', details.join('\n'),
    '### 后续计划', plans[result.plan],
  ].join('\n\n');
}

module.exports = { adviceMessages, parseAdvice };
