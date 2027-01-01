# ATT 架构说明

每个 VS Code 窗口创建一个 `Context`。任务、面板、诊断和当前题目在窗口内独立，题库索引、进度和工作文件通过同一数据目录共享。扩展标识为 `waityyy.algorithm-training-tool`。

| 要解决的问题 | 查阅位置 |
| --- | --- |
| 在哪里修改一项功能 | [模块与接口](MODULES.md) |
| 题目、测试、提交结果由谁写入，何时丢弃旧结果 | [数据流与失败处理](DATA-FLOW.md) |
| 如何增加平台、命令、设置，怎样隔离测试 | [开发指南](DEVELOPMENT.md) · [验收清单](VERIFICATION.md) |
| 为什么这样拆分，有哪些代价 | [原始审计](ARCHITECTURE-AUDIT.md) · [迁移计划](REFACTORING-PLAN.md) · [重构报告](REFACTORING-REPORT.md) · [性能测量](PERFORMANCE.md) |

## 从一次命令看依赖关系

在分屏编辑器点击「运行测试」时，`commands.js` 先按命令传入的文件确定目标。`Context.runTests` 建立任务，`controllers/judgeActions.js` 检查保存状态、用例和运行状态，再通过 `core/judge.js` 调用评测器。进度按发起题目记账，诊断和侧栏更新另行校验当前目标。

下图的箭头表示主要调用方向。`controller-ports.js` 按操作声明每个控制器能读取的状态、能写的字段和能调用的方法。图中省略返回视图的回调。静态模块依赖由 `test/architecture.test.js` 单独检查。

```mermaid
flowchart TD
  VS["VS Code 事件、命令与 CodeLens"] --> Entry["extension.js / commands.js"]
  Entry --> C["context.js · 组合与兼容入口"]
  C --> Ports["controller-ports · 每个窗口按需绑定"]
  Ports --> Ctrl["controllers · 分领域交互模块"]
  Ports --> Lib["library-controller · 迁移提示与刷新"]
  C --> VP["application/view-ports · 页面接口"]
  VP --> View["树、题面、测试侧栏、设置与口胡"]
  C --> App["application · 状态、任务与用例"]
  View --> UI["ui/webview.js · 页面与订阅"]
  View <-->|消息| Media["media · 前端脚本与样式"]
  Ctrl --> Config["config.js · 配置和 VS Code 安全存储"]
  Ctrl --> Core["core · 文件识别、题库、评测与平台输入"]
  Core --> Store["Store / workspace / library"]
  Ctrl --> App
  Lib --> App
  App --> Store
  Store --> Files["infrastructure/storage · JSON 仓储、文件锁和替换"]
  Core --> Catalog["platforms/catalog · 纯定义"]
  Ports --> Engine["engine · 服务与历史入口"]
  Engine --> Sites["platforms/index · 七站协议"]
  Sites --> Catalog
  Sites --> IO["infrastructure · 网络、取消、进程和日志"]
  Engine --> IO
  App --> IO
```

## 模块边界

