# CPH 功能对照表

本扩展以「参照 CPH 需要能覆盖它的全部功能」为目标。下表逐项对照 [Competitive Programming Helper](https://github.com/agrawal-d/cph)（以及作为参考实现的 [cph-add-tool](https://gitcode.com/2403_86825600/cph-add-tool)）的公开功能与本扩展的实现位置。

| CPH 功能 | 本扩展实现 | 位置 |
| --- | --- | --- |
| Competitive Companion 接收题目（默认端口 27121，任意路径 POST） | ✅ 本地 HTTP 服务，JSON 入库并返回 `{status:'OK', title, tests, created}` | `src/companion-server.js`、`src/context.js#receiveCompanion` |
| 收到题目后自动建源文件并打开 | ✅ 在 `.att/work/<id>_<slug>/` 生成源文件 + 面板；`att.companion.autoOpen` 可关 | `src/core/workspace.js#scaffoldWorkdir` |
| 侧边栏测试点 / 题目面板 | ✅ 侧边栏题库树 + 独立面板（题面 / 测试 / 结果 / AI 四个标签） | `src/tree.js`、`src/panel.js`、`media/webview.js` |
| 测试点可编辑、可增删 | ✅ 输入/期望输出多行编辑，自动保存（防抖 500ms）+ 运行前落盘 | `media/webview.js`、`src/context.js#handleSaveTests` |
| Run All | ✅ 面板「▶ 运行全部测试」、`Ctrl+Alt+R`、CodeLens | `src/context.js#runTests` |
| Run Single（单个测试点） | ✅ 每张测试点卡片的运行按钮 / CodeLens 传入测试序号 | `src/context.js#runTests({singleIndex})` |
| 仅编译（Compile） | ✅ 面板「仅编译」、CodeLens | `src/context.js#compileCheck`、`src/core/judge.js#compileOnly` |
| 编译错误定位（问题面板 + 波浪线） | ✅ GCC/G++、javac、Python Traceback 解析为行/列诊断 | `src/core/diagnostics.js`、`src/context.js#applyDiagnostics` |
| 结果显示（AC/WA/TLE/RE/CE、耗时、输出对比） | ✅ 每测试点卡片、折叠详情、期望/实际输出、stderr | `media/webview.js#renderResult` |
| 输出对比规则 | ✅ 按行去行尾空白、去首尾空行（与 CPH `strip_output` 一致的宽松行级比较） | `src/core/statement.js#normalizeOutput` |
| 时间限制 / 内存限制 | ✅ 题目 `time_limit`/`memory_limit` 透传，墙钟超时 + 进程树清理 | `src/engine/services/evaluator.js` |
| 多语言支持（C++/C/Python/Java） | ✅ 自动识别语言，也可用 `att.template.language` 指定新题语言 | `src/core/judge.js#detectLanguage`、`src/engine/services/evaluator.js` |
| 编译参数 / 标准设置 | ✅ `-O2 -DONLINE_JUDGE` 起，可调 C++/C 标准、栈大小、追加参数 | `src/core/judge.js#buildCompileOptions`、`package.json` 配置 |
| 代码模板 | ✅ 内置 4 语言模板，可指定自定义模板文件 | `src/core/workspace.js#DEFAULT_TEMPLATES`、`src/config.js#templateText` |
| `.cph` 缓存（`.cph/.<name>_<md5(abspath)>.prob`） | ✅ 读写兼容；`testType:'single'`、`input`/`output` 字段与 CPH 一致 | `src/core/companion.js#cphCacheFileName/cphCachePayload`、`src/core/workspace.js#cphCachePathFor/refreshCphCache` |
| 已有 `.cph` 题目识别 | ✅ 独立文件模式读取同目录 `.cph` 缓存作为题目与测试 | `src/core/workspace.js#readStandalone` |
| `cph-submit` 提交（`/getSubmit`，`cph-submit: true` 头） | ✅ 与浏览器扩展 `cph-submit` 对接；语言 ID 可配 | `src/companion-server.js#handle`、`src/context.js#cphSubmit` |
| 浏览器提交回退 | ✅「浏览器提交」复制代码并打开 OJ 提交页 | `src/context.js#submitBrowser` |
| 快捷键 | ✅ `Ctrl+Alt+R` 运行、`Ctrl+Alt+Enter` CPH 提交、`Ctrl+Alt+H` AI 提示（均可自定义） | `package.json#contributes.keybindings` |
| CodeLens 操作入口 | ✅ 源文件顶部：运行测试 / 仅编译 / AI 提示 / 题面与测试 / CPH 或浏览器提交 | `src/extension.js#AttCodeLensProvider` |
| 状态栏状态 / 进度 | ✅ 通过进度 + Companion 状态 + AI 状态 | `src/context.js#updateStatusBar`、`src/context.js#refreshAiStatus` |
| 无工作区时仍可用 | ✅ 回退到扩展全局存储目录 | `src/context.js#storageRoot` |
| 输出面板（日志） | ✅ OutputChannel「ATT 算法训练」记录 Companion / 爬题 / AI / 运行事件 | `src/context.js` |

## 本扩展额外提供（非 CPH）

- **题面渲染**：Markdown + LaTeX（离线 KaTeX），支持 `<details>` 折叠，样例代码块高亮。
- **爬取 Codeforces / 洛谷**：单题、比赛、题单，自动翻译为中文；「重新抓取题面」随时刷新。
- **导入题目 JSON**：兼容 att-web 导出与精简格式。
- **AI 教练**：分级提示、找错、问答、题解、翻译、造测试数据。
- **口胡生成**：口述思路 → 生成当前语言代码，并审查是否擅自补全。
- **进度与打卡**：已通过题数、今日运行/通过、连续打卡天数（存于 `.att/progress.json`）。
- **测试持久化到文件**：`tests.json` / `<stem>.att-tests.json` 与 `.cph` 缓存同步，方便 git 管理。

## 与 CPH 的已知行为差异

- 没有内置「默认测试点」之外的自动追加逻辑：测试完全来自 Companion、爬虫、导入、AI 造数据或你手动编辑。
- 输出对比无浮点容差；交互题不提供本地交互判题。
- 不使用 `vscode` 的测试树视图展示测试点，而是集中在面板中（仍可从侧边栏一键进入）。
- 运行队列为单次串行执行；一次运行全部测试点共用一次编译产物。
