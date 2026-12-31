# ATT · 算法训练助手（algorithm-training-tool）

[![Release](https://img.shields.io/github/v/release/wait-yyy/att-vscode)](https://github.com/wait-yyy/att-vscode/releases)
[![CI](https://github.com/wait-yyy/att-vscode/actions/workflows/ci.yml/badge.svg)](https://github.com/wait-yyy/att-vscode/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/github/license/wait-yyy/att-vscode)](LICENSE)

当前版本 **v1.3.5**：在 VS Code 里做算法题的一站式工作台 —— **Competitive Companion 一键拉题 / 多 OJ 爬题（自动识别单题与题单，题单按文件夹归档） → 按网址三级分类（网站 › 比赛 / 题单 › 题目）与按题单 / 自定义分类 → 题目可保存到多个题单 → 侧边栏测试与无题面独立文件模式 → 本地编译运行对比 → 题面与代码可左右分屏 / 同标签组 → Cookie 自动提交（支持账号密码登录与多账号）或 cph-submit 提交 → AI 分级提示 / 找错 / 题解 / 翻译 / 造数据 → 独立口胡通道 → 分区设置面板与按语言自定义模板**。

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
| 爬取（多 OJ） | 命令「ATT: 爬取题目」，**自动识别是单题还是题单**，支持输入链接或简写。Codeforces：单题 `contest/2278/problem/A` 或 `problemset/problem/2278/A` 链接、整场 `contest/2278` / `gym/104000` 链接与简写 `2278` / `cf:2278`；洛谷：`P1000` / 题目链接 / 题单 `ps:123`（自动区分训练 `training` 与题单 `problemSet`）；AtCoder：`at:abc402` 整场、`at:abc401_a` 单题；牛客：`nc:16692` 单题、`ncc:5657` 比赛整场（自动抓取比赛名与全部题目）；QOJ：`qoj:9` 单题、`qojc:123` 比赛；HDU：`hdu:1000` 单题、`hdu:vol:1` / `hduvol:1` 题单 Vol（默认前 30 题）；VJudge：`vj:CodeForces-1A` 单题、`vjc:700000` 比赛（自动回源原站抓取题面与样例）。 |
| 导入 JSON | 命令「ATT: 导入题目 JSON」，兼容 att-web 导出格式与精简格式（`title/name`、`description`、`tests`/`samples`、`timeLimitMs/timeLimit`、`memoryLimitMb/memoryLimit` 等）。 |
| 打开任意独立文件 | 直接打开任意 `.cpp` / `.c` / `.py` / `.java` 文件即可作为**独立文件**直接写代码与测试：有同目录 `.cph` / `<文件名>.json` 时按题目读取；没有题面和题目 JSON 时也支持（独立文件模式，测试保存在 `<文件名>.att-tests.json`，同名 `.md` 会作为题面显示）。 |

侧边栏「ATT 算法训练 → 题库」可自由选择分类方式（`att.problems.groupBy`）：**默认按网站来源分类**（`origin`：**网站 › 比赛 / 题单 › 题目** 三级树，直接由题目网址前缀推导；牛客 / 洛谷 / Codeforces / AtCoder / QOJ / HDU / VJudge 等来源节点配有原站图标）、按来源平台（`source`：只按平台平铺）、按题单（`list`：来源比赛 / 训练题单 / 自定义题单，一道题可同时出现在多个题单）、按自定义文件夹（`folder`：多级文件夹树，可新建 / 拖拽 / 重命名，同步 `.att/work` 目录）、按自定义分类、按完成状态（未通过 / 已通过）、按难度、按算法标签分组，或按排序平铺；排序支持最近使用 / 添加优先（默认）、编号、标题、难度、测试数量，可隐藏已通过题目。题库标题栏新增分类按钮（`att.problems.view`）可快速切换；右键任意题目「设置分类…」可归入自定义分类（如「DP 专项」「补题」），右键「保存到题单…」可把题目保存到其他题单（也可新建题单）。显示难度、测试数量与是否已通过；内置「随机一题（优先未通过）」。也可对任意已有题目运行「ATT: 重新抓取当前题面」刷新题面与样例。

**自定义文件夹（与网站来源树并存）**：默认「按网站来源分类」视图里就能整理题目，不必切换分组——
- **在来源下新建文件夹**：右键网站来源节点（如「牛客」）→「新建文件夹（此来源下）…」（`att.newSiteFolder`），新建的文件夹直接挂在「牛客」里，例如 `牛客 › 面试高频`；磁盘目录同步为 `.att/work/牛客/面试高频/`。
- **在最外层新建文件夹**：右键任意节点 →「新建顶层文件夹…」（`att.newRootFolder`），或点题库标题栏「新建文件夹」按钮（`att.newFolder`，始终建在最外层，不会因选中了某个来源而跑到它下面），显示在树的最外层；磁盘目录为 `.att/work/<文件夹名>/`。文件夹节点右键「新建子文件夹」（`att.newSubfolder`）可建多级子文件夹。
- **存题目**：直接把侧边栏里的题目（支持多选）拖到文件夹上即可归入，也支持右键题目「移动到文件夹…」（批量、可现场新建文件夹或移出）；放进文件夹的题目只显示在文件夹中，不再重复出现在网站 / 比赛下（拖回网站来源节点或「未归档」可移出）。文件夹也可拖到另一个文件夹上调整层级（防环、防重名）。大分组计数包含其来源下文件夹里的题目。
- **重命名比赛 / 题单编号**：右键「牛客比赛 145137」这类比赛节点（或悬停点行内铅笔图标）→「重命名比赛 / 题单…」改成好记的名字（如「牛客周赛 Round 100」），新名字写入 `.att/lists.json` 并在网站来源树 / 题单视图 / 悬停提示中生效，同时把 `.att/work/<旧题单文件夹>` 及其中的题目工作目录一并改成新名字。由题目网址自动推导出、尚未登记的比赛也可以直接重命名。
- **各层级重命名并同步磁盘**：自定义文件夹（含各级子文件夹）、题目、比赛 / 题单都支持右键菜单或行内铅笔图标重命名，同步改名 `.att/work` 磁盘目录、`<id>_<slug>` 工作目录 / 题单文件夹，并重建受影响的 `.cph` 缓存；题目重命名同时更新题目面板与题面文件。删除文件夹只清理整理结构（子文件夹一并移除、题目回到原来源 / 未归档，空磁盘目录清理、代码文件保留）；「打开文件夹」可直达对应磁盘目录。
- 「按自定义文件夹分组」（`folder`）仍保留为独立视图，可一次查看全部文件夹与「未归档」。文件夹记录保存在 `.att/folders.json`。

**单题 / 题单自动识别与题单归档**：

- 输入的链接或简写会自动判断是单题还是整场题单（`parseCrawlInput` / `isListPlan`），题单支持 Codeforces 比赛与 gym、洛谷训练 / 题单、AtCoder 比赛、牛客比赛、QOJ 比赛、HDU Vol、VJudge 比赛。
- 题单爬取完成后登记到 `.att/lists.json`，每道题写入来源题单字段（`listKey / listName / listKind / listUrl / listFolder`），工作目录自动放在 **`.att/work/<题单文件夹>/<id>_<slug>/`**（如 `.att/work/cf-contest-2278/2278A_.../`、`.att/work/lg-training-12/...`、`.att/work/hdu-vol-1/...`），每道题各自生成模板源文件、`statement.md`、`tests.json` 与 `.cph` 缓存。可用 `att.crawl.createListFolder` 关闭自动生成（默认开启）。爬取完成后的弹窗可直接「打开题单文件夹」或选择题目打开。
- **题目保存到别的题单**：右键题目（或命令「ATT: 保存到题单…」）可勾选 / 取消任意题单，也可现场新建题单（如「DP 专项」「补题」）；题目原有来源题单保留，额外归属存在 `collections` 中。按题单分组时，一道题会同时出现在多个题单下，没有任何归属的题目归入「未归类」。侧边栏题单分组右键「打开题单文件夹」可直达对应工作目录。
- 洛谷题单、VJudge 比赛需要登录：未登录时会明确提示先用「浏览器登录」或粘贴 Cookie；HDU 每题单默认爬取前 30 题（提示会注明题单总题数）；Codeforces 团队比赛（`/group/<gid>/contest/<cid>`）目前只提示不支持整场爬取。

**牛客题面爬后重排**：牛客单题与整场比赛爬取时会自动重排题面——清理标题中的比赛名后缀、去掉「打开以下链接可以查看正确的代码」等广告横幅、把混在题目描述末尾的「数据范围：…」移入「数据范围与提示」卡片、修正公式里的中文标点与正文里漏包 `$` 的裸 TeX（如 `\texttt{...}`）、将单独成行的复杂公式升级为块级公式、补齐 `1.第一段` 这类有序列表空格。已保存的旧牛客题目也会在展示时自动应用同一套幂等重排，无需重新爬取即可获得整洁版式。

**爬取（含 Companion 补全）后的行为**（设置 `att.crawl.openAfterCrawl`，默认开启）：抓取完成后自动在 `.att/work/<id>_<slug>/` 生成当前语言的模板源文件并打开编辑器，同时在侧边打开题目面板展示题面；一次新增多道题时弹出快速选择列表。样例解析覆盖多组样例、换行与缩进保留、HTML 实体解码（QOJ 新旧排版、Codeforces 逐行 `div`、HDU 多面板、牛客多 `textarea`、洛谷数组/对象结构、AtCoder 无编号标题）。`att.crawl.translate` 可关闭自动翻译，`att.crawl.useAI` 控制是否优先用 AI 翻译。

#### 提交到 OJ（Cookie 自动提交 + 查判题结果）

| 平台 | 爬取题面 | Cookie 自动提交 | 备注 |
| --- | --- | --- | --- |
| Codeforces | ✅ | ✅ | 需要已登录的 Cookie；可能受 Cloudflare 风控影响（失败时可重试或改用 CPH 提交 / 浏览器提交） |
| 洛谷 | ✅ | ✅ | Cookie 需含 `_uid` 与 `__client_id`；语言支持 C++ / C / Python / Java |
| AtCoder | ✅（单题 / 整场） | ✅ | 需要 `REVEL_SESSION`；支持 C++ / C / Python / Java |
| 牛客 | ✅ | ✅ | 需完整登录态 Cookie（不要求 `csrf_token`）；走 `submit_cd` 表单提交 + `/nccommon/status` 轮询，支持 C / C++ / Python 3 / Java；部分无权限题目无法抓取 |
| QOJ | ✅（单题 / 整场） | ✅ | 需要 `__Host-UOJSESSID`；部分题目题面为 PDF 时只给出下载链接；经系统 `curl` 通道绕过 Cloudflare |
| HDU | ✅ | ✅ | Cookie 含 `PHPSESSID`，并在设置 `att.submit.hduUsername` 填 HDU 用户名用于查询状态；语言 C++ / C / Java |
| VJudge | ✅（自动回源原站） | ❌ | 题面按 `平台-题号` 回源原站抓取（CodeForces / AtCoder / HDU / QOJ）；自动提交不可用，请用「浏览器提交」 |

**各平台需要的 Cookie（与提交 / 校验逻辑实际依赖一致，代码内置同一份说明：`src/engine/services/oj-login.js` 的 `COOKIE_GUIDE`）**

| 平台 | 必需 Cookie | 可选 / 建议一并带上 | 手动获取要点 |
| --- | --- | --- | --- |
| Codeforces | `JSESSIONID`、`X-User-Sha1` | `39ce7`、`csrf_token` | 登录 `codeforces.com/enter` → F12 → Network → 刷新 → 点任意请求 → Request Headers 复制 Cookie 整行 |
| 洛谷 | `_uid`、`__client_id` | `C3VK` | 登录后 F12 → Application → Storage → Cookies → `https://www.luogu.com.cn` 复制这两个值，或在 Network 复制整行 |
| AtCoder | `REVEL_SESSION` | `REVEL_FLASH` | 登录后 F12 → Network → 刷新 → 任意请求 → 复制 Cookie 整行（`REVEL_SESSION` 是 HttpOnly，`document.cookie` 读不到） |
| 牛客 | 完整登录态 Cookie（无硬性名称要求） | `NOWCODERUID`、`NOWCODERCLINETID`、`csrfToken`、`csrf_token`、`acw_tc` | 登录 `ac.nowcoder.com` 后 F12 → Network → 任意请求 → 复制完整 Cookie 行；是否登录由 `gw-c` 用户信息接口实际校验，仅含访客 Cookie 会被判未登录 |
| QOJ | `__Host-UOJSESSID` | — | 登录后 F12 → Network → 刷新 → 任意请求 → 复制 Cookie 整行 |
| HDU | `PHPSESSID` | — | 登录后复制整行；并在设置 `att.submit.hduUsername` 填 HDU 用户名（浏览器登录会自动读取并填入） |
| VJudge | `JSESSIONID` | — | 登录后复制整行（仅用于抓取需要登录的题面，不支持自动提交） |

> 拿不到或不想手动复制时，直接使用**浏览器登录**：打开独立窗口正常登录（密码 / 验证码 / 扫码 / 第三方均可），扩展通过调试协议读取该窗口的**全部 Cookie（包含 HttpOnly 会话 Cookie、`_uid` 等）**并校验保存。账号管理中的「需要哪些 Cookie / 如何获取」会弹出对应平台的完整说明（必需 / 可选名称 + 分步获取方法 + 注意事项），同时写入 ATT 输出日志；粘贴 Cookie 的输入框标题、占位符与校验失败提示也会列出必需名称与缺失项。

1. 在浏览器登录对应 OJ，按 F12 → Network → 任意请求 → Request Headers，复制整段 `Cookie`（必需名称见上表）。
2. VS Code 命令面板运行「ATT: 设置 OJ 登录 Cookie」（或侧边栏题库标题栏的账号图标 /「ATT: 账号与登录管理」），选择平台后选择：
   - **浏览器登录（自动获取 Cookie，推荐）**：用本机 Edge / Chrome 独立窗口登录，自动抓取完整 Cookie 并校验保存（所有平台通用，含牛客 / 洛谷）。
   - **账号密码登录**：输入用户名密码，扩展按平台自动完成表单登录并换取 Cookie（支持 Codeforces、AtCoder、QOJ、HDU、VJudge）；遇到 Cloudflare / 风控会提示改用浏览器登录或粘贴 Cookie。洛谷、牛客不支持表单登录。
   - **粘贴浏览器 Cookie**：粘贴整段 Cookie 后会立即请求站点校验；若缺少必需 Cookie（如洛谷缺 `_uid` / `__client_id`）或站点校验未通过（如牛客仍是访客态）会直接判定无效并列出原因，可「重新粘贴 / 查看需要哪些 Cookie / 浏览器登录 / 仍然保存」；留空 Cookie 可清除当前账号 Cookie。
   - **查看需要哪些 Cookie / 如何获取**：弹出该平台的精确 Cookie 名称与手动步骤。
   - **切换已保存账号 / 删除已保存账号 / 清除旧版 Cookie**：每个 OJ 可保存多个账号，切换后提交与爬取立即使用当前账号。
3. 打开题目后按 `Ctrl+Alt+Enter`（或点面板上的「提交判题」/ 测试侧边栏「提交代码」），扩展会自动提交并轮询判题结果；最终结果（Accepted / Wrong Answer / TLE / RE / CE…）弹窗提示并写入「输出」面板的 ATT 日志，CE 时编译信息也在日志中。
4. 保存的账号与密码存在 VS Code 安全存储（SecretStorage）中：`att.submit.autoLogin`（默认开启）表示没有 Cookie 时用当前账号自动登录后提交；`att.account.rememberPassword`（默认开启）表示记住密码用于自动重新登录，关闭后仅保存 Cookie。设置面板「提交与账号」分区可查看每个 OJ 已保存的账号、当前账号与是否有 Cookie。
5. **任何等待都有上限、不会卡住**：浏览器登录最多等待 `att.login.timeoutSec`（默认 300 秒，设置面板可调，范围 30–1800），超时自动关闭登录窗口并提示「再试一次 / 粘贴 Cookie / 浏览器提交」；账号校验硬超时 12–15 秒；启动浏览器 20 秒、CDP 请求 8 秒；提交轮询受 `att.submit.pollTimeoutSec` 限制。关闭浏览器窗口或点「取消」会立即结束并回到可用状态。

#### 登录排障（登不上去时按这个顺序查）

1. **推荐入口**：命令面板「ATT: 浏览器登录 OJ（自动获取 Cookie）」→ 选平台 → 在弹出的独立 Edge/Chrome 窗口里**真正登录成功**（看到已登录的头像/用户名再关窗口或等自动完成）。**不要用「账号密码登录」去登 Codeforces / QOJ**（会被 Cloudflare 403 拦截）；牛客 / 洛谷有验证码与 SSO，只走浏览器登录或粘贴 Cookie。
2. **提示「浏览器启动后立即退出」**：这是上次登录窗口的残留浏览器进程占着专用配置目录 `browser-login-profile` 导致新窗口秒退。v1.3.2 起扩展会在启动前自动结束占用该目录的进程、删除旧的调试端口文件并自动重试一次；若仍失败，先确认没有残留的 Edge 登录窗口，再点「重试」，或改用「粘贴 Cookie」。
3. **提示「仅获取到访客 Cookie / 缺少 _uid、__client_id」**：说明只复制到了未登录的 Cookie。牛客访客态常见 `NOWCODERUID`、`NOWCODERCLINETID`、`csrfToken`，但没有登录会话；必须在浏览器里完成登录后再复制，或直接用「浏览器登录」自动抓取。
4. **看当前账号状态**：命令「ATT: 账号与登录管理」→ 选平台，描述里会显示「已保存 N 个 Cookie（关键项齐全）」或「缺少关键项：…」；账号管理首项永远可重新「浏览器登录」覆盖保存。
5. **浏览器登录一直转圈**：在独立窗口完成登录后等 3–6 秒让扩展校验；Codeforces / QOJ 被风控时扩展会结合页面是否已离开登录页做兜底判断；到 `att.login.timeoutSec` 会自动退出并给出「再试一次 / 粘贴 Cookie / 浏览器提交」。所有日志在「输出」面板的 **ATT 算法训练** 中。

### 2. 界面布局

所有界面（题目面板 / 测试侧边栏 / 口胡通道 / 设置面板）共用一套基于 VS Code 主题变量派生的设计变量，自动适配深色 / 浅色主题，并响应你设置的字号、行高、内容宽度与文字颜色：

- **题目面板（两标签：题面 / AI 助手）**：头部显示标题 +「已通过」标记、难度色点、来源、时限 / 内存 / 语言文件与「原题」链接；右上角烧瓶按钮一键打开侧边栏「测试」，`⋯` 菜单收纳次要操作（仅编译检查、在侧边栏管理测试、题面与代码布局切换、打开口胡通道、重新抓取题面、浏览器提交、CPH 提交、设置 OJ 登录 / 账号、打开原题、打开设置面板）；主操作栏固定为「运行测试 (n)」与「提交判题」（不支持自动提交的 OJ 显示「浏览器提交」）。运行结果与 OJ 提交结果在侧边栏「测试」中展示。
- **题面与代码的左右布局**（`att.panel.layout`）：`right` 代码在左、题面在右（默认，左右并排）；`left` 题面在左、代码在右（左右并排）；`same` 题面与代码在同一标签组（不并排）。可在设置面板「面板与文件」中选择，或点面板 `⋯` 菜单 / 命令「ATT: 切换题面与代码布局」一键循环切换。
- **独立文件模式**（`att.standalone.enabled`，默认开启）：没有题面和题目 JSON 的源文件也能直接使用运行测试、仅编译、测试侧边栏与 CodeLens；测试保存在同目录 `<文件名>.att-tests.json`，若同目录有 `<文件名>.md` 会作为题面显示。
- **题面**：Markdown + KaTeX 离线渲染，标签显示为小标签行，标题带强调色竖条，代码块 / 表格 / 引用块卡片化，内容栏宽度可配置（默认 940px）、窄屏自适应；**支持调整题面字号**：在题面页按住 `Ctrl` 滚动鼠标滚轮缩放（70%–220%），也可用 `Ctrl` + `+` / `-` 调整、`Ctrl+0` 重置，标签栏右侧有 `− 100% +` 控件可点击微调，字号会记住并在下次打开面板时沿用。
- **测试侧边栏（独立 Webview 视图）**：见下文「测试与运行」。
- **结果**：运行结果汇总卡片（verdict、通过数、总耗时、语言、时限、内存）与编译错误显示在侧边栏「测试」；每个测试点的状态 / 耗时及失败时的实际输出、stderr 与 diff 提示直接显示在对应测试卡片中。
- **AI 助手**：分级提示 / 一键生成（题解、造数据、翻译题面）/ 提问与找错 / 口胡通道（独立面板）入口四组图标卡片；未配置 AI 时有提示条与设置入口；输出以卡片形式渲染 Markdown。
- **口胡通道（独立面板）**：见下文「口胡通道」。
- **设置面板（独立面板）**：见下文「设置面板」。
- **空状态**：居中的引导页（品牌标识、四个主操作、统计卡片、Companion 状态胶囊、三条使用提示）。

#### 文字颜色与可读性

- 正文不再使用偏灰的 `descriptionForeground`：新增 `--att-text`（正文）与 `--att-muted`（次要文字，由前景色与背景色混合派生），在深色与浅色主题下对比度更高。
- 预设风格 `att.ui.textStyle`：`auto` 跟随主题 / `high-contrast` 高对比（正文用纯前景色）/ `soft` 柔和暖色 / `custom` 自定义。
- 自定义颜色：`att.ui.textColor`（正文）、`att.ui.mutedColor`（次要文字）、`att.ui.accentColor`（强调色 / 链接 / 激活态），支持 `#hex`、`rgb()`、`rgba()`、`hsl()`、`hsla()`；非法值会被拒绝并提示。
- 排版：`att.ui.fontSize`、`att.ui.codeFontSize`、`att.ui.lineHeight`、`att.ui.contentMaxWidth`。

### 3. 测试与运行（CPH 核心）

- **测试侧边栏**：左侧活动栏「ATT 算法训练 → 测试」视图（也可点题目面板右上角烧瓶按钮 / `⋯` 菜单 / 命令「ATT: 打开测试侧边栏」）：
  - 显示当前题目、语言、OJ 与最近一次运行 / 提交的结果摘要（verdict 徽标、通过 / 总数或单测编号）。
  - 每张测试卡片可编辑输入与期望输出（防抖 450ms 自动保存到 `tests.json`，有「未保存」提示），带单测运行、删除按钮与 PASS / WA / TLE / RE 徽标及耗时。
  - 「运行全部」（或 `Ctrl+Enter`）、「添加」测试；运行中显示进度条；**运行结果全部直接显示在侧边栏**：verdict 卡片、通过数 / 总耗时 / 语言 / 时间与内存限制、编译错误；每个测试点的 PASS / WA / TLE / RE 与耗时直接标在对应测试卡片上，失败时在该卡片的「输入 / 期望输出」下方补充实际输出、stderr 与差异提示（输入与期望输出只保留这一处可编辑区域，不重复显示），不再占用题目面板标签页。
  - **「提交代码」按钮**：工具栏直接提交当前题——支持自动提交的平台（Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU）提交并轮询判题结果，无 Cookie 或登录失效时会弹出登录方式选择（浏览器登录 / 浏览器提交等）；VJudge 自动改为「浏览器提交」（复制代码并打开提交页）；运行或提交中按钮显示进度并禁用。**OJ 提交状态与判题结果实时显示在侧边栏**（提交中 / 等待评测 / 最终结果 / 提交失败）；当提交结果为 **WA（Wrong Answer）** 时，会展示特殊的红色大号「WA」卡片，带抖动、高亮闪烁与「再试一发」提示，并附查看提交链接。
  - 「在面板中查看题面」按钮；未打开题目时给出「打开题目 / 爬取题目」引导。
  - `att.tests.autoRunOnSave`（默认关闭）：保存当前题目源文件时自动运行全部测试。
- **登录与提交通解（浏览器登录）**——牛客、洛谷等有验证码 / 扫码 / SSO、无法用账号密码接口登录的站点也能自动交题：
  - **浏览器登录（推荐）**：命令「ATT: 浏览器登录 OJ（自动获取 Cookie）」（`att.login.browser`）或「ATT: 打开牛客登录页（保持登录态以便提交）」（`att.login.nowcoder`）。用本机 Edge / Chrome 打开登录窗口，完成密码 / 验证码 / 扫码 / 第三方登录；扩展通过 Chrome DevTools Protocol 读取该窗口的**完整 Cookie（含 HttpOnly 会话 Cookie）**，再用各 OJ 的校验接口确认已登录后保存到 SecretStorage。开启设置 `att.login.useDefaultProfile` 可复用日常浏览器配置，直接沿用已登录账号，无需重复登录。不破解验证码。
  - **登录态校验**：账号管理里「粘贴浏览器 Cookie」或浏览器登录成功后都会调用 `verifyLogin` 实际请求站点确认有效（硬超时 12–15 秒，绝不悬挂）；牛客优先查 `gw-c` 用户信息接口（明确区分已登录与访客态），洛谷校验 `_uid` / `__client_id`。牛客提交不要求 `csrf_token`（那是旧判题接口换取 token 才需要的）。
  - **需要的 Cookie 说清楚**：每个平台必需 / 可选的 Cookie 名称与手动获取步骤内置在 `COOKIE_GUIDE`，可在账号管理「需要哪些 Cookie / 如何获取」、登录方式选择、粘贴输入框标题与占位符、校验失败提示中看到；浏览器登录成功会报告「已保存 N 个 Cookie，关键 Cookie 已齐全（…）」或指出缺失项。
  - **提交失败不再卡死**：提交缺少 Cookie 时弹出统一的登录选择（浏览器登录 / 账号密码（支持的平台）/ 粘贴 Cookie / 浏览器提交跳过登录）；提交或轮询中检测到登录失效（`auth` 错误或「登录已失效 / 未登录 / 请登录」等提示）会引导「重新登录并重试」；其它失败给出「重试 / 重新登录 / 浏览器提交」；所有失败路径都能回到可用状态，不会再出现「登录失败后无路可走」。
  - **牛客交题升级**：改用牛客新版判题接口（`gw-c` 换 access token → `victorinox` 提交 / 轮询），支持 C / C++ / Python 3 / Java；旧接口保留为轮询回退；判题结果文本支持中文（答案正确 / 答案错误 / 运行超时等）。
- **运行全部 / 运行单个**：`Ctrl+Alt+R`（macOS `Cmd+Alt+R`）、测试侧边栏的「运行全部」与卡片「运行」、面板主按钮、编辑器 CodeLens「运行测试(n)」。
- **仅编译**：编译错误以**问题面板诊断 + 编辑器波浪线**定位（GCC / clang 风格、`javac`、Python Traceback 均支持）。
- **结果标签页**：AC / WA / TLE / RE / CE 徽标、每测试点耗时、期望与实际输出并排 diff 提示、标准错误与超时信息、折叠/展开。
- **输出对比**：按行去除行尾空白、忽略首尾空行（与 CPH 一致的宽松比较；不做浮点误差容忍）。
- **语言**：C++（默认 `gnu++23`）、C（`c11`）、Python、Java；C/C++ 默认附加 `-O2 -DONLINE_JUDGE`，Windows 上额外加 `-Wl,--stack=256MB` 防深递归爆栈（可配置）。
- **进度**：运行全部测试得到 AC 即记为通过，统计已通过题数、今日运行/通过、连续打卡天数。
- **代码模板**：内置 4 种语言模板；支持按语言自定义模板文件 `att.template.cppPath` / `cPath` / `pythonPath` / `javaPath`（旧版 `att.template.path` 兼容保留），`att.template.language` 指定新题默认语言；设置面板或命令「ATT: 创建 / 编辑代码模板…」会在 `.att/templates/` 下生成并启用模板文件（保留已有内容），「恢复内置代码模板」可一键恢复。

### 4. 兼容 CPH 的细节

- **`.cph` 缓存**：在源文件同目录 `.cph/.<文件名>_<md5(绝对路径)>.prob` 维护题目 + 测试，字段与 CPH 保持一致（`name/group/url/interactive/memoryLimit/timeLimit/tests/testType/input/output/srcPath`），方便从 CPH 平滑迁移（CPH 留下的 `.cph` 也能被读取）。
- **工作目录**：每道题在 `.att/work/<id>_<slug>/` 下有 `main.cpp`（或 `main.c` / `main.py` / `Main.java`）、`problem.json`、`tests.json`、`statement.md` 和 `.cph/` 缓存。
- **CPH 提交**：安装浏览器扩展 [cph-submit](https://github.com/agrawal-d/cph-submit) 后，在 Codeforces 题面点扩展按钮，本扩展通过同一端口的 `GET /getSubmit`（带 `cph-submit: true` 头）把 `{problemName, languageId, sourceCode, url}` 交给浏览器扩展完成提交；语言 ID 可在 `att.cphSubmit.languageId` 调整（默认 `54` = GNU G++17 64-bit）。没有 cph-submit 时可用「浏览器提交」：复制代码并打开提交页手动粘贴。

### 5. AI 助手（来自 att-web）

在面板「AI 助手」标签页或命令面板使用。协议支持 OpenAI 兼容（DeepSeek 等，默认）、Anthropic、自定义网关；API Key 通过命令存入 VS Code **SecretStorage**（不写入设置或仓库）。

- **分级提示**（教练模式，`Ctrl+Alt+H`）：方向 → 步骤 → 伪代码，逐级揭示，不直接给完整代码。
- **AI 找错**：结合题面、当前代码与错误症状，定位 bug 并给出反例与最小修改。
- **问 AI**：就当前题与代码自由提问。
- **AI 题解**：题意 / 关键观察 / 算法 / 正确性 / 复杂度 / 易错点 / 参考代码；AI 助手各请求不再写死输出 token 上限（OpenAI 兼容 / Responses 协议不传 `max_tokens`），长题解不会写到一半被截断。
- **AI 翻译题面**：把英文题面翻译为简体中文并写回题目。命令「ATT: 爬取题目」/「ATT: 重新抓取当前题面」的自动翻译**优先使用已配置的 AI**（保留 Markdown 与 LaTeX 公式），失败或未配置 AI 时回退免费翻译（Bing → MyMemory → Google），全部失败保留原文。
- **AI 造测试数据**：让 AI 追加 5 组可核对的测试到测试侧边栏（仅生成测试，不做本地离线判题/写 testdata）。
- **口胡通道**：已拆分为独立面板（见下节），AI 标签页保留入口卡片。

### 6. 口胡通道（独立面板）

命令「ATT: 打开口胡通道」（`att.kouhu.open`，或面板 `⋯` 菜单 / AI 标签页「打开口胡通道」）：

- **左侧**：写下你的口述思路（数据结构、状态、转移、边界……），选择生成语言（`auto` 跟随当前题目，或指定 C++ / C / Python / Java；默认值由 `att.kouhu.language` 控制），`Ctrl+Enter` 生成。
- **结果**：按口述生成当前语言代码，并按 `resources/kouhu/SKILL.md` 的规则独立审查代码是否擅自补全了口述中缺失的内容，列出「审查结果 / 识别的口述步骤 / 审查发现的问题 / 需要补充的决策 / 缺失的步骤」，渲染为 Markdown（含公式）与代码块。
- **操作**：「在新文件打开」、 「写入当前源文件」（语言不同则新建文件；相同则确认后整文件替换并保存）、「复制代码」；可展开查看当时的描述。
- **历史记录**：右侧列出最近 20 条生成记录（保存在扩展全局存储），点击切换查看、单条删除或清空。
- **状态**：显示生成进度；失败时给出可读原因；未配置 AI 或未打开题目时给出「设置 API Key / 打开题目」按钮。

### 7. 设置面板

命令「ATT: 打开 ATT 设置面板」（`att.settings.open`，或题库视图标题栏的齿轮图标），集中管理全部 45 项设置，schema 驱动、重新整理为 11 个分区（顶栏显示版本号与 Companion 状态，提供 `settings.json` 快捷打开、恢复默认、「保存设置」`Ctrl+S` 与「未保存」提示）：

- **外观与文字颜色**：文字风格、自定义正文 / 次要文字 / 强调色、字号、代码字号、行高、内容最大宽度 —— 修改即实时预览。
- **面板与文件**：题面与代码左右布局（代码左 / 题面左 / 同标签组 + 一键循环切换）、打开题目自动显示面板、独立文件模式开关。
- **题库分类与侧边栏**：分类方式（来源 / 自定义分类 / 状态 / 难度 / 标签 / 不分组）、排序方式、隐藏已通过、快速切换按钮。
- **代码模板**：新题默认语言、C++ / C / Python / Java 模板文件路径、旧版通用模板兼容、创建 / 编辑模板文件与恢复内置模板；下方显示各语言模板当前状态（内置 / 自定义）。
- **编译、运行与测试**：C++ / C 标准、栈大小、额外编译参数、保存自动运行测试、打开测试侧边栏。
- **爬题与翻译**：爬题后自动打开模板源文件与题面、自动翻译、AI 优先翻译。
- **Companion 接收器**：自动开启、端口、收到题目后自动打开。
- **AI 助手**：协议、Base URL、模型、温度、API Key 与连接测试。
- **口胡通道**：默认生成语言、打开口胡通道按钮。
- **提交与账号**：提交轮询超时与间隔、HDU 用户名、自动登录、记住密码、浏览器登录等待超时与浏览器路径（留空自动查找 Edge / Chrome / Chromium）、cph-submit 语言 ID；下方列出每个 OJ 已保存的账号（当前账号、是否有 Cookie、是否有密码）与登录 / 账号管理入口。
- **状态栏与数据**：状态栏显示开关、打开做题目录（并显示 `.att` 数据目录）、刷新题库。

### 8. 编辑器集成

- **CodeLens**：在 cpp / c / python / java 文件顶部显示「运行测试(n) / 仅编译 / AI 提示 / 题面与测试」；独立文件模式显示「运行测试(n) / 仅编译 / 管理测试(n)」；有原题链接时追加「提交判题」（支持自动提交的平台，`Ctrl+Alt+Enter`）或「浏览器提交」，Codeforces 题目另外保留「CPH 提交」。
- **状态栏**：已通过/总数、Companion 状态、AI 状态。
- **题面渲染**：Markdown + LaTeX（markdown-it + KaTeX，全部本地离线打包，不加载任何 CDN）、`<details>` 折叠、样例代码块高亮，跟随 VS Code 主题。

---

## 快速开始

1. 安装扩展：从 [GitHub Releases](https://github.com/wait-yyy/att-vscode/releases) 下载 `att-vscode-1.2.1.vsix`，或在 VS Code 中「扩展 → … → 从 VSIX 安装…」选择该文件。
2. 安装浏览器扩展 [Competitive Companion](https://github.com/jmerle/competitive-companion)（以及可选的 cph-submit），在任意 Codeforces / 洛谷 / AtCoder 题页点击「+」。首次点「+」时 Companion 会让你确认端口，保持默认 `27121` 即可。
3. 扩展会在 `.att/work/` 下生成 `main.cpp` 并打开题面面板；写代码后按 `Ctrl+Alt+R` 运行测试，测试点在左侧「测试」侧边栏里编辑与运行。
4. 使用 AI：命令面板运行「ATT: 设置 AI API Key」，粘贴 Key；「ATT: 测试 AI 连接」确认可用。默认配置为 DeepSeek（`https://api.deepseek.com`，模型 `deepseek-flash`）。
5. 想集中调整所有选项：命令「ATT: 打开 ATT 设置面板」，或点题库视图标题栏的齿轮图标。

> 本地运行需要系统 `PATH` 中有对应工具链：`g++` / `gcc` / `python` / `javac` + `java`。缺少时对应语言会报运行错误。

---

## 命令与快捷键

| 命令（命令面板输入 `ATT:`） | 说明 | 快捷键 |
| --- | --- | --- |
| ATT: 打开题目面板 | 打开/聚焦题目面板（题面 / AI 助手） | |
| ATT: 打开题目… | 从题库快速选择并打开 | |
| ATT: 题库分类与排序… | 快速切换题库分类方式 / 排序方式 / 隐藏已通过 | |
| ATT: 设置分类… | 给当前题目设置自定义分类（也可在侧边栏右键题目） | |
| ATT: 切换题面与代码布局（右 / 左 / 同标签组） | 循环切换题面与代码左右排列 | |
| ATT: 创建 / 编辑代码模板… | 选择语言创建并启用自定义模板文件 | |
| ATT: 恢复内置代码模板 | 清除所有按语言模板设置，恢复内置模板 | |
| ATT: 随机一题（优先未通过） | 随机抽题 | |
| ATT: 运行样例 | 运行全部测试（或 CodeLens 指定文件） | `Ctrl+Alt+R` / `Cmd+Alt+R` |
| ATT: 仅编译检查 | 只编译并报告诊断 | |
| ATT: 打开测试侧边栏（编辑 / 运行测试） | 打开并聚焦侧边栏「测试」视图 | |
| ATT: 打开口胡通道（口述思路生成代码） | 打开独立的口胡通道面板 | |
| ATT: 打开 ATT 设置面板 | 集中设置界面、文字颜色、AI、编译、爬取、提交与账号 | |
| ATT: 提交到 OJ（Cookie 自动提交并查判题结果） | 用已保存的 Cookie 提交当前题并轮询判题结果；未登录或登录失效时弹出登录选择 / 重新登录并重试（也可在测试侧边栏点「提交代码」） | `Ctrl+Alt+Enter` / `Cmd+Alt+Enter` |
| ATT: CPH 提交（cph-submit 浏览器扩展） | 通过 cph-submit 提交当前题到 Codeforces | |
| ATT: 浏览器提交（复制代码并打开提交页） | 复制代码并打开对应 OJ 提交页（不支持自动提交或想手动提交时使用） | |
| ATT: 浏览器登录 OJ（自动获取 Cookie） | 打开独立浏览器窗口完成登录（扫码 / 验证码 / 密码均可），自动抓取完整 Cookie 并校验保存（全平台通解） | |
| ATT: 设置 / 管理 OJ 登录 Cookie | 按 OJ 管理账号：浏览器登录、账号密码登录、粘贴 Cookie、切换 / 删除已保存账号 | |
| ATT: 账号与登录管理（多 OJ 账号） | 先选 OJ 再进入账号管理 | |
| ATT: 登录 OJ 账号（浏览器登录 / 账号密码 / Cookie） | 直接进入某个 OJ 的登录流程 | |
| ATT: AI 提示 | 分级提示（方向 / 步骤 / 伪代码） | `Ctrl+Alt+H` / `Cmd+Alt+H` |
| ATT: AI 找错 / 问 AI / AI 题解 / AI 翻译 / AI 造测试数据 | 见上文「AI 助手」 | |
| ATT: 口胡生成代码…（打开口胡通道） | 打开口胡通道面板（旧入口保留） | |
| ATT: 设置 AI API Key / 测试 AI 连接 / 打开 AI 设置 | AI 配置 | |
| ATT: 爬取题目（CF / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge） | 输入链接或简写，自动识别单题 / 题单；题单爬取后自动登记并按题单文件夹归档，完成后自动打开模板与题面（或弹出题单结果列表） |
| ATT: 保存到题单… | 把当前 / 右键题目保存到其他题单（可多选、可新建题单；来源题单保留） |
| ATT: 打开题单文件夹 | 打开某题单在 `.att/work/<题单文件夹>/` 下的工作目录 | |
| ATT: 新建文件夹 / 新建顶层文件夹… / 新建文件夹（此来源下）… / 新建子文件夹 | 最外层建文件夹（标题栏按钮或任意节点右键「新建顶层文件夹…」）、在网站来源（如「牛客」）右键建来源专属文件夹、文件夹节点右键建子文件夹；同步创建 `.att/work` 目录且不改变当前分类方式 | |
| ATT: 移动到文件夹… | 右键题目选择目标文件夹（支持多选批量、现场新建、移出）；也可直接把题目拖到侧边栏文件夹上 | |
| ATT: 重命名比赛 / 题单… / 重命名文件夹 / 重命名题目… | 重命名各层级（含「牛客比赛 145137」这类比赛编号），同步改名 `.att/work` 磁盘目录、`<id>_<slug>` 工作目录与题单文件夹 | |
| ATT: 删除文件夹 / 打开文件夹（磁盘目录） | 在自定义文件夹节点上右键：删除只移除整理结构（保留代码文件、清理空目录）；打开直达磁盘目录 | |
| ATT: 重新抓取当前题面 | 用爬虫刷新当前题面并翻译（支持多 OJ） | |
| ATT: 导入题目 JSON… | 从 JSON 文件批量导入 | |
| ATT: Companion 接收器状态 / 启用 / 停用 | 查看或开关 27121 端口接收器 | |
| ATT: 刷新题库 / 打开做题目录 / 从「我的题目」中移除 | 题库管理 | |

快捷键仅在编辑器聚焦且当前文件属于某道题时生效（`editorTextFocus && att.activeProblem`）。

---

## 设置项

全部设置也可在「ATT: 打开 ATT 设置面板」中按 11 个模块可视化修改（带实时预览与校验）。共 46 项设置：

### 外观与文字颜色（`att.ui.*`）

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.ui.textStyle` | `auto` | 文字风格：`auto` 跟随主题 / `high-contrast` 高对比 / `soft` 柔和暖色 / `custom` 自定义 |
| `att.ui.textColor` | 空 | 自定义正文颜色（`custom` 时生效；`#hex` / `rgb()` / `hsl()`） |
| `att.ui.mutedColor` | 空 | 自定义次要文字颜色（时间、提示等） |
| `att.ui.accentColor` | 空 | 自定义强调色（链接、激活标签、按钮强调） |
| `att.ui.fontSize` | `13` | 界面正文基准字号（px） |
| `att.ui.codeFontSize` | `12.5` | 代码块与行内代码字号（px） |
| `att.ui.lineHeight` | `1.6` | 正文行高 |
| `att.ui.contentMaxWidth` | `940` | 题面 / 结果等内容最大宽度（px） |

### 面板与文件

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.panel.layout` | `right` | `right` 代码左 / 题面右（并排）、`left` 题面左 / 代码右（并排）、`same` 同一标签组 |
| `att.panel.autoOpen` | `true` | 打开题目时自动在侧边打开题面面板 |
| `att.standalone.enabled` | `true` | 独立文件模式：无题面的任意源文件也可运行测试与管理用例 |

### 题库分类与侧边栏

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.problems.groupBy` | `origin` | 分类方式：`origin` 按网站来源分类（默认；网站 › 比赛 / 题单 › 题目 三级，来源节点带原站图标，可在来源下或最外层建文件夹） / `source` 来源平台平铺 / `list` 按题单（来源题单 + 额外保存的题单，一道题可多归属） / `folder` 自定义文件夹（全部文件夹 / 未归档） / `category` 自定义分类 / `status` 状态 / `difficulty` 难度 / `tag` 标签 / `none` 不分组 |
| `att.problems.sortBy` | `recent` | 排序方式：`recent` 最近使用 / `id` 编号 / `title` 标题 / `difficulty` 难度 / `tests` 测试数 |
| `att.problems.hideSolved` | `false` | 隐藏已通过题目 |

### 代码模板

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.template.language` | `cpp` | 新题默认语言（`cpp` / `c` / `python` / `java`） |
| `att.template.cppPath` | 空 | C++ 模板文件路径（相对工作区或绝对路径；留空用内置模板） |
| `att.template.cPath` | 空 | C 模板文件路径 |
| `att.template.pythonPath` | 空 | Python 模板文件路径 |
| `att.template.javaPath` | 空 | Java 模板文件路径 |
| `att.template.path` | 空 | 旧版通用模板路径（兼容保留，优先级低于分语言模板） |

### 编译、运行与测试

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.compiler.cppStandard` | `gnu++23` | C++ 标准 |
| `att.compiler.cStandard` | `c11` | C 标准 |
| `att.compiler.stackSizeMb` | `256` | C/C++ 栈大小（Windows `-Wl,--stack`；0 不设置） |
| `att.compiler.extraArgs` | `[]` | 追加到 C/C++ 编译命令的参数 |
| `att.tests.autoRunOnSave` | `false` | 保存当前题目源文件时自动运行全部测试 |

### 爬题与翻译

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.crawl.openAfterCrawl` | `true` | 爬取（或 Companion 补全）后自动打开模板源文件与题面面板 |
| `att.crawl.createListFolder` | `true` | 爬取比赛 / 题单时在 `.att/work/<题单文件夹>/` 下为每道题自动生成源文件、题面与样例 |
| `att.crawl.translate` | `true` | 爬取后自动翻译题面为简体中文 |
| `att.crawl.useAI` | `true` | 自动翻译时优先使用已配置的 AI（关闭则直接用免费翻译） |

### Companion 接收器

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.companion.enabled` | `true` | 启动时自动开启 Companion 接收器 |
| `att.companion.port` | `27121` | 接收端口 |
| `att.companion.autoOpen` | `true` | 收到题目后自动打开 |

### AI 助手（`att.ai.*`）

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.ai.provider` | `openai` | `openai`（Chat Completions / Responses 兼容）、`anthropic`、`custom` |
| `att.ai.baseUrl` | `https://api.deepseek.com` | 接口 Base URL |
| `att.ai.model` | `deepseek-flash` | 模型名 |
| `att.ai.temperature` | `0.3` | 采样温度 |
| `att.ai.apiKey` | 空 | 回退用；推荐用「ATT: 设置 AI API Key」存入 SecretStorage |

### 口胡通道

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.kouhu.language` | `auto` | 默认生成语言（`auto` 跟随当前题目） |

### 提交与账号

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.submit.pollTimeoutSec` | `120` | 自动提交后等待评测结果的最长秒数 |
| `att.submit.pollIntervalSec` | `3` | 轮询评测结果的间隔（秒） |
| `att.submit.hduUsername` | 空 | HDU 用户名（HDU 状态页按用户名查询提交记录） |
| `att.submit.autoLogin` | `true` | 没有 Cookie 时用当前保存账号的账号密码自动登录后提交 |
| `att.account.rememberPassword` | `true` | 保存账号时记住密码（用于自动登录）；关闭后仅保存 Cookie |
| `att.login.timeoutSec` | `300` | 浏览器登录等待超时（秒，最小 30）：等待在独立浏览器窗口完成登录的最长时间 |
| `att.login.browserPath` | 空 | 浏览器登录使用的浏览器可执行文件路径；留空自动查找系统 Edge / Chrome / Chromium |
| `att.cphSubmit.languageId` | `54` | CPH 提交使用的 Codeforces 语言 ID |

### 状态栏与数据

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `att.statusBar.show` | `true` | 状态栏显示当前题目 / AI / Companion 入口 |

---

## 数据存放与隐私

- **有工作区**：`<工作区>/.att/`（`problems.json`、`progress.json`、`lists.json`、`work/...`，自定义模板默认在 `templates/`）。单题工作目录是 `work/<id>_<slug>/`；从题单爬取的题目放在 `work/<题单文件夹>/<id>_<slug>/`（如 `work/cf-contest-2278/`、`work/lg-training-12/`、`work/hdu-vol-1/`、`work/custom-DP-专项/`）。题面 `statement.md`、`tests.json`、`.cph` 缓存都在题目工作目录里，可直接用 git 管理。题目自定义分类保存在 `problems.json` 的 `category` 字段，来源题单字段为 `listKey / listName / listKind / listUrl / listFolder`，额外保存的题单在 `collections` 数组中。
- **没有打开工作区**：使用 VS Code 的扩展全局存储目录（`globalStorageUri/library`）。
- **独立文件模式**：在源文件同目录写入 `.cph/` 缓存与 `<文件名>.att-tests.json`（无题面的普通源文件也同样使用 `<文件名>.att-tests.json` 保存测试）；已有的 `<文件名>.json` / `<文件名>.md` 会被读取。
- AI API Key、各 OJ 登录 Cookie 与保存的 OJ 账号（用户名 / 密码 / Cookie）均存于 VS Code SecretStorage；不会写入设置文件、题面或仓库（设置面板只展示账号备注名与是否有 Cookie / 密码）。
- 浏览器登录使用扩展全局存储目录下独立的浏览器配置目录（`browser-login-profile`）启动本机 Edge / Chrome，只读取该独立窗口的 Cookie；不读取、不修改你日常使用的浏览器配置，登录完成后窗口自动关闭。
- 口胡历史记录（最多 20 条）保存在扩展全局存储 `att.kouhu.history`。
- 所有渲染资源（KaTeX、markdown-it 等）均为本地文件，题面不会向外部发起资源请求。爬虫与 AI 仅访问你填写的 OJ 站点和 AI 接口。

---

## 已知边界

- 不内置题库，也不提供 att-web 的本地离线判题 / 写 testdata 能力；这里只做 CPH 式样例自测与输出对比。
- 输出对比不忽略行内空白差异、不做浮点容差；交互题不支持本地交互判题（`interactive` 字段仅做标记与展示）。
- 爬虫支持 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge；VJudge 会自动回源原站抓取题面与样例（仅支持可映射到 CodeForces / AtCoder / HDU / QOJ 的题号），自动提交不可用，请用「浏览器提交」；QOJ 部分题目题面为 PDF 时只给出下载链接；牛客自动提交支持 C / C++ / Python 3 / Java（新版判题接口），且部分题目无权限抓取。
- 题单爬取边界：Codeforces 团队比赛（`/group/<gid>/contest/<cid>`）只支持单题、暂不支持整场爬取；洛谷训练 / 题单、VJudge 比赛需要登录后才能读取题目列表（未登录会提示先「浏览器登录」或粘贴 Cookie）；HDU 题单 Vol 每题单默认取前 30 题并提示总题数；牛客比赛走 `problem-list` 接口逐题抓取，部分无权限题目可能失败；题单内个别题目抓取失败不会阻断其他题目。
- 题面自动翻译优先调用 AI，未配置 AI 或 AI 失败时走免费翻译；免费引擎可能因 OJ / 翻译服务限流或改版失效，此时在面板「AI 助手」中翻译题面或配置 AI Key 即可。
- 自动提交依赖登录凭据，可能因 OJ 改版、风控（Codeforces / QOJ 的 Cloudflare）、比赛权限或登录过期失效；此时优先用「浏览器登录」重新获取完整 Cookie 并重试，或用「浏览器提交」/「CPH 提交」。QOJ / Cloudflare 拦截时扩展会自动改用系统 `curl` 作为回退通道（需本机 `PATH` 中有 `curl`）。
- 账号密码登录支持 Codeforces、AtCoder、QOJ、HDU、VJudge 的表单登录；Codeforces / QOJ 可能被 Cloudflare 风控拦截（会提示改用浏览器登录 / 粘贴 Cookie）；洛谷、牛客等不支持表单登录的站点统一走「浏览器登录（自动获取 Cookie）」，也可手动粘贴 Cookie。浏览器登录需要本机安装 Edge / Chrome / Chromium 之一（或在 `att.login.browserPath` 指定路径），并且同一时间只使用一个登录窗口；启动前会自动清理占用同一登录配置的残留浏览器进程与旧调试端口，避免登录窗口秒退。
- 自动提交缺少 Cookie 时会统一弹出登录方式选择（浏览器登录 / 账号密码 / 粘贴 Cookie / 查看需要哪些 Cookie / 浏览器提交）；提交或轮询中遇到登录失效会提示「重新登录并重试」，其它失败可「重试 / 重新登录 / 浏览器提交」。测试侧边栏工具栏也有「提交代码」按钮。`att.submit.autoLogin` 开启且当前账号有密码时会自动登录再提交。HDU 还需要在 `att.submit.hduUsername` 填入用户名以定位你的提交记录（浏览器登录 / 校验成功时会自动填入）。
- 各平台必需 Cookie 与手动获取方法见上文「各平台需要的 Cookie」表；若缺少必需 Cookie（如洛谷缺 `_uid` / `__client_id`）或站点校验判为未登录（如牛客访客态），粘贴时会直接判无效并提示原因，不会保存后才在提交时才发现。
- 登录 / 校验的所有等待都有硬上限：浏览器登录按 `att.login.timeoutSec`（默认 300 秒，范围 30–1800）超时自动关闭窗口并返回，账号校验 12–15 秒超时返回「无法判定」，启动浏览器 20 秒、CDP 调用 8 秒超时；取消或关闭窗口立即返回。不会出现流程一直卡住的情况。
- 提示：样例解析已尽可能覆盖各 OJ 的多组样例与换行格式，但若某 OJ 改版导致样例缺失，可在测试侧边栏手动补充，或使用「重新抓取当前题面」。
- 需要本机安装对应编译器/解释器；Java 需要 `javac` 与 `java` 均在 `PATH`。
- 扩展激活时会启动本地 HTTP 接收器（默认仅绑定 `127.0.0.1:27121`），如与其他使用 27121 端口的工具（如 CPH 本体）冲突，请只保留其一或修改 `att.companion.port`。

---

## 开发

```bash
npm install          # 安装 esbuild 与 @vscode/vsce
npm run build        # 用 esbuild 打包 src/extension.js → dist/extension.js
npm test             # node --test（153 个用例：核心判题、多 OJ 爬虫与样例、题单识别与列表解析、牛客题面爬后重排、网址三级分类与题单多归属、登录接口与浏览器登录、Cookie 说明与超时保护、牛客判题解析、UI 主题、设置 schema、题库分类与独立文件、MD/KaTeX 与 AI 翻译）
npm run verify       # build + test
npm run package      # build + 打 .vsix（att-vscode-<version>.vsix）
npm run release:bump -- minor   # 升版本号（同步 package.json / lock / CHANGELOG）
```

- 调试：用 VS Code 打开本项目，按 `F5`（见 `.vscode/launch.json`）启动 Extension Development Host，然后在新窗口中执行「Developer: Reload Window」之前可先打开一个测试工作区。
- 目录：`src/extension.js`（激活入口）、`src/context.js`（核心编排）、`src/panel.js` + `media/`（题目面板）、`src/tests-view.js` + `media/tests-view.js`（测试侧边栏）、`src/kouhu-panel.js` + `media/kouhu.js`（口胡通道）、`src/settings-panel.js` + `media/settings.js` + `src/settings-schema.js`（设置面板）、`src/ui-theme.js`（文字颜色与排版变量）、`src/core/*`（纯逻辑、可单测）、`src/engine/*`（判题 / 爬虫 / AI / 口胡 / OJ 登录 `oj-login.js` / 浏览器登录 `browser-login.js`）、`resources/kouhu/SKILL.md`（口胡规则）。
- 界面冒烟（开发期，不进 VSIX）：`node .temp/gen-ui-demo.js && node .temp/ui-smoke.js`（用本机 Edge 无头模式跑 45 项交互断言）。
- 详细文档：架构见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)，CPH 功能对照见 [`docs/CPH-PARITY.md`](docs/CPH-PARITY.md)，版本与发布流程见 [`RELEASING.md`](RELEASING.md) 与 [`docs/VERSIONING.md`](docs/VERSIONING.md)。

---

## 许可证与致谢

- 本项目以 **GPL-3.0-only** 发布（见 [`LICENSE`](LICENSE)），以兼容来自 GPL-3.0 的 [cph-add-tool](https://gitcode.com/2403_86825600/cph-add-tool) 的设计与实现思路。
- 判题引擎、爬虫、AI、口胡等模块迁自 [att-web](https://github.com/wait-yyy/att-web)（MIT），其许可证见 [`docs/LICENSE-att-web.txt`](docs/LICENSE-att-web.txt)。
- 题面渲染使用 [markdown-it](https://github.com/markdown-it/markdown-it)（MIT）与 [KaTeX](https://katex.org/)（MIT），许可证随 `media/vendor/` 一并分发。
- 兼容并参考了 [Competitive Programming Helper](https://github.com/agrawal-d/cph) 的协议与 `.cph` 缓存格式，以及 [Competitive Companion](https://github.com/jmerle/competitive-companion)、[cph-submit](https://github.com/agrawal-d/cph-submit) 的浏览器端交互方式。
