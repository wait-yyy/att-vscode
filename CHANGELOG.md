# Changelog

## [2.2.3] — 2027-01-02

### 修复

- 牛客题面中的多条条件会按列表显示，保留行内代码、换行和嵌套列表。已保存的断行列表会在打开题面时自动修正。如果旧题面已经丢失变量格式，可执行「ATT: 重新抓取当前题面」恢复。
- 没有分区标题的题面不再重复显示正文。

## [2.2.2] — 2027-01-02

### 修复

- 牛客题面中的公式、插图、段落和表格能按顺序显示，样例说明和末尾备注也会保留。已保存的题目可在「我的题目」中打开，执行「ATT: 重新抓取当前题面」更新。
- 牛客返回登录、报名、权限提示或空题面时，重新抓取和 Companion 自动补全会保留已有题面。

## [2.2.1] — 2027-01-02

### 修复

- 在源码里输入 `att_` 或 `att_dsu` 即可连续调用算法片段，无需先打开模板库。其他扩展已弹出补全列表时，ATT 也会在输完整个前缀后刷新候选。

### 变更

- 算法片段补全默认开启。已手动关闭 `att.snippets.completion` 的用户仍保持关闭，自定义前缀继续生效。

## [2.2.0] — 2027-01-02

### 新增

- 在命令面板、编辑器右键菜单、ATT 设置或训练中心打开「模板与算法库」。提供 C++、C、Python、Java 共 12 份竞赛模板，以及 30 个 C++17 和 10 个 Python 算法片段。
- 用「ATT: 插入算法片段」按中文名称、英文别名、标签或前缀查找代码。选中自己的实现即可保存为片段。开启 `att.snippets.completion` 后可输入 `att_dsu` 等前缀补全。
- 为各语言设置默认模板，可选用题号、标题、日期及光标等变量。旧版模板文件继续生效，切换模板只影响新建源码。
- 支持个人条目的分类、收藏、最近使用和多选管理。可导入源码、VS Code 片段或 ATT JSON，确认冲突处理方式后再写入。个人代码保存在本机，可导出备份。

### 变更

- 设置面板显示各语言实际使用的模板与来源。多窗口同时编辑时会检查代码库版本，防止覆盖其他窗口的更新。

## [2.1.0] — 2027-01-01

### 新增

- **自动对拍与反例调试**。在「ATT: 自动对拍」中配置待测程序、参考解和数据生成器，查看耗时与首处输出差异。失败输入可以保存、缩减、重放、送入调试器或添加为测试点。
- **训练中心与模拟比赛**。通过热力图和统计表查看训练记录，用题库高级筛选保存条件、随机抽题或组赛。赛后可根据实际记录导出 Markdown 复盘，再从本地题库挑选专项训练题单。
- **AI 辅助**。按题多轮追问、分析复杂度、审查代码和讨论解题思路。生成的测试点与反例可在本地验证。口胡面板支持多轮澄清、差异预览、样例验证和对拍，确认后才写入源码。
- **首次使用与迁移**。新增使用向导、环境诊断和 CPH 当前题目导入。用「ATT: 校准训练统计」预览、备份和恢复记录。

### 修复

- 修复跨库迁移时训练次数重复累计、题库与草稿在多窗口操作下互相覆盖、切题后旧任务回写的问题。
- 改进批量判题的超时控制、进程清理和输出比较。减少题库检索、批量归档和树视图刷新时的重复读写。

## [2.0.0] — 2027-01-01

- **升级前请保留旧工作区。** 数据目录统一为当前系统用户的 `~/.att`，也可用 `att.storage.path` 设置本机绝对路径。重载所有窗口后，用「ATT: 迁移旧题库到全局目录…」复制旧项目或旧库。按原题 URL 合并，保留原始快照、迁移报告和编号映射。详见 [迁移与回退](docs/GLOBAL-LIBRARY.md)。
- **CPH 共存。** 检测到 CPH 时让出默认端口并停止写兼容缓存，支持读取集中目录和 Windows 不同盘符大小写的缓存。独立测试保存到全局 `standalone/`，可备份后恢复跟随 CPH。新增缓存与 CodeLens 开关。自定义端口仍需在浏览器追加，cph-submit 仅在 ATT 监听 27121 时可用，待提交需确认且 60 秒失效。[共存方案](docs/CPH-PARITY.md)
- **题库与多窗口。** 索引读取校验、写入协调、冲突副本和按字段更新。修复同号手动题覆盖、移除后复用旧代码、切题延迟保存、同题多题单节点冲突及后台刷新覆盖用户改动。测试保存失败后保留本次侧栏草稿，继续编辑或切题也会暂停该文件的自动保存和评测，直到重试成功或确认读取磁盘版本。批量整理减少重复读取与写盘。
- **运行与提交。** 按字节限制输出，标准输出超限显示 OLE。修复中文分段响应、写请求自动重放和取得提交编号后查询失败导致的重复提交风险。公开读取与带身份信息的请求分开处理。
- **抓取与 AI。** 接通 Gym 和团队赛整场抓取，修正 AtCoder 日文样例与部分比赛入口参数。批量抓取和翻译部分失败时保留成功项并提示。适配 Anthropic Messages 的系统提示和输出上限。
- **侧栏初始化。** 修复测试侧栏首次打开时偶发的内容安全策略缺失警告。宿主联测会检查每个隔离窗口的日志。代码顶部操作只注册到支持的文件编辑器。
- **测试与题库。** 侧栏重建时可恢复未确认草稿，核对前暂停自动保存和评测。保护两次导入之间恢复的源码目录，遇到损坏的旧快照时保留原件。窗口间只更新进度时不再重读整份题库。
- **异步操作。** 切题后旧诊断、翻译和提交重试失效。关闭面板后阻止旧结果进入新页面，停用扩展时取消任务和计时器。已取得提交编号时保留查询入口。
- **题库树。** 合并首次加载和连续操作中的多余刷新，恢复网站来源与来源平台分组的图标。宿主联测新增节点丢失检查。
- **维护。** 分离窗口任务、控制器、七站适配器、JSON 仓储和页面生命周期。保留现有命令、设置、快捷键与数据格式。[重构报告](docs/REFACTORING-REPORT.md) · [开发指南](docs/DEVELOPMENT.md)
- **验证与文档。** 自动发现测试文件，加入隔离 VS Code / CPH 宿主验证，统一 VSIX 产物名称为 `algorithm-training-tool-<版本>.vsix`。打包时自动核对内容，开发者可用 `npm run test:vsix` 直接联测成品。[故障排查](docs/TROUBLESHOOTING.md) · [问题与验证清单](docs/VERIFICATION.md)

