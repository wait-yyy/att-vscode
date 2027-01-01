# ATT 开发交接

## 2027-01-01 · 接手基线

- 本地分支 `fix/att-cph-compatibility`，HEAD 与本地记录的 `origin/main` 均为 `33c9eac`（1.6.0）。共 29 次提交。接手时已有 32 个修改文件、9 个未跟踪文件，无暂存修改。保留全部工作，不回退、不自动发布。
- 历史版本已包含爬题、题库树、题面和测试视图、本地评测、OJ 账号与提交、AI、口胡及模板等。工作区已把清单和锁文件改为 2.0.0，并实现全局库与迁移、CPH 共存、接收器状态、评测及网络处理改进、新增单测与隔离宿主测试。版本号沿用现状，未确认发布。
- 已读目录、历史、文档和主要差异。旧日志不能代替本次验证。README 仍称 1.3.5、工作区单独存储，CPH 对照与架构文档包含过时行为，2.0.0 变更记录为空。根目录此前没有交接文件。
- 待办：完成代码与测试审阅，核实 CPH 上游协议及共存流程、全局库与多窗口边界，修复可复现的问题并加回归测试。随后更新使用、升级、排障和维护文档，执行构建、全套测试、打包、隔离 VS Code 与 CPH 联测。不要改变日常 VS Code 配置、题库或使用真实账号提交。
- 本地已备有 `node_modules`、忽略目录 `.temp/cph`、`.temp/cc` 和 `.temp/cph-submit`。测试入口为 `npm run verify`，宿主测试可设置 `CPH_DIR` 后运行 `npm run test:host`。保留已有临时资料。

## 阶段一 · 数据一致性

- 接手基线重新运行 `npm test`，203 项通过。核查发现底层已支持按 URL 导入、按字段更新，但部分上层命令尚未接入。现已修正 JSON 导入、无链接 Companion 同号冲突、跨窗口改分类和改名、翻译与后台补全、口胡历史读改写。创建源码使用排他写入。批量生成目录改为一次索引，题单改名只写一次题库索引。
- `node --test test/context.test.js test/library.test.js` 已通过 25 项，包括新增 4 项入口回归。交接文件排除在 VSIX 之外。
- 下一步核对 CPH 样例刷新和提交入口、比赛爬取入口与已有引擎的衔接，完善故障处理、文档、构建和隔离宿主验证。

## 阶段二 · 共存和抓题

- 核对本地上游源码。Competitive Companion 把 Custom ports 加到默认端口列表，cph-submit 只轮询 localhost:27121。保留原有让出端口、只读缓存及待提交超时设计。补了样例来源提示、备份 ATT 用例后重新跟随 CPH、运行前刷新样例和单测序号保护，修正分屏 CodeLens 操作对象。
- 接通已存在的 Codeforces Gym 和团队赛整场抓取，修正 AtCoder 单题和比赛、QOJ 比赛参数传递。批量抓取与翻译不完整时提示，遵守关闭自动打开的设置。保留自定义题名和题单名，跨多题单时追加归属。
- 分组回归 66 项通过。隔离 VS Code 1.151.1 加载本地构建 2.0.0，两个项目、空窗口、CPH 2077.0.0 共存均通过，包含真实 Python 评测、全局目录共享、自定义端口本地 POST 和关闭 CodeLens。修正构建提示的重复进度文案键。
- 下一步更新 README、变更记录、架构与排障资料，运行完整验证及用解包 VSIX 再做隔离宿主测试。未执行真实 OJ、AI 请求或市场发布。

## 阶段三 · 文档和整体验证

- README 与 2.0.0 变更记录已更新，修正架构、发布附件名及过期测试命令。`docs/CPH-PARITY.md` 给出 CPH 共存选择表、协议来源与恢复方法。`docs/GLOBAL-LIBRARY.md` 补充独立用例备份。`docs/TROUBLESHOOTING.md` 包含离线样例和按现象排障，`docs/VERIFICATION.md` 记录问题、处理、测试入口与复测边界。
- 新增本地模拟的 Anthropic Messages 测试。完整 `npm run verify` 通过 212 项，无跳过。待检查文档链接、VSIX 内容，并用实际打包文件验证宿主。

## 阶段四 · 首次交付验证

