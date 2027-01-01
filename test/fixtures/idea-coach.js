'use strict';

const problem = {
  title: '最大子段和', description: '给定整数数组，求非空连续子段和的最大值。',
  constraints: '1 ≤ n ≤ 200000，元素可为负数', time_limit: 1000, memory_limit: 128,
};
const idea = '遍历每个位置，累加和为负就清零，答案初始为零。';
const slow = 'n = int(input())\na = list(map(int, input().split()))\nans = a[0]\nfor i in range(n):\n    s = 0\n    for j in range(i,n):\n        s += a[j]\n        ans = max(ans,s)\nprint(ans)\n';
const fast = 'n = int(input())\na = list(map(int, input().split()))\ns = ans = a[0]\nfor x in a[1:]:\n    s = max(x, s+x)\n    ans = max(ans,s)\nprint(ans)\n';
const questions = ['题意允许选择空段吗？'];
const first = {
  direction: '每个可能的终点都考察了吗？', logic: '清零是否改变候选集合？',
  proof: '如何证明每轮保留的状态合法？', cost: '每个位置的工作量是否固定？',
  boundary: '所有元素都为负时会输出什么？', questions,
};
const second = {
  direction: '单遍扫描可行。', logic: '清零可能引入空段。', proof: '需要证明以当前位置结尾的最优性。',
  cost: '每个元素处理一次，时间 O(n)，额外空间 O(1)。', boundary: '全负时零不是合法答案。', questions,
  suggestions: ['检查初值是否来自合法非空段。'], counterexample: '1\n-2\n预期 -2，按描述会得到 0。',
};
const third = {
  ...second, proof: '非空最优段以 i 结尾时，要么仅含第 i 项，要么接在前一位置的最优段后。两者取大，归纳成立。',
  suggestions: ['用首项初始化 s 和答案，每步取 s = max(x, s+x)，再更新全局最大值。'],
};
const comparison = {
  sameProblem: true, questions: [], assumptions: 'n 表示数组长度，含存放输入的空间。',
  A: {
    principle: '枚举左右端点', time: 'O(n²)，枚举 n(n+1)/2 个区间', space: 'O(n)，存输入',
    difficulty: '简单', scenario: '小规模对拍', pros: '易核验', cons: '枚举量大', risk: '大输入超时', evidence: '两层循环',
  },
  B: {
    principle: '按右端点递推', time: 'O(n)，每项更新一次', space: 'O(n)，保存数组',
    difficulty: '需要递推证明', scenario: '大规模求值', pros: '线性扫描', cons: '未保留区间位置',
    risk: '须保留非空约束', evidence: '比较单项与延长区间',
  },
  better: '选 B。读入全部数需要 Ω(n) 时间，可用流式读入优化额外空间。', suggestions: ['用全负数组对拍。'],
};
module.exports = { problem, idea, slow, fast, first, second, third, comparison };