## [1.6.0] — 2027-01-01

- 题面页支持调整字号：按住 `Ctrl` 滚动鼠标滚轮缩放（70%–220%，阻止浏览器整页缩放），`Ctrl` + `+` / `-` 调整、`Ctrl+0` 恢复 100%，标签栏右侧提供 `− 100% +` 控件；缩放只影响题面正文 / 标题 / 样例字号，不改变面板布局，字号保存在扩展全局状态中（`att.statementZoom`），重新打开面板后沿用。
- AI 题解 / 分级提示 / 找错 / 问 AI / 造测试数据不再写死输出 token 上限：OpenAI 兼容与 Responses 协议请求不传 `max_tokens` / `max_output_tokens`，由模型默认最大长度决定，避免长题解写到一半被截断（Anthropic 保留宽松上限并按模型报错自动回退到允许值）；不限制长度的请求等待超时放宽到 300 秒，翻译等固定长度任务保持原有限制。
- 修正 README 中题目面板标签页与结果展示位置的过期描述。

## [1.5.0] — 2026-12-31

- 题目面板的「结果」标签页整体搬到侧边栏「测试」视图：运行结果卡片（verdict、通过数 / 总耗时 / 语言 / 时间与内存限制）与编译错误在侧边栏展示；每个测试点的 PASS / WA / TLE / RE 与耗时直接标记在对应测试卡片上，失败时在卡片内的「输入 / 期望输出」下方补充实际输出、stderr 与差异提示，不再重复渲染一份输入 / 期望输出；题目面板仅保留「题面 / AI 助手」两个标签，运行测试 / 提交判题后自动展开侧边栏结果区域。
- 侧边栏新增 OJ 提交结果展示：提交中、等待评测（实时评测文案）、提交失败、最终判题结果都会显示在侧边栏并保留到切换题目为止；提交结果为 **WA（Wrong Answer）** 时显示特殊的红色大号「WA」卡片，带抖动、高亮闪烁与提示文案，并附查看提交链接；头部摘要同步显示 WA 徽标。
- 修复侧边栏测试输入框在自动保存刷新时可能丢失焦点 / 光标位置的问题（重新渲染时恢复焦点与选区）。

## [1.4.0] — 2026-12-31

- 默认分类改为「按网站来源分类」（`att.problems.groupBy = origin`：网站 › 比赛 / 题单 › 题目），网站来源节点配上各 OJ 原站图标（`resources/icons/sites/`：Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge，其中 QOJ 为手绘 SVG 占位标识，找不到图标时回退到原 codicon）；`origin` 模式下没有网址的自定义 / Companion 题目统一归入「其他」。
- 自定义文件夹与网站来源树并存：右键网站来源节点（如「牛客」）→「新建文件夹（此来源下）…」（`att.newSiteFolder`，`folders.json` 新增 `scope` 字段，磁盘目录 `.att/work/<来源名>/<文件夹...>/<id>_<slug>/`）；任意节点右键「新建顶层文件夹…」（`att.newRootFolder`）或标题栏「新建文件夹」按钮在最外层新建（不再强制切换分组，也不会因选中了来源而建到来源下）；文件夹节点右键「新建子文件夹」。放进文件夹的题目只显示在文件夹中（不重复出现在网站 / 比赛下），拖到网站来源节点或「未归档」可移出；大分组计数包含来源文件夹里的题目。
- 支持重命名比赛 / 题单编号：右键或行内铅笔对「牛客比赛 145137」这类比赛节点「重命名比赛 / 题单…」（`att.renameList`），新名字写入 `lists.json` 注册表并覆盖网站来源树 / 题单视图 / 悬停提示中的显示名（由网址推导、尚未登记的比赛会先按当前名登记再改名），同时把 `.att/work/<题单文件夹>` 与其中题目的工作目录同步改名；`renameProblem` 增加行内铅笔入口。
- 移动 / 重命名工作目录后自动向上清理 `.att/work` 内变空的旧父目录（只删空目录，不动任何文件）。
- 题库新增「按自定义文件夹分组」（`att.problems.groupBy = folder`）：多级文件夹树（空文件夹可见），没有归属的题目归入「未归档」；`Store` 新增 `.att/folders.json` 注册表（`folders / saveFolders / getFolder / validateFolderName / createFolder / renameFolder / setFolderParent / removeFolder / folderChain / folderSegments / folderDiskDir / folderLabel / folderIdOf / setProblemFolder`），`cleanProblem` 透传 `folderId`，`problem-origin.safeDirName` 统一安全目录名清洗。
- 新建文件夹与放入题目：题库标题栏新增「新建文件夹」（`att.newFolder`），文件夹节点右键「新建子文件夹」（`att.newSubfolder`）；题目支持拖拽到文件夹 / 未归档（`TreeDragAndDropController`，侧边栏 `canSelectMany` 支持多选拖拽），也支持右键「移动到文件夹…」（`att.moveProblemToFolder`，批量、可现场新建文件夹或移出）；文件夹也可拖到另一个文件夹上调整层级（防环、防重名）。
- 各层级重命名并同步磁盘：自定义文件夹任意层级（`att.renameFolder`）、题目（`att.renameProblem`）、题单（`att.renameList`）重命名时，同步改名 `.att/work` 下的目录、`<id>_<slug>` 工作目录 / 题单文件夹与题目面板，并重建受影响的 `.cph` 缓存；路径移动优先走 `WorkspaceEdit.renameFile` 同步已打开的编辑器标签。
- 删除文件夹（`att.deleteFolder`）只移除整理结构（子文件夹一并移除、题目回到未归档；空磁盘目录清理、代码文件保留）；文件夹右键「打开文件夹」（`att.openFolderDisk`）直达 `.att/work` 下的磁盘目录。
- 工作目录支持任意层级：`Store.workDirFor` 优先按自定义文件夹路径 `.att/work/<各层级>/<id>_<slug>/` 计算，`findWorkDir` 改为广度优先递归查找；`node --test` 新增用例覆盖来源文件夹 / 比赛改名（全量 162/162 通过），同步更新设置 schema、`package.json` 命令 / 菜单、README。

## [1.3.10] — 2026-12-30