- 已生成 `algorithm-training-tool-2.0.0.vsix`。解包后校验清单、入口、命令、资源、字体、四份使用与验证文档及排除项。用 `ATT_EXTENSION_PATH` 指向解包目录，隔离宿主四种场景均通过，包含 CPH 自定义端口收题。原安装与用户库未替换。
- 仓库 Markdown 相对文件链接、JSON 示例、75 个自有 JS 文件语法、51 个设置在 README 中的覆盖、53 个清单命令、设置动作、锁文件版本和 `git diff --check` 已核验。最后检查测试编辑失败后的 UI 恢复与发布前剩余边界，若再改运行时代码需重打包联测。

## 阶段五 · 侧栏失败恢复

- 修正侧栏保存失败后每次失焦重复产生冲突副本的问题。按文件保留本次视图中的待确认及失败草稿，支持主动重试或确认读取磁盘版本。同步修订排障和验证清单。
- 新增 `test/tests-view.test.js`，运行真实前端脚本，模拟 Webview、DOM 与计时器。结合 `test/context.test.js` 回归 17 项通过。下一步重跑完整验证、打包和成品宿主联测。

## 阶段六 · 2027-01-01 续接与成品复测

- 接手时 `npm run verify` 通过 214 项，已有 VSIX 早于阶段五的改动。新增回归复现并修复了保存失败后继续输入或增删用例自动重试、切题后快捷键使用旧测试、连续保存重试版本不正确的问题。侧栏按文件保留当前会话的草稿，直到保存成功或明确接收磁盘版本。读取确认期间有新编辑时不丢弃草稿。
- 新增 `scripts/vsix.js`，打包后检查清单、资源与构建结果。将原来随 vsce 安装的 `yauzl` 3.4.0 显式列为开发依赖。用旧包和临时构造的缺失、多余、重复、过期、空文件包确认异常会被拦截。新增 `npm run test:vsix`，复测步骤见 [验证清单](docs/VERIFICATION.md)。
- Windows、Node.js 24.15.0、npm 11.12.1 下完整验证 218 项通过，无失败或跳过。核对了锁文件、53 个清单命令、77 个 JS 文件语法、47 个本地文档链接与 `git diff --check`。已重新生成根目录 `algorithm-training-tool-2.0.0.vsix`，59 个文件通过校验。SHA-256 为 `602AF8E09F43001BD4FFA17C5BB7ACD67BB33FE9C6243CB5170C0C1F0AE30F09`。
- 设置 `CPH_DIR` 指向 `.temp/cph` 后，VS Code 1.151.1 加载解包的成品，项目 A、项目 B、空窗口及 CPH 2077.0.0 四种场景通过。实际确认了扩展目录、三个面板标签页、Python 评测、共享进度、只读外部样例、自定义端口收题与 CodeLens。等待题库视图刷新后再退出，末轮宿主日志无刷新取消错误。验证日志在 `.temp/att-verified-aa2b8ed7.log` 与 `.temp/att-vsix-checked-b393c5f7.log`。
- 待核查项：隔离宿主偶发 `webview-missing-csp`，末轮见空窗口初始化期间。新增回归检查题面、设置、口胡、测试四个页面生成的 HTML，均含内容安全策略，脚本标记匹配，引用文件存在。警告原因尚未确认，后续可在桌面中核对侧栏初次加载、跨窗口编辑和主题显示。未更改日常配置或题库，未使用真实账号提交、调用付费模型、推送或发布。继续保留当前分支及全部未提交变更。

## 阶段七 · 2027-01-01 原始需求复核

