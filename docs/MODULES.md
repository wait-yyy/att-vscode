# 模块与接口

下文路径以 `src/` 为起点。先从症状找到入口，再到负责数据或外部操作的模块排查。调用顺序见[数据流](DATA-FLOW.md)，新增功能见[开发指南](DEVELOPMENT.md)。

## 窗口和命令

| 文件 | 责任与调用约定 |
| --- | --- |
| `extension.js`、`commands.js` | 激活、注册命令和 CodeLens、订阅编辑器事件。`registerCommands(ctx)` 把注册结果放进扩展订阅。分屏操作优先使用命令的 URI |
| `context.js` | 组合窗口资源，显式转发原型方法。`currentTarget` 的 setter 管理目标代次和最近目标。保留方法替换能力，不在模块加载时创建全局窗口 |
| `controller-ports.js`、`application/view-ports.js` | 前者为命令、交互、迁移和窗口事件提供按方法授权的接口，后者为四个页面与题库树提供读模型和动作。变更时同时检查对应接口及装配测试 |
| `application/state.js`、`application/lifecycle.js` | `initState` 初始化状态。处理保存、工作区与配置变动。`dispose` 可重复调用，先使任务失效，再释放浏览器会话、视图、库监听、接收器、状态栏和诊断 |
| `application/tasks.js`、`infrastructure/operation.js` | 每窗口一个 `TaskScope`。`run` 分配取消信号，`capture` 返回有效性检查函数，`defer` 管理延时操作。`withSignal` 和 `taskSignal` 通过 Node 异步上下文传递信号 |
| `config.js`、`settings-schema.js` | 查询设置、模板和数据根目录，访问 VS Code 安全存储。设置页字段及输入校验由 `SETTINGS_SCHEMA`、`validateSettingsPayload` 管理 |
| `library-controller.js`、`tree.js` | 监听索引变化、窗口聚焦和迁移提示，生成树节点，处理题库操作入口 |

## 模板与算法库

- src/controllers/codeLibrary.js 注册命令并协调页面，snippet-editor.js 处理 QuickPick、编辑和补全。src/code-library-panel.js 与 media/code-library.js、css 复用 WebviewSession 和主题。
- src/application/code-library.js 维护个人快照、统计和默认关系，library-transfer.js 编排预览与导出，snippet-insertion.js 校验目标。
- src/core/code-library.js、snippet-import.js、snippet-search.js、template-variables.js 和 builtin-templates.js 定义领域规则。src/infrastructure/storage/code-library.js 提供独立存储适配器。resources/snippets/ 保存元数据与正文。

## 控制器

`controllers/` 下的函数以 `ctx` 为第一个参数。该参数是当前控制器专用的冻结接口。嵌套的服务也按方法声明。使用 `Context` 入口转发协作调用，避免控制器之间反向引用。

| 场景 | 文件 | 要维护的行为 |
| --- | --- | --- |
| 编辑器和布局 | `targets.js`、`layout.js` | `ensureTargetFor` 解析传入文件，`syncActive` 同步活动编辑器。`readSource` 优先读取打开的文档，`showSourceAndPanel` 安排分栏 |
| 题目和工作目录 | `problems.js`、`workdirs.js` | 选题、随机、打开、改名和移除。`prepareProblem` 选用已有语言，移动后更新缓存并清理空父目录 |
| 归类和移动 | `lists.js`、`folders.js`、`moves.js` | 题库过滤、分类、题单多重归属、自定义文件夹、批量移动和失败回迁 |
| 状态与页面 | `status.js`、`views.js`、`messages.js` | 树和状态栏更新，构造题面与测试两种状态，处理题面消息和外链。测试消息单独分派 |
| 评测与用例 | `testCases.js`、`judgeActions.js` | 保存、恢复、重新跟随 CPH，按版本检查冲突。全测、单测、仅编译、诊断和进度各有回写条件 |
| 收题和抓取 | `companion.js`、`crawl.js` | 配置接收器、入库、交付待提交代码。解析抓取输入，导入、翻译、刷新题面和后台补全 |
| 身份与提交 | `accounts.js`、`login.js`、`browserLogin.js`、`submit.js` | 账号选择、验证、交互式登录、自动提交、状态更新和浏览器提交。`cphSubmit` 在 `companion.js` |
| 辅助功能 | `ai.js`、`kouhu.js`、`settings.js` | 当前题目的 AI 动作、翻译、口胡生成，设置保存与重置、模板管理 |

## 应用操作