- 核实并清理牛客 `csrf_token` 的历史遗留要求：实测当前登录态 Cookie（17 个字段，含 `csrfToken` 但**无 `csrf_token`**）经 `gw-c.nowcoder.com/api/sparta/user/info/global/pc` 校验返回 `code:0 / userId:133756719`，可正常登录与提交。`csrf_token` 仅旧 `victorinox` + `gw-c` 换判题 token 流程需要，现行 `submit_cd` 表单提交不依赖它。
- 移除牛客 `COOKIE_GUIDE` 的 `required: ['csrf_token']` 与登录成功后的「补触发 ac.nowcoder.com 下发 csrf_token」额外导航（省去 6 秒等待）；`isAuthFailure` 不再把 `csrf_token` 当登录失效关键字。
- 同步更新登录提示、账号管理说明、README 及相关单元测试；旧 victorinox 常量与解析函数保留为兼容导出并标注为历史遗留。全量 155/155 通过。

## [1.3.9] — 2026-12-30

## [1.3.9] — 2026-12-30

- 新增主动登录命令 `ATT: 打开牛客登录页（保持登录态以便提交）`（命令 ID `att.login.nowcoder`）：随时一键打开牛客登录窗口，登录成功后 Cookie 持久保存在 VS Code 安全存储，之后爬题与提交自动复用，不必每次提交都重新登录。
- 新增设置 `att.login.useDefaultProfile`（设置面板「复用日常浏览器登录态」）：开启后浏览器登录使用日常 Edge / Chrome 的用户配置，直接沿用你已登录的牛客账号，不必在独立窗口重复登录。若日常浏览器正在运行，会提示先关闭，**绝不强杀现有浏览器进程**；专用登录窗口仍保持原有自动清理残留进程的逻辑。
- 补充日常浏览器配置目录推断与 `preserveExisting` 保护逻辑的单元测试，全量 155/155 通过。

## [1.3.8] — 2026-12-30

## [1.3.8] — 2026-12-30

- 修复牛客「Cookie 找到了、提交却始终没反应」的真正根因：浏览器登录流程此前对牛客启用了「离开登录页即推断登录成功」的兜底判断（`urlCheck`）。牛客登录页会自动跳回首页 `ac.nowcoder.com/`（URL 不含 `/login`），此时其实仍是**访客态**，却被误判为登录成功并保存了访客 Cookie（只有 `NOWCODERUID`、`NOWCODERCLINETID`、`csrfToken` 等，没有登录态与 `csrf_token`）。实测访客 Cookie 请求 `gw-c.nowcoder.com/api/sparta/user/info/global/pc` 返回 `code:999 / need login`，`submit_cd` 返回 `code:999 / 请登录`。
- 对牛客禁用 URL 推断登录成功，必须经服务端登录态校验；`verifyLogin` 牛客分支优先查 `gw-c` 用户信息接口（code 0 + userId 为已登录，code 999 明确判未登录），失败再回退首页 `window.isLogin`；保存账号前再做一次最终强校验，拒绝保存访客 Cookie。
- 提交链路增加分步诊断日志（输出到「ATT 算法训练」面板），便于定位后续问题。
- 新增访客态 / gw-c 已登录态的单元测试，全量 153/153 通过。

## [1.3.7] — 2026-12-30

## [1.3.7] — 2026-12-30

- 修复牛客「找到 Cookie 但提交无任何报错、单纯交不上去」的根因：之前提交走的是已不适用的旧判题服务 `victorinox.nowcoder.com/api/service/judge/submit`（JSON + 判题 token），该接口已不再适用于当前牛客 ACM 提交，请求返回看似正常却未落库。现在改用牛客当前真实的 ACM 提交链路：
  - 提交：`POST https://ac.nowcoder.com/nccommon/submit_cd`，表单字段 `questionId`（真实 qid）、`tagId=4`、`subTagId`（单题 0 / 比赛题 1）、`doneQuestionId`、`content`、`language`、`languageName`；
  - 轮询：`GET https://ac.nowcoder.com/nccommon/status?submissionId={id}&tagId=4&subTagId={0|1}`（字段在顶层，非 data 包裹）；
  - 登录态校验改用 `gw-c.nowcoder.com/api/sparta/user/info/global/pc`（code 0 且含 userId 即已登录），失败时回退首页 `window.isLogin` 判断。
- 提交请求与轮询请求均携带完整登录 Cookie，确保判题服务能识别提交者身份并落库。

## [1.3.6] — 2026-12-30

- 修复牛客「找到 Cookie 但点提交没真正提交上去」：判题接口 `victorinox.nowcoder.com/api/service/judge/submit` 与 `submit-status` 的请求此前只带了 `token` 字段、未携带登录 Cookie（`NOWCODERUID` 等），牛客判题服务无法识别提交者身份，导致提交静默失败。现在提交与轮询请求都带上完整 Cookie，提交能真正落库并轮询到判题结果。

## [1.3.5] — 2026-12-30

## [1.3.5] — 2026-12-30

- 修复牛客登录判定错误：之前把「缺 csrf_token」当成「未登录」，但 csrf_token 是登录 ACM 竞赛域（ac.nowcoder.com）之后才下发的 HttpOnly Cookie；用户常在 www 主站登录，导致登录成功却永远等不到 csrf_token、一直卡在等待。现在登录判定改为以登录态为准（`window.isLogin=true` / `ownerId`），csrf_token 缺失仅作提交时的警告。
- 牛客登录入口改为 `https://ac.nowcoder.com/login?callBack=/`，登录后回调到 ACM 域，确保竞赛系统登录态正确建立。
- 浏览器登录成功后，若仍缺 csrf_token，自动导航到 ac.nowcoder.com 补齐提交凭证。

## [1.3.4] — 2026-12-30

- 修复登录进程清理失效导致登录窗口反复秒退：`commandUsesProfile` 的盘符大小写归一化在 Windows 上失效（`C:` 与 `c:` 被当作不同路径），导致 `findProfileBrowserProcesses` 找不到占用的残留进程、`terminateProfileBrowsers` 杀不干净。现在统一盘符小写 + 分隔符归一化后再比较，能可靠定位并清理占用同一登录配置的浏览器进程树。
- 实测：之前残留主进程 PID 15792 及其 10 个子进程无法被识别，现已能全部定位并结束；连续两次浏览器登录（启动→关闭→再启动）无残留、无秒退。
- 新增盘符/斜杠/尾斜杠风格不一致的匹配测试，登录测试 19 例，全量 153/153 通过。

## [1.3.3] — 2026-12-30

