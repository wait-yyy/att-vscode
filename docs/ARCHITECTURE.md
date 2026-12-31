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
│  ├─ core/                     纯逻辑，不依赖 vscode，可 node --test
│  │  ├─ companion.js           Companion 载荷 → 题目；爬取输入解析；导入归一化
│  │  ├─ workspace.js           .att/work 工作目录、独立文件模式、.cph 缓存
│  │  ├─ judge.js               语言识别、编译选项、runTests / compileOnly
│  │  ├─ diagnostics.js         编译/运行错误 → 行列诊断
│  │  ├─ store.js               problems.json / progress.json / folders.json / 打卡统计
│  │  ├─ statement.js           题面 Markdown、输出归一化、verdict
│  │  └─ ai.js                  AI 提示词构造与调用封装
│  └─ engine/                   从 att-web 迁入（MIT，见 docs/LICENSE-att-web.txt）
│     ├─ index.js               统一导出
│     ├─ services/              evaluator / codeforces / luogu / translator / llm / kouhu
│     └─ utils/                 http-client / html 解析 / rich-text / 转义等
├─ media/                       Webview 静态资源（webview.js/css、rich-text.js、vendor/）
├─ resources/kouhu/SKILL.md     口胡生成审查规则
├─ scripts/                     build.js（esbuild）、package.js（vsce）、make-icon.py
├─ test/                        node --test：core.test.js、server.test.js
└─ docs/                        CPH-PARITY.md、ARCHITECTURE.md、LICENSE-att-web.txt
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
   └─ companion-server.js           → 127.0.0.1:27121
```

- **`src/core/*` 与 `src/engine/*` 不 require `vscode`**，因此全部逻辑都能在普通 Node 下用 `node --test` 直接测试（`test/core.test.js` 会真实调用本机 `g++` / `python` 验证 AC/WA/CE/TLE）。
- **Webview 只通过 `postMessage` 与宿主通信**：前端发 `ready / run / compile / saveTests / ai / kouhu / submit / refetch / openFile / openExternal / statementZoom / command / applyCode / copy`；宿主回 `state / result / tests / toast / busy / ai / showTab`。题目面板只保留「题面 / AI 助手」标签；侧边栏「测试」视图通过 `state` 接收当前题目、用例、完整运行结果与最近一次 OJ 提交结果（`Context.lastSubmit`），运行结果只渲染汇总卡片，各测试点的状态 / 耗时 / 失败时的实际输出与 stderr 直接并入对应测试卡片，避免重复展示输入与期望输出，WA 提交时前端渲染特殊抖动高亮卡片。题面字号缩放由前端维护 `statementZoom`（70%–220%，写入 `#tab-statement` 的 `--stmt-scale` CSS 变量）并回传宿主保存到 `globalState`，状态消息中的 `statementZoom` 用于面板重开时恢复。
- **判题流程**：`Context.runTests` 读取当前目标（工作目录或独立文件）→ 落盘源码与测试 → `judge.runTests`（编译一次，逐测试点运行、墙钟超时、进程树清理、输出截断 2MB、输出归一化比较）→ `Store.recordRun` 记录进度 → 推送完整结果到侧边栏「测试」视图并更新状态栏；`Context.submitAuto` 在提交、轮询、判定各阶段通过 `setSubmitState` 把 OJ 状态同步到侧边栏。
- **独立文件模式**：`Context.resolveTarget(uri)` 根据文件路径判断它属于某个 `.att/work/<dir>`，还是独立的 `.cpp/.py/...`；后者通过 `core/workspace.readStandalone` 读取同目录 `.cph` 缓存、`<stem>.json`、`<stem>.md`、`<stem>.att-tests.json`。
- **Companion 流程**：`POST` → `core/companion.companionToProblem` → `Store.upsertProblem` → 60ms 后刷新树、按 `autoOpen` 打开题目（`scaffoldWorkdir` + 面板）；Codeforces / 洛谷题目再异步 `enrichProblem`（爬虫 + 翻译 + 写回题面并刷新缓存）。

## 数据格式

- `problems.json`：`{ version, problems: Problem[] }`，`Problem` 含 `id/title/difficulty/tags/description/input_format/output_format/constraints/time_limit/memory_limit/source/source_url/tests`，以及整理字段 `category`（自定义分类）/ `listKey…listFolder`（题单）/ `collections`（额外题单）/ `folderId`（自定义文件夹归属）。
- `folders.json`：`[{ id, name, parentId, scope, createdAt }]` 自定义文件夹树（`parentId` 为空 = 顶层；`scope` 为空 = 全局顶层，否则为网站来源 id 如 `nowcoder`，显示在「按网站来源分类」树的对应来源下）；磁盘目录镜像为 `.att/work/[来源名/]<一级>/<二级>/.../<id>_<slug>/`，由 `Store.folderSegments / folderDiskDir / workDirFor` 计算，重命名或移动时由 `Context` 同步改名磁盘目录、清理变空的旧父目录并重建 `.cph` 缓存。
- 默认分类方式为 `origin`（网站来源 › 比赛 / 题单 › 题目），来源节点图标取自 `resources/icons/sites/<site>.png|svg`；`lists.json` 注册表中的名称覆盖比赛 / 题单显示名（`problem-origin.originOf(problem, lists)`），重命名比赛 / 题单时同步改名磁盘题单文件夹。
- `progress.json`：`{ problems: { [id]: { solved, attempts, solvedAt, lastVerdict, lastAt, title } }, runs: [{ problemId, title, verdict, passed, total, timeMs, language, at }], activity: { 'YYYY-MM-DD': { runs, solved } } }`（详见 `src/core/store.js`）。
- `.cph/.<base>_<md5(abs)>.prob`：与 CPH 相同的 JSON 字段；路径与哈希算法见 `src/core/workspace.js#cphCachePathFor`。
- `<stem>.att-tests.json`：独立文件模式的测试覆盖 `{ tests: [{input, output}] }`。

## 构建与打包

- `scripts/build.js`：esbuild 打包 `src/extension.js` → `dist/extension.js`（`platform: node`、`format: cjs`、`external: ['vscode']`、`target: node18`）。`src/engine` 内所有依赖（含 `http-client` 等）都会被打进单文件，运行时不需要 `node_modules`。
- `scripts/package.js`：先构建，再调用 `@vscode/vsce` 的 `createVSIX`（`dependencies: false`），按 `.vscodeignore` 仅打入 `dist/`、`media/`、`resources/`、`package.json`、`README.md`、`CHANGELOG.md`、`LICENSE`、`docs/`。
- 未发布到 VS Code Marketplace 之前，`.vsix` 通过 GitHub Release 分发。

## 来源与许可证拼接

- `src/core/*`、`src/extension.js`、`src/context.js`、`media/webview.*` 等为本项目原创，GPL-3.0-only。
- `src/engine/**` 迁自 [att-web](https://github.com/wait-yyy/att-web)（MIT），保留其版权与许可声明（`docs/LICENSE-att-web.txt`）。MIT 代码并入 GPL-3.0 项目是兼容的。
- `media/rich-text.js`、`media/vendor/**` 为 att-web 所用或上游 MIT 库（markdown-it、KaTeX），许可证随 `media/vendor/` 分发。
- 设计参考 [cph-add-tool](https://gitcode.com/2403_86825600/cph-add-tool)（GPL-3.0）与 CPH 的协议/缓存格式。
