# ATT · 算法训练助手（att-vscode）

在 VS Code 里做算法题的一站式工作台：**Competitive Companion 一键拉题 → 样例 / 自定义测试 → 本地编译运行对比 → cph-submit 提交 → AI 分级提示 / 找错 / 题解 / 翻译 / 造数据 / 口胡生成**。

本项目把两个已有项目融合为一个 VS Code 扩展：

- **[cph-add-tool](https://gitcode.com/2403_86825600/cph-add-tool)**（优化版 Competitive Programming Helper）：保留了 CPH 的完整工作流与兼容性（Companion 协议、`.cph` 缓存、`cph-submit` 提交、测试点面板、CodeLens、快捷键等）。
- **[att-web](https://github.com/wait-yyy/att-web)**（本地算法训练软件）：迁移了判题引擎、Codeforces / 洛谷爬虫、AI 教练（提示 / 找错 / 题解 / 翻译 / 造数据）、口胡生成等能力。

> 与 att-web 的区别：**不带内置题库，也不带 att-web 的本地离线判题 / 题库体系**。题库完全来自你自己的操作 —— Companion 推送、爬取 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge 题目、导入 JSON 或打开任意独立的 `.cpp/.py` 文件。本地只做 CPH 式的「编译运行样例 / 自定义测试并对比输出」；提交既支持 Cookie 自动提交并查判题结果，也保留 cph-submit 与浏览器提交。

---

## 功能一览

### 1. 拉题与题库

| 方式 | 说明 |
| --- | --- |
| Competitive Companion | 与 CPH 相同的 HTTP 接收器，默认监听 `127.0.0.1:27121`，任意路径 `POST` 均可。在 Codeforces / 洛谷 / AtCoder 等题页点 Companion 的「+」即可入库并自动建好源文件与面板；Codeforces / 洛谷题还会在后台补全完整题面并翻译为中文。 |
| 爬取（多 OJ） | 命令「ATT: 爬取题目」，支持输入链接或简写：Codeforces（题目/比赛/gym 链接、`2278` / `cf:2278`）、洛谷（`P1000` / 题目链接 / 题单 `ps:123`）、AtCoder（链接、`at:abc402` 整场、`at:abc402_a` 单题）、牛客（链接、`nc:16692`、`nc:5657/A`）、QOJ（链接、`qoj:9`、`qojc:比赛ID`）、HDU（`hdu:1000` 或 `showproblem.php?pid=1000`）、VJudge（`vj:CodeForces-1A`、`vj:AtCoder-abc402_a` 或题目链接，自动回源原站抓取题面与样例）。 |
| 导入 JSON | 命令「ATT: 导入题目 JSON」，兼容 att-web 导出格式与精简格式（`title/name`、`description`、`tests`/`samples`、`timeLimitMs/timeLimit`、`memoryLimitMb/memoryLimit` 等）。 |
| 打开任意独立文件 | 直接打开一个 `.cpp` / `.c` / `.py` / `.java` 文件（或同目录下已有 `.cph`、`<文件名>.json`、`<文件名>.md`），扩展自动把它当作一道题：读取/生成测试、保存 `.cph` 缓存、显示 CodeLens。 |

侧边栏「ATT 算法训练 → 题库」按来源分组（Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge / Companion / 导入 / 其他），显示难度、测试数量与是否已通过；内置「随机一题（优先未通过）」。也可对任意已有题目运行「ATT: 重新抓取当前题面」刷新题面与样例。

#### 提交到 OJ（Cookie 自动提交 + 查判题结果）

| 平台 | 爬取题面 | Cookie 自动提交 | 备注 |
| --- | --- | --- | --- |
| Codeforces | ✅ | ✅ | 需要已登录的 Cookie；可能受 Cloudflare 风控影响（失败时可重试或改用 CPH 提交 / 浏览器提交） |
| 洛谷 | ✅ | ✅ | Cookie 需含 `_uid` 与 `__client_id`；语言支持 C++ / C / Python / Java |
| AtCoder | ✅（单题 / 整场） | ✅ | 需要 `REVEL_SESSION`；支持 C++ / C / Python / Java |
| 牛客 | ✅ | ✅（C++） | 需要登录 Cookie；自动提交目前映射到 `ACM Clang18 C++23`，部分无权限题目无法抓取 |
| QOJ | ✅（单题 / 整场） | ✅ | 需要 `__Host-UOJSESSID`；部分题目题面为 PDF 时只给出下载链接；经系统 `curl` 通道绕过 Cloudflare |
| HDU | ✅ | ✅ | Cookie 含 `PHPSESSID`，并在设置 `att.submit.hduUsername` 填 HDU 用户名用于查询状态；语言 C++ / C / Java |
| VJudge | ✅（自动回源原站） | ❌ | 题面按 `平台-题号` 回源原站抓取（CodeForces / AtCoder / HDU / QOJ）；自动提交不可用，请用「浏览器提交」 |

1. 在浏览器登录对应 OJ，按 F12 → Network → 任意请求 → Request Headers，复制整段 `Cookie`。
2. VS Code 命令面板运行「ATT: 设置 OJ 登录 Cookie」，选择平台后粘贴（保存在 VS Code 安全存储 SecretStorage，不写入设置文件；留空回车可清除）。
3. 打开题目后按 `Ctrl+Alt+Enter`（或点面板上的「提交判题」），扩展会自动提交并轮询判题结果；最终结果（Accepted / Wrong Answer / TLE / RE / CE…）弹窗提示并写入「输出」面板的 ATT 日志，CE 时编译信息也在日志中。

### 2. 面板布局

题目面板采用内联 SVG 图标 + 卡片层次设计，全部基于 VS Code 主题变量派生颜色，自动适配深色 / 浅色主题：

- **头部**：标题 +「已通过」标记，元信息行显示难度（带色点）、来源、时间 / 内存限制、当前语言与文件名、「原题」链接；右上角「⋯」菜单收纳次要操作（仅编译检查、重新抓取题面、浏览器提交、CPH 提交、设置 OJ Cookie、打开原题）；主操作栏固定为「运行测试 (n)」与「提交判题」（不支持自动提交的 OJ 显示「浏览器提交」）。
- **标签栏**：吸顶的胶囊式标签（题面 / 测试 / 结果 / AI 助手），带图标、测试数量徽标与结果状态点。
- **题面**：Markdown + KaTeX 离线渲染，标签显示为小标签行，标题带强调色竖条，代码块 / 表格 / 引用块卡片化，内容栏 940px 居中、窄屏自适应。
- **测试**：工具栏（运行全部 / 添加测试）+ 测试卡片（编号徽标、单测与删除按钮、输入与期望输出两栏等宽编辑框），空状态有添加入口。
- **结果**：着色汇总卡（verdict 徽标、通过数、总耗时、语言、时限、内存 + 「再运行」按钮）+ 逐测试点可折叠卡片与 diff 提示。
- **AI 助手**：分级提示 / 一键生成（题解、造数据、翻译题面）/ 提问与找错 / 口胡生成四组图标卡片；未配置 AI 时有提示条与设置入口；输出以卡片形式渲染 Markdown。
- **空状态**：居中的引导页（品牌标识、四个主操作、统计卡片、Companion 状态胶囊、三条使用提示）。

### 3. 测试与运行（CPH 核心）

- **测试标签页**：增删改测试点、输入/期望输出多行编辑、自动保存（防抖 + 运行前落盘）。
- **运行全部 / 运行单个**：`Ctrl+Alt+R`（macOS `Cmd+Alt+R`）、测试点卡片上的单测按钮、编辑器 CodeLens「运行测试(n)」。
- **仅编译**：编译错误以**问题面板诊断 + 编辑器波浪线**定位（GCC / clang 风格、`javac`、Python Traceback 均支持）。
- **结果标签页**：AC / WA / TLE / RE / CE 徽标、每测试点耗时、期望与实际输出并排 diff 提示、标准错误与超时信息、折叠/展开。
- **输出对比**：按行去除行尾空白、忽略首尾空行（与 CPH 一致的宽松比较；不做浮点误差容忍）。
- **语言**：C++（默认 `gnu++23`）、C（`c11`）、Python、Java；C/C++ 默认附加 `-O2 -DONLINE_JUDGE`，Windows 上额外加 `-Wl,--stack=256MB` 防深递归爆栈（可配置）。
- **进度**：运行全部测试得到 AC 即记为通过，统计已通过题数、今日运行/通过、连续打卡天数。
- **代码模板**：内置 4 种语言模板；可通过 `att.template.path` 指向你自己的模板文件，`att.template.language` 指定默认语言。

### 4. 兼容 CPH 的细节

- **`.cph` 缓存**：在源文件同目录 `.cph/.<文件名>_<md5(绝对路径)>.prob` 维护题目 + 测试，字段与 CPH 保持一致（`name/group/url/interactive/memoryLimit/timeLimit/tests/testType/input/output/srcPath`），方便从 CPH 平滑迁移（CPH 留下的 `.cph` 也能被读取）。
- **工作目录**：每道题在 `.att/work/<id>_<slug>/` 下有 `main.cpp`（或 `main.c` / `main.py` / `Main.java`）、`problem.json`、`tests.json`、`statement.md` 和 `.cph/` 缓存。
- **CPH 提交**：安装浏览器扩展 [cph-submit](https://github.com/agrawal-d/cph-submit) 后，在 Codeforces 题面点扩展按钮，本扩展通过同一端口的 `GET /getSubmit`（带 `cph-submit: true` 头）把 `{problemName, languageId, sourceCode, url}` 交给浏览器扩展完成提交；语言 ID 可在 `att.cphSubmit.languageId` 调整（默认 `54` = GNU G++17 64-bit）。没有 cph-submit 时可用「浏览器提交」：复制代码并打开提交页手动粘贴。

### 5. AI 助手（来自 att-web）

在面板「AI 助手」标签页或命令面板使用。协议支持 OpenAI 兼容（DeepSeek 等，默认）、Anthropic、自定义网关；API Key 通过命令存入 VS Code **SecretStorage**（不写入设置或仓库）。

- **分级提示**（教练模式，`Ctrl+Alt+H`）：方向 → 步骤 → 伪代码，逐级揭示，不直接给完整代码。
- **AI 找错**：结合题面、当前代码与错误症状，定位 bug 并给出反例与最小修改。
- **问 AI**：就当前题与代码自由提问。
- **AI 题解**：题意 / 关键观察 / 算法 / 正确性 / 复杂度 / 易错点 / 参考代码。
- **AI 翻译题面**：把英文题面翻译为简体中文并写回题目。命令「ATT: 爬取题目」/「ATT: 重新抓取当前题面」的自动翻译**优先使用已配置的 AI**（保留 Markdown 与 LaTeX 公式），失败或未配置 AI 时回退免费翻译（Bing → MyMemory → Google），全部失败保留原文。
- **AI 造测试数据**：让 AI 追加 5 组可核对的测试到「测试」标签页（仅生成测试，不做本地离线判题/写 testdata）。
- **口胡生成**（`att.ai.kouhu`）：用一段话口述完整思路，按当前语言生成代码；并按 `resources/kouhu/SKILL.md` 的规则独立审查是否擅自补全了口述中缺失的内容，列出待确认决策与实现步骤。

### 6. 编辑器集成

- **CodeLens**：在 cpp / c / python / java 文件顶部显示「运行测试(n) / 仅编译 / AI 提示 / 题面与测试」；有原题链接时追加「提交判题」（支持自动提交的平台，`Ctrl+Alt+Enter`）或「浏览器提交」，Codeforces 题目另外保留「CPH 提交」。
- **状态栏**：已通过/总数、Companion 状态、AI 状态。
- **题面渲染**：Markdown + LaTeX（markdown-it + KaTeX，全部本地离线打包，不加载任何 CDN）、`<details>` 折叠、样例代码块高亮，跟随 VS Code 主题。

---

## 快速开始

1. 安装扩展：在 VS Code 中「扩展 → … → 从 VSIX 安装…」选择 `att-vscode-0.4.0.vsix`（或从 Release 下载）。
2. 安装浏览器扩展 [Competitive Companion](https://github.com/jmerle/competitive-companion)（以及可选的 cph-submit），在任意 Codeforces / 洛谷 / AtCoder 题页点击「+」。首次点「+」时 Companion 会让你确认端口，保持默认 `27121` 即可。
3. 扩展会在 `.att/work/` 下生成 `main.cpp` 并打开题面面板。写代码后按 `Ctrl+Alt+R` 或点面板上的「运行测试」。
4. 使用 AI：命令面板运行「ATT: 设置 AI API Key」，粘贴 Key；「ATT: 测试 AI 连接」确认可用。默认配置为 DeepSeek（`https://api.deepseek.com`，模型 `deepseek-flash`）。

> 本地运行需要系统 `PATH` 中有对应工具链：`g++` / `gcc` / `python` / `javac` + `java`。缺少时对应语言会报运行错误。

---

## 命令与快捷键

| 命令（命令面板输入 `ATT:`） | 说明 | 快捷键 |
| --- | --- | --- |
| ATT: 打开题目面板 | 打开/聚焦题目面板（题面 / 测试 / 结果 / AI） | |
| ATT: 打开题目… | 从题库快速选择并打开 | |
| ATT: 随机一题（优先未通过） | 随机抽题 | |
| ATT: 运行样例 | 运行全部测试（或 CodeLens 指定文件） | `Ctrl+Alt+R` / `Cmd+Alt+R` |
| ATT: 仅编译检查 | 只编译并报告诊断 | |
| ATT: 提交到 OJ（Cookie 自动提交并查判题结果） | 用已保存的 Cookie 提交当前题并自动轮询判题结果 | `Ctrl+Alt+Enter` / `Cmd+Alt+Enter` |
| ATT: CPH 提交（cph-submit 浏览器扩展） | 通过 cph-submit 提交当前题到 Codeforces | |
| ATT: 浏览器提交（复制代码并打开提交页） | 复制代码并打开对应 OJ 提交页（不支持自动提交的平台自动回退） | |
| ATT: 设置 OJ 登录 Cookie | 为 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge 设置或清除 Cookie | |
| ATT: AI 提示 | 分级提示（方向 / 步骤 / 伪代码） | `Ctrl+Alt+H` / `Cmd+Alt+H` |
| ATT: AI 找错 / 问 AI / AI 题解 / AI 翻译 / AI 造测试数据 / 口胡生成代码… | 见上文「AI 助手」 | |
| ATT: 设置 AI API Key / 测试 AI 连接 / 打开 AI 设置 | AI 配置 | |
| ATT: 爬取题目（CF / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge） | 输入链接或简写批量/单题爬取 | |
| ATT: 重新抓取当前题面 | 用爬虫刷新当前题面并翻译（支持多 OJ） | |
| ATT: 导入题目 JSON… | 从 JSON 文件批量导入 | |
| ATT: Companion 接收器状态 / 启用 / 停用 | 查看或开关 27121 端口接收器 | |
| ATT: 刷新题库 / 打开做题目录 / 从「我的题目」中移除 | 题库管理 | |

快捷键仅在编辑器聚焦且当前文件属于某道题时生效（`editorTextFocus && att.activeProblem`）。

---

## 设置项

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.ai.provider` | `openai` | `openai`（Chat Completions / Responses 兼容）、`anthropic`、`custom` |
| `att.ai.baseUrl` | `https://api.deepseek.com` | 接口 Base URL |
| `att.ai.model` | `deepseek-flash` | 模型名 |
| `att.ai.temperature` | `0.3` | 采样温度 |
| `att.ai.apiKey` | 空 | 回退用；推荐用「ATT: 设置 AI API Key」存入 SecretStorage |
| `att.compiler.cppStandard` | `gnu++23` | C++ 标准 |
| `att.compiler.cStandard` | `c11` | C 标准 |
| `att.compiler.stackSizeMb` | `256` | C/C++ 栈大小（Windows `-Wl,--stack`；0 不设置） |
| `att.compiler.extraArgs` | `[]` | 追加到 C/C++ 编译命令的参数 |
| `att.template.path` | 空 | 自定义代码模板文件路径 |
| `att.template.language` | `cpp` | 新题默认语言（`cpp` / `c` / `python` / `java`） |
| `att.companion.enabled` | `true` | 启动时自动开启 Companion 接收器 |
| `att.companion.port` | `27121` | 接收端口 |
| `att.companion.autoOpen` | `true` | 收到题目后自动打开 |
| `att.panel.autoOpen` | `true` | 打开题目时自动在侧边打开面板 |
| `att.cphSubmit.languageId` | `54` | CPH 提交使用的 Codeforces 语言 ID |
| `att.submit.pollTimeoutSec` | `120` | 自动提交后等待评测结果的最长秒数 |
| `att.submit.pollIntervalSec` | `3` | 轮询评测结果的间隔（秒） |
| `att.submit.hduUsername` | 空 | HDU 用户名（HDU 状态页按用户名查询提交记录） |

---

## 数据存放与隐私

- **有工作区**：`<工作区>/.att/`（`problems.json`、`progress.json`、`work/<id>_<slug>/`）。题面 `statement.md`、`tests.json`、`.cph` 缓存都在题目工作目录里，可直接用 git 管理。
- **没有打开工作区**：使用 VS Code 的扩展全局存储目录（`globalStorageUri/library`）。
- **独立文件模式**：在源文件同目录写入 `.cph/` 缓存与 `<文件名>.att-tests.json`；已有的 `<文件名>.json` / `<文件名>.md` 会被读取。
- AI API Key 与各 OJ 登录 Cookie 均存于 VS Code SecretStorage；Cookie 不会被写入设置、题面或仓库。
- 所有渲染资源（KaTeX、markdown-it 等）均为本地文件，题面不会向外部发起资源请求。爬虫与 AI 仅访问你填写的 OJ 站点和 AI 接口。

---

## 已知边界

- 不内置题库，也不提供 att-web 的本地离线判题 / 写 testdata 能力；这里只做 CPH 式样例自测与输出对比。
- 输出对比不忽略行内空白差异、不做浮点容差；交互题不支持本地交互判题（`interactive` 字段仅做标记与展示）。
- 爬虫支持 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge；VJudge 会自动回源原站抓取题面与样例（仅支持可映射到 CodeForces / AtCoder / HDU / QOJ 的题号），自动提交不可用，请用「浏览器提交」；QOJ 部分题目题面为 PDF 时只给出下载链接；牛客自动提交目前仅映射 C++（ACM Clang18 C++23），且部分题目无权限抓取。
- 题面自动翻译优先调用 AI，未配置 AI 或 AI 失败时走免费翻译；免费引擎可能因 OJ / 翻译服务限流或改版失效，此时在面板「AI 助手」中翻译题面或配置 AI Key 即可。
- 自动提交依赖浏览器 Cookie，可能因 OJ 改版、风控（Codeforces / QOJ 的 Cloudflare）、比赛权限或登录过期失效；此时请重新复制 Cookie 或用「浏览器提交」/「CPH 提交」。QOJ / Cloudflare 拦截时扩展会自动改用系统 `curl` 作为回退通道（需本机 `PATH` 中有 `curl`）。
- 未设置 Cookie 时自动提交会提示设置；HDU 还需要在 `att.submit.hduUsername` 填入用户名以定位你的提交记录。
- 需要本机安装对应编译器/解释器；Java 需要 `javac` 与 `java` 均在 `PATH`。
- 扩展激活时会启动本地 HTTP 接收器（默认仅绑定 `127.0.0.1:27121`），如与其他使用 27121 端口的工具（如 CPH 本体）冲突，请只保留其一或修改 `att.companion.port`。

---

## 开发

```bash
npm install          # 安装 esbuild 与 @vscode/vsce
npm run build        # 用 esbuild 打包 src/extension.js → dist/extension.js
npm test             # node --test（54 个用例，含真实 g++ / python 编译判题、多 OJ 夹具、MD/KaTeX 渲染与 AI 翻译）
npm run verify       # build + test
npm run package      # build + 打 .vsix
```

- 调试：用 VS Code 打开本项目，按 `F5`（见 `.vscode/launch.json`）启动 Extension Development Host，然后在新窗口中执行「Developer: Reload Window」之前可先打开一个测试工作区。
- 目录：`src/extension.js`（激活入口）、`src/context.js`（核心编排）、`src/panel.js` + `media/`（Webview 面板）、`src/core/*`（纯逻辑、可单测）、`src/engine/*`（从 att-web 迁入的判题 / 爬虫 / AI / 口胡模块）、`resources/kouhu/SKILL.md`（口胡规则）。
- 详细的 CPH 功能对照见 [`docs/CPH-PARITY.md`](docs/CPH-PARITY.md)，架构说明见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

---

## 许可证与致谢

- 本项目以 **GPL-3.0-only** 发布（见 [`LICENSE`](LICENSE)），以兼容来自 GPL-3.0 的 [cph-add-tool](https://gitcode.com/2403_86825600/cph-add-tool) 的设计与实现思路。
- 判题引擎、爬虫、AI、口胡等模块迁自 [att-web](https://github.com/wait-yyy/att-web)（MIT），其许可证见 [`docs/LICENSE-att-web.txt`](docs/LICENSE-att-web.txt)。
- 题面渲染使用 [markdown-it](https://github.com/markdown-it/markdown-it)（MIT）与 [KaTeX](https://katex.org/)（MIT），许可证随 `media/vendor/` 一并分发。
- 兼容并参考了 [Competitive Programming Helper](https://github.com/agrawal-d/cph) 的协议与 `.cph` 缓存格式，以及 [Competitive Companion](https://github.com/jmerle/competitive-companion)、[cph-submit](https://github.com/agrawal-d/cph-submit) 的浏览器端交互方式。
