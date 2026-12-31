'use strict';

// AI 提示词与模型调用封装（纯函数 + 对 engine.llm 的薄封装）。不依赖 vscode，可单测。

const { problemToMarkdown, truncate } = require('./statement');

const MAX_CODE_CHARS = 30000;

const COACH_RULES = [
  '你是一名算法竞赛教练，正在帮助选手训练（Codeforces / AtCoder / 洛谷）。',
  '使用简体中文回答，输出使用 Markdown，数学公式用 $...$ 或 $$...$$。',
  '不要编造题面里没有的条件；如果当前代码有编译错误或明显越界，先指出。',
].join('\n');

function statementForPrompt(problem) {
  const markdown = problemToMarkdown(problem, { maxSamples: 6 });
  return truncate(markdown, 14000);
}

function codeBlock(code, language) {
  const label = language || '';
  return `\`\`\`${label}\n${truncate(String(code == null ? '' : code), MAX_CODE_CHARS)}\n\`\`\``;
}

/**
 * 分级提示：1 方向 / 2 具体步骤 / 3 伪代码。教练模式：不直接给出完整可提交代码。
 */
function hintMessages(problem, code, level = 1) {
  const lv = Math.min(3, Math.max(1, Number(level) || 1));
  const levelText = {
    1: '第 1 级「方向」：只给关键观察、应该用哪类算法/数据结构、目标复杂度。不要给具体实现步骤。',
    2: '第 2 级「步骤」：给出状态定义、转移/贪心策略、需要维护的量等具体步骤，但不写完整代码。',
    3: '第 3 级「伪代码」：给出结构清晰的伪代码，但不要给可直接编译提交的完整 C++/Python 代码。',
  }[lv];
  return [
    { role: 'system', content: `${COACH_RULES}\n你正在以「提示阶梯」方式给提示，绝不直接给出完整可提交代码，除非用户明确要求。` },
    {
      role: 'user',
      content: [
        `提示级别：${levelText}`,
        '',
        '## 题面',
        statementForPrompt(problem),
        '',
        '## 我当前的代码',
        codeBlock(code, ''),
        '',
        '请先看我的代码目前卡在哪里（如果为空则忽略），再按该级别给出提示。最后用一句话说明下一步可以自己验证什么。',
      ].join('\n'),
    },
  ];
}

/** AI 找错：题面 + 代码 + 错误症状 → 最可能的 bug、定位、验证方法、最小修改。 */
function debugMessages(problem, code, symptom) {
  return [
    { role: 'system', content: `${COACH_RULES}\n你正在帮选手找 bug。不要重写整份代码；先定位，再给最小修改。` },
    {
      role: 'user',
      content: [
        '## 题面',
        statementForPrompt(problem),
        '',
        '## 我的代码',
        codeBlock(code, ''),
        '',
        `## 错误症状\n${String(symptom || '').trim() || '（未填写：请自行从代码和题面推断最可能的问题）'}`,
        '',
        '请按以下结构回答：',
        '1. **最可能的错误**（按可能性排序，最多 3 个，各一句话）',
        '2. **定位**：具体到哪一行/哪个变量/哪个边界',
        '3. **反例**：能卡掉当前代码的小输入（若适用）',
        '4. **最小修改**：只改哪里、怎么改（不要贴完整代码）',
      ].join('\n'),
    },
  ];
}

/** 问 AI：题面 + 当前代码 + 任意问题。 */
function askMessages(problem, code, question) {
  return [
    { role: 'system', content: `${COACH_RULES}\n回答要紧扣选手的问题，必要时引用题面条件与代码行。` },
    {
      role: 'user',
      content: [
        '## 题面',
        statementForPrompt(problem),
        '',
        '## 我当前的代码',
        codeBlock(code, ''),
        '',
        `## 我的问题\n${String(question || '').trim()}`,
      ].join('\n'),
    },
  ];
}

