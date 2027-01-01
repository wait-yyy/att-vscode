# ATT 2.0.0 架构审计

本文保存 `514ee52` 的原始观察和基线。下文代码行数、依赖图、问题优先级和测试数均为迁移前快照。`050d3a2` 的复审覆盖实际激活依赖、窗口接口、写入失败与跨进程竞争。当前目录、修复情况和验证结果请分别查阅[架构说明](ARCHITECTURE.md)、[重构报告](REFACTORING-REPORT.md)和[验证清单](VERIFICATION.md)。

## 可重复的起点

2027-01-01（本机），main、本地 origin/main 和 git ls-remote origin refs/heads/main 均为 514ee5233e6fb1523afdb298bd79a088e28699e3。工作区干净，在 refactor/att-architecture 上实施。旧交接末尾的 33c9eac 已过期。根目录已验证 VSIX 保持只读，817945 字节，SHA-256 为 6E155F0A65313CEC7AB8CB6BCA057BC69434390A4753221B12E0E77579D2C868。

Windows，Node 24.15.0、npm 11.12.1。npm run verify 构建 912142 字节，219 通过，0 失败、取消或跳过，测试阶段 16017 ms。实际执行 GCC/G++、Python、Java。npm run test:vsix 指定原包复核 59 个文件，VS Code 1.151.1 在独立配置、扩展和数据目录下通过不同项目 A/B、空窗口、CPH 2077.0.0，四个宿主日志无 ATT CSP 警告。日志留在 .temp/arch-514ee52/base.log。本地结果不能证明本分支通过远端 CI。

146 个受版本管理的文件。src 43 个 JS 共 17489 行，media 自有 8 个文件 6304 行，其中 CSS 3811 行。20 个一级测试共 4985 行，另有 9 份资料。10 个脚本 764 行。运行时依赖 ws，开发依赖 esbuild、vsce、yauzl。兼容面包括 53 命令、51 设置、3 键位、视图、编辑器菜单及存储键。另需保留独立无题文件、模板路径、工作区信任检查、主题预览、题面缩放、拖放与多选、随机题、多重题单归属、口胡审查和历史、浏览器手动提交、Gym 和团队赛、CPH 待取超时与只读缓存。

## 原始调用与写入路径

```mermaid
flowchart TB
  VS[命令 / CodeLens / 编辑器事件] --> C[Context]
  W[题面 / 侧栏 / 设置 / 口胡] <--> C
  CC[本机 Companion] --> C
  C --> S[Store 四份索引与锁]
  C --> D[workspace 源码 / 快照 / 测试]
  C --> E[engine 爬取 / 登录 / 提交 / AI / 评测]
  C --> K[config 与 SecretStorage]
  E --> H[HTTP / curl / 子进程]
  L[LibraryController] --> S
  L --> C
```

树和状态栏直接读 Store。切换编辑器后重新解析目标，保存消息携带 key、seq、revision。题面生成与评测结果回到 Context 再更新各视图，测试和索引采用不同版本策略。浏览器登录、自动提交和本地判题的外部副作用不同，不能共用无条件重试。迁移和题目移动可能跨多个文件。

## 优先级和措施

