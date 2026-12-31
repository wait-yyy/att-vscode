# 架构说明

## 目录结构

```
att-vscode/
├─ package.json                 扩展清单（命令、菜单、快捷键、配置）
├─ src/
│  ├─ extension.js              activate / deactivate、CodeLens、事件监听
│  ├─ context.js                核心编排：状态、题目打开、运行、AI、爬取、Companion
│  ├─ commands.js               注册全部命令（att.*）
│  ├─ panel.js                  题目面板（WebviewPanel）与 CSP / 资源注入
│  ├─ tree.js                   侧边栏题库树（TreeDataProvider）
│  ├─ companion-server.js       Competitive Companion / cph-submit HTTP 服务
│  ├─ config.js                 读取设置与 AI 配置（含 SecretStorage）
│  ├─ library-controller.js     文件监听、切回窗口刷新、旧库迁移入口
│  ├─ tests-view.js            侧栏用例编辑与评测结果
│  ├─ kouhu-panel.js           口胡生成与历史
│  ├─ settings-panel.js        设置视图，字段定义见 settings-schema.js
│  ├─ core/                     纯逻辑，不依赖 vscode，可 node --test
│  │  ├─ companion.js           Companion 载荷 → 题目；爬取输入解析；导入归一化
│  │  ├─ workspace.js           .att/work 工作目录、独立文件模式、.cph 缓存
│  │  ├─ library.js             全局路径、迁移快照、编号映射、进度合并
│  │  ├─ problem-origin.js      网站识别与题单目录
│  │  ├─ problem-list.js        分类、过滤与排序
│  │  ├─ oj.js                  题目和批量抓取入口、语言映射
│  │  ├─ judge.js               语言识别、编译选项、runTests / compileOnly
│  │  ├─ diagnostics.js         编译/运行错误 → 行列诊断
│  │  ├─ store.js               problems.json / progress.json / folders.json / 打卡统计
│  │  ├─ statement.js           题面 Markdown、输出归一化、verdict
│  │  └─ ai.js                  AI 提示词构造与调用封装
│  └─ engine/                   从 att-web 迁入（MIT，见 docs/LICENSE-att-web.txt）
│     ├─ index.js               统一导出
│     ├─ services/              evaluator / codeforces / luogu / translator / llm / kouhu / oj-crawlers / oj-login / browser-login / oj-submit
│     └─ utils/                 http-client / html 解析 / rich-text / 转义等
├─ media/                       Webview 静态资源（webview.js/css、rich-text.js、vendor/）
├─ resources/kouhu/SKILL.md     口胡生成审查规则
├─ scripts/                     build.js（esbuild）、package.js（vsce）、make-icon.py
├─ test/                        单元测试、集成回归与离线 OJ 页面样本
└─ docs/                        使用、迁移、共存、排障、复测、版本和许可说明
```

## 分层

```
VS Code 宿主
   │  package.json contributes（视图 / 命令 / 菜单 / 快捷键 / 配置）
   ▼
src/extension.js ── 注册命令、CodeLens、监听文本/编辑器/配置变化
   ▼
src/context.js（Context）
   ├─ Store（core/store.js）        → .att/problems.json、progress.json
   ├─ core/workspace.js             → .att/work/<id>_<slug>/、.cph/、独立文件模式
   ├─ core/judge.js → engine/services/evaluator.js
   ├─ engine/services/{codeforces,luogu,translator,llm,kouhu}
   ├─ panel.js + media/webview.js   → 题面 / AI 两个标签（运行结果与 OJ 提交结果在侧边栏测试视图展示）
   ├─ tests-view.js + media/tests-view.js → 侧边栏「测试」：用例编辑、完整运行结果、OJ 提交结果（WA 特殊卡片）
   ├─ tree.js                       → 侧边栏题库
   └─ companion-server.js           → 127.0.0.1，实际端口由配置和 CPH 状态决定
```