/** AI 题解：题意 / 关键观察 / 算法 / 正确性 / 复杂度 / 易错点。 */
function editorialMessages(problem) {
  return [
    { role: 'system', content: `${COACH_RULES}\n你正在为这道题写一份高质量题解。` },
    {
      role: 'user',
      content: [
        '## 题面',
        statementForPrompt(problem),
        '',
        '请按以下结构输出题解：',
        '- **题意**：一句话概括',
        '- **关键观察**：从哪一步想到做法',
        '- **算法**：步骤化描述',
        '- **正确性**：为什么对',
        '- **复杂度**：时间与空间',
        '- **易错点**：边界、溢出、初始化等',
        '- **参考代码**（C++17，简洁、可直接提交）',
      ].join('\n'),
    },
  ];
}

/** AI 补充测试数据：追加 5 组可手算核对的输入输出。 */
function generateTestsMessages(problem) {
  const samples = (Array.isArray(problem.tests) ? problem.tests : []).slice(0, 3);
  const sampleText = samples.length
    ? `\n\n已有样例（输入输出格式参考）：\n${samples
        .map((test) => `in: ${JSON.stringify(test.input)} → out: ${JSON.stringify(test.output)}`)
        .join('\n')}`
    : '';
  const prompt = `生成算法题的测试数据。输出恰好 5 个对象的 JSON 数组（可放在 \`\`\`json 代码块中），每个对象仅有两个键 "input" 和 "output"，都是字符串。除代码块外不要任何其他文字。

示例（题目：A+B Problem，输入两个整数输出它们的和）：
\`\`\`json
[{"input": "1 2", "output": "3"}, {"input": "-5 5", "output": "0"}, {"input": "99 1", "output": "100"}, {"input": "0 0", "output": "0"}, {"input": "1000000000 999999999", "output": "1999999999"}]
\`\`\`

覆盖最小边界、普通输入、特殊构造及极端值。优先选择能完整列出且便于核对的输入，不展开很长的数组。output 必须是标准算法的正确答案。多行在 JSON 中用 \\n 表示。题目允许无输入或空输出时，对应字段填空字符串，保留两个字段。

题目信息：
标题：${problem.title || ''}
难度：${problem.difficulty || ''}
描述：${problem.description || ''}
输入格式：${problem.input_format || ''}
输出格式：${problem.output_format || ''}
数据范围：${problem.constraints || ''}${sampleText}`;
  return [{ role: 'user', content: prompt }];
}

/** 按标题/链接把题面翻译为简体中文（自由文本字段，保留公式与 Markdown）。 */
function translateTextMessages(text) {
  return [
    {
      role: 'system',
      content:
        '你是算法竞赛题面翻译。把用户给出的题面翻译为简体中文。保留所有数学公式、变量名、代码、数字、样例与 Markdown 结构，不要解题或添加解释，只输出译文。',
    },
    { role: 'user', content: truncate(String(text || ''), 16000) },
  ];
}

/**
 * @param {{ llmChat: Function }} llm engine.llm
 * @param {object} config 归一化后的 LLM 配置
 * @param {{role: string, content: string}[]} messages
 * @param {number} [maxTokens] 不传则不在请求中设置输出长度上限
 * @returns {Promise<string>} 模型正文
 */
async function chat(llm, config, messages, maxTokens) {
  const result = await llmChatSafe(llm, config, messages, maxTokens);
  return result;
}

async function llmChatSafe(llm, config, messages, maxTokens) {
  if (!config || (!config.apiKey && config.provider !== 'custom')) {
    throw new Error('尚未配置 AI API Key，请先运行命令「ATT: 设置 AI API Key」');
  }
  const { text } = await llm.llmChat(config, messages, maxTokens);
  return String(text || '').trim();
}

module.exports = {
  COACH_RULES,
  statementForPrompt,
  codeBlock,
  hintMessages,
  debugMessages,
  askMessages,
  editorialMessages,
  generateTestsMessages,
  translateTextMessages,
  chat,
};