- **阶段六的警告已定位并修复。** 原成品 218 项测试通过，空窗口再次出现警告。仅打开测试侧栏，在隔离副本中延迟 600 ms 设置正式页面，确认 VS Code 更新脚本选项会先加载当前空内容。原顺序出现 1 次警告，先写入禁止加载任何资源的过渡页后为 0 次，两组均收到前端 ready 回执。正式代码没有引入延迟。题面移除重复的选项设置，代码顶部操作限定到原有逻辑支持的文件类型与 file 协议。
- 新增的侧栏初始化回归先在旧实现失败，修复后完整 `npm run verify` 通过 219 项，0 失败、0 跳过。校验了 53 个命令、51 个配置项、77 个 JS 文件、48 个本地文档路径和 3 个 JSON 示例。问题与验证清单共 22 项。宿主脚本按受测扩展路径加载 VS Code API，逐窗口检查 ATT 页面策略警告，已验证旧日志和日志缺失均会触发失败。
- 已备份旧包并重新打包，根目录 `algorithm-training-tool-2.0.0.vsix` 共 59 个文件，SHA-256 为 `6E155F0A65313CEC7AB8CB6BCA057BC69434390A4753221B12E0E77579D2C868`。两轮成品联测均通过项目 A、项目 B、空窗口和 CPH 2077.0.0 四种场景。末轮按 CPH 上游规则独立生成样例，检查 ATT 不创建缓存目录，读取后原样例未变化。日志确认 CPH 监听 27121，ATT 让出该端口后在独立临时端口接收了测试题。默认快捷键无重合。末轮扩展宿主日志仅见空窗口内置 Git 扩展的两条配置提示。
- 本地日志在 `.temp/final-recheck-verify-9cdf4f71.log`、`.temp/final-recheck-vsix-26120414.log` 和 `.temp/recheck-independent-cph-be84d3bb.log`。GitHub 主分支与本地 HEAD 均为 `33c9eac`，日常 VS Code 默认配置仍安装 1.6.0。当前分支有 43 个已修改文件和 14 个未跟踪文件，后者含必需源码、脚本和文档。未提交、推送、发布、覆盖日常安装或迁移用户题库。浏览器真实按钮、在线 OJ 登录交题、付费 AI、跨系统及界面逐项人工验收仍未覆盖。

## 架构重构 · 独立本地分支 refactor/att-architecture

起点 514ee52，原工作区干净，旧交接的未提交状态已过期。原包仅核验。基线 verify 219 通过，test:vsix 59 文件、四场景通过。审计和路线见 docs/ARCHITECTURE-AUDIT.md 与 REFACTORING-PLAN.md。日志和独立基线副本在 .temp/arch-514ee52。下一步保护 Context 和数据契约。

## 第二阶段 · 契约保护

新增 6 项，test/context.test.js 与 compatibility.test.js 合计 24 项在旧实现通过。快照由 514ee52 生成，覆盖原型和方法替换、清单、OJ 导出。开始拆分 Context。

## 第三阶段 · 职责抽取

21 个控制器和生命周期分组逐步提取，每组 Context 与兼容测试 24 项通过。src/core/target.js 单独负责文件识别，状态初始化见 application/state.js。保留 Context 的原型入口。下一步补充任务生命周期和目标校验。

## 第三阶段 · 异步隔离

application/tasks.js 为窗口持有任务及定时器。新增 A→B→A、编译乱序、翻译落盘和提交确认前切题测试。修正翻译测试使用冻结对象的替身方式后，分组 28 项通过。下一步按站点迁移对应解析、抓取、登录和提交，接入网络与进程信号。

## 第四阶段 · 平台

platforms/catalog.js 与 index.js 分别管理纯定义和协议。七站模块与旧服务入口已接通，保留 VJudge 回源、牛客历史解析。先后运行 URL 54、抓取 70、提交 64、登录 51、合并回归 131 项均通过，含新增 8 项。下一步处理 Store 和传输层。

## 第四阶段 · 仓储

JSON 路径、原子替换和版本检查移入 infrastructure/storage，领域规则拆出规范化、进度、目录扫描和文件夹。新增进度精准失效、多索引失败、事务合并、未读保护和移动回迁测试，分组 60 项通过。跨文件断电仍需备份恢复。下一步网络、进程和页面。

## 第四阶段 · 网络与进程

承接会话中断前的未提交改动。恢复后 verify 248 项通过。网络、模型和翻译共用超时、取消、并发及错误分类，公开读取的备用通道逐跳隔离来源信息。扩展日志脱敏，判题进程与轮询响应任务取消。新增跨来源与提交不重试用例后，网络相关回归 72 项通过。下一步统一 Webview、测量性能并复验临时包。

## 第五阶段 · Webview

四个页面复用 src/ui/webview.js。每次创建先绑定消息，关闭时释放订阅，隔离设置、AI 和口胡的延迟结果。侧栏恢复未确认草稿，保留原始版本并等用户决策。重复状态跳过重排，题面只接收测试数。构建和界面相关 43 项通过。下一步用同一脚本比较基线和候选，完成清理与隔离验收。

## 第六阶段 · 性能与检查

