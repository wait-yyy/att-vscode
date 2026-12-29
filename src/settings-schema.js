'use strict';

// 设置面板的字段定义与取值校验（纯逻辑，不依赖 vscode，可单测）。

const { isColor } = require('./ui-theme');

const SETTINGS_SCHEMA = [
  {
    id: 'ui',
    title: '界面与文字颜色',
    desc: '调整题面与面板的文字配色、字号、行高和内容宽度，设置即时生效。',
    fields: [
      {
        key: 'ui.textStyle',
        label: '文字配色风格',
        type: 'select',
        options: [
          ['auto', '跟随 VS Code 主题（默认）'],
          ['high-contrast', '高对比（文字更亮更清晰）'],
          ['soft', '柔和护眼（暖色调正文）'],
          ['custom', '自定义颜色（使用下方颜色）'],
        ],
        hint: '默认已提高正文与次要文字的对比度；需要更亮或护眼时切换风格，或直接用自定义颜色。',
      },
      { key: 'ui.textColor', label: '正文文字颜色', type: 'color', placeholder: '#e6e6e6', hint: '留空跟随主题；支持 #hex、rgb(...)、hsl(...)' },
      { key: 'ui.mutedColor', label: '次要文字颜色', type: 'color', placeholder: '#9aa0a6', hint: '标签、说明文字、时间等；留空使用自动对比色' },
      { key: 'ui.accentColor', label: '强调色（按钮 / 高亮）', type: 'color', placeholder: '#0e639c', hint: '留空跟随 VS Code 按钮颜色' },
      { key: 'ui.fontSize', label: '界面字号 (px)', type: 'number', min: 11, max: 20, step: 1, hint: '面板与侧边栏基础字号，默认 13' },
      { key: 'ui.codeFontSize', label: '代码字号 (px)', type: 'number', min: 10, max: 20, step: 0.5, hint: '题面代码块、生成代码的字号，默认 12.5' },
      { key: 'ui.lineHeight', label: '正文行高', type: 'number', min: 1.3, max: 2.2, step: 0.05, hint: '默认 1.6' },
      { key: 'ui.contentMaxWidth', label: '内容最大宽度 (px)', type: 'number', min: 640, max: 1600, step: 20, hint: '题面与面板内容居中显示的最大宽度，默认 940' },
    ],
  },
  {
    id: 'ai',
    title: 'AI 助手',
    desc: '提示 / 找错 / 题解 / 翻译 / 造数据 / 口胡生成共用同一套模型接口。API Key 保存在 VS Code 安全存储。',
    fields: [
      {
        key: 'ai.provider',
        label: '接口协议',
        type: 'select',
        options: [
          ['openai', 'OpenAI 兼容（DeepSeek / OpenAI / 大多数网关）'],
          ['anthropic', 'Anthropic'],
          ['custom', '自定义网关'],
        ],
      },
      { key: 'ai.baseUrl', label: 'Base URL', type: 'text', placeholder: 'https://api.deepseek.com' },
      { key: 'ai.model', label: '模型名', type: 'text', placeholder: 'deepseek-flash' },
      { key: 'ai.temperature', label: '采样温度', type: 'number', min: 0, max: 2, step: 0.1, hint: '越低越稳定，默认 0.3' },
      { key: '__action:aiKey', label: 'API Key', type: 'action', action: 'att.ai.setApiKey', button: '设置 / 更换 API Key', hint: '写入 VS Code 安全存储，不进入 settings.json' },
      { key: '__action:aiTest', label: '连接测试', type: 'action', action: 'att.ai.test', button: '测试 AI 连接' },
    ],
  },
  {
    id: 'editor',
    title: '编译、运行与模板',
    desc: '本地编译运行测试的参数，以及新建题目时使用的模板与语言。',
    fields: [
      {
        key: 'compiler.cppStandard',
        label: 'C++ 标准',
        type: 'select',
        options: [
          ['gnu++23', 'gnu++23'],
          ['gnu++20', 'gnu++20'],
          ['gnu++17', 'gnu++17'],
          ['c++17', 'c++17'],
          ['gnu++14', 'gnu++14'],
        ],
      },
      {
        key: 'compiler.cStandard',
        label: 'C 标准',
        type: 'select',
        options: [
          ['c11', 'c11'],
          ['c17', 'c17'],
          ['gnu11', 'gnu11'],
          ['gnu17', 'gnu17'],
        ],
      },
      { key: 'compiler.stackSizeMb', label: '栈大小 (MB)', type: 'number', min: 0, max: 1024, step: 16, hint: 'Windows 以 -Wl,--stack 传入，避免深递归爆栈；0 表示不设置' },
      { key: 'compiler.extraArgs', label: '额外编译参数', type: 'list', placeholder: '-DDEBUG -O3', hint: '用空格分隔，追加到 C/C++ 编译命令' },
      { key: 'tests.autoRunOnSave', label: '保存源文件时自动运行测试', type: 'boolean', hint: '默认关闭；开启后保存当前题目的源文件即编译并运行全部测试' },
      {
        key: 'kouhu.language',
        label: '口胡通道默认语言',
        type: 'select',
        options: [
          ['auto', '跟随当前题目'],
          ['cpp', 'C++'],
          ['c', 'C'],
          ['python', 'Python'],
          ['java', 'Java'],
        ],
      },
      {
        key: 'template.language',
        label: '新建题目默认语言',
        type: 'select',
        options: [
          ['cpp', 'C++'],
          ['c', 'C'],
          ['python', 'Python'],
          ['java', 'Java'],
        ],
      },
      { key: 'template.path', label: '自定义代码模板文件', type: 'text', placeholder: '绝对路径或相对工作区；留空使用内置模板', hint: '示例：.att/template.cpp' },
    ],
  },
  {
    id: 'crawl',
    title: '爬题、面板与 Companion',
    desc: '爬取题目后的行为、题目面板与 Competitive Companion 接收器。',
    fields: [
      { key: 'crawl.openAfterCrawl', label: '爬题后自动打开模板源文件与题面', type: 'boolean', hint: '与 CPH / 旧版 ATT 一致：爬完立即创建工作目录、打开模板代码并显示题面' },
      { key: 'crawl.translate', label: '爬题后自动翻译为简体中文', type: 'boolean' },
      { key: 'crawl.useAI', label: '翻译时优先使用 AI', type: 'boolean', hint: '关闭或未配置 AI 时使用免费翻译兜底' },
      { key: 'panel.autoOpen', label: '打开题目时自动在侧边打开题面面板', type: 'boolean' },
      { key: 'companion.enabled', label: '启动时自动开启 Companion 接收器', type: 'boolean' },
      { key: 'companion.port', label: 'Companion 端口', type: 'number', min: 1024, max: 65535, step: 1, hint: '默认 27121（与 CPH 相同）' },
      { key: 'companion.autoOpen', label: 'Companion 收到题目后自动打开模板与题面', type: 'boolean' },
      { key: 'statusBar.show', label: '在状态栏显示 ATT 入口', type: 'boolean' },
    ],
  },
  {
    id: 'submit',
    title: '提交与账号',
    desc: 'Cookie 自动提交、轮询判题与多 OJ 账号管理。',
    fields: [
      { key: 'submit.pollTimeoutSec', label: '等待判题超时 (秒)', type: 'number', min: 15, max: 600, step: 5 },
      { key: 'submit.pollIntervalSec', label: '轮询判题间隔 (秒)', type: 'number', min: 1, max: 30, step: 1 },
      { key: 'submit.hduUsername', label: 'HDU 用户名', type: 'text', placeholder: 'HDU 按用户名查询判题状态', hint: 'Cookie 自动提交 HDU 时用于定位你的提交' },
      { key: 'submit.autoLogin', label: 'Cookie 缺失 / 过期时用已保存账号自动登录', type: 'boolean', hint: '账号密码登录成功后会自动保存 Cookie 并用于爬题与提交' },
      { key: 'account.rememberPassword', label: '在安全存储中保存密码', type: 'boolean', hint: '关闭后只保存 Cookie，重新登录时需要再次输入密码' },
      { key: 'cphSubmit.languageId', label: 'CPH 提交语言 ID', type: 'number', min: 1, max: 200, step: 1, hint: '54 = GNU G++17 64-bit，89 = GNU G++20 64-bit' },
      { key: '__action:accounts', label: 'OJ 账号', type: 'action', action: 'att.accounts', button: '账号与登录管理', hint: '多账号本地保存并可选；支持账号密码登录或浏览器登录后粘贴 Cookie' },
      { key: '__action:cookies', label: '登录状态', type: 'action', action: 'att.setCookies', button: '快速设置 / 查看 Cookie', hint: '也可从面板右上角菜单直接设置当前 OJ 的登录状态' },
    ],
  },
];

