# Changelog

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