修正恢复工作目录后重复分配编号、更新快照重复读取及损坏覆盖，移除未用导入。新增 scripts/benchmark.js 和静态依赖测试。五轮数据见 docs/PERFORMANCE.md。verify 258 项通过，源码版 VS Code 1.151.1 四场景通过，含 CPH 2077.0.0。下一步复核重试时切题和关闭后的回写，补齐文档，复测源码与临时 VSIX。

## 第七阶段 · 复核异步边界

测试先复现了提交失败弹窗期间切题又切回导致旧重试再次发送，以及停用后状态栏刷新。已防止两类过期操作，登录检查到期取消底层请求。npm run build 和 npm test 通过 260 项，0 跳过，test:host 四种隔离场景通过。下一步补齐维护文档并复测临时安装包。

## 第七阶段 · 维护文档和源码复验

核对 refactor/att-architecture 的 37bac1b，已含过期重试、状态栏和登录检查修复。补充 docs/MODULES.md、DATA-FLOW.md、DEVELOPMENT.md，更新架构、验证、共存、恢复、排障和用户入口。npm run verify 260 项通过，零跳过。源码 test:host 四场景通过，VS Code 1.151.1、CPH 2077.0.0，空窗口仅见内置 Git 两条警告。下一步核对重构报告、文档引用、临时 VSIX 和成品宿主。原有 .gitignore、.vscodeignore、AGENTS.md 单独保留。

## 第七阶段 · 题库树复核

首份临时 VSIX 的项目 B 宿主记录过一次 Codeforces 分组节点丢失，命令断言仍能通过。78deb71 更新 src/tree.js、scripts/smoke.js、test/context.test.js，合并多余的根刷新并恢复站点图标。两项回归在旧实现失败，修复后通过，旧异常日志被新检查拦截。npm run verify 262 项通过，零失败、零跳过。源码宿主四场景复验通过。下方结果对应修复后重新构建的候选包。

## 架构重构 · 本地验收完成

### 当前总目标与验收标准

在 `refactor/att-architecture` 上保留 `514ee52` 的扩展、数据和 CPH 兼容行为，完成分层重构、文档、性能对照及源码和临时包的四场景验收。已完成本地验证，未发布。

### 已完成改动清单

- 最后运行时提交 `78deb71`。阶段提交见 [重构计划](docs/REFACTORING-PLAN.md)。新增[模块索引](docs/MODULES.md)、[数据流](docs/DATA-FLOW.md)、[开发指南](docs/DEVELOPMENT.md)和[重构报告](docs/REFACTORING-REPORT.md)，同步 README、CHANGELOG、架构、审计、共存、恢复、排障、验证和性能资料。
- 候选包为 `.temp/att-final-281d4904/att-candidate.vsix`，855,079 字节，SHA-256 `7E8D16A16E6EF1768016DFDD9041BBFF536BAD87C7D3869B25651E076DBD83CD`。根目录同版本原包未替换，摘要见[原始审计](docs/ARCHITECTURE-AUDIT.md)。

### 已运行验证与真实结果

- `npm run verify` 262 项通过，0 失败、取消或跳过，含四语言真实运行和静态依赖检查。清单保留 53 个命令、51 项设置和 3 个快捷键。151 个自有 JS 语法、文档相对路径与锚点、3 个 JSON 示例及开发指南两个示例通过检查。
- `npm run test:host` 通过。`npm run package -- --out .temp/att-final-281d4904/att-candidate.vsix` 核对 66 个文件。设置 `CPH_DIR` 为可信的 `.temp/cph` 后，`npm run test:vsix -- .temp/att-final-281d4904/att-candidate.vsix` 连续两轮通过项目 A、项目 B、空窗口和 CPH 共存。复验宿主日志未见 ATT 节点错误、页面策略警告或未捕获异常。每轮空窗口有两条内置 Git 提示。
- 重构期间未触发远端双系统 CI，未实际在线登录、提交或调用付费模型。真实浏览器按钮、界面细节和两个进程并发编辑仍需独立检查。

### 未完成事项与下一步第一条指令

如进入发布准备，先执行 `git status --short --branch` 并核对上述候选包摘要。随后按[验证清单](docs/VERIFICATION.md)使用临时库完成多窗口冲突、迁移恢复及主题人工检查。经维护者决定发布版本和远端操作后，再对相应提交运行双系统 CI 并重新验证最终版本安装包。

### 关键约束与已排雷结论