- 修复浏览器登录窗口「点开就退」：Windows 上 Chromium 启动器进程会把任务转交给主进程后自行退出，旧逻辑误把「启动器退出」当成「窗口关闭」，导致登录窗口刚打开 3–5 秒就被判定关闭并连带结束整个浏览器进程树。现在改用 CDP 连接能否读到页面来判定窗口是否真正存活（`session.isAlive()`），启动器进程退出不再影响判定；并加入短暂宽限（连续多次读不到页面才判定关闭），避免页面加载慢时误判。
- 新增 2 个单元测试覆盖「启动器退出但窗口存活不误判」「CDP 持续不可用才判定关闭」，登录测试共 18 例，全量 152/152 通过。

## [1.3.2] — 2026-12-30

### 修复：浏览器登录窗口秒退、无法登录
- 定位到「浏览器启动后立即退出」的真实原因：上次登录窗口的残留 Edge/Chrome 进程占用 `browser-login-profile` 配置目录，新进程把 URL 转交旧实例后立即退出，导致反复点击均失败。
- `browser-login.js` 新增按命令行精确识别并结束占用同一 `--user-data-dir` 的进程树（同步等待结束）、启动前删除旧 `DevToolsActivePort` 与 `Singleton*` 锁文件、启动器退出后短暂宽限读端口、CDP 连接失败时清理残留；`session.close()` 改为同步结束进程树，不再留下旧实例。
- `context.js` 在启动失败码为 `BROWSER_LAUNCH_FAILED` 时自动清理并重试一次；账号管理与账号列表中直接显示当前账号的 Cookie 覆盖状态（「关键项齐全」或「缺少 csrf_token / _uid / __client_id」），便于判断到底有没有登上。
- 新增 3 个单测覆盖配置目录占用识别、进程清理与旧端口文件删除；README 新增「登录排障」按步骤自查。



## [1.3.1] — 2026-12-30

### 改进：牛客题面爬后重排

- 新增 `src/engine/utils/nowcoder-format.js`，在爬取牛客题目时统一重排题面（单题与整场比赛均生效）：
  - **标题清理**：去掉 `_牛客网`、`- 牛客网` 以及拼接在题目名后的比赛名后缀（如 `_第 45 届 ICPC 亚洲区域赛（济南）（重现赛）@RRRR`）。
  - **清理无用横幅**：移除「打开以下链接可以查看正确的代码」+ URL 代码块，以及「参考代码可见原课程题目列表：…」。
  - **分区归位**：把混在题目描述末尾的「数据范围：…」自动移到「数据范围与提示」卡片，题目描述只保留题意；「数据范围与提示」新增「数据」徽章。
  - **公式与排版修正**：修正公式内中文标点（`$0 \leq a,b,p \leq 10^9 ，p>0$` → `$0 \leq a,b,p \leq 10^9 , p>0$`），把漏包 `$` 的裸 TeX（`\texttt{...}` / `\textbf{...}` / `\mathrm{...}`）转成行内代码、粗体或公式，单独成行的复杂公式升级为 `$$...$$` 块级公式，补齐 `1.第一段` 这类有序列表空格；围栏代码块与行内代码原样保留。
- 已保存的旧牛客题目在生成题面 Markdown 时也会自动应用同一套幂等重排，无需重新爬取即可看到整洁版式。

### 测试

- 新增 8 个用例（共 147 个）：`test/nowcoder-format.test.js`（标题、横幅、裸 TeX 与中文标点、块级公式、列表与代码块、分区迁移、整题解析集成、旧题重排幂等）；UI 冒烟 45 / 45 通过。

## [1.3.0] — 2026-12-30

### 新增

- **爬取自动识别单题 / 题单**：`parseCrawlInput` 重写，支持按链接精确区分单题与整场题单，并新增简写 `ncc:<比赛ID>`（牛客比赛）、`vjc:<比赛ID>`（VJudge 比赛）、`hdu:vol:<N>` / `hduvol:<N>`（HDU 题单 Vol）；洛谷题单自动区分训练 `/training/<id>` 与题单 `/problemSet/<id>`，Codeforces 区分比赛与 gym。新增 `oj.isListPlan(plan)`、`oj.planOj(plan)`、`oj.LIST_TARGETS`。
- **牛客比赛整场爬取**：新增 `crawlNowcoderContest(contestId)`，从 `/acm/contest/problem-list` 分页读取比赛名与全部题目（含题号），逐题抓取题面与样例；实测 5657 场 11 题全部带样例。
- **HDU 题单 Vol 爬取**：新增 `crawlHduVolume(vol, { limit })`，解析题单页 `p(color,pid,solved,"title",...)` 列表（每 Vol 默认前 30 题，返回总数与是否截断）。
- **VJudge 比赛爬取**：新增 `crawlVjudgeContest(contestId)`，解析比赛题目列表并回源原站抓取题面；未登录或无权限时抛出明确登录提示（`error.auth`）。
- **洛谷题单爬取加固**：`crawlLuoguProblemSet(psId, { kind, cookie })` 支持训练 / 题单两种接口，兼容 `currentData.training`、`currentData.problemSet` 与旧 `list` 结构（`parseLuoguProblemSetPayload`）；需要登录时明确提示先「浏览器登录」或粘贴 Cookie。
- **题单归档与自动生成题目文件夹**：爬取题单后登记到 `.att/lists.json`，每题写入 `listKey / listName / listKind / listUrl / listFolder`，工作目录自动分层为 `.att/work/<题单文件夹>/<id>_<slug>/`（如 `cf-contest-2278`、`lg-training-12`、`hdu-vol-1`、`custom-DP-专项`），并为每道题生成模板源文件、`statement.md`、`tests.json` 与 `.cph` 缓存。爬取完成弹窗可直接「打开题单文件夹」或选择题目打开。新增设置 `att.crawl.createListFolder`（默认开启）。
- **按网址前缀三级分类（网站 › 比赛 / 题单 › 题目）**：新增 `src/core/problem-origin.js`（`classifyUrl / originOf / listInfoForPlan / listMemberships / listFolderForKey`）；侧边栏「分类方式」新增 `origin`，由题目网址直接推导 网站 › 比赛 / 题单 › 题目，可在比赛子分组上右键「打开题单文件夹」。
- **按题单分组与「保存到题单」**：新增 `lists.json` 题单注册表与 `collections` 字段，题目可额外保存到任意多个题单（来源题单保留）；侧边栏分类新增 `list`，一道题可同时出现在多个题单下，无归属题目归入「未归类」。新增命令「ATT: 保存到题单…」（右键题目，支持勾选 / 取消、现场新建题单、移出全部自定义题单）与「ATT: 打开题单文件夹」。
- **题面工具提示增强**：题库悬停提示显示网址分类（`网站 › 比赛`）与所属全部题单；分组为网址 / 题单时题目描述不再重复显示来源题单前缀。