- **`src/core/*` 与 `src/engine/*` 不 require `vscode`**，因此全部逻辑都能在普通 Node 下用 `node --test` 直接测试（`test/core.test.js` 会真实调用本机 `g++` / `python` 验证 AC/WA/CE/TLE）。
- **Webview 只通过 `postMessage` 与宿主通信**：前端发 `ready / run / compile / saveTests / ai / kouhu / submit / refetch / openFile / openExternal / statementZoom / command / applyCode / copy`；宿主回 `state / result / tests / toast / busy / ai / showTab`。题目面板只保留「题面 / AI 助手」标签；侧边栏「测试」视图通过 `state` 接收当前题目、用例、完整运行结果与最近一次 OJ 提交结果（`Context.lastSubmit`），运行结果只渲染汇总卡片，各测试点的状态 / 耗时 / 失败时的实际输出与 stderr 直接并入对应测试卡片，避免重复展示输入与期望输出，WA 提交时前端渲染特殊抖动高亮卡片。题面字号缩放由前端维护 `statementZoom`（70%–220%，写入 `#tab-statement` 的 `--stmt-scale` CSS 变量）并回传宿主保存到 `globalState`，状态消息中的 `statementZoom` 用于面板重开时恢复。
- **判题流程**　`Context.runTests` 在判题前核对当前文件与用例。优先读取编辑器内存中的代码，交给 `judge.runTests`，评测器在临时目录编译一次、逐例独立启动。输出按 UTF-8 字节限制，每个流每例 2 MiB，标准输出超限判 OLE。单例结果不计入进度。全测与取得终态的 OJ 自动提交通过 `Store.recordRun` 写入记录。OJ 提交状态由 `setSubmitState` 同步到测试侧栏。
- **独立文件模式**　`Context.resolveTarget` 先判定是否属于全局 `work/`，再读取同名题目 JSON、本地或集中 CPH 缓存、同名 Markdown。测试覆盖由 `core/workspace.js` 管理。前端发送文件标识、保存序号和编辑起点的测试版本。宿主校验目标和磁盘内容，检测到冲突会另存 `conflicts/` 并停止本次运行。
- **侧栏草稿**　保存失败时，侧栏按文件保留最新编辑并暂停自动保存。宿主按文件和失败序号暂停评测，重新解析工作目录或切换文件不会清除这一状态。重试沿用上次写入的起始版本。确认读取磁盘版本后，侧栏检查期间是否有新编辑，接受后发回 `reloadApplied`。仅匹配的回执或重新保存成功才解除暂停。草稿在本次侧栏会话结束时失效。
- **Companion 流程**　接收器校验载荷并同步写入索引，在响应后按设置打开题目并尝试 `enrichProblem`。检测到 CPH 时让出默认端口，非默认端口仅用于收题。`cph-submit` 队列只有一份，交付后清除，过期、取消或接收器停用时丢弃。详见 [共存指南](CPH-PARITY.md)。
- **多窗口**　`config.storageRoot()` 在激活时确定本机目录。`LibraryController` 监听四份索引并在窗口聚焦时重新检查。`Store.transaction` 用 `.write.lock` 协调同步读改写，索引先写临时文件再重命名。文件级替换不能保证多个文件在断电时一起提交。迁移报告与恢复流程见 [全局题库指南](GLOBAL-LIBRARY.md)。
- **网络调用**　OJ 抓取与提交由不同服务处理。HTTP 工具限制重定向与响应大小，跨来源不转发身份信息。`curl` 仅作为无凭据公开读取的备用方式。写请求不由传输层重试。取得提交回执后，查询失效保留原编号和链接。AI 通过单独的模型协议适配器和翻译服务调用。

## 数据格式

- `problems.json`：`Problem[]`，`Problem` 含 `id/title/difficulty/tags/description/input_format/output_format/constraints/time_limit/memory_limit/source/source_url/tests`，以及整理字段 `customTitle`（用户改名标记）/ `category`（自定义分类）/ `listKey…listFolder`（题单）/ `collections`（额外题单）/ `folderId`（自定义文件夹归属）。
- `folders.json`：`[{ id, name, parentId, scope, createdAt }]` 自定义文件夹树（`parentId` 为空 = 顶层；`scope` 为空 = 全局顶层，否则为网站来源 id 如 `nowcoder`，显示在「按网站来源分类」树的对应来源下）；磁盘目录镜像为 `.att/work/[来源名/]<一级>/<二级>/.../<id>_<slug>/`，由 `Store.folderSegments / folderDiskDir / workDirFor` 计算，重命名或移动时由 `Context` 同步改名磁盘目录、清理变空的旧父目录并按设置维护 ATT 生成的 `.cph` 缓存。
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
- `src/engine/**` 迁自 [att-web](https://github.com/wait-yyy/att-web)（MIT），保留其版权与许可声明（`docs/LICENSE-att-web.txt`）。MIT 代码并入 GPL-3.0 项目是兼容的。
- `media/rich-text.js`、`media/vendor/**` 为 att-web 所用或上游 MIT 库（markdown-it、KaTeX），许可证随 `media/vendor/` 分发。
- 设计参考 [cph-add-tool](https://gitcode.com/2403_86825600/cph-add-tool)（GPL-3.0）与 CPH 的协议/缓存格式。