保留原有 `.gitignore`、`.vscodeignore` 和 `AGENTS.md` 工作区改动，未纳入重构提交。禁止覆盖原包、日常安装和真实用户库。宿主退出码为零也可能有树节点错误，需保留日志检查。多文件补偿不能替代整库备份。退回重构前使用 `514ee52` 独立检出，代码回退不会还原数据。

## 续查 · 抓取事务、分组和确认过期

从 `3bb41d0` 接手，旧包摘要与历史记录一致，重新运行 `npm run verify` 262 项通过。新回归先复现二次写入失败留下空题单、50 道题重复扫描题单 50 次、CPH 备用提交在 A→B→A 后继续。现由 `src/application/crawl.js` 同步提交题单和题目，按单次分组复用索引，确认回调检查代次。运行 `node --test test/context.test.js test/problem-list.test.js test/compatibility.test.js test/library.test.js` 72 项通过。下一步核对平台来源与窗口边界。

## 续查 · 站点目录

七站 definition 统一提供 origin 和 describeList。来源、题单、图标、CPH、登录选项和页面提交能力改用注册信息，保留旧 Companion 和 engine 返回契约。首次回归发现牛客分组多了空格，已恢复原名。平台、架构、Context、兼容、分组、服务及浏览器登录相关 10 个测试文件合计 148 项通过。下一步隔离页面依赖和用例写入，复核命令链。

## 续查 · 窗口隔离和并发验证

`src/application/` 增加页面接口、用例、译文与成绩写入，口胡历史迁至 `infrastructure/storage/`，索引恢复失败时继续补偿其余文件。复核上轮 `npm run verify` 日志为 274 项通过。本次 `node --test test/library.test.js test/architecture.test.js test/context.test.js` 61 项通过，含两个独立进程争写、16 条进度和一份冲突副本。重新构建并设置 CPH_DIR 后，源码 `npm run test:host` 四场景通过，两个 VS Code 1.151.1 窗口同时判同一文件，第二个使用高对比度主题。下一步复核手动归档、同路径换题和控制器依赖。

## 续查 · 手动归档与来源核验

`src/application/problem-edits.js` 合并手动建单与归档，确认后锁内检查原题并保留新增归属。`src/core/target.js` 区分同路径下不同题号和来源，提交前再读目标，旧版草稿以待确认状态迁入。`src/tree.js` 分组与 50 次提示共扫描一次题单，改名前后分别建表。先复现 5 项写入与提交问题、两项草稿和提示问题。修复后 Context、侧栏、题库、兼容、分组、架构合计 95 项通过。下一步限制控制器依赖并复测构建、性能和候选包。

## 续查 · 控制器依赖和命令

`src/controller-ports.js` 在每个窗口内按需组装 21 组控制器与命令接口，保留原型转发和方法替换。CodeLens 只取解析和提交能力，账号和模型访问仍由 `src/config.js` 提供，Companion 和 JSON 入库见 `src/application/imports.js`。真实命令用例先复现 3 次 AI 弹窗过期调用，修复后为 0，正常确认仍执行。增加窗口间隔离、诊断期间释放、架构约束，`npm run verify` 285 项通过。下一步核验文件夹操作及最终性能和安装包。

## 续查 · 文件夹与冷读

`src/application/organization.js` 和 `workdirs.js` 接管文件夹、题单改名和目录准备，`infrastructure/storage/work-tree.js` 限定工作目录范围，索引失败时尝试回迁。`src/core/problem-record.js` 与 `store.js` 对已解析的记录直接规范化，外部输入仍深拷贝。复核上轮五轮日志，万题冷读中位数 77.91 → 44.36 ms，结束时的堆增量增大。本次 `npm run verify` 293 项通过，无跳过。下一步复核单题移动、改名及旧库迁移，再以最终代码复测。

## 续查 · 真实调用链与迁移

`src/controller-ports.js` 按方法提供服务，库控制器和生命周期改用专用接口。`src/application/organization.js` 统一单题和目录移动的校验及回迁，`results.js` 在本地全测登记前核对原题和用例。关闭窗口不再继续迁移，部分页面释放失败仍清理其余资源。`test/architecture.test.js` 从激活入口验证 126 个运行时模块均可达且静态无环。`npm run verify` 307 项通过，零失败和跳过。`npm run test:host` 四场景通过，含双窗口共享判题、高对比度及浅色主题和 CPH 2077.0.0。下一步刷新分支测量、文档和临时包验收记录。