### 改进

- `Store` 新增题单方法：`lists / saveLists / getList / findListByName / ensureList / createList / addProblemToCollection / removeProblemFromCollection`，以及 `workListFolder / workDirFor / findWorkDir` 支持题单分层目录；`cleanProblem` 白名单透传新字段并清理空值。
- `context.resolveTarget` 改为从当前源文件向上查找含 `problem.json` 的目录，兼容 `.att/work/<题单>/<题目>/` 两层工作目录；`openProblem` / 重新抓取 / 更新 workdir 均通过 `findWorkDir` 定位。
- 设置面板「爬题与翻译」分区新增「爬取题单时自动生成题目文件夹」，设置项共 46 项；`att.problems.groupBy` 新增 `list`、`origin` 选项，并同步 `package.json` 配置枚举、`src/config.js` 白名单与设置 schema。
- 新增右键菜单：题目 inline 与右键菜单「保存到题单…」、题单分组右键「打开题单文件夹」。

### 测试

- 新增 13 个用例（共 139 个）：`test/problem-origin.test.js`（文件夹命名、各平台链接分类、题单信息、网址来源推导、多题单归属）、`test/list-crawl.test.js`（牛客比赛列表、HDU 题单列表、VJudge 比赛列表、洛谷题单结构解析）；`test/problem-list.test.js` 增加网址三级分类、按题单多归属、Store 题单与分层目录 3 个用例；`test/oj.test.js` 增加整场题单输入与 `isListPlan / planOj` 用例。
- UI 演示与冒烟（46 项断言）全部通过；真实接口验证：牛客比赛 5657 全部 11 题带样例，HDU Vol.1 共 100 题（默认取前 30），洛谷题单未登录返回清晰登录提示，VJudge 比赛未登录返回登录提示。

## [1.2.1] — 2026-12-30

### 新增

- **各平台「需要哪些 Cookie、怎么获取」精确说明（`COOKIE_GUIDE`）**：按提交 / 校验逻辑实际依赖，列出 7 个平台的 Cookie 域名、必需 Cookie 名称、可选 Cookie 名称、逐步手动获取方法与注意事项：
  - Codeforces：`JSESSIONID`、`X-User-Sha1`（可选 `39ce7`、`csrf_token`）
  - 洛谷：`_uid`、`__client_id`（可选 `C3VK`）
  - AtCoder：`REVEL_SESSION`（可选 `REVEL_FLASH`）
  - 牛客：`csrf_token`（可选 `NOWCODERUID`、`NOWCODERCLINETID`、`acw_tc`、`acw_sc__v2`）
  - QOJ：`__Host-UOJSESSID`；HDU：`PHPSESSID`；VJudge：`JSESSIONID`
- **账号管理新增「需要哪些 Cookie / 如何获取」**：弹窗展示完整说明（必需 / 可选名称 + F12 获取步骤 + 说明），同时写入 ATT 输出日志；可直接从弹窗进入「浏览器登录」或「粘贴 Cookie」。
- **界面提示处处带 Cookie 要求**：登录方式选择（`ensureLoggedIn`）、浏览器登录平台选择、粘贴 Cookie 输入框标题 / 占位符 / 提示、校验失败弹窗（新增「查看需要哪些 Cookie」按钮）都会写明必需 Cookie 名称；浏览器登录成功与粘贴保存后会报告「共 N 个 Cookie、关键 Cookie 已齐全」或指出缺失项。
- **`verifyLogin` 识别关键 Cookie 缺失**：牛客缺 `csrf_token`、洛谷缺 `_uid` / `__client_id` 时直接判定无效并返回 `missing` 列表与获取方法提示；其它平台校验通过但缺关键 Cookie 时在消息中警告；校验结果附带 `missing` 与 `cookieCount`。

### 改进

- **所有登录等待都有硬超时、不会卡住**：
  - 浏览器登录等待受 `att.login.timeoutSec`（默认 300 秒，界面进度实时显示「已等待 Xs / 剩余 Ys」）与总硬超时（`timeoutMs + 25 秒`）保护，超时自动关闭登录窗口并提示「再等一次 / 粘贴 Cookie / 浏览器提交」；关闭窗口或点「取消」立即返回。
  - `waitForLogin` 内每次 `verify` 校验（15 秒）、`urlCheck`（5 秒）、读取 Cookie（9 秒）都有独立超时；即使校验请求永不返回，也会按 `timeoutMs` 结束并返回 `timeout`，不会无限等待。
  - `verifyLogin` 新增硬超时（默认 15 秒，`options.timeoutMs` 可调），底层请求挂起时返回 `{ ok: null, timeout: true }`；粘贴 Cookie 校验使用 12 秒超时。
  - 启动浏览器 20 秒、CDP 请求 8 秒超时保持不变。
- 新增 `browser-login.withTimeout` 工具函数（导出并单测）。

### 测试

- 新增 6 个用例（共 126 个）：`withTimeout`、`waitForLogin` 在 verify / urlCheck 永久挂起时按超时返回、`verifyLogin` 超时返回 `ok:null`、`cookieGuide` / `missingCookies` / `describeCookieCoverage` / `formatCookieGuide`、必需 Cookie 缺失直接判失败。
- 真实本机 Edge 探针验证：启动浏览器后等待 2 秒超时约 2.7 秒内返回并关闭窗口。

## [1.2.0] — 2026-12-30

### 新增