const FIELDS_BY_KEY = new Map();
for (const section of SETTINGS_SCHEMA) {
  for (const field of section.fields) {
    if (!field.key.startsWith('__action:')) FIELDS_BY_KEY.set(field.key, field);
  }
}

/** 各设置项的默认值（与 package.json contributes.configuration 保持一致）。 */
const SETTING_DEFAULTS = {
  'ui.textStyle': 'auto',
  'ui.textColor': '',
  'ui.mutedColor': '',
  'ui.accentColor': '',
  'ui.fontSize': 13,
  'ui.codeFontSize': 12.5,
  'ui.lineHeight': 1.6,
  'ui.contentMaxWidth': 940,
  'ai.provider': 'openai',
  'ai.baseUrl': 'https://api.deepseek.com',
  'ai.model': 'deepseek-flash',
  'ai.temperature': 0.3,
  'compiler.cppStandard': 'gnu++23',
  'compiler.cStandard': 'c11',
  'compiler.stackSizeMb': 256,
  'compiler.extraArgs': [],
  'tests.autoRunOnSave': false,
  'kouhu.language': 'auto',
  'template.language': 'cpp',
  'template.path': '',
  'crawl.openAfterCrawl': true,
  'crawl.translate': true,
  'crawl.useAI': true,
  'panel.autoOpen': true,
  'companion.enabled': true,
  'companion.port': 27121,
  'companion.autoOpen': true,
  'statusBar.show': true,
  'submit.pollTimeoutSec': 120,
  'submit.pollIntervalSec': 3,
  'submit.hduUsername': '',
  'submit.autoLogin': true,
  'account.rememberPassword': true,
  'cphSubmit.languageId': 54,
};