## 2027-01-01 · ATT 架构重构本地复验完成

### 当前总目标与验收标准

在 `refactor/att-architecture` 保留 `514ee52` 的扩展、数据和平台接口，按七阶段计划完成分层，并通过激活依赖、自动回归、性能对照、源码及临时 VSIX 宿主验收。以下记录取代前面的阶段性待办，独立的正式发布与市场同步记录仍保留。

### 已完成改动清单

- 受测运行时 `050d3a2`，前一阶段 `990bb6d`。从上一轮接手的 293 项扩展到 307 项。`src/context.js` 保留 118 个原型条目，`src/controller-ports.js` 为命令、21 组交互控制器、库控制器和生命周期提供独立接口。四个页面和树由 `src/application/view-ports.js` 组装。
- `src/application/organization.js`、`workdirs.js`、`library.js`、`results.js` 与 `src/infrastructure/storage/` 处理目录回迁、创建失败、同题争写、迁移关闭和成绩核验。移除未接入的旧工具。完善 `test/context.test.js`、`test/architecture.test.js`、`test/platforms.test.js` 和隔离宿主主题检查。
- 更新 [审计](docs/ARCHITECTURE-AUDIT.md)、[计划](docs/REFACTORING-PLAN.md)、[报告](docs/REFACTORING-REPORT.md)、[性能](docs/PERFORMANCE.md)、[架构](docs/ARCHITECTURE.md)、[模块](docs/MODULES.md)、[数据流](docs/DATA-FLOW.md)、[开发](docs/DEVELOPMENT.md)和[验证](docs/VERIFICATION.md)文档。

### 已运行验证与真实结果

- `npm run verify` 307 项通过，0 失败、0 取消、0 跳过。126 个运行时模块均可从激活入口到达，静态无环。清单及锁文件与基线一致。另核对 166 个自有 JS 的语法、文档链接和锚点、3 个 JSON 与 2 个开发指南示例。差异检查通过。
- `node scripts/benchmark.js .temp/att-audit-1a8c7843/base 5` 万题冷读 76.21 → 45.01 ms，回收后堆增量均为 6.26 MiB。切换源文件 200 次多 3.19 ms，模拟开关面板 500 次多 0.42 ms。完整表见性能文档。
- 设置 `CPH_DIR` 指向仓库的可信 CPH 测试副本后，`npm run test:host`、`npm run package -- --out .temp/att-audit-1a8c7843/att-candidate.vsix`、`npm run test:vsix -- .temp/att-audit-1a8c7843/att-candidate.vsix` 均通过。候选 866,726 字节，66 个文件，SHA-256 `5D6C939482409EF83BE552EEC5FB409DB5639E4ED95BA8165079E85C332DC991`。本轮日志见 `.temp/att-audit-1a8c7843/verify-end.log`、`host.log`、`bench-final.log`、`package.log` 和 `vsix.log`。
- 两轮均验证 VS Code 1.151.1 双项目共享 Python 判题、空窗口、高对比度和浅色主题，以及 CPH 2077.0.0 共存。8 份宿主日志未发现 ATT 页面策略、题库树或扩展异常。每轮空窗口有两条内置 Git 提示，退出后各一条 `Canceled: Canceled`，两次栈均定位到 VS Code 内置 `typescript-language-features` 的释放过程。
- 未在两个真实侧栏同时手工输入，冲突由独立 Node 进程验证。未执行远端双系统 CI、真实登录与交题、付费模型、浏览器按钮、逐像素界面检查或发布。

### 未完成事项与下一步第一条指令

本地重构已验收。如继续做发布前验证，先运行 `git status --short --branch` 并核对上方候选包摘要。随后按验证清单在两个隔离侧栏同时编辑同题，确认冲突副本与草稿恢复，再检查窄侧栏、焦点和缩放。经维护者确定集成目标后保留 main 的双渠道流程，在实际发布提交上运行双系统 CI。

### 关键约束与已排雷结论

保留原有 `.gitignore`、`.vscodeignore`、`AGENTS.md` 及交接文件中独立的发布记录，未将这些改动混入架构提交。未替换根目录旧包、日常安装或用户题库，未推送、移动标签或发布。本次同版本临时包仅供验证。正式市场同步按 main 的 RELEASING.md 核对 GitHub 最新正式版原件，禁止使用本候选代替。多文件补偿不能保证断电恢复，迁移前仍需完整备份。
