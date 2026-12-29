# Changelog

## [0.3.0] — 2026-12-30

题目面板 UI / 布局重做，多 OJ 爬虫与 AI 翻译链路修复并加固。

### 界面与布局

- **头部精简**：标题行显示题目名与「已通过」标记；元信息行显示难度、分组、OJ、时间 / 内存限制、当前语言与文件名，以及「原题 ↗」链接。原先挤在头部的次要按钮收进右上角「⋯」更多菜单（仅编译检查、重新抓取题面、浏览器提交、CPH 提交、设置 OJ Cookie、打开原题），头部只保留两个主操作：「▶ 运行测试 (n)」与「▲ 提交判题」（不支持自动提交的 OJ 显示「↗ 浏览器提交」）。
- **测试标签页**：顶部工具栏（运行全部 / 添加测试 / 提示），每张测试卡片带编号徽标、单测按钮与删除按钮，空状态提供「添加第一个测试」入口。
- **结果标签页**：顶部汇总卡（verdict 徽标 + 通过与总数 / 总耗时 / 语言 / 限时 + 「▶ 再运行」按钮），下方逐测试点结果卡片。
- **AI 标签页**：按用途分为四组卡片 —— 分级提示（方向 / 步骤 / 伪代码分段按钮）、一键生成（题解 / 造测试数据 / 翻译题面）、提问与找错、口胡生成；未配置 AI 时显示提示条与「设置 API Key」按钮。
- **空状态与响应式**：未打开题目时的引导页重新排版（标题、主操作、4 格统计、Companion 状态、3 条使用提示）；题面 / 测试 / 结果 / AI 内容栏最大宽度 940px 居中，560px 以下窄屏自动换行且无横向溢出；支持系统减少动效偏好。
- **题面预览去重**：面板头部已展示难度 / 时限 / 内存 / 原题链接，题面正文不再重复输出（`problemToMarkdown(..., { preview: true })`，写盘与导出仍为完整版）。

### 爬虫修复

- **Codeforces 默认直连**：题面抓取默认走 `smartRequest`（Node 直连，失败回退系统 `curl`），不再依赖公共代理（此前 allorigins 代理超时导致 52s 失败）；CF API 不可用时自动降级为从题面页提取标题，不再阻塞整题抓取。
- **VJudge 自动回源**：题面为前端脚本渲染的 SPA 壳时，按 `平台-题号` 前缀自动回源抓取原站题面与样例（`CodeForces-1A`、`CodeForces-2278A`、`AtCoder-abc402_a`、`HDU-1000`、`QOJ-9` 等），并补充来源 / 原题 / 限制信息；题号解析支持下划线（修复 `AtCoder-abc402_a` 提示题号格式无效）。

### 翻译

- **爬题自动翻译改为 AI 优先、免费兜底**：已配置 AI（「ATT: 设置 AI API Key」或自定义网关）时优先调用大模型翻译题面（保留 Markdown 与 LaTeX 公式），失败再回退免费翻译；未配置 AI 直接走免费翻译。进度与日志会标明本次所用通道（AI 模型名 / 免费翻译）。
- **免费翻译引擎加固**：新增 MyMemory 引擎（按 450 字分块、串行请求、解码 HTML 实体）；`translateTextFree` 顺序为 Bing → MyMemory → Google。当前 Bing 接口对匿名请求返回 403，MyMemory 可作可用兜底。
- **AI 翻译输出校验**：模型返回非 JSON 时报错可读；部分字段译出时保留其余原文并尝试下一个引擎，全部失败时抛出包含各通道失败原因的明确错误。

### 测试

