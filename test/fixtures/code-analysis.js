'use strict';

const code = [
  '#include <iostream>',
  'int a[100000], sum;',
  'int main() {',
  '  int t, n; std::cin >> t;',
  '  while (t--) {',
  '    std::cin >> n;',
  '    for (int i=1; i<=n; ++i) std::cin >> a[i];',
  '    for (int i=1; i<=n; ++i)',
  '      for (int j=1; j<=n; ++j) sum += a[i] * a[j];',
  '    std::cout << sum << std::endl;',
  '  }',
  '}',
].join('\n');

const problem = {
  title: '多组有序对乘积和', description: '每组给出 n 个整数，求所有有序对的乘积和。',
  input_format: '先给组数 t，再依次给出 n 和 n 个数。', output_format: '每组一行。',
  constraints: 'n ≤ 100000，0 ≤ a[i] ≤ 50000，所有 n 的和不超过 200000。',
  time_limit: 1200, memory_limit: 64,
};
const file = 'main.cpp';
const assumptions = '按每组 n 个 32 位整数估算。';
const complexity = {
  summary: '逐对枚举主导耗时', assumptions, time: 'O(Σ n²)', space: 'O(max n)',
  timeRisk: '单组最多约 10¹⁰ 次乘法，可能超时。', spaceRisk: '数组约 400 KB，低于 64 MB。',
  items: [{ title: '双重循环', file, line: 8, quote: 'for (int i=1;', time: 'O(n²)', space: 'O(1)',
    evidence: '内外各执行 n 次', suggestion: '改用元素和的平方，时间 O(n)，使用足够宽的整数。' }],
};
const review = {
  summary: '核对 <img src=x> 和 [伪链接](command:ignore)', assumptions,
  items: [
    { severity: '中', title: '跨用例残留', file, line: 5, quote: 'while (t--)', evidence: 'sum 在循环外初始化',
      trigger: '第二组且前一组和非零', suggestion: '每组开始清零' },
    { severity: '高', title: '数组越界', file, line: 7, quote: 'a[i]', evidence: '下标最大为 99999',
      trigger: 'n=100000', suggestion: '改为从 0 开始' },
    { severity: '高', title: '整数溢出', file, line: 9, quote: 'sum +=', evidence: 'int 乘法溢出',
      trigger: '50000 × 50000', suggestion: '乘法前提升到 __int128，累加也要扩宽' },
    { severity: '低', title: '未定位', file, line: 999, evidence: 'x'.repeat(380),
      trigger: '输出较多', suggestion: '避免频繁刷新' },
  ],
};

module.exports = { code, problem, file, complexity, review };