- **宿主和窗口。** `extension.js` 注册命令、视图、CodeLens 和事件。`context.js` 构造协作者，保留显式原型方法，允许既有命令和测试替换单个方法。`application/state.js` 初始化窗口状态，`application/lifecycle.js` 响应设置、保存和工作区事件，停用时先取消任务，再分项关闭资源。单个页面抛错不会阻断其余清理。命令、21 组交互控制器、库控制器和生命周期共用 24 组独立接口。每组接口按窗口缓存，调用时再查找方法，便于测试替换。
- **用例和核心。** `controllers/` 负责宿主交互和提示。`application/` 处理入库、字段合并、移动回迁、迁移调度、用例冲突和成绩写入。控制器通过声明过的操作调用服务，无法取得完整 Store 或原始接收器。`core/` 保留题目规则、目录和数据模型，其中 `Store`、`workspace`、`target`、`work-index` 和 `library` 保留文件系统适配职责。纯题目、进度、来源、分组与链接规则另有递归依赖检查。`core`、`engine`、`platforms` 和 `infrastructure` 不引入 `vscode`，可在普通 Node 进程直接测试。
- **平台与服务。** 链接解析和语言映射只依赖站点定义。抓取、登录、提交按能力分派。`engine/services/oj-*.js` 继续提供历史接口，统一轮询和部分共享解析。AI、翻译、口胡、浏览器登录和本地评测保留独立服务。
- **页面。** 题面、测试、设置、口胡共用 `ui/webview.js` 的资源地址、脚本随机标记、内容安全策略和监听器释放。前端通过消息交换业务数据。题面状态提供测试数量，测试侧栏持有完整用例和结果。题面缩放 70%–220%，通过 `globalState` 恢复。页面重建时可从 VS Code 保留的视图状态恢复待确认草稿，详见[保存协议](DATA-FLOW.md#测试编辑与恢复)。
- **接收器。** `companion-server.js` 处理本机请求，`controllers/companion.js` 判断端口归属、入库与后续打开。检测到 CPH 时让出默认端口，自定义端口仅用于收题。外部缓存保持只读。详见[共存指南](CPH-PARITY.md)。
- **持久化。** `config.storageRoot()` 在激活时确定根目录，默认 `~/.att`。`Store` 维护索引视图，`JsonRepository` 负责读取校验、版本和批量提交。工作目录、独立测试和迁移文件有各自的写入路径。备份与恢复见[全局题库指南](GLOBAL-LIBRARY.md)。

## 模板与算法库

每个窗口持有一个 CodeLibrary。controller-ports 按窗口绑定设置、布局和库命令。core 负责字段校验、变量、搜索与导入规划，application 协调带版本写入与编辑准备。CodeStorage 复用 JsonRepository、目录检查、写锁和同目录原子替换。个人数据在单个版本化 JSON 内提交，避免正文和索引部分成功。内置模板复用 DEFAULT_TEMPLATES，片段目录随扩展分发，正文按条读取。管理页只接收摘要页与当前详情，关闭释放会话与版本轮询。参见[使用指南](CODE-LIBRARY.md)。

## 题库检索

`application/problem-search.searchProblems(store, query = {})` 返回 `{ ids, count, total, items, unknownTests }`。按 Store 顺序保留首次出现的正整数编号，`count` 等于 `ids.length`，`total` 是筛选前数量。题单多重归属不增加抽中概率。导入同号异源题仍由 Store 分配新号。下游可直接使用 `ids`，`items` 中的题目和题单名称只读，展示排序不改动编号顺序。结果包含题面引用，仅供宿主内部使用。

`att.openProblem` 和 `att.randomProblem` 接受可选的 `{ query }` 参数。控制器通过 Context 调用查询，快速打开保留原生模糊过滤和来源图标，确认时复核来源及指定条件。随机抽题只在返回集合内优先选未通过题。题库树由 `view.query` 取候选后按原有设置分组、排序和隐藏已通过题。训练中心普通比赛通过 `choices()` 调用 `training.contestChoices`，继续按默认全库选题。

### 高级筛选与模拟赛

- `att.problems.filter` 打开 `TrainingPanel` 的 `filter` 页签。`media/problem-filter.js` 只保留表单、可选值和当前页。`controllers/problem-filter.js` 按页面会话、请求序号、结果修订、目标代次和题库状态检查消息。切换页签或关闭面板释放快照。修改未应用时隐藏结果，旧查询、取消后的扫描和迟到的确认不能提交新操作。
- `application/problem-filters.js` 通过 `JsonRepository` 在当前库的 `problem-filters.json` 存储版本、上次条件和命名方案。条件沿用 `compileQuery`，不存题目副本、命中 ID 或测试内容。方案名去首尾空白并按 NFKC 和小写比较。覆盖与删除在库锁内重读并核对确认前版本。非法字段拒绝加载，损坏文件和未知版本保留原件。
- `interactiveSearch` 与同步入口共享索引和测试缓存，工作目录扫描每 50 条让出执行权，支持进度和取消。结果每页 40 条，页码不改变抽签池。`randomId` 和 `training.choicesFrom` 消费宿主保存的完整去重结果。筛选页与普通比赛共用 `selectContest` 原生多选框。选题后重查条件、ID 和来源，`begin` 在原进度事务内再次核对后调用 `startContest`。计时、记分和复盘仍走原比赛链。

### 条件约定

省略字段和空多选数组表示不限制。同一数组内取并集，各字段取交集。区间可只给一端，两端都包含。未知字段、无效类型、倒置区间或非法日期抛出 `ProblemQueryError`，避免错误条件扩大候选集。

| 字段 | 匹配规则 |
| --- | --- |
| `text` | 空白分词，所有词都要命中。统一全半角和大小写。单词 `#12` 精确匹配本地编号，其余按子串查当前标题、编号、原站题号、网址、题面描述、来源、题单名、算法标签、分类和文件夹名。 |
| `oj` | 站点 ID 或显示名数组。优先识别 URL，再看来源字段。数组中的 `null` 匹配无法识别 OJ 的记录。 |
| `lists` | 区分大小写的稳定键数组。合并主题单、collections 和从 URL 推导的比赛，显示名优先取注册表。没有键的旧题可用孤立题单名或 Companion 组名。改名后用新名作文本查询，键仍有效。 |
| `tags` | 算法标签数组，完整匹配，忽略大小写与全半角差异。排除平台、导入渠道和随题写入的比赛标记。 |
| `difficulties`、`difficultyRange` | 分级多选或按 `easy < medium < hard` 设 `{ min, max }`。数字区间须绑定站点，例如 `{ site: 'codeforces', min: 1200, max: 1600 }`。读取 `rating`、数值型 difficulty 或旧版 CF／洛谷来源说明中的原分，缺分不入区间。没有分级时，CF 按 1200、1900，洛谷按 3、5 两个上界映射。已存的历史 medium 无法区分默认值和真实分级，沿用原记录。 |
| `categories`、`folders` | 自定义分类名称数组和文件夹 ID 数组。选择目录包含其后代，悬空归属视为未归档。题单、标签、难度、分类、文件夹数组均可用 `null` 选择缺失值。 |
| `solved` | 布尔值，沿用 `Store.isSolved`。未通过包含零尝试。 |
| `lastPractice` | `{ min, max }` 接受本地自然日 `YYYY-MM-DD` 或带时区的 ISO 时间。日期上界为下一本地日零点前 1 毫秒。取正尝试汇总的 lastAt、已通过的 solvedAt 和有效判题明细中的最新时刻。忽略打开时间、入库时间和无效日期。字段值 `null` 单选无有效时刻。 |
| `attempts` | 非负整数区间。取有效汇总次数和保留的有效明细数的较大者，缺失为 0。明细须有对应题号、有效时间和非空判定。 |
| `hasTests` | 布尔值。工作目录按精确路径优先、再按编号定位。用 `test-cases.workSnapshot/readTests` 校验编号与来源，tests.json 的空数组也覆盖 problem.json。无工作目录取题库样例。损坏、路径异常或来源冲突不计入任一布尔值，`unknownTests` 记录其他条件命中却无法核对的数量。独立文件和 CPH 缓存不按同名借用。 |

### 快照与验证

`core/problem-search.js` 只做索引和条件判断。应用层用 WeakMap 按 Store 隔离，题目、题单注册表或文件夹版本替换时重建检索行，进度替换只重建练习信息。题单映射由 `Store.listRegistry()` 与树、悬停提示共享。切换库沿用重载窗口的原有流程。

首次指定 `hasTests` 才批量定位工作目录。同进程写入工作快照、切回窗口、手动刷新或目录归属变化后复核文件版本，复用路径、来源和两份文件版本都没变的数量。重复查询和选择框内键入不逐题读盘。检索不写索引文件。运行 `node --test test/problem-search.test.js test/context.test.js` 验证条件和命令链，用 `node scripts/benchmark-problem-search.js` 对比合成万题库冷查和连续过滤的耗时、读文件及目录扫描次数。

## 思路评估和双解法对比

- `src/core/idea-coach.js` 生成评估与对比消息，按等级解析结构化报告。题面正文限 10000 字符，范围另保留 4000 字符，排除测试、原题链接和标签字段。复用 `core/ai.parseJsonResponse` 的 256 KiB 上限。每档的单项文本上限为 140、360、2000 字符，对比用 2000 字符。最低档只投影五项自查问题与待确认问题，限制单句问号格式。前两档拒绝明显的代码或完整解法标记。格式校验不能判断自然语言是否已经暗示答案。
- `src/application/idea-coach.js` 的 `evaluateIdea({ llm, active }, config, problem, idea, level)` 返回 `{ report, warning }`，失效时放弃结果。口胡通道以可选的第六个参数传入上轮问题和失败摘录，不需要编辑器、口胡历史或成绩接口。`compareSolutions` 从注入的选择、确认、题目解析和源码读取接口取得 A、B，单独返回宿主生成的 `labels`。同题检查与快照复核见[数据流](DATA-FLOW.md#思路训练的输入与失效)。
- `src/controllers/ai.js` 的 `executeCoach` 复用窗口 AI 任务、配置和固定错误提示。`src/panel.js` 加载 `media/idea-coach.js`，由 `media/webview.js` 挂载到欢迎页或 AI 分组。表单草稿仅驻留当前题目的页面，模型文本转义展示。题面变更、取消和关闭用例见[宿主复测](VERIFICATION.md#ai-思路分级评估与双解法对比)。

## 单场模拟赛复盘

- `core/contest.js` 的 `scoreRun`、`endContest` 仍是计分和提前结束的唯一依据。`core/progress.js` 在计分返回新数组时给这条运行附上 `contestId`。未得分且题目在保留的比赛中时，只补记有效的 `practiceStartedAt`（发起毫秒）。两者均随最近 500 条运行滚动淘汰，不扩展 20 场快照。不回填旧进度。`core/library.js` 的 `mergeProgress` 去除迁入明细的两个本库字段，避免同编号串场。
- `core/contest-review.js` 的 `contestFacts` 只接收历史场次。题数、OJ 通过、尝试、首过时刻和首过前失败取比赛快照。补充统计核对题号、场次及回执时刻，自然截止为开区间，提前结束允许同毫秒已计分的回执。冲突或缺失时保留快照，未确认归属的回执单列。按实际赛程三等分统计已核实回执，无法推算各题独占用时。赛后发起和赛内发起但迟到的记录分开，其他场次的得分不作本场补练。
- `application/contest-review.js` 编排只读预览、请求与导出。`core/contest-markdown.js` 生成事实正文并转义标题。`core/contest-advice.js` 提供与每题证据匹配的选项，复用 `core/ai.js` 的 `chat` 和有界 JSON 解析。模型仅能选择题号顺序、假设和计划。重复题号、漏题、越界或无依据的选项使建议失效。额外文字和数字不会进入正文。
- `training-panel.js` 为每个 Webview 会话创建 `controllers/contest-review.js` 的控制器。`application/view-ports.js` 绑定当前题库、原有 AI 配置入口和独立可取消任务。`media/training.js` 禁用 Markdown 中的 HTML、链接和图片。保存时只使用宿主持有的正文和原生对话框选定的本地路径，复用 `createText` 独占创建。[异步边界](DATA-FLOW.md#模拟赛复盘)与[宿主复测](VERIFICATION.md#单场模拟赛复盘)。

## 专项训练推荐

- `application/problem-search.snapshot` 按 Store 缓存去重题目、规范化算法标签与练习索引。`application/recommendations.js` 固定本轮题目和进度引用，按批让出执行权，AI 请求前及返回预览前检查版本。宿主持有原题，页面接收编号、题名和本地理由。
- `core/recommendations.js` 的 `rankProblems` 使用当前库题号关联逐题汇总与最近 500 条明细，已结束比赛复用 `contestFacts`。有比赛归属的已结算明细只从复盘取错因类别。未归属明细和比赛记录可能重合，同类错误取较大值。失败数取已知错误总数、未通过汇总及比赛失败下限的最大值。缺少标签时不从标题、来源或模型猜测方向。
- 方向按完整标签匹配，留空则考虑全库。至少两次失败才作为失误较多的标签或常见错误。难度命中、失败次数、常见错误、未通过和复习需求共同影响排序。已通过后再次出错或满 14 天未练会建议复习，近 3 天练过的题降权。同分按本地编号排序。最多保留目标数加 5 题，AI 只能重排这一小批。
- `training-panel.js` 按 Webview 会话创建 `controllers/recommendations.js`，通过 `application/view-ports.js` 复用 AI 配置、独立的 `recommend` 任务和刷新操作。生成题单用 Store 多文件事务，组赛复用 `selectContest` 与 `training.begin`。不增加持久化文件、命令或设置。详见[异步与写入边界](DATA-FLOW.md#专项训练推荐)和[宿主复测](VERIFICATION.md#专项训练推荐)。

## 按题多轮追问

- `src/application/state.js` 在窗口内维护 `Conversations`。`src/core/ai-conversation.js` 的 `conversationKey` 组合规范化的实际题库根、目标种类、题号与来源。题库题更换语言或源码路径可继续，独立文件使用完整路径，CPH 还绑定来源文件与来源标识。无目标时没有可访问的会话。磁盘格式、SecretStorage 和口胡历史保持独立。
- `src/application/conversations.js` 按最近使用顺序管理题目与对话。每轮记录问题、题面、源码摘要与有界快照、所选引用和回答。视图只拿展示文字、引用编号及标签。当前运行结果须匹配目标，选中后才复制对应片段。清空、淘汰和宿主释放都会移除对应记录。
- `conversationMessages` 先为系统规则、题面、源码、选中引用和完整问题分配空间，再向前收集能放下的连续问答对，按时间正序发送。重生成不带本轮旧回答和后续问答。裁剪与容量见 [按题继续追问](../README.md#按题继续追问)。
- `src/controllers/ai.js` 将 `ask` 路由到单独的 `chat` 任务。单次工具保留自己的 `aiState`，生成期间互斥。普通对话使用既有 `getLLMConfig`、`chat` 和三种协议转换。`media/conversation.js` 只提供问答交互，Markdown 中的链接和图片按文字展示，没有写入、调试或运行入口。

详见[请求失效与重生成](DATA-FLOW.md#按题追问与重生成)和[隔离宿主复测](VERIFICATION.md#按题隔离的-ai-多轮追问)。

## 独立口胡通道

- `att.kouhu.open` 与旧口述入口共用 `src/kouhu-panel.js`。页面传题目键、目标代次、面板版本和所选历史编号。宿主从当前题库的 `KouhuHistory` 读取对应版本，拒绝过期操作。题目范围取 `conversationKey` 的摘要，普通问答的上下文和回答不进入本通道。旧记录无范围标识，只在旧版列表展示。
- `src/application/kouhu.js` 用第二档 `evaluateIdea` 检查口述。用户原意、逐轮决定、可选失败摘录和模型建议分别保存。只有关键步骤和问题均为空，且语言、题面和文字仍符合检查版本，才进入 `src/engine/services/kouhu.js` 的生成与独立审查。发现新缺口或审查不通过时丢弃代码，保留检查说明。
- `src/controllers/kouhu.js` 处理文件选择、只读预览、差异、确认和写入。临时文档使用 `att-kouhu`，预览不改变题目。执行按候选、参考解、生成器逐项确认不可变快照，编辑、取消或目标变更后重新确认。写入独立检查原稿摘要、语言、编辑器脏状态、文档版本和磁盘题目身份。保存期间 `application/lifecycle.js` 只跳过该文档的自动运行。
- 样例用 `judge.runTests`，没有用例时用 `compileOnly`。对拍复用 `generateStressPrograms`、`programSnapshot`、`independent` 和 `StressSession`。仅在信任检查及所有确认通过后调用执行器，沿用临时目录、进程树清理、时限和输出上限。重放用 `reproduce`，核对参考解语言与版本。运行记录保留摘要、首差、有限诊断和可重放的完整输入。只有勾选时随新反例保存参考副本，生成器只留版本信息。
- `kouhu-history.json` 仍是扁平数组，沿用库锁、旧全局状态迁入和全库 20 条上限。各记录包含独立回看所需的数据。列表仅传摘要，单项回看不下发完整重放输入。没有提交、题库测试写入或训练成绩入口。验收见[任务 22](VERIFICATION.md#任务-22--独立口胡通道)。

## 当前源码的 AI 分析

- `att.ai.complexity` 和 `att.ai.review` 与题面按钮共用 `controllers/ai.runAi → executeAi → executeAnalysis`。沿用窗口的 `TaskScope`、`ensureAiReady`、SecretStorage 和 `llm.llmChat`。两项独立请求都使用 8192 tokens 的输出预算。
- `application/code-analysis.analyzeCode` 通过 `readSource` 读取编辑器优先的快照，使用当前题面或同名 Markdown，返回前再次核对文本。`core/code-analysis.analysisMessages` 将范围与描述分别限制为 4000、10000 字符，排除测试数组和原题链接字段，完整源码限 30000 字符。按 CRLF、LF 或 CR 划分并从 1 编号。
- `parseAnalysis` 复用有界 JSON 解析，限制 256 KiB、30 项、每字段 2000 字符。两类报告都包含结论和假设。复杂度报告包含整体与分段开销、两类风险和优化建议。审查按高、中、低稳定排序，可返回空发现列表。仅投影已知字段，校验文件名、非空行、整数范围和模型提供的行内原文。无效位置只丢弃定位能力。
- `media/webview.js` 的 `renderAnalysis` 只渲染转义文本与宿主生成的按钮，模型链接和命令不会激活。错误只展示固定原因或 HTTP 状态。快照通过 `WeakMap` 关联宿主报告对象，不随报告发回页面。[定位和取消时序](DATA-FLOW.md#ai-代码分析与定位)及[复测步骤](VERIFICATION.md#ai-复杂度分析与竞赛代码审查)。

## AI 测试候选

- `att.ai.generateTests` 与题目面板的同名动作共用 `controllers/ai.runAi`。窗口内的 `aiState` 保存配置、请求中、失败、预览、确认或已导入状态。Webview 发回目标键、操作和当前 `requestId`，生成时附参数，预览操作只引用下标。关闭题面、切题、变更题库路径会取消任务并清空候选。确认返回后还要核对任务、当前目标、预览对象和未保存草稿。
- `core/test-candidates.js` 定义类型、参数、题面要求和导入投影。`application/ai-tests.generateCandidates(services, target, config, options)` 仅在勾选后通过端口读取当前编辑器源码，调用 `core/ai.generateTestsMessages` 并请求现有 LLM 服务，输出预算 8192 tokens。返回 `{ candidates, issues }`，任务失效时无返回值。`generateOne` 使用相同参数并把数量固定为 1。服务依赖为 `readSource`、`llm`、`testCases` 和 `active`。
- `engine/services/test-cases.parseCandidates` 与旧解析入口隔离。模型正文最多 256 KiB，最多检查前 100 项、返回请求数量以内的候选。单项输入、输出各限 32、16 KiB，合计最多 96 KiB。只接收字符串数据，损坏或超限的条目整项跳过。来源由宿主标记，候选结构为 `{ input, output, intent, source: { provider: 'AI', kind, includeCode }, verified: false }`。`output: null` 表示缺失，`""` 保留为空输出。
- `core/test-candidates.reviewCandidates` 按输入分组，区分新测试、缺失答案、重复和答案冲突。`application/ai-tests.candidateReview` 绑定测试版本、CPH 来源、可选项和剩余容量。单条重生成仅向原请求增加目标意图，`replaceCandidate` 先检查原版本、输出、整体字节预算和替换后的选择资格，再替换对应下标。取消或失败恢复原列表。
- `media/webview.js` 使用转义文本与文本节点预览，不渲染模型 Markdown 或执行生成器。`selectedTests` 从宿主列表按原序取值。原生选择框默认取消，确认后走 `appendTests → saveTargetTests → application/test-cases.saveTests`。追加模式在写锁内拒绝过期版本，沿用 ATT 用例保存和 CPH 投影。详见[导入时序](DATA-FLOW.md#ai-候选与追加)。
- `core/problem-record.cleanTests` 允许 ATT 用例携带 `answerSource: 'ai' | 'manual' | 'reference'` 和 `verified`。已核验项的 `reference` 包含文件名、源码 SHA-256 和绑定输入、期望、来源与版本的变更校验值。它检测过期记录，不能鉴别外部文件真伪。页面保存只允许沿用宿主已有的完整记录。编辑输入或输出撤销核验，改答案后标为手动修改。无标记的旧用例和 CPH 投影保持原格式。

### 本地核验接口

- `controllers/verification.js` 复用候选入口、题目键、请求编号和 `TaskScope`。只在受信任的工作区从宿主选择本地文件。`preparePrograms(readSource, file, other?)` 读取真实路径、设备与文件编号、编辑器当前文本，拒绝同文件及去除 BOM、统一换行和忽略末尾空白后相同的源码。不能据此证明两个算法彼此独立，可靠性由用户判断。
- 题目面板以文本节点展示完整程序。执行快照存于以当前预览对象为键的 WeakMap。原生确认默认取消，仅试跑不授予可靠性。确认后 `checkPrograms` 再核对文件与版本，运行已展示的文本。模型和页面不能指定执行路径、源码、认可方式或采用值。
- `application/verification.verifyInputs({ programs, cases, trustedReference, problem, settings, signal, onProgress })` 供后续反例工具复用。调用方负责信任检查和版本确认。`programs` 取自上述准备接口，`cases` 按顺序提供 `{ input, output }`，缺失输出用 `null`。默认仅试跑。返回 `{ completed, total, cancelled, results }`。每项有参考与实际结果、两组比较及首差。状态为 `unverified`、`verified`、`conflict`、`failed` 或 `cancelled`。可靠性仅针对期望值。
- `core/judge.runProgram → evaluator.handleRunBatch` 每个程序编译一次，按 `slotIndex` 回报。沿用普通判题设置、进程树清理及每程序 60 秒、16 MiB 批次限制。非零退出、超时和截断不比较，正常输出用 03 的 `compareOutputs` 比较全文，再限制页面数据量。执行层不接触 Store、`lastResult` 或 `recordResult`。主动取消保留已完成结果，切题、切库、关闭和停用丢弃回调。

### 主动找反例

- 题面 AI 的 `findCounterexamples` 只接受症状。侧栏从当前差异游标解析失败组，宿主从本题 `lastResult` 取最多一组输入、期望和实际输出摘录，各限 512 字符。两路都使用 `generateTests` 预览会话，复用请求编号、题目代次、取消、源码确认、候选解析、判重和追加事务。
- `application/counterexample-search.js` 在代码弱点提示中补充失败线索，复用对拍输入检查。寻找同类额外带入宿主保存的原输入、意图和状态，成功只追加一项，不能挤掉原选择或借用原核验结果。页面只传下标，无法指定程序、输出或可信度。
- `check.status` 描述候选期望的核验状态。`check.finding` 单独描述该次运行。仅当用户认可独立参考解、两个程序均成功且完整输出比较不等时才是 `wa`，相同为 `notReproduced`。无参考、未认可和 AI 草稿均为未验证，运行失败、超时、取消分开处理。显示上限内的 WA 使用比较器规范化文本和 04 的差异游标，原文仍供预览和采纳。超出预览上限时保留首差与片段，不能采用片段。
- `commands.js` 将 `registerStress` 返回的复测入口绑定在当前窗口。参考路径和游标对应的比较器留在宿主，未暴露接收文件路径或输入的公开命令。审阅当前两份源码后，`StressSession.reproduce` 直接运行输入。失败记录沿用 `kind=input`，以 `inputOrigin=ai` 表示没有生成器，重跑与缩减保留来源。AI 参考草稿的 `draft` 标记和旧草稿名会阻止通过历史导入可信答案。历史分析只带入摘要匹配的源码。

## 多程序本地执行

调用方通过 `core/judge.withProgramTask(options, use)` 打开一个任务。控制器从宿主读取工作区信任状态，传入 `trusted: true` 才能启动。AI 生成的代码须先完整展示并由用户确认当前版本。编译参数来自 `judge.buildCompileOptions(language, settings)`，不能接受页面或模型指定的任意命令。以下示例中的 `programs` 保存三个已确认的 `{ language, sourceCode, compileOptions }` 快照。

```js
await judge.withProgramTask({ trusted, signal, timeoutMs, memoryLimitMB }, async task => {
  for (const role of ['actual', 'reference', 'generator']) {
    await task.prepare(role, programs[role]);
  }
  for await (const seed of inputs) {
    const result = await task.round(async run => {
      const generated = await run('generator', seed);
      if (generated.verdict !== 'OK') return { generated };
      const reference = await run('reference', generated.stdout);
      if (reference.verdict !== 'OK') return { reference };
      const actual = await run('actual', generated.stdout);
      return { reference, actual };
    });
    await consume(result);
  }
});
```

每个任务在系统临时目录下独立创建目录，三个角色各用自己的子目录。相同角色重复准备时按源码全文、语言、有效标准和有序附加参数复用。更换快照先废弃旧产物，编译失败后不能回退执行。每次运行启动新进程，同一角色的工作目录在各轮间保留。准备和轮次须串行，轮内也要逐次等待。评测器只保存当前三份快照和产物，逐轮交给调用方，结束后不保留缓存或写入进度。

| 范围 | 时间上限 | 数据上限 |
| --- | --- | --- |
| 单个程序 | 编译 15 秒，单次运行 `timeoutMs` 默认 5 秒，可设 200 到 15000 毫秒 | 源码、输入、标准输出、标准错误各 2 MiB |
| 一轮 | `roundTimeoutMs` 最多 45 秒 | `roundOutputBytes` 最多 12 MiB |
| 整项 | `taskTimeoutMs` 最多 60 秒，含准备和等待输入 | `taskOutputBytes` 最多 16 MiB，含编译输出 |

轮次和任务预算默认取上限，按两个输出流的原始字节累计。运行内存 `memoryLimitMB` 默认 256 MiB，范围 64 到 2048 MiB。多轮运行在 Windows 限制作业提交内存（含启动器），支持 `ulimit -v` 的 POSIX 系统限制每进程虚拟内存，Java 单独限制堆。不同系统的内存口径有差异。

`run` 返回 `role`、`verdict`（`OK / RE / TLE / OLE`）、输出、退出码和耗时。`OK` 只表示正常退出。编译失败或预算耗尽抛出 `judge.ProgramError`，按 `stage`（`compile / run / round / task`）和 `verdict`（`CE / TLE / OLE`）处理。取消保留原始信号原因，默认是 `AbortError`。回调返回、抛错或被取消后，已取得的运行句柄失效。普通 `withCompiledProgram` 和 `handleRunBatch` 共用准备和回收逻辑，保留逐例回调、批量返回及单独截断标准错误的行为。

## 自动对拍调度

`commands.js → controllers/stress.js → application/stress.js → core/judge.withProgramTask`。每窗口通过 `ports.stress` 建一个 `StressSession`，不持有 Store 或计分接口。仅在确认导入反例时调用 `appendTests`。独立面板 `att.stress.open` 和六个原生命令 `att.stress.start`、`pause`、`resume`、`stop`、`replay`、`showFailure` 共用该控制器。只读 `att-stress` 文档保留发起时的题目身份，关闭审阅标签即取消对应任务。

- `Context` 按窗口持有 `StressPanel`。面板用 `page` 和 `WebviewSession` 加载 `media/output-diff.js`、`stress.js`、`stress.css`。页面只提交动作、角色、选择方式、配置、记录编号和差异游标等。文件路径来自宿主当前源、原生对话框或所选历史记录，宿主按 `epoch` 和运行状态拒绝重复及迟到消息。运行进度只含摘要，详情原文用 `textContent`，差异片段由共享组件转义。源码只进审阅文档。
- `application/stress-setup.js` 生成内置模板、校验文件选择和参数、投影脱敏摘要。用户确认模板正文后才用 `createText` 以 `wx` 创建文件。运行前通过 `preparePrograms / checkPrograms` 核对路径、文件标识、内容和版本，包括生成器与两解的冲突。题目身份和内存限制按待测文件重新解析。关闭独立文件模式仍能按路径保存反例，不创建题目。
- 控制器从配置和审阅开始互斥。关闭面板取消面板发起的任务，原命令任务可继续，关闭审阅、切题、切库或停用取消两类任务。切题保留显式选择以便依次取当前源，切库或关闭面板清空选择。停用由 `TaskScope.dispose()` 等待执行目录和进程回收。重新打开不会接收上一个面板的完成结果。

控制器检查信任，调用 `preparePrograms(readSource, file, referenceFile, generatorFile)` 获取三份快照，展示后由用户确认，调用 `checkPrograms` 再核对。应用层再次检查独立性，从宿主设置生成编译参数。只给已确认的本地程序调用以下入口。

```js
const { StressSession } = require('./src/application/stress');
const session = new StressSession();
const options = {
  trusted, programs, settings, signal, onEvent,
  problem: { key: target.key, id: target.problem.id, memory_limit: target.problem.memory_limit },
  config: { seed: 42, size: 100, rounds: 5, timeoutMs: 2000, mode: 'cph', stopOnFailure: true },
};
const result = await session.start(options);
// 单轮探测与重放走同一只读入口，宿主须重新确认当前快照。
const replay = await session.replay(confirmedOptions, 3);
```

- `core/stress.roundParameters` 直接由主种子和轮次计算 32 位派生种子，协议和可运行示例见 [README](../README.md#自动对拍与指定轮次重放)。每次任务只准备三份产物，轮内按生成器、参考解、待测解串行执行。生成器失败或输入无效时两解为 `SKIPPED`。参考失败仍跑待测，只有两解正常输出时才调用 03 的 `compareOutputs`。多程序执行若遇非法 UTF-8，保留未截断 stdout 的原始字节 `invalidUtf8Base64`，不比较解码替换文本。
- `session.pause()` 请求暂停，`resume()` 可以撤回请求或唤醒等待，`stop()` 触发中止。编译后及每轮前检查暂停，等待也受整项截止时间约束。重复启动拒绝至进程和目录回收完成。切题、切库、关闭审阅或停用取消 `TaskScope.run('stress', …)`，回调还要通过 `capture()` 检查。用户主动终止则保留已完成轮与首错。
- `onEvent` 同步接收 `start` / `replay`、`pausing`、`paused`、`running`、`stopping`、`round`、`progress`、一次 `firstFailure` 及 `finish`。轮次开始和普通进度分别以 150 毫秒节流，首轮和末轮结果立即报告。用 `id` 关联任务，`round` 是实际轮号，`roundSeed` 是本轮种子，`recent` 含最近完成轮的判定、有限诊断和双方耗时。页面本地补间计时。`completed = passed + failed`，`total` 在重放时为 1。编译失败和中断的未完成轮不增加计数。
- `finish` 和返回值含 `state`（`completed / stopped / cancelled / error`）、`timeMs`、`firstFailure`、`lastRound` 与终止错误 `terminal`。跑满后仍需检查失败数。`firstFailure` 在首次错误时固定，含题目键与 ID、程序名和版本、配置、轮次参数、原始输入、三角色记录、阶段、判定、耗时及适用的首差。角色记录沿用执行层的 `verdict / time / stdout / stderr / code / signal / truncated`，编译错误单列 `error`。后续预算错误只更新 `terminal`。

### AI 对拍草稿与失败分析

- `media/stress.js` 的生成、单角色重生成和执行共用面板配置。`stress-panel.js` 检查信任、面板代次、空闲状态和草稿修订号，通过 `settingsFor` 验证参数。按范围造例调用 `runAi('generateTests')` 打开已有的边界配置，保留待审候选，不直接生成、导入或执行。
- `controllers/stress.js` 通过 `application/ai-stress.js` 复用 `candidateProblem`、模型端口和任务信号。`core/ai.parseStressPrograms` 限制原始响应为 256 KiB，严格核对角色与语言，检查围栏和 NUL。手动修改每份最多 2 MiB。只有有效响应才替换对应快照。生成中禁止从面板启动，取消、切题、切库和关闭都会使迟到响应失效。
- 草稿只保存在宿主内存中。勾选角色、应用修改或生成成功会递增修订号。每次运行都展示完整快照，只有本次只读预览的原生确认有效。确认后复查题目来源、当前待测路径、所有磁盘程序的身份和版本、选中的草稿及修订号，随后调用 `StressSession`。不持久化执行许可。
- `counterexamples.makeRecord` 只保存程序元数据及运行记录。`trialReference` 兼容旧草稿名，允许显示差异，同时禁止把试跑输出视作可靠答案。`replayWithDrafts` 按角色、语言和摘要匹配已勾选草稿，跳过原始输入重跑不需要的生成器，不会读取草稿占位路径。
- 反例详情显式请求分析时，按宿主选中记录取材，忽略页面传入的源码和输出。仅附与记录一致的可用源码。模型响应按摘要、事实、推测及可疑位置、验证建议校验，使用文本节点展示。分析只更新当前记录的临时视图，失败或取消保留原件。

### 按规模比较性能

- `application/stress-setup.settingsFor` 只接受数值配置和枚举。可选 `sizes` 由 `core/stress.stressConfig` 检查 2～12 个不同规模、范围和总轮数，排序后冻结。第 `r` 轮取 `sizes[(r - 1) % sizes.length]`，单规模仍用 `size`。主种子协议不变，历史校验与跳轮重放共用 `roundParameters`。
- `application/stress.StressSession` 仅在整轮完成后调用 `core/stress-performance.createPerformance` 返回的累积器。每轮更新总计及相应规模各一个桶。仅 PASS 且双方进程 `time` 均为非负有限数才成对计入。超时、错误、缺失分角色计数，生成失败和 WA 另计。零样本时平均、极值和合计返回 `null`。空间随规模数增长，与轮数无关。
- 事件和最终结果的 `performance` 包含 `all`、`groups`、`wallMs` 与 `phases`。单调时钟分解准备与编译、生成、参考、待测、暂停等待和其他开销，包含失败和中断。表内 `roundMs` 只累计完成轮的墙钟。进程统计直接用执行层返回值，未引入内存限额字段或改变普通判题计时。
- `progressFor` 向面板提供统计快照。`media/stress-performance.js` 每 150 ms 合并刷新 SVG 和表格，暂停、结束和清空立即生效。重放只展示目标规模。无样本不连线，不保留逐轮输出或向成绩与题库写入性能数据。

### 反例记录与复现

- `application/counterexamples.js` 的 `scopeFor` 对工作题的编号和来源计算摘要，多语言解共享历史。独立文件使用含路径和来源标识的目标键。控制器在 `firstFailure` 同步调用 `makeRecord` 与 `saveRecord`。生成器输出只保留一份 `input`，角色信息保存路径、语言和源码版本，标准错误及诊断脱敏后限长，程序源码不入库。
- `infrastructure/storage/counterexamples.js` 在当前库 `counterexamples/` 内按题目摘要、时间和任务 UUID 分文件。题库锁内先原子写入新条目，再按时间回收，单题 20 条或 64 MiB，全库 200 条或 128 MiB。读取核对格式版本、文件身份、内容摘要与参数。摘要用于发现损坏，不能证明程序可信。写入失败保留最近一份内存副本，损坏文件不覆盖。
- `history(root, scope)` 返回 `{ records, damaged }`。每条记录含 `id / parentId / kind / savedAt / config / params / programs / input / generator / reference / actual` 等。详情按 `config.mode` 从两份原始输出重算差异，复用 `application/output-diff.js` 的游标。页面连续导航只传新差异。历史动作不能提交路径、输入或答案。
- `StressSession.reproduce(options, round, input)` 校验完整输入，仅准备并运行已确认的参考解与待测解。`replay(options, round)` 按种子运行三份程序。两者均走原任务的取消、超时和输出预算。复现从首错事件或成功的末轮另存一次，记录来源、版本变化和适用的输入一致性结果。
- `reviewTest` 排除无效输入、参考异常、非法编码和超限，复用 `candidateReview / selectedTests` 检查冲突、容量与版本，并绑定参考解版本。确认前后校验目标、未保存草稿和面板代次，沿用 `saveTests(..., appendOnly=true)` 在写锁内复查原记录和来源。切库后本窗口的对拍需等重载。

### 从反例附加调试器

- `media/stress.js` 和 `stress-panel.js` 沿用历史消息的代次与选中编号。仅将宿主持有的已保存记录交给 `controllers/stress.js` 的 `debugSelected`。原记录与缩减记录按各自的 `input` 执行，不查找父记录替换输入。复用同一窗口的 `stress` 任务、只读预览与停止操作。
- `application/counterexample-debug.js` 核验信任、当前路径、来源摘要、语言、未保存状态、磁盘原文和记录版本。每次完整展示源码并独立确认，随后在准备、编译和附加后重查文件身份和版本。只有 `startDebugging` 成功且出现带本次随机标识的会话才放行。终止按会话 ID 匹配，不调用无参数的全局停止。
- `infrastructure/debug-target.js` 创建私有临时目录。Python 以隔离模式从扩展加载 debugpy，监听回环随机端口，等待客户端和放行文件后用原文件名执行快照。Windows C/C++ 在临时目录编译调试副本，GCC 通过调试信息映射回原路径。固定的启动器用 `CREATE_SUSPENDED` 创建子进程，`cppdbg` 使用 GDB 附加到这个进程，再恢复主线程。
- 两种路径通过 `core/judge.js` 复用评测器的 `runCommand`、环境白名单、输出限制、Windows Job 或 POSIX 进程组。输入仅走 stdin，握手文件只承载端口或进程号及放行信号。取消、退出和错误均回收监听器、子进程和临时目录，停用通过 `trackCleanup` 等待回收。调试器和本地程序具有用户权限，受限运行不提供安全沙箱。

### 约束内缩减

- `media/shrink.js → stress-panel.js → controllers/stress.js` 复用当前记录、面板代次和唯一的 `stress` 任务。历史动作 `shrink` 只取格式、数值约束与双预算。控制器手选可选的本地缩减器，完整展示并复核源码快照，切题、切库、关闭面板或审阅使在途任务失效。手动取消中断程序并放弃结果。
- `core/shrink.js` 的 `shrinkConfig` 限定数值和格式，`parseArray` 验证首行长度、元素个数及范围，`reduceArray` 逐次试删连续块、单元素，并二分试探数值。只有回调接受才更新搜索起点。非单调错误可能遗漏更小的解。
- `application/shrink.js` 的 `shrinkFailure` 用 `prepareSnapshots` 固定程序和编译选项，按原记录的单次限时与比较模式调用 `evaluate`。同一 `withProgramTask` 复用产物、任务截止时间、输出预算与取消清理。自定义程序占用空闲生成器槽，按 [check 和 next 协议](../README.md#在约束内自动缩减失败输入) 执行，历史中的原生成器不参与。每个接受项必须两次输出逐字一致且同为 WA，原件另与保存输出核对。只保证声明约束内的有限次复现。
- 原件计入尝试。两次复核完成之前不发布新最佳。次数或整项时间耗尽可保留已验证的改进，取消、参考失败、重复结果漂移或自定义校验失败不产生新记录。进度只含限长输入预览、计数和时间。成功时 `makeRecord` 创建 `kind=shrink` 的独立记录，保留生成器来源、`parentId`、`originalId` 和 `reduction` 说明，复用原文重跑、复制、差异和确认追加。写入缩减记录及其后续复现时，回收优先保留原件及直接来源，合计超额则拒写新条目。

## 输出比较与差异位置

`core/judge.runTests` 和旧 `engine/services/evaluator.handleJudge` 都调用纯函数 `core/output-comparison.judgeOutput`。运行正常时，`case.pass` 直接取 `case.comparison.equal`，`case.expected` 和 `case.actual` 继续返回规范化文本。超时、标准输出超限、异常退出或 stdout 含非法 UTF-8 时 `pass` 为假、`comparison` 为 `null`。编译失败、整组停止和首个失败用例的优先级沿用原判题流程，合法的 U+FFFD 仍按正常文本比较。

`handleJudge` 复用 `handleRunBatch` 的循环，将 `slotIndex` 转回 `id`。编译后开始计时，每例最多使用整组剩余时间。达到 60 秒时返回 `stopped: 'TLE'`，保留的两路输出合计超过 16 MiB 时返回 `stopped: 'OLE'`。字节数取自解码前的缓冲区，截断多字节字符不增减额度。调用方先检查 `stopped`，此时 `results` 仅含此前完成的用例。

对拍和反例工具可直接复用以下 Node 入口。普通判题的 `case.comparison` 也支持相同的导航方法。

```js
const { compareOutputs } = require('./src/core/output-comparison');
const result = compareOutputs('1 2 3 4 5', '1 2 8 4 6', { mode: 'cph' });
const first = result.firstDifference;        // 第 1 行第 5 列，3 与 8
const next = result.nextDifference(first);   // 第 1 行第 9 列，5 与 6
```

- `cph` 去掉行末 ASCII 空格和 Tab，再忽略首尾空行。`strict` 保留空白。两者均把 CRLF、CR、LF 统一为 LF，不折叠行内空白，不做数值容差或 Unicode 规范化。可传 `runTests({ …, comparisonMode: 'strict' })` 或 `handleJudge` 的 `overrides.comparisonMode`。
- `firstDifference` 在相等时为 `null`。`nextDifference()` 默认从首差之后继续，也可以传入同次比较的上一处差异，末尾返回 `null`。`kind` 为 `changed`、`missing` 或 `extra`，缺少和多余以实际输出为准。缺口一侧片段为空，`eof` 区分原文末尾与中途缺口。
- 每处差异的 `expected` 和 `actual` 分别给出原文 `line`、`column`，从 1 开始，列按 Unicode 码点计数，Tab 和单个补充平面字符各占一列，组合标记单独计列。`rawOffset` 与 `offset` 分别是原文和规范化文本从 0 开始的 UTF-16 下标。`end` 给出不含在内的结束位置。换行映射到原分隔符起点，EOF 映射到原文末尾。
- 判等比较完整规范化文本。差异按需向前扫描，行对齐最多查看 4096 个 UTF-16 单元、64 行，行内最多前瞻 64 个码点。重复文本可能有多种对齐方式，不保证最短编辑序列。`fragment` 最多保留 64 个规范化码点，`truncated` 表示片段截短，与运行超限无关。
- 原文和映射随宿主的比较对象保留。序列化 `comparison` 只传 `mode`、`equal` 和 `firstDifference`。后续定位使用宿主仍持有的同次结果，不能从去空白后的文本重建原始行列。

### 测试侧栏的差异导航

- `application/output-diff.js` 的 `selectionOf(case)` 仅为正常退出且比较失败的用例提供 `{ cursor, number, point }`。`WeakMap` 按比较器实例保存当前位置，不在题库或草稿中持久化。初次取 `firstDifference`，`nextSelection` 在同一实例上调用 `nextDifference(point)`，末尾循环。无需预先计算全部差异。普通测试和反例面板都复用这套差异组件。
- `controllers/views.buildTestsViewState` 将选择放入 `case.diff`。`media/output-diff.js` 公开 `window.ATTOutputDiff.render({ expected, actual, diff }, options)`、`change(options, action)` 和 `center(container)`，依赖公共页面的转义工具和 `webview.css`。传入规范化的两侧文本，按 `offset` 取窗口，按原文行列标注。容器挂载后将焦点字符滚到可视区。布局、空白和展开范围均为调用方的临时状态。普通测试和反例面板均已接入。
- `media/tests-view.js` 对导航、复制和找错发送 `difference` 消息，仅携带动作、题目键、用例下标和宿主游标。控制器根据当前结果和保存状态复核。导航只回传一处，页面复核旧游标后仅更新对应差异区。编辑立即撤下结果并通知宿主取消分析，原有草稿协议继续生效。
- 复制与找错共用 `formatDifference`。找错沿用 `runAi` 和 `debugMessages`，省去题面中的测试数组，附加所选用例最多 512 个 UTF-16 单元的输入前缀和有界差异上下文，边界避开代理对。单独的 `diffDebug` 任务由通知、题面和测试视图关闭、切题、切库或停用取消。写回前复核选中差异、请求身份和当前源码。结果仅供阅读。

## 数据格式

- `problems.json`：`Problem[]`，`Problem` 含 `id/title/difficulty/tags/description/input_format/output_format/constraints/time_limit/memory_limit/source/source_url/tests`，以及整理字段 `customTitle`（用户改名标记）/ `category`（自定义分类）/ `listKey…listFolder`（题单）/ `collections`（额外题单）/ `folderId`（自定义文件夹归属）。
- `folders.json`：`[{ id, name, parentId, scope, createdAt }]` 自定义文件夹树（`parentId` 为空 = 顶层；`scope` 为空 = 全局顶层，否则为网站来源 id 如 `nowcoder`，显示在「按网站来源分类」树的对应来源下）；磁盘目录镜像为 `<库根>/work/[来源名/]<一级>/<二级>/.../<id>_<slug>/`，由 `Store.folderSegments / folderDiskDir / workDirFor` 计算，重命名或移动时由 `application/organization.js` 在编辑器移动前后核对最新记录，`infrastructure/storage/work-tree.js` 检查路径、执行移动及空目录清理。控制器刷新快照并按设置维护 ATT 生成的 `.cph` 缓存。
- 默认分类方式为 `origin`（网站来源 › 比赛 / 题单 › 题目），来源节点图标取自 `resources/icons/sites/<site>.png|svg`；`lists.json` 注册表中的名称覆盖比赛 / 题单显示名（`problem-origin.originOf(problem, lists)`），重命名比赛 / 题单时同步改名磁盘题单文件夹。
- `progress.json`：`{ problems: { [id]: { solved, attempts, solvedAt, solvedDate?, lastVerdict, lastAt, title } }, runs: [{ problemId, title, verdict, passed, total, timeMs, language, at, date, firstSolveUnverified? }], migrations?: { [来源标识]: 迁移报告 }, activity: { 'YYYY-MM-DD': { runs, solved } } }`（详见 `src/core/store.js`）。
- `.cph/.<base>_<md5(abs)>.prob` 与 CPH 使用相同的路径算法，ATT 自己创建的快照另含 `attSnapshot`。内容变更或没有快照标记时跳过写入。
- `standalone/<文件名>-<路径摘要>.json` 保存 `{ filePath, tests }` 或恢复跟随标记 `{ filePath, followCph: true }`。`<stem>.att-tests.json` 保留为旧版只读来源。`kouhu-history.json` 存储最近 20 条口胡记录。

### 迁移与首过统计

`att.migrateLibrary` 经 `application/library.js` 调用 `core/library.js` 的 `migrateLibrary`。`mergeProblems` 按原题 URL 建立旧编号到目标题号的映射，无链接题只在同一来源重试时复用原编号对应的记录。来源标记与进度一同保存，缺失的报告可由标记恢复。

- `recordRun` 在首次通过时同时保存 UTC 时刻 `solvedAt` 和记分机的本地自然日 `solvedDate`。复刷、迁移共用 `retainRecentRuns`，淘汰旧版首过明细前先把可核实的日期留在题目进度中。
- `core/progress-analysis.js` 的 `analyzeProgress` 只读分析单库。仅在尝试数与完整有效的明细相符时，迁移才能用最早 AC 纠正错误的首过时刻。校准遇到原首过时刻与明细矛盾仍保留汇总。
- 首过归属优先用对应 AC 的 `date`，其次用同一时刻的 `solvedDate`，旧库显式记录数字时区偏移时可沿用其中的日期。只有 UTC 时刻时不按迁移机时区推算。当天首过数不足、其他题目已占满明细或日期无法核实时保留计数，在迁移报告的 `unresolvedFirstSolves` 中列出待核对的重复题号。
- `mergeProgress` 在加总前分别分析两库，按映射后的题号保留最早通过时间和最近有效结果。独立尝试相加，只从能核实的重复首过中扣除较晚的一次。明细按目标题号改写、按时刻排序并保留最近 `MAX_RUNS` 条，长期日汇总独立保留。
- `att.getActivityHeatmap` 与训练中心的 `trainingState` 都由 `core/activity.js` 的 `activityHeatmap` 汇总本地日、月、年数据。激活、打开题库和查看统计不会触发迁移校正。

### 历史校准和恢复

- `att.calibrateTraining` 经 `controller-ports.js` 调用 `controllers/calibration.js`。原生选择列表显示只读预检、备份列表和独立确认，确认默认取消。任务绑定当前题目、窗口和全局目录配置，切库或释放窗口使未完成操作失效。成功后 `Context.refreshTree` 同步刷新训练中心。
- `core/calibration.js` 的 `analyzeCalibration` 复用 `analyzeProgress` 的已入账首过。按 `localRunDay` 分组，缺日期时只接受带明确数字偏移的时间。合并前无法确认首过归属的 AC 明细带有 `firstSolveUnverified`，防止新题号和合并后的尝试数把存疑记录变成可扣的复刷。仅当该日尝试全部可查、首过可核实且能定位多计的题号时，建议扣减 `activity[date].solved`。不同题同名、正常复刷和独立尝试均保留。缺明细和矛盾项单列，`summarize` 计入未修改日期的原汇总。
- `application/calibration.js` 的 `preview` 在闭包内保存原字节和文件版本。确认后在 `Store.transaction` 写锁内复核目录身份、文件版本和内容。`infrastructure/storage/progress-backups.js` 排他创建备份，落盘后回读并校验 SHA-256，再由 `JsonRepository.writeSnapshot` 检查版本、沿用仓储提交和文件替换。预览不推进仓储缓存版本，容错回调也不能把坏文件变成空进度。
- 恢复时核对备份所属目录、校验和及上次写入结果的整文件摘要，只允许指定日期的首过数有差异。锁内再次核对备份，备份当前进度后按原字节恢复。冲突时停止，不自动合并新增记录。摘要用于完整性检查，不能验证备份来源的可信性。

## 构建与打包

- `scripts/build.js`：esbuild 打包 `src/extension.js` → `dist/extension.js`（`platform: node`、`format: cjs`、`external: ['vscode']`、`target: node18`）。`src/engine` 内所有依赖（含 `http-client` 等）都会被打进单文件，运行时不需要 `node_modules`。
- `scripts/package.js`：先构建，再调用 `@vscode/vsce` 的 `createVSIX`（`dependencies: false`），按 `.vscodeignore` 仅打入 `dist/`、`media/`、`resources/`、`package.json`、`README.md`、`CHANGELOG.md`、`LICENSE`、`docs/`。
- `scripts/test.js` 枚举仓库测试。`scripts/smoke.js` 与 `scripts/host-suite.js` 在独立配置的 VS Code 中运行。[验证步骤及边界](VERIFICATION.md)。
- `scripts/vsix.js` 的 `packageSources()` 列明可交付的入口、静态资源、许可证和文档，字体从 KaTeX 样式表的引用推导。新增资源时同步更新这份清单和 `.vscodeignore`。打包前用 vsce 的无依赖文件列表检查差集、重名和缺失。打包后核对 ZIP 条目、扩展标识、发布者、版本以及未改写文件的字节。仓库里的本地验收记录和交接不随包分发。
- `scripts/smoke.js` 在双窗口退出后调用迁移服务，再让空窗口从同一份进度执行校准。`scripts/host-suite.js` 断言扩展实际加载路径、激活、贡献命令和面板。`npm run test:vsix` 重新构建入口并核对后加载临时解包目录。`node scripts/smoke.js --install-vsix <绝对路径>` 在独立用户目录中调用桌面 CLI，通过视图激活安装版，只有空测试驱动使用开发路径。专项 Webview 探针及模拟对话框只注入开发副本。

## 来源与许可证拼接

- `src/core/*`、`src/extension.js`、`src/context.js`、`media/webview.*` 等为本项目原创，GPL-3.0-only。
- `src/engine/` 及从中拆出的平台、网络、进程实现含迁自 [att-web](https://github.com/wait-yyy/att-web) 的代码，保留其 MIT 版权与许可声明（`docs/LICENSE-att-web.txt`）。
- `media/rich-text.js`、`media/vendor/**` 为 att-web 所用或上游 MIT 库（markdown-it、KaTeX），许可证随 `media/vendor/` 分发。
- 设计参考 [cph-add-tool](https://gitcode.com/2403_86825600/cph-add-tool)（GPL-3.0）与 CPH 的协议/缓存格式。
