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
  Ports --> Ctrl["controllers · 21 个交互模块"]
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

## 数据格式

- `problems.json`：`Problem[]`，`Problem` 含 `id/title/difficulty/tags/description/input_format/output_format/constraints/time_limit/memory_limit/source/source_url/tests`，以及整理字段 `customTitle`（用户改名标记）/ `category`（自定义分类）/ `listKey…listFolder`（题单）/ `collections`（额外题单）/ `folderId`（自定义文件夹归属）。
- `folders.json`：`[{ id, name, parentId, scope, createdAt }]` 自定义文件夹树（`parentId` 为空 = 顶层；`scope` 为空 = 全局顶层，否则为网站来源 id 如 `nowcoder`，显示在「按网站来源分类」树的对应来源下）；磁盘目录镜像为 `<库根>/work/[来源名/]<一级>/<二级>/.../<id>_<slug>/`，由 `Store.folderSegments / folderDiskDir / workDirFor` 计算，重命名或移动时由 `application/organization.js` 在编辑器移动前后核对最新记录，`infrastructure/storage/work-tree.js` 检查路径、执行移动及空目录清理。控制器刷新快照并按设置维护 ATT 生成的 `.cph` 缓存。
- 默认分类方式为 `origin`（网站来源 › 比赛 / 题单 › 题目），来源节点图标取自 `resources/icons/sites/<site>.png|svg`；`lists.json` 注册表中的名称覆盖比赛 / 题单显示名（`problem-origin.originOf(problem, lists)`），重命名比赛 / 题单时同步改名磁盘题单文件夹。
- `progress.json`：`{ problems: { [id]: { solved, attempts, solvedAt, lastVerdict, lastAt, title } }, runs: [{ problemId, title, verdict, passed, total, timeMs, language, at }], migrations?: { [来源标识]: 迁移报告 }, activity: { 'YYYY-MM-DD': { runs, solved } } }`（详见 `src/core/store.js`）。
- `.cph/.<base>_<md5(abs)>.prob` 与 CPH 使用相同的路径算法，ATT 自己创建的快照另含 `attSnapshot`。内容变更或没有快照标记时跳过写入。
- `standalone/<文件名>-<路径摘要>.json` 保存 `{ filePath, tests }` 或恢复跟随标记 `{ filePath, followCph: true }`。`<stem>.att-tests.json` 保留为旧版只读来源。`kouhu-history.json` 存储最近 20 条口胡记录。

## 构建与打包

- `scripts/build.js`：esbuild 打包 `src/extension.js` → `dist/extension.js`（`platform: node`、`format: cjs`、`external: ['vscode']`、`target: node18`）。`src/engine` 内所有依赖（含 `http-client` 等）都会被打进单文件，运行时不需要 `node_modules`。
- `scripts/package.js`：先构建，再调用 `@vscode/vsce` 的 `createVSIX`（`dependencies: false`），按 `.vscodeignore` 仅打入 `dist/`、`media/`、`resources/`、`package.json`、`README.md`、`CHANGELOG.md`、`LICENSE`、`docs/`。
- `scripts/test.js` 枚举仓库测试。`scripts/smoke.js` 与 `scripts/host-suite.js` 在独立配置的 VS Code 中运行。[验证步骤及边界](VERIFICATION.md)。
- `scripts/vsix.js` 在打包后检查 VSIX 的文件列表和内容。`npm run test:vsix` 重新构建入口并与包内文件比较，通过后从临时解包目录运行宿主联测。

## 来源与许可证拼接

- `src/core/*`、`src/extension.js`、`src/context.js`、`media/webview.*` 等为本项目原创，GPL-3.0-only。
- `src/engine/` 及从中拆出的平台、网络、进程实现含迁自 [att-web](https://github.com/wait-yyy/att-web) 的代码，保留其 MIT 版权与许可声明（`docs/LICENSE-att-web.txt`）。
- `media/rich-text.js`、`media/vendor/**` 为 att-web 所用或上游 MIT 库（markdown-it、KaTeX），许可证随 `media/vendor/` 分发。
- 设计参考 [cph-add-tool](https://gitcode.com/2403_86825600/cph-add-tool)（GPL-3.0）与 CPH 的协议/缓存格式。
