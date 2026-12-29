# Changelog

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