- 新增 `test/rich-text.test.js`（6 个用例）：直接加载 `media/vendor` 的 markdown-it 与 KaTeX，验证 Markdown 标题 / 列表 / 代码块 / 表格 / 链接、行内与块级公式、代码块内 `$` 与 `\` 不误判、原始 HTML 转义、`$5 和 $10` 不误判为公式，以及题面 preview 模式不重复输出元信息。
- 新增 `test/translator.test.js`（8 个用例）：注入 mock LLM，验证 AI 优先翻译（保留 `$` 公式与 Markdown、测试点不变）、AI 失败回退免费、中文题面跳过、部分字段译文保留原文、批量翻译进度回调、非 JSON 报错、围栏 JSON 解析与字段中文判定。
- 全部测试共 54 个（`npm test` / `npm run verify`），覆盖真实 `g++` / `python` 编译运行与多 OJ 离线夹具。

## [0.2.0] — 2026-12-30

多 OJ 支持：新增 AtCoder / 牛客 / QOJ / HDU / VJudge 题面爬取，新增 Cookie 自动提交并轮询判题结果。

### 新增

- **多 OJ 题面爬取**：命令「ATT: 爬取题目」现支持 Codeforces、洛谷、AtCoder、牛客、QOJ、HDU、VJudge；支持题目链接、整场比赛/题单链接与简写（`at:abc402` / `at:abc402_a`、`nc:16692` / `nc:5657/A`、`qoj:9`、`qojc:比赛ID`、`hdu:1000`、`vj:CodeForces-1A` 等）；抓取后照旧自动翻译题面为简体中文。
- **Cookie 自动提交 + 判题结果轮询**：支持 Codeforces、洛谷、AtCoder、牛客、QOJ、HDU。命令「ATT: 设置 OJ 登录 Cookie」把浏览器 Cookie 存入 VS Code 安全存储（SecretStorage）；打开题目后按 `Ctrl+Alt+Enter`（原 CPH 提交快捷键）或点面板「▲ 提交判题」即可提交并自动轮询结果（Accepted / Wrong Answer / TLE / MLE / RE / CE 等），结果会显示在输出面板并弹窗提示，AC 计入做题记录。
- **多 OJ 浏览器提交回退**：不支持的平台（如 VJudge）或未设置 Cookie 时，「浏览器提交」会把代码复制到剪贴板并打开对应 OJ 的提交页。
- **VJudge 题目识别**：通过公开的 `/problem/info/<handle>` 获取标题并提示原题链接（题面正文需要登录后的前端脚本加载，无法直接抓取）。
- **侧边栏分组**：新增 VJudge / QOJ / HDU 分组；`att.network` 的 curl 回退通道用于绕过 Cloudflare 对 Node 直连的拦截（QOJ / Codeforces）。
- **新增设置**：`att.submit.pollTimeoutSec`、`att.submit.pollIntervalSec`、`att.submit.hduUsername`。
- 新增 19 个 `node --test` 用例（共 40 个）：覆盖多 OJ 输入解析、语言映射、离线夹具（AtCoder / 牛客 / QOJ / HDU / VJudge / CF / HDU 状态页）解析以及各 OJ 提交/状态解析。

## [0.1.0] — 2026-12-30

首个公开版本：融合 cph-add-tool（CPH 增强）与 att-web（算法训练软件）。

### 新增

- **Competitive Companion 接收器**：本地 HTTP `127.0.0.1:27121`，任意路径接收题目 JSON，自动入库、建工作目录并打开面板。
- **cph-submit 兼容**：`GET /getSubmit`（`cph-submit: true`）输出 `{problemName, languageId, sourceCode, url}`；另有「浏览器提交」回退。
- **题目面板（Webview）**：题面（Markdown + KaTeX 离线渲染）、测试（可编辑/增删/自动保存）、结果（AC/WA/TLE/RE/CE，折叠详情与 diff 提示）、AI 助手四个标签页。
- **本地编译运行**：C++（gnu++23）、C（c11）、Python、Java；`-O2 -DONLINE_JUDGE`、Windows 栈大小设置、墙钟超时与进程树清理；编译错误写入问题面板与编辑器诊断。
- **CPH 缓存兼容**：读写 `.cph/.<名>_<md5>.prob`；独立打开任意 `.cpp/.py` 文件即可当一道题使用。
- **题库与进度**：侧边栏按来源分组、随机一题（优先未通过）、已通过标记、连续打卡统计；数据存于工作区 `.att/`（无工作区时用全局存储）。
- **爬题与导入**：Codeforces（单题/比赛/gym）、洛谷（单题/题单/training），自动翻译题面；导入 att-web 或精简格式 JSON。
- **AI 教练**：分级提示（方向/步骤/伪代码）、找错、问答、题解、翻译题面、造测试数据（5 组）；支持 OpenAI 兼容 / Anthropic / 自定义网关，Key 存于 SecretStorage。
- **口胡生成**：按一段口述思路生成当前语言代码，并独立审查是否补全了口述之外的内容。
- **编辑器集成**：CodeLens、状态栏（进度 / Companion / AI）、快捷键 `Ctrl+Alt+R`、`Ctrl+Alt+Enter`、`Ctrl+Alt+H`。
- 21 个 `node --test` 单元测试（含真实 `g++` / `python` 判题）。

### 不包含

- 不内置题库；不提供 att-web 的本地离线判题 / 写 testdata 能力（按需求取舍）。