|级别|观察与影响|处理及验证|
|---|---|---|
|P0|Context 既持有资源又编排所有操作。测试绕过构造函数并替换原型方法和 engine 对象，直接改成私有字段会破坏测试与入口|先锁定原型、导出、清单和消息契约，按用例拆控制器，保留显式转发|
|P0|key 在 A→B→A 可重复，编译与测试可交错。翻译先落盘再检查请求，关闭面板缺乏失效信号|实例级操作令牌、取消与写入前校验，模拟倒序返回、释放和草稿冲突|
|P0|写锁能保护同步索引，无法覆盖等待用户、移动目录、两文件写入。原始全量保存未读过文件时缺少版本基线|分离 JSON 仓储，保护损坏文件，失败失效、有限补偿、明确断电边界，注入写失败|
|P0|两个 HTTP 工具、模型与翻译分别处理超时，curl 和身份请求约束不同，轮询失败可能被误判为未提交|共用并发和取消约束，保持来源隔离、回执和只读回退，用回环服务验证|
|P1|getProblem、findBySourceUrl 每次线性查找，progress 改动使全部索引失效，反复准备目录会重写快照|建立随数据换代的查找索引，精确失效，统计读写及分配|
|P1|同一平台散布于 core/oj、Context、oj-crawlers、oj-submit、oj-login、problem-origin 和前端|按实际能力注册，分离解析、协议、表现层，保留历史导出和特殊参数|
|P1|四个页面重复生成资源与 nonce，Webview 回调没有一致的会话边界，状态重复渲染开销随测试数增加|共用页面工具，销毁监听器，保护输入，减少无变化渲染并保留 CSP 检查|
|P2|CSS 大、长函数、空捕获与兼容残留。静态扫描发现未读变量，但对象解构排除字段等有实际作用|移除可证明不可达或未使用的部分，保留容错并增加诊断，避免改写旧历史和第三方代码|

## 自有代码明细

逐文件以 Acorn 解析 CommonJS 与页面脚本，按函数统计条件、循环、逻辑运算、case 和 catch 节点。下表给出分支最多的函数及节点数，匿名函数用起始行，深度包含 else if。长度包括 IIFE，空捕获含只有注释的容错路径。指标帮助定位审阅成本，不能单独判断质量。依赖列为本地静态 require 的文件名，省略 Node、vscode 和第三方模块。原始静态图未发现环。CSS 与 Python 仅计算行数。素材、字体、上游资源、许可证、打包锁文件和离线样本不计业务复杂度。