- **浏览器登录 OJ（全平台登录通解）**：新增命令「浏览器登录 OJ（自动获取 Cookie）」（`att.login.browser`），账号管理首项也改为「浏览器登录（自动获取 Cookie，推荐）」。使用本机 Edge / Chrome 以独立配置目录（扩展全局存储 `browser-login-profile`）打开登录窗口，用户按平时方式完成密码 / 验证码 / 扫码 / 第三方登录；扩展通过 Chrome DevTools Protocol 读取该窗口的**完整 Cookie（含 HttpOnly 的 `csrf_token` 等）**，再用各 OJ 的校验接口确认登录后保存到 VS Code SecretStorage。不破解验证码、不读取日常浏览器数据。
- **登录态校验 `verifyLogin`**：新增对牛客 / Codeforces / 洛谷 / AtCoder / QOJ / HDU / VJudge 的 Cookie 有效性校验（牛客解析 `window.isLogin` 与 `ownerId`，HDU 解析用户名）；被 Cloudflare 等风控拦截时返回「无法判定」，由浏览器登录流程结合页面是否离开登录页做推断兜底。粘贴 Cookie 后也会立即校验并给出可行动按钮（重新粘贴 / 浏览器登录 / 仍然保存）。
- **统一登录流程 `ensureLoggedIn`**：提交缺少 Cookie 或登录失效时弹出登录方式选择——浏览器登录（推荐）/ 账号密码（支持的平台）/ 粘贴 Cookie / 浏览器提交（跳过登录）；登录未完成可「换一种登录方式」循环重选，取消也能安全退出，不再卡死。
- **测试侧边栏「提交代码」按钮**：侧边栏「测试」视图工具栏新增「提交代码」（支持自动提交的平台：提交并轮询判题结果；VJudge 显示「浏览器提交」），显示提交中状态与旋转指示，运行 / 提交期间禁用相关按钮；无 Cookie 时会引导登录。工具栏在窄侧栏下自动换行，360px 无横向溢出。
- **新增设置项**：`att.login.timeoutSec`（浏览器登录等待超时，默认 300 秒，最小 30）与 `att.login.browserPath`（浏览器可执行文件路径，留空自动查找 Edge / Chrome / Chromium），设置面板「提交与账号」分区同步提供；设置项共 45 项。

### 改进

- **提交失败不再卡住**：`submitAuto` 重构为可重试流程——提交 / 轮询中检测到登录失效（错误带 `auth` 标记，或消息匹配「登录已失效 / 未登录 / 请先登录 / csrf_token」等）时提示「重新登录并重试 / 浏览器提交 / 取消」，重新登录成功后自动用新 Cookie 重试一次；其它失败给出「重试 / 重新登录 / 浏览器提交」，所有路径都能回到可用状态。
- **牛客自动提交升级**：改用牛客新版判题接口——题目页解析 `questionId / contestId / teamId`，首页 `ownerId` 作为用户 ID，`gw-c.nowcoder.com` 用 `csrf_token` 换取判题 access token，`victorinox.nowcoder.com/api/service/judge/submit` 提交、`submit-status` 轮询；旧 `/nccommon/status` 保留为回退。牛客语言扩展为 C / C++ / Python 3 / Java，提交前会校验题目是否支持当前语言（校验失败不阻塞提交）。
- **牛客判题结果解析增强**：解析 `judgeReplyDesc / enJudgeReplyDesc / desc` 等文本字段与耗时 / 内存（`timeConsumption` / `memoryConsumption`），编译信息写入编译诊断。
- **判题文案归一化支持中文**：`normalizeVerdict` 新增「答案正确 / 答案错误 / 运行超时 / 内存超限 / 运行错误 / 编译错误 / 格式错误 / 部分通过 / 运行中 / 评测中」等中文文案，避免中文判题结果无法识别。
- **设置面板数字字段序列化按 schema 类型处理**：修复 `login.timeoutSec` 等新增数字字段保存成字符串的问题，改为依据字段 schema 的 `type === 'number'` 转换为数值。
- 账号管理 / 登录入口文案与命令标题同步为「浏览器登录 / 账号密码 / Cookie」，登录失败提示统一提供「重试 / 浏览器登录 / 粘贴 Cookie」。

### 测试

- 新增 `test/browser-login.test.js`（浏览器定位、`DevToolsActivePort` 解析、Cookie 过滤与请求头生成、`waitForLogin` 成功 / 超时 / 窗口关闭 / 取消 / 风控推断、启动失败错误码）与 `test/nowcoder-submit.test.js`（牛客登录标记、令牌 / 提交响应解析、轮询参数、中文判题状态、语言 ID）。
- `test/oj-login.test.js` 新增 `verifyLogin` 各平台用例与 `parseNowcoderLoginState`；`test/oj.test.js` 同步牛客语言映射断言。单元测试共 120 项，界面冒烟断言 45 项。

## [1.1.1] — 2026-12-30

### 修复

