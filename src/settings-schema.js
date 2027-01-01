'use strict';

// 设置面板的字段定义与取值校验（纯逻辑，不依赖 vscode，可单测）。

const { isColor } = require('./ui-theme');

const SETTINGS_SCHEMA = [
  {
    id: 'ui',
    title: '外观与文字颜色',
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
    id: 'layout',
    title: '面板与文件',
    desc: '题面面板与代码的左右排列方式，以及无题面独立文件模式。',
    fields: [
      {
        key: 'panel.layout',
        label: '题面与代码布局',
        type: 'select',
        options: [
          ['right', '代码在左、题面在右（左右并排，默认）'],
          ['left', '题面在左、代码在右（左右并排）'],
          ['same', '题面与代码在同一标签组（不并排）'],
        ],
        hint: '打开题目时按此布局排列；也可在面板右上角「⋯」菜单一键循环切换。',
      },
      { key: '__action:layout', label: '切换布局', type: 'action', action: 'att.panel.cycleLayout', button: '立即循环切换（右 → 左 → 同标签）' },
      { key: 'panel.autoOpen', label: '打开题目时自动在侧边打开题面面板', type: 'boolean' },
      {
        key: 'standalone.enabled',
        label: '独立文件模式：任意源文件（无题面）也能直接测试',
        type: 'boolean',
        hint: '开启后打开任意 .cpp / .c / .py / .java 都会启用运行测试、仅编译与测试侧边栏；用例按源码绝对路径分开保存在全局目录 standalone/。',
      },
    ],
  },
  {
    id: 'problems',
    title: '题库分类与侧边栏',
    desc: '定制侧边栏「题库」的分组、排序与过滤；右键任意题目可设置自定义分类。',
    fields: [
      {
        key: 'problems.groupBy',
        label: '分类方式',
        type: 'select',
        options: [
          ['origin', '按网站来源分类（网站 › 比赛 / 题单 › 题目，默认）'],
          ['source', '按来源平台分组（只按平台，不细分比赛）'],
          ['list', '按题单分组（比赛 / 训练题单 / 自定义题单）'],
          ['folder', '按自定义文件夹分组（全部文件夹 / 未归档）'],
          ['category', '按自定义分类分组'],
          ['status', '按完成状态分组（未通过 / 已通过）'],
          ['difficulty', '按难度分组（简单 / 中等 / 困难）'],
          ['tag', '按算法标签分组（取第一个标签）'],
          ['none', '不分组（按排序平铺）'],
        ],
        hint: '也可点击侧边栏「题库」标题栏的分类按钮快速切换；在网站来源（如「牛客」）或任意节点上右键可新建文件夹存题目。',
      },
      {
        key: 'problems.sortBy',
        label: '排序方式',
        type: 'select',
        options: [
          ['recent', '最近使用 / 添加优先（默认）'],
          ['id', '按题目编号（从早到晚）'],
          ['title', '按标题'],
          ['difficulty', '按难度（简单 → 困难）'],
          ['tests', '按测试数量（多 → 少）'],
        ],
      },
      { key: 'problems.hideSolved', label: '隐藏已通过题目', type: 'boolean', hint: '勾选后侧边栏只显示未通过的题目' },
      { key: '__action:problems', label: '快速设置', type: 'action', action: 'att.problems.view', button: '快速切换分类 / 排序…' },
    ],
  },
  {
    id: 'templates',
    title: '代码模板',
    desc: '代码库默认模板优先，其次为分语言文件、通用文件和内置模板。更改只影响新建源码。',
    fields: [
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
      { key: 'template.cppPath', label: 'C++ 模板文件', type: 'text', placeholder: '.att/templates/main.cpp', hint: '可用绝对路径或工作区相对路径，.att/templates/ 指向全局模板；未选择库模板时生效，留空继续回退' },
      { key: 'template.cPath', label: 'C 模板文件', type: 'text', placeholder: '.att/templates/main.c', hint: '未选择库模板时生效，留空继续回退' },
      { key: 'template.pythonPath', label: 'Python 模板文件', type: 'text', placeholder: '.att/templates/main.py', hint: '未选择库模板时生效，留空继续回退' },
      { key: 'template.javaPath', label: 'Java 模板文件', type: 'text', placeholder: '.att/templates/Main.java', hint: '未选择库模板时生效，留空继续回退' },
      { key: 'template.path', label: '通用模板文件（旧版兼容）', type: 'text', placeholder: '仅在对应语言未单独设置时生效', hint: '旧版单一模板路径；建议改用上面的分语言模板' },
      { key: 'snippets.completion', label: '启用算法片段补全', type: 'boolean' },
      { key: 'snippets.prefix', label: '片段补全前缀', type: 'text' },
      { key: 'snippets.preferLanguage', label: '优先推荐当前语言', type: 'boolean' },
      { key: 'snippets.duplicates', label: '插入时提醒重复代码', type: 'boolean' },
      { key: 'snippets.recentLimit', label: '最近使用记录数量', type: 'number', min: 1, max: 500 },
      { key: '__action:library', label: '模板与算法库', type: 'action', action: 'att.templates.open', button: '打开代码库' },
      { key: '__action:templates', label: '模板文件', type: 'action', action: 'att.template.manage', button: '创建 / 编辑模板文件…', hint: '选择语言后自动在全局数据目录的 templates/ 下生成（保留已有内容）并启用' },
      { key: '__action:templateReset', label: '恢复内置模板', type: 'action', action: 'att.template.reset', button: '恢复全部内置模板' },
    ],
  },
  {
    id: 'compile',
    title: '编译、运行与测试',
    desc: '本地编译运行测试的参数，以及保存后自动测试。',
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
      { key: 'tests.autoRunOnSave', label: '保存源文件时自动运行测试', type: 'boolean', hint: '默认关闭；开启后保存当前源文件即编译并运行全部测试' },
      { key: '__action:tests', label: '测试视图', type: 'action', action: 'att.tests.open', button: '打开测试侧边栏' },
    ],
  },
  {
    id: 'crawl',
    title: '爬题与翻译',
    desc: '爬取题目后的打开行为与自动翻译策略（支持 CF / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge）。',
    fields: [
      { key: 'crawl.openAfterCrawl', label: '爬题后自动打开模板源文件与题面', type: 'boolean', hint: '爬完立即创建工作目录、打开模板代码并显示题面' },
      { key: 'crawl.createListFolder', label: '爬取题单时自动生成题目文件夹', type: 'boolean', hint: '整场 / 题单爬取时在 .att/work/<题单文件夹>/ 下为每道题自动生成源文件与题面' },
      { key: 'crawl.translate', label: '爬题后自动翻译为简体中文', type: 'boolean' },
      { key: 'crawl.useAI', label: '翻译时优先使用 AI', type: 'boolean', hint: '关闭或未配置 AI 时使用免费翻译兜底' },
    ],
  },
  {
    id: 'companion',
    title: 'Companion 接收器',
    desc: '检测到 VS Code 扩展 CPH 时，ATT 自动让出 27121 并只读 CPH 样例。自定义端口需在 Competitive Companion 的 Custom ports 追加，两个扩展可能同时收题。',
    fields: [
      { key: 'companion.enabled', label: '启动时自动开启 Companion 接收器', type: 'boolean' },
      { key: 'companion.port', label: 'Companion 端口', type: 'number', min: 1024, max: 65535, step: 1, hint: '默认 27121。cph-submit 只轮询此端口' },
      { key: '__action:companion', label: '当前接收器', type: 'action', action: 'att.companion', button: '查看状态与排障建议' },
      { key: 'cph.writeCache', label: '在 ATT 工作目录生成 .prob 缓存', type: 'boolean', hint: '仅未检测到 CPH 时生效。不会覆盖外部文件或手动修改过的缓存' },
      { key: 'editor.codeLens', label: '显示 ATT 源文件顶部操作按钮', type: 'boolean', hint: '关闭后仍可用命令、快捷键和侧边栏' },
      { key: 'companion.autoOpen', label: '收到题目后自动打开模板与题面', type: 'boolean' },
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
    id: 'kouhu',
    title: '口胡通道',
    desc: '独立面板：写下口述思路，结合当前题面与语言生成代码并独立审查是否忠实实现你的口述。',
    fields: [
      {
        key: 'kouhu.language',
        label: '默认生成语言',
        type: 'select',
        options: [
          ['auto', '跟随当前题目'],
          ['cpp', 'C++'],
          ['c', 'C'],
          ['python', 'Python'],
          ['java', 'Java'],
        ],
      },
      { key: '__action:kouhu', label: '口胡面板', type: 'action', action: 'att.kouhu.open', button: '打开口胡通道' },
    ],
  },
  {
    id: 'submit',
    title: '提交与账号',
    desc: 'Cookie 自动提交、轮询判题、登录与多 OJ 账号管理（账号、Cookie 与密码保存在 VS Code 安全存储）。',
    fields: [
      { key: 'submit.pollTimeoutSec', label: '等待判题超时 (秒)', type: 'number', min: 15, max: 600, step: 5 },
      { key: 'submit.pollIntervalSec', label: '轮询判题间隔 (秒)', type: 'number', min: 1, max: 30, step: 1 },
      { key: 'submit.hduUsername', label: 'HDU 用户名', type: 'text', placeholder: 'HDU 按用户名查询判题状态', hint: 'Cookie 自动提交 HDU 时用于定位你的提交' },
      { key: 'submit.autoLogin', label: 'Cookie 缺失 / 过期时用已保存账号自动登录', type: 'boolean', hint: '账号密码登录成功后会自动保存 Cookie 并用于爬题与提交' },
      { key: 'account.rememberPassword', label: '在安全存储中保存密码', type: 'boolean', hint: '关闭后只保存 Cookie，重新登录时需要再次输入密码' },
      { key: 'login.timeoutSec', label: '浏览器登录等待超时 (秒)', type: 'number', min: 30, max: 1800, step: 30, hint: '点「浏览器登录」后等待你在独立浏览器窗口完成登录的最长时间' },
      { key: 'login.browserPath', label: '浏览器路径（可选）', type: 'text', placeholder: '留空自动查找 Edge / Chrome / Chromium', hint: '浏览器自动登录使用的可执行文件路径；留空自动查找系统已安装的 Edge / Chrome / Chromium' },
      { key: 'login.useDefaultProfile', label: '复用日常浏览器登录态', type: 'boolean', hint: '开启后浏览器登录使用日常 Edge / Chrome 配置，直接沿用已登录的牛客等账号；若日常浏览器正在运行会提示先关闭，绝不强杀进程' },
      { key: 'cphSubmit.languageId', label: 'CPH 提交语言 ID', type: 'number', min: 1, max: 200, step: 1, hint: '默认按文件选择 C++ 54、C 43、Python 70、Java 87，显式设置覆盖所有语言' },
      { key: '__action:accounts', label: 'OJ 账号', type: 'action', action: 'att.accounts', button: '账号与登录管理', hint: '多账号本地保存并可选；支持「浏览器登录」自动获取 Cookie、账号密码登录与粘贴 Cookie' },
      { key: '__action:cookies', label: '登录状态', type: 'action', action: 'att.setCookies', button: '快速设置 / 查看 Cookie', hint: '也可从面板右上角菜单或侧边栏提交按钮直接触发登录' },
    ],
  },
  {
    id: 'misc',
    title: '状态栏与数据',
    desc: '所有窗口共享同一题库。修改目录后请重载所有窗口；旧数据不会自动移动，可用下方迁移命令复制。',
    fields: [
      { key: 'statusBar.show', label: '在状态栏显示 ATT 入口', type: 'boolean' },
      { key: 'storage.path', label: '全局数据目录', type: 'text', placeholder: '留空使用用户主目录下的 .att', hint: '仅接受绝对路径。更改后需重载窗口' },
      { key: '__action:workdir', label: '当前目录', type: 'action', action: 'att.openWorkDir', button: '打开全局数据目录' },
      { key: '__action:migrate', label: '合并旧题库', type: 'action', action: 'att.migrateLibrary', button: '选择旧项目或 .att 文件夹…' },
      { key: '__action:refresh', label: '刷新题库', type: 'action', action: 'att.refresh', button: '重新读取题库与做题记录' },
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
  'panel.layout': 'right',
  'panel.autoOpen': true,
  'standalone.enabled': true,
  'problems.groupBy': 'origin',
  'problems.sortBy': 'recent',
  'problems.hideSolved': false,
  'template.language': 'cpp',
  'template.cppPath': '',
  'template.cPath': '',
  'template.pythonPath': '',
  'template.javaPath': '',
  'snippets.completion': false,
  'snippets.prefix': "att_",
  'snippets.preferLanguage': true,
  'snippets.duplicates': true,
  'snippets.recentLimit': 50,
  'template.path': '',
  'compiler.cppStandard': 'gnu++23',
  'compiler.cStandard': 'c11',
  'compiler.stackSizeMb': 256,
  'compiler.extraArgs': [],
  'tests.autoRunOnSave': false,
  'crawl.openAfterCrawl': true,
  'crawl.createListFolder': true,
  'crawl.translate': true,
  'crawl.useAI': true,
  'companion.enabled': true,
  'cph.writeCache': true,
  'editor.codeLens': true,
  'companion.port': 27121,
  'companion.autoOpen': true,
  'ai.provider': 'openai',
  'ai.baseUrl': 'https://api.deepseek.com',
  'ai.model': 'deepseek-flash',
  'ai.temperature': 0.3,
  'kouhu.language': 'auto',
  'submit.pollTimeoutSec': 120,
  'submit.pollIntervalSec': 3,
  'submit.hduUsername': '',
  'submit.autoLogin': true,
  'account.rememberPassword': true,
  'login.timeoutSec': 300,
  'login.browserPath': '',
  'login.useDefaultProfile': false,
  'cphSubmit.languageId': 54,
  'statusBar.show': true,
  'storage.path': '',
};

/**
 * 校验并转换单个设置值。
 * @returns {{ ok: boolean, value?: any, error?: string }}
 */
function coerceSettingValue(field, raw) {
  if (!field || !field.key) return { ok: false, error: '未知设置项' };
  if (field.key === 'storage.path' && String(raw || '').trim() && !require('node:path').isAbsolute(String(raw).trim())) {
    return { ok: false, error: '全局数据目录需要绝对路径，留空使用默认位置' };
  }
  if (field.key === 'snippets.prefix' && !/^[A-Za-z_][A-Za-z0-9_]{1,23}$/.test(raw)) return { ok: false, error: '补全前缀需要 2–24 个标识符字符' };
  if (field.key === 'snippets.recentLimit' && !Number.isInteger(Number(raw))) return { ok: false, error: '记录数量需要整数' };
  switch (field.type) {
    case 'boolean':
      return { ok: true, value: raw === true || raw === 'true' || raw === 1 || raw === '1' || raw === 'on' };
    case 'number': {
      const n = Number(raw);
      if (field.key === 'companion.port' && (!Number.isInteger(n) || n < field.min || n > field.max)) {
        return { ok: false, error: 'Companion 端口需要是 1024 至 65535 的整数' };
      }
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