|文件|行|函数|最长行数|分支最多 / 数|嵌套|空捕获|本地依赖|
|---|---:|---:|---:|---|---:|---:|---|
| media/kouhu.css | 428 | 0 | 0 | - / 0 | 0 | 0 | – |
| media/kouhu.js | 351 | 24 | 350 | 289 / 29 | 3 | 0 | – |
| media/rich-text.js | 241 | 14 | 233 | extractMath / 26 | 5 | 0 | – |
| media/settings.css | 470 | 0 | 0 | - / 0 | 0 | 0 | – |
| media/settings.js | 420 | 37 | 419 | renderField / 23 | 6 | 0 | – |
| media/tests-view.js | 612 | 42 | 611 | renderSubmission / 46 | 5 | 1 | – |
| media/webview.css | 2913 | 0 | 0 | - / 0 | 0 | 0 | – |
| media/webview.js | 869 | 55 | 868 | renderHeader / 33 | 10 | 2 | – |
| scripts/build.js | 41 | 2 | 10 | main / 1 | 1 | 0 | – |
| scripts/cdp-sniff.js | 107 | 9 | 63 | 62 / 8 | 3 | 3 | – |
| scripts/host-suite.js | 131 | 18 | 70 | run / 9 | 3 | 0 | – |
| scripts/make-icon.py | 53 | 0 | 0 | - / 0 | 0 | 0 | – |
| scripts/package.js | 65 | 4 | 31 | main / 2 | 1 | 0 | vsix |
| scripts/publish-marketplace.js | 58 | 0 | 0 | - / 0 | 1 | 0 | – |
| scripts/smoke.js | 96 | 10 | 40 | checkWebviewLogs / 4 | 2 | 0 | store workspace vsix |
| scripts/test.js | 15 | 2 | 1 | 8 / 0 | 1 | 0 | – |
| scripts/version.js | 132 | 12 | 48 | main / 12 | 3 | 0 | – |
| scripts/vsix.js | 66 | 3 | 33 | verifyVsix / 10 | 3 | 0 | package.json |
| src/commands.js | 242 | 57 | 231 | 207 / 6 | 2 | 0 | config index |
| src/companion-server.js | 215 | 25 | 61 | validateProblem / 17 | 2 | 0 | store |
| src/config.js | 437 | 43 | 22 | saveAccount / 14 | 3 | 1 | library llm |
| src/context.js | 3725 | 229 | 236 | browserLoginInteractive / 65 | 14 | 7 | config index statement companion oj problem-origin workspace judge diagnostics ai store library-controller library companion-server tree panel tests-view kouhu-panel settings-panel settings-schema problem-list |
| src/core/ai.js | 191 | 11 | 25 | generateTestsMessages / 8 | 1 | 0 | statement |
| src/core/companion.js | 267 | 17 | 54 | companionToProblem / 26 | 2 | 0 | – |
| src/core/diagnostics.js | 78 | 5 | 42 | parseCompileDiagnostics / 12 | 3 | 0 | – |
| src/core/judge.js | 210 | 15 | 74 | buildCompileOptions / 16 | 3 | 0 | evaluator statement |
| src/core/library.js | 252 | 20 | 68 | mergeProgress / 17 | 3 | 0 | store workspace |
| src/core/oj.js | 518 | 18 | 113 | parseCrawlInput / 47 | 4 | 0 | – |
| src/core/problem-list.js | 406 | 26 | 95 | buildOriginGroups / 23 | 4 | 0 | store problem-origin |
| src/core/problem-origin.js | 476 | 12 | 227 | listInfoForPlan / 35 | 3 | 0 | – |
| src/core/statement.js | 136 | 10 | 67 | problemToMarkdown / 19 | 2 | 0 | rich-text-source nowcoder-format |
| src/core/store.js | 955 | 115 | 53 | 385 / 31 | 4 | 1 | problem-origin |
| src/core/workspace.js | 360 | 21 | 51 | readStandalone / 13 | 3 | 3 | statement companion store |
| src/engine/index.js | 38 | 0 | 0 | - / 0 | 0 | 0 | evaluator llm codeforces luogu kouhu test-cases oj-crawlers oj-submit oj-login browser-login translator |
| src/engine/services/browser-login.js | 669 | 66 | 173 | waitForLogin / 37 | 4 | 14 | – |
| src/engine/services/codeforces.js | 286 | 25 | 44 | buildCodeforcesProblem / 15 | 2 | 0 | http-client http-request codeforces-html oj |
| src/engine/services/evaluator.js | 313 | 36 | 47 | withCompiledProgram / 12 | 2 | 0 | – |
| src/engine/services/kouhu.js | 246 | 22 | 56 | parseJsonObject / 18 | 3 | 3 | – |
| src/engine/services/llm.js | 307 | 36 | 35 | llmEndpoints / 15 | 5 | 1 | – |
| src/engine/services/luogu.js | 354 | 13 | 181 | parseLuoguProblemSetPayload / 18 | 4 | 0 | http-client http-request rich-text-source |
| src/engine/services/oj-crawlers.js | 1270 | 63 | 102 | crawlVjudgeSingle / 54 | 10 | 6 | rich-text-source http-request codeforces nowcoder-format oj |
| src/engine/services/oj-login.js | 681 | 41 | 105 | verifyLoginOnce / 59 | 2 | 1 | http-request |
| src/engine/services/oj-submit.js | 1188 | 68 | 69 | parseNowcoderStatus / 36 | 5 | 1 | oj oj-crawlers http-request |
| src/engine/services/test-cases.js | 52 | 5 | 18 | normalizeOneTest / 7 | 3 | 0 | balanced-json |
| src/engine/services/translator.js | 595 | 59 | 415 | translateCrawledProblemToChinese / 22 | 3 | 1 | llm balanced-json |
| src/engine/utils/balanced-json.js | 37 | 3 | 24 | sliceBalanced / 9 | 2 | 0 | – |
| src/engine/utils/codeforces-html.js | 233 | 30 | 44 | parseCodeforcesProblemHtml / 17 | 4 | 0 | rich-text-source |
| src/engine/utils/escape-html.js | 13 | 1 | 8 | escapeHtml / 1 | 0 | 0 | – |
| src/engine/utils/http-client.js | 296 | 31 | 81 | isPrivateIpAddress / 27 | 3 | 2 | – |
| src/engine/utils/http-request.js | 350 | 23 | 114 | request / 39 | 4 | 0 | – |
| src/engine/utils/nowcoder-format.js | 242 | 21 | 75 | normalizeBareTex / 16 | 5 | 0 | – |
| src/engine/utils/rich-text-source.js | 244 | 19 | 49 | normalizeMarkdown / 10 | 3 | 1 | – |
| src/extension.js | 158 | 14 | 83 | provideCodeLenses / 8 | 2 | 0 | config context commands oj |
| src/kouhu-panel.js | 282 | 32 | 49 | handleMessage / 21 | 2 | 0 | config judge oj store ui-theme |
| src/library-controller.js | 111 | 19 | 30 | 82 / 5 | 2 | 0 | library |
| src/panel.js | 126 | 13 | 49 | ensure / 13 | 2 | 0 | config ui-theme |
| src/settings-panel.js | 127 | 17 | 35 | handleMessage / 14 | 3 | 0 | config settings-schema ui-theme |
| src/settings-schema.js | 374 | 4 | 39 | coerceSettingValue / 37 | 3 | 0 | ui-theme |
| src/tests-view.js | 107 | 16 | 30 | reveal / 3 | 1 | 1 | config ui-theme |
| src/tree.js | 253 | 23 | 39 | getTreeItem / 26 | 6 | 0 | statement store problem-list problem-origin |
| src/ui-theme.js | 69 | 4 | 29 | buildThemeCss / 9 | 3 | 0 | – |
| test/browser-login.test.js | 538 | 132 | 60 | spawnSyncImpl / 4 | 1 | 0 | browser-login |
| test/context.test.js | 429 | 95 | 31 | 74 / 5 | 2 | 0 | store workspace companion-server companion index context tree kouhu-panel panel settings-panel tests-view judge |
| test/core.test.js | 450 | 24 | 44 | 79 / 1 | 1 | 0 | statement companion store workspace diagnostics judge ai llm test-cases |
| test/library.test.js | 306 | 35 | 41 | 179 / 2 | 1 | 0 | store library workspace |
| test/list-crawl.test.js | 82 | 4 | 24 | 9 / 0 | 0 | 0 | oj-crawlers luogu |
| test/nowcoder-format.test.js | 147 | 8 | 28 | 10 / 0 | 0 | 0 | nowcoder-format oj-crawlers statement |
| test/nowcoder-submit.test.js | 157 | 7 | 38 | 30 / 1 | 1 | 0 | oj-submit |
| test/oj-login.test.js | 415 | 89 | 47 | impl / 11 | 2 | 0 | oj-login |
| test/oj.test.js | 476 | 23 | 53 | 117 / 2 | 1 | 0 | oj oj-crawlers oj-submit store companion |
| test/problem-list.test.js | 412 | 51 | 40 | tempDir / 0 | 0 | 0 | store problem-list workspace |
| test/problem-origin.test.js | 165 | 6 | 59 | 8 / 0 | 0 | 0 | problem-origin |
| test/regression.test.js | 190 | 36 | 25 | 20 / 2 | 1 | 0 | judge evaluator http-request http-client oj-submit codeforces settings-schema llm |
| test/rich-text.test.js | 85 | 8 | 26 | escapeHtml / 1 | 1 | 0 | markdown-it.min katex.min rich-text statement |
| test/samples.test.js | 214 | 8 | 41 | 12 / 0 | 0 | 0 | oj-crawlers codeforces-html luogu |
| test/server.test.js | 321 | 49 | 33 | 112 / 2 | 2 | 0 | companion-server companion store |
| test/settings-schema.test.js | 93 | 5 | 21 | 79 / 6 | 3 | 0 | settings-schema package.json |
| test/statement-format.test.js | 143 | 8 | 36 | escapeHtml / 1 | 1 | 0 | oj-crawlers rich-text-source statement markdown-it.min katex.min rich-text |
| test/tests-view.test.js | 141 | 20 | 31 | querySelectorAll / 1 | 1 | 0 | – |
| test/translator.test.js | 165 | 19 | 25 | makeProblem / 0 | 0 | 0 | translator |
| test/ui-theme.test.js | 56 | 5 | 14 | 8 / 0 | 0 | 0 | ui-theme |