- **牛客题面出现黑色公式 / 文字看不清**：牛客题面里的公式原本是 `equation?tex=` 图片（透明底黑色字），深色主题下几乎不可读；现在爬取与渲染前统一转换为 KaTeX 公式（含输入 / 输出描述、数据范围），旧题面里已保存的公式图片也会在生成题面时自动转换；深色主题下其它题面图片增加浅色衬底，避免透明底黑字图片看不清。
- **牛客题面排版**：修复牛客题目 HTML 转 Markdown 时把源码换行 / 缩进带进正文、把普通文本塞进代码块、输入 / 输出 / 提示小标题识别不全的问题；输入输出描述保留原有换行与分段，提示 / 说明 / 备注会归入「数据范围与提示」。
- 修复牛客 `equation?tex=` 偶发截断时末尾反斜杠转义闭合 `# Changelog

 导致公式以原文显示的问题。
- 通用 HTML 题面转换（AtCoder / QOJ / HDU / VJudge）改为按 HTML 规则折叠源码空白、识别 `<pre>` 代码与普通文本，减少多余空行和缩进错乱。

### 改进

- **题面分区重新渲染**：题面按「题目描述 / 输入格式 / 输出格式 / 数据范围与提示 / 样例」拆成独立卡片，输入 / 输出带彩色标识，样例以左右并排的「输入 / 输出」卡片展示（窄屏自动上下排列）。

## [1.1.0] — 2026-12-30

### 新增

- **题库分类 / 排序全面可定制**：侧边栏「题库」可按来源平台、自定义分类、完成状态、难度、算法标签分组，或按最近使用 / 编号 / 标题 / 难度 / 测试数量排序，可隐藏已通过题目；标题栏新增「题库分类与排序」快速切换按钮（`att.problems.view`）。
- **自定义题目分类**：右键题目选择「设置分类…」（`att.setProblemCategory`），可选用已有分类、输入新分类或清除；分类显示在题目行与悬停提示中，可按自定义分类分组。
- **独立文件模式**：直接打开任意 `.cpp` / `.c` / `.py` / `.java` 文件（无需题面与题目 JSON）即可运行测试、仅编译并在侧边栏「测试」视图管理用例；测试保存在同目录 `<文件名>.att-tests.json`，同名 `.md` 会作为题面显示（`att.standalone.enabled`，默认开启）。
- **题面与代码左右布局选项**：新增 `att.panel.layout`，支持「代码在左、题面在右（默认）」「题面在左、代码在右」「同一标签组（不并排）」；面板右上角菜单与设置面板可一键循环切换（`att.panel.cycleLayout`）。
- **设置面板重新分区**：由 5 个分区整理为 11 个模块——外观与文字颜色、面板与文件、题库分类与侧边栏、代码模板、编译运行与测试、爬题与翻译、Companion 接收器、AI 助手、口胡通道、提交与账号、状态栏与数据；共 43 项可编辑设置 + 12 个快捷动作。
- **自定义代码模板**：支持按语言分别设置模板文件（`att.template.cppPath` / `cPath` / `pythonPath` / `javaPath`，保留旧版 `att.template.path` 兼容），设置面板新增模板状态概览；新增「创建 / 编辑代码模板…」（`att.template.manage`，自动在 `.att/templates` 生成并启用模板文件）与「恢复内置代码模板」（`att.template.reset`）。

### 变更

- 侧边栏题库默认按「最近使用 / 添加优先」排序，新爬取 / 新打开的题目排在最前；内置题库记录 `createdAt` 并在 `progress.json` 记录题目最近打开时间。
- 独立文件模式下 CodeLens 精简为「运行测试 / 仅编译 / 管理测试」，AI 题解 / 提示 / 翻译 / 造测试会提示需要先在「我的题目」中关联题面（问 AI / 找错仍可用当前代码）。
- `.att/templates` 下的模板文件不会进入独立文件模式，编辑模板不会切换当前题目。

### 修复

- 修复独立文件（无题面）打开时没有测试与运行入口的问题；打开 `.att/work` 下缺少 `problem.json` 的文件不再误报为题目。

## [1.0.1] — 2026-12-30

### 修复

- **Linux / macOS 本地编译 C++ / C 报 CE**：`-Wl,--stack=...` 是 Windows 链接器选项，此前会无条件传给 `g++` / `gcc`，在 Linux / macOS 上导致链接失败；现在仅在 Windows 传入（`buildCompileOptions` 增加平台参数，并补充跨平台单测断言）。
- 测试侧边栏自动保存后「未保存」提示未刷新为已保存状态。
- 设置面板对颜色字段的格式校验未生效（非法颜色值会被直接提交）；现按 schema 校验并阻止保存、给出提示。

## [1.0.0] — 2026-12-30

首个正式版 v1.0.0：新增独立测试侧边栏、口胡通道面板、设置面板、多账号登录与正式版本管理，并修复多 OJ 样例爬取遗漏问题。共 35 项设置、33 条命令、84 项单元测试。

### 界面与文字颜色

- **文字对比度与自定义**：`--att-text`（正文）不再使用偏灰的 `descriptionForeground`，`--att-muted` 由 `color-mix` 派生；新增文字风格预设 `att.ui.textStyle`（`auto` 跟随主题 / `high-contrast` 高对比 / `soft` 柔和暖色 / `custom` 自定义），并支持自定义 `att.ui.textColor`（正文）、`att.ui.mutedColor`（次要文字）、`att.ui.accentColor`（强调色），非法颜色会被拒绝并在设置面板提示。
- **字号与排版**：新增 `att.ui.fontSize`（默认 13）、`att.ui.codeFontSize`（默认 12.5）、`att.ui.lineHeight`（默认 1.6）、`att.ui.contentMaxWidth`（默认 940），面板、测试侧边栏、口胡通道、设置面板统一响应；修改设置后所有已打开面板热更新。
- **设置可视化**：颜色字段提供原生取色器 + 文本框 + 色块预览，字号/行高/宽度提供实时预览区。

### 测试侧边栏（新）

- 新增侧边栏「测试」Webview 视图（命令 `att.tests.open`，头部烧瓶按钮与「更多」菜单入口）；题目面板精简为 **题面 / 结果 / AI 助手** 三个标签。
- 侧边栏可编辑输入 / 期望输出（防抖 450ms 自动保存到 `tests.json`，带「未保存」提示）、添加 / 删除测试、单测运行与「运行全部」（`Ctrl+Enter`）、查看 verdict 摘要与每个测试点的 PASS / WA / TLE / RE 与耗时、运行中进度条，以及「在面板中查看题面」「查看完整结果与输出」。
- 新增 `att.tests.autoRunOnSave`（默认 `false`）：保存当前题目源文件时自动运行全部测试。
- 题面面板首次无测试时运行测试会提示并自动打开测试侧边栏。

### 爬题与样例

- **修复样例爬取**：重写 / 加固 QOJ（新版 h2 分节、h3 `Input N`/`Output N`、旧版 h3 + h4、题干内样例标记）、Codeforces（逐行 `div` 换行保留、多组样例全部提取）、HDU（`div` 换行与多个样例面板）、牛客（多个 `textarea` 与旧 DOM 块）、洛谷（数组与对象两种样例结构）、AtCoder（按出现顺序配对、无编号标题）样例解析，保留缩进并解码 HTML 实体，解决「只抓到部分样例 / 一个样例都抓不到」的问题。
- **爬题后自动打开模板与题面**：新增 `att.crawl.openAfterCrawl`（默认 `true`）。单题或本次仅新增 1 题时自动打开工作目录源文件与题面面板；一次新增多题时弹出 QuickPick 选择要打开的题目。
- 新增 `att.crawl.translate`（默认 `true`，关闭后不自动翻译）与 `att.crawl.useAI`（默认 `true`；关闭后跳过 AI 直接用免费翻译）。

### 口胡通道（独立面板）

- 新增独立 Webview 面板「口胡通道」（`att.kouhu.open`；原 `att.ai.kouhu` 命令改为打开该面板）：左侧写口述与选择生成语言（支持 `att.kouhu.language` 默认语言），右侧历史记录（存于 `globalState`，最多 20 条，可切换 / 单条删除 / 清空）。
- 结果区渲染审查结论 Markdown 与生成代码，支持「在新文件打开」「写入当前源文件」（语言不同则新建文件，相同则确认后整文件替换并保存）「复制代码」；显示生成进度与失败原因；未配置 AI / 未打开题目时给出引导按钮。面板 AI 标签页保留「口胡通道」入口卡片。

### 设置面板与配置项

- 新增集中设置面板（`att.settings.open`，题库视图标题栏齿轮入口）：5 个分区（界面与文字颜色 / AI 助手 / 编译与测试 / 爬取与 Companion / 提交与账号），schema 驱动渲染开关、下拉、数值、颜色、列表与动作按钮；支持实时预览、未保存标记、`Ctrl+S` 保存、恢复默认、打开 `settings.json`，并显示版本、Companion 状态、AI 模型、已保存账号与数据目录。
- 设置项从 20 项扩充到 35 项：新增 `att.ui.*`（8 项）、`att.crawl.openAfterCrawl/translate/useAI`、`att.submit.autoLogin`、`att.account.rememberPassword`、`att.tests.autoRunOnSave`、`att.kouhu.language`、`att.statusBar.show`。
- 新增命令 `att.tests.open`、`att.kouhu.open`、`att.settings.open`、`att.accounts`、`att.account.login`。

### OJ 登录接口与多账号

- 新增 `src/engine/services/oj-login.js`：按平台适配的账号密码表单登录（Codeforces 含 `csrf_token`、AtCoder、QOJ、HDU、VJudge 含 JSON 接口），返回 Cookie 并处理 Cloudflare / 风控 403（提示改用浏览器 Cookie）；洛谷 / 牛客不支持表单登录，引导使用浏览器登录后粘贴 Cookie（`LoginUnsupportedError`）。
- 多账号本地保存（VS Code SecretStorage，按 OJ 保存多个账号）：支持账号密码登录、粘贴浏览器 Cookie、切换当前账号、清除当前账号 Cookie、删除保存的账号；`att.submit.autoLogin`（默认 `true`，无 Cookie 时用当前账号自动登录后提交）与 `att.account.rememberPassword`（默认 `true`，记住密码用于自动重新登录，关闭后仅保存 Cookie）。
- 账号管理命令 `att.accounts` 与 `att.account.login`，原 `att.setCookies` 升级为带 OJ 选择的账号管理入口；提交、爬题、重新抓取题面均按 OJ 透传 Cookie（含 Codeforces 抓取）。
- 自动提交缺少 Cookie 时按平台给出「账号密码登录 / 粘贴 Cookie / 浏览器提交」选项。

### 版本管理与工程

- 版本号升至 **1.0.0**，新增 `npm run release:bump`（`scripts/version.js`：同步升级 `package.json` / `package-lock.json` / `CHANGELOG.md`，支持 `patch|minor|major|x.y.z` 与 `--dry-run`）。
- 新增 [`RELEASING.md`](RELEASING.md) 与 [`docs/VERSIONING.md`](docs/VERSIONING.md)，明确 SemVer 规则、分支与 tag 约定、Release 流程与热修复流程；CI 在推送 `v*` tag 时自动打包并创建 GitHub Release 上传 `.vsix`。
- 测试：新增 `test/samples.test.js`（8）、`test/oj-login.test.js`（14）、`test/ui-theme.test.js`（5）、`test/settings-schema.test.js`（4），单元测试共 **84 项**；界面交互冒烟扩充至 43 项（面板 / 测试侧栏 / 口胡通道 / 设置面板，含深浅色与窄屏无横向溢出）。

## [0.4.0] — 2026-12-30

面板视觉与交互重做：统一的设计变量、内联 SVG 图标、卡片化层次与完整的状态反馈。

### 界面

- **图标系统**：所有按钮、标签、菜单、空状态按钮改用内联 SVG（线性 1.8px 描边，跟随主题文字色），替换原先依赖系统字体的 ▶ / ▲ / ⋯ / ↗ 等字符，不再出现彩色 emoji 风格图标。
- **头部**：标题 19px 加粗 + 「已通过」胶囊；元信息行改为「难度色点胶囊 + 来源标签 + 图标化时限/内存/语言文件 + 原题链接」；「⋯」改为无边框幽灵图标按钮，菜单带图标、圆角 10px 与动画；主按钮「运行测试 (n)」为蓝色实心带内嵌计数胶囊，「提交判题」为中性 tonal 按钮 + 绿色纸飞机图标（不再用刺眼的绿色描边），高度 34px 并带轻阴影。
- **标签栏**：吸顶胶囊式标签，带 4 枚图标（书 / 烧瓶 / 波形 / 星芒）、测试数量徽标与结果状态点；激活态为底色胶囊 + 蓝色图标，标签与内容栏同宽居中。
- **题面**：标题不再重复（含标签行时也正确隐藏 markdown 标题）；标签改为独立小标签行（过滤掉与来源重复的 OJ 名）；正文 14px / 1.82 行高；h2 改为强调色竖条 + 字号层级（去掉整行下划线）；行内代码、代码块、引用块、表格、图片统一圆角与细边框；KaTeX 块级公式留白。
- **测试页**：卡片圆角 12px、悬停提亮边框；编号改为等宽徽标；「运行此例」与删除改为低强调幽灵按钮（删除为垃圾桶图标，悬停变红）；输入框改为内嵌深色底 + 聚焦蓝色光圈；`运行全部` 主按钮 + `添加测试` tonal 按钮；空状态重排。
- **结果页**：汇总卡改为 verdict 着色渐变卡（左上色晕 + 同色描边），verdict 徽标为浅色胶囊 + 图标（× / ✓ / 时钟 / 警告）；指标改为独立的「标签 / 数值」两行小列（通过、总耗时、语言、时间限制、内存限制）；「再运行」带刷新图标；测试点卡片用 CSS 绘制的折叠箭头，展开区域顶部虚线分隔，错误输出块带淡红底与左侧色条。
- **AI 页**：四组卡片带图标底块（灯泡 / 闪电 / 对话 / 铅笔）与副标题说明；分段提示改为内凹轨道控件；提问输入框与按钮同高 32px；口胡生成按钮为 tonal 按钮；未配置 AI 的提示条带图标与蓝色主按钮；AI 输出包进独立结果卡片，带标题栏与分隔线。
- **空状态**：整页垂直居中：56px 渐变 Logo、26px 标题、居中主操作（带图标）、四格统计卡、Companion 状态胶囊（带呼吸光点）、独立卡片式三条提示。
- **细节**：自定义细滚动条、`::selection` 主题色、菜单/Toast 入场动画、`prefers-reduced-motion` 适配、600px 以下响应式断点、`color-mix` 派生的表面/边框/输入底色在深色与浅色主题下均保持层次。

### 其他

- 题面标签不再写入 `preview` 模式的 Markdown（改由面板从 `tags` 字段单独渲染），完整版 `statement.md` / 导出 / AI 提示词不受影响；新增对应单测断言。
- 修复：题面正文 h1 在存在标签行时未被隐藏导致标题重复。
- 新增开发期无头浏览器交互冒烟脚本（`.temp/ui-smoke.js`，19 项断言：标签切换、增删测试、自动保存、菜单映射、结果页、AI 面板、空状态、窄屏无溢出），不进入 VSIX。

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