| 入口 | 写入责任 |
| --- | --- |
| `application/imports.js`、`crawl.js` | Companion 和 JSON 导入、抓取归档。`saveCrawl` 同批保存题单和题目，`mergeStatement` 按字段保留并发编辑 |
| `application/problem-edits.js`、`organization.js` | `changeCollection` 合并手动建单与归档。`changeProblem`、`changeFolder`、`renameList` 复用移动前后校验。删除用 `deletionPlan` 核对待处理的成员 |
| `application/workdirs.js`、`library.js` | 准备目录、更新快照和模板。识别旧库、逐库迁移、汇总结果。迁移底层由 `core/library.js` 完成 |
| `application/test-cases.js`、`results.js`、`translation.js` | 检查原题与用例版本、写冲突副本、登记成绩、合并未被其他窗口编辑的译文字段 |
| `infrastructure/storage/work-tree.js`、`library-watch.js`、`kouhu-history.js` | 限制移动和空目录清理范围，合并索引变化通知，管理跨窗口口胡历史 |

## 核心与持久化

| 模块 | 输入与输出 |
| --- | --- |
| `core/target.js`、`core/workspace.js` | `resolveFile(filename, root, cphSettings, standaloneSettings)` 接收文件路径和按需调用的设置函数，返回目标或 `null`。`scaffoldWorkdir` 准备源码和快照，`readStandalone` 匹配外部数据 |
| `core/store.js` | `new Store({ root, onReadError, repository })`，后两项可省。`getProblem` 和 `findBySourceUrl` 复用索引。`updateProblem(id, changes)` 合并字段，导入用 `upsertProblems`。调用方不要就地修改缓存对象 |
| `core/problem-record.js`、`core/progress.js`、`core/folders.js`、`core/work-index.js` | 分别处理题目规范化、运行记录与统计、文件夹规则、按编号索引工作目录。批量操作完成后丢弃目录索引 |
| `core/library.js`、`core/problem-origin.js`、`core/problem-list.js` | 根目录关系和迁移合并、来源和比赛归属、过滤排序与树分组。展示顺序不决定题目编号 |
| `infrastructure/storage/json-repository.js`、`files.js` | `JsonRepository` 提供 `read`、`write`、`changed`、`invalidate`、`transaction`。同目录的 `files.js` 管理路径检查、版本、排他锁和文件替换。替换存储实现时还需考虑工作目录和迁移路径 |
| `core/companion.js`、`companion-server.js` | 前者规范化题目和兼容缓存，后者接收本机请求、校验载荷、维护单份限时待取记录 |
| `core/oj.js`、`platforms/catalog.js` | `parseCrawlInput` 返回抓取计划，`parseProblemUrl` 返回单题引用。按站点定义解析输入、选择语言和操作，`catalog.crawl(services, plan, options)` 负责分派 |
| `core/judge.js`、`core/diagnostics.js`、`core/statement.js`、`core/ai.js` | 语言和编译选项、结果与诊断、题面和输出格式、AI 消息构造。编译执行和模型交互交给服务 |

## 平台和基础服务

| 文件或目录 | 职责 |
| --- | --- |
| `platforms/<站点>/definition.js`、`platforms/index.js` | 定义识别规则和能力，注册 `crawler`、`login`、可选 `submission`。`getPlatform(id)` 获取协议，未知站点不回退到其他站点 |
| `platforms/*-common.js`、各站点的 `crawler.js`、`login.js`、`submit.js` | 复用页面、登录与表单处理。站点自己解析样例、确认登录状态、构造提交和判定结果。VJudge 无自动提交模块 |
| `engine/index.js`、`engine/services/` | 保留 `codeforces`、`luogu`、`oj-crawlers`、`oj-login`、`oj-submit` 旧入口。`browser-login` 管理浏览器，`evaluator` 编译和运行，`llm`、`translator`、`kouhu`、`test-cases` 分担模型调用和解析 |
| `engine/utils/` | HTML、公式、富文本和 JSON 片段解析。`http-request.js` 转发到统一请求实现，`http-client.js` 仍负责公开资源地址检查等工作 |
| `infrastructure/network/` | `policy.js` 的 `limited` 处理排队、超时、取消和错误分类。`request.js` 负责传输、跳转、解码、大小限制和受限的备用读取 |
| `infrastructure/process.js`、`infrastructure/logging.js` | `execute` 控制评测进程、超时和终止。`Context.log` 通过 `redact` 处理输出 |

## 页面和资源

`ui/webview.js` 的 `page` 构建 HTML。`WebviewSession` 在设置 HTML 前订阅消息，持有可见性和关闭订阅。`ui-theme.js` 生成主题变量。以下前端文件位于仓库根目录的 `media/`。

| 宿主 | 前端 | 状态归属 |
| --- | --- | --- |
| `panel.js` | `webview.js`、`webview.css`、`rich-text.js` | 题面、缩放、AI。关闭时取消进行中的 AI |
| `tests-view.js` | `tests-view.js`、`webview.css` | 用例、保存回执和冲突草稿、测试结果、提交状态 |
| `settings-panel.js` | `settings.js`、`settings.css` | 字段和设置。按会话与刷新序号接收最后一次读取 |
| `kouhu-panel.js` | `kouhu.js`、`kouhu.css`、`rich-text.js` | 生成、审查、历史和写回确认。规则随 `resources/kouhu/SKILL.md` 分发 |