/**
 * 校验并转换单个设置值。
 * @returns {{ ok: boolean, value?: any, error?: string }}
 */
function coerceSettingValue(field, raw) {
  if (!field || !field.key) return { ok: false, error: '未知设置项' };
  switch (field.type) {
    case 'boolean':
      return { ok: true, value: raw === true || raw === 'true' || raw === 1 || raw === '1' || raw === 'on' };
    case 'number': {
      const n = Number(raw);
      if (!Number.isFinite(n)) return { ok: false, error: `${field.label || field.key} 需要是数字` };
      const min = Number.isFinite(field.min) ? field.min : -Infinity;
      const max = Number.isFinite(field.max) ? field.max : Infinity;
      return { ok: true, value: Math.min(max, Math.max(min, n)) };
    }
    case 'list': {
      const list = Array.isArray(raw) ? raw : String(raw == null ? '' : raw).split(/\s+/);
      const cleaned = list.map((item) => String(item || '').trim()).filter(Boolean);
      return { ok: true, value: cleaned };
    }
    case 'select': {
      const allowed = (field.options || []).map(([value]) => value);
      const value = String(raw == null ? '' : raw);
      if (allowed.length && !allowed.includes(value)) return { ok: false, error: `${field.label || field.key} 的取值不在允许范围` };
      return { ok: true, value };
    }
    case 'color': {
      const value = String(raw == null ? '' : raw).trim();
      if (value && !isColor(value)) return { ok: false, error: `${field.label || field.key} 不是合法颜色（示例 #e6e6e6、rgb(230,230,230)）` };
      return { ok: true, value };
    }
    case 'text':
    default:
      return { ok: true, value: String(raw == null ? '' : raw).trim() };
  }
}

/** 批量校验面板提交的值，返回合法键值对与错误信息列表。 */
function validateSettingsPayload(values) {
  const updates = {};
  const errors = [];
  for (const [key, raw] of Object.entries(values || {})) {
    const field = FIELDS_BY_KEY.get(key);
    if (!field) continue;
    const result = coerceSettingValue(field, raw);
    if (result.ok) updates[key] = result.value;
    else errors.push(result.error);
  }
  return { updates, errors };
}

module.exports = { SETTINGS_SCHEMA, FIELDS_BY_KEY, SETTING_DEFAULTS, coerceSettingValue, validateSettingsPayload };
