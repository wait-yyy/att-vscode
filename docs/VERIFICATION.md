# 问题与验证清单

## 当前行为与回归入口

下表保留 1.6.0 至 2.0.0 的主要风险，并列出重构后的回归入口。测试文件位于 `test/`。本地验收记录见[重构报告](REFACTORING-REPORT.md)，原始基线见[架构审计](ARCHITECTURE-AUDIT.md)。

| 原有问题或风险 | 当前处理 | 自动覆盖或核查入口 |
| --- | --- | --- |
| CPH 与 ATT 同时绑定 27121，启动失败仍显示运行 | 检测 CPH，默认让出端口。绑定成功后更新状态，冲突后允许显式重试 | `server.test.js`、`context.test.js`、宿主联测 |
| 误认为自定义端口会替换浏览器默认端口 | 状态提示双收风险，文档区分单收与双收。只在默认端口提供 ATT 的 CPH 提交快捷入口 | `context.test.js`、[共存指南](CPH-PARITY.md) |
| 错误载荷、分段中文、超量用例 | 按字节接收，校验结构。单题请求体上限 12 MiB，测试上限 500 组 | `server.test.js` |
| 待提交代码覆盖、过期后仍可领取、无效入口 | 先确认目标与语言，单份待取，领取、取消或超时清空 | `server.test.js`、`context.test.js` |
| 外部 .prob 被改写、集中目录同名文件读错 | 精确匹配绝对路径，保留外部缓存和手工改过的内容。兼容 Windows 盘符差异 | `library.test.js`、宿主联测 |
| 编辑独立测试后无法重新读取 CPH 新样例 | 侧栏显示来源，恢复跟随前备份 ATT 用例。运行前重读，单测目标变化时提示 | `context.test.js` |
| 切换项目后题库和进度分散 | 统一根目录，提供复制合并、冲突映射、迁移快照和重复迁移标记 | `library.test.js`、宿主联测 |
| 同号手动题和删除后的旧目录被新题占用 | 导入只按 URL 合并，保留已有代码和进度占用的编号。无 URL 的 Companion 载荷另行识别 | `library.test.js`、`context.test.js` |
| 多窗口编辑后索引回退、损坏时被清空 | 文件版本检查、写锁、临时文件替换、读取校验、按变更字段更新 | `library.test.js`、`context.test.js` |
| 题目改名后重新建模板或覆盖已有源码 | 查找既有工作目录，排他创建源码。已有语言优先于默认模板。批量处理复用目录索引 | `core.test.js`、`library.test.js`、宿主联测 |
| 多题单同题的树节点碰撞，重爬改回旧题单名 | 节点标识包含分组上下文，既有归属和自定义名称保留 | `context.test.js`、`problem-origin.test.js`、`problem-list.test.js` |
| 切题时写错测试，保存失败反复写冲突副本，旧 AI 请求追加到新题 | 消息绑定文件，晚到的保存按原目标和版本执行。失败后继续编辑或切题也保留草稿，暂停该文件的自动保存和评测。只有重试成功或侧栏接收磁盘版本后才恢复。后台任务核对目标 | `context.test.js`、`tests-view.test.js` |
| 口胡历史多窗口互相覆盖 | 历史读改写受同一数据目录锁保护，损坏记录停止写入 | `context.test.js` |
| 截断后的前缀误判为 AC，中文乱码 | 按字节截断，标准输出超限显示 OLE，标准错误单独截断 | `regression.test.js`、`core.test.js` |
| 单题与整场混淆，Gym、团队赛入口丢失 | 解析保留比赛类型和路径，按比赛官方链接收集题面，分题号分别保存 | `oj.test.js`、`regression.test.js`、`context.test.js` |
| 部分比赛入口未传平台参数，个别题失败无提示 | 修正 AtCoder、QOJ 和 Codeforces 入口参数。按抓取总数、翻译结果和建目录结果汇总提示 | `context.test.js`、`list-crawl.test.js`、`samples.test.js` |
| 请求跳转、写请求中断或轮询失败 | 跨来源不转发身份信息，写请求不自动重放。拿到回执后保留提交结果入口 | `regression.test.js`、`nowcoder-submit.test.js` |
| 浏览器登录退出、登录状态识别 | 对浏览器进程、超时和各站返回结果进行模拟与解析测试 | `browser-login.test.js`、`oj-login.test.js` |
| Anthropic 系统消息格式和输出上限、翻译部分失败 | 本地模拟 Messages 接口，验证系统提示、参数修正和翻译回退 | `regression.test.js`、`translator.test.js` |
| 题面样例格式、公式、主题和设置 | 离线页面样本、渲染和配置校验。检查设置声明与运行时一致性 | `statement-format.test.js`、`nowcoder-format.test.js`、`rich-text.test.js`、`ui-theme.test.js`、`settings-schema.test.js` |
| 测试侧栏首次启动偶发 `webview-missing-csp` | VS Code 更改脚本选项时可能提前重载空页面。先写入禁止加载资源的过渡页，再设置选项和消息监听，最后加载正式页面。检查四个页面的策略、脚本标记和资源，以及宿主启动日志 | `context.test.js`、`scripts/smoke.js` |
| 测试列表漏项、版本相同的旧安装包混入联测 | 枚举一级 `test/*.test.js`。打包时检查清单和资源，联测前重新构建比对并核对宿主实际加载的目录 | `scripts/test.js`、`scripts/vsix.js`、`scripts/host-suite.js`、CI |

## 架构重构回归

| 风险 | 如何验证 | 入口 |
| --- | --- | --- |
| 清单、旧入口或方法替换失效 | 从 `514ee52` 的契约核对命令、设置、快捷键、原型和服务导出。用部分替身调用原有方法 | `compatibility.test.js`、`context.test.js` |
| 平台路由选错或意外开启自动提交 | 遍历七站的单题和题单路由，核对能力声明与实际协议，未知入口明确失败 | `platforms.test.js`、`oj.test.js` |
| 切题又切回后出现旧诊断、译文或重试 | 控制编译完成顺序、登录确认、提交失败选择框和状态栏读取完成时间，核对发送次数、进度和回写目标 | `context.test.js`、`oj-login.test.js` |
| 窗口间写入互相影响，旧目录被新题复用 | 两个 Store 交替修改，注入索引替换失败，恢复目录后再次导入，确认原文件、锁、编号和进度 | `library.test.js`、`compatibility.test.js`、`context.test.js` |
| 请求排队、跳转或取消造成重复发送与残留进程 | 回环服务和本地进程模拟慢响应、跨来源跳转、查询中断与窗口释放 | `operations.test.js`、`regression.test.js` |
| 多轮编译复用、进程树与目录清理 | 两窗口各三个同名 C 程序重复准备并计数，变更源码、语言和选项。用真实进程记录父子 PID，检查编译与运行取消、后台子进程、内存和输出预算。通过注册的 `att.runSamples` 启动 Python，再停用窗口 | `program-task.test.js`、`context.test.js` |
| 重建侧栏丢草稿或旧页面更新新视图 | 运行侧栏脚本，模拟回执丢失、接收磁盘前再次编辑、面板关闭重开和重复状态 | `tests-view.test.js`、`context.test.js` |
| 激活、打开和运行时重复刷新，或站点图标始终回退 | 首次读根前跳过刷新，两次读根之间只发一次通知。检查读取结果及站点与比赛图标，宿主日志检查找不到的 ATT 节点 | `context.test.js`、`scripts/smoke.js` |
| 新增模块未接入、形成依赖环或反向引用宿主 | 以激活文件为起点检查全部运行时模块可达、无环及分层依赖，递归核对纯规则入口 | `architecture.test.js` |
| 控制器误取完整窗口或调用未声明的方法 | 真实构造窗口、注册命令，检查各组字段与服务方法，离线 QOJ 抓取、侧栏保存、判题、模拟提交与另一实例读回 | `context.test.js` |
| 双进程编辑冲突或过期成绩写入 | 两个独立进程争写同一题，核对一次成功、一份冲突副本与 16 条记录。另测诊断等待、后台判题和单例评测期间换用例 | `library.test.js`、`context.test.js` |
| 目录操作失败、拖放期间换题或删除时新增成员 | 在选择、编辑器移动、索引提交和回迁阶段注入变更或故障，核对题号、归属、目录、源码及自测 | `context.test.js` |
| 迁移关闭后仍继续、重试重复累计 | 经真实命令导入临时旧库，重复并删除报告后再运行，核对代码和进度。另测关闭时选择框迟到 | `context.test.js`、`library.test.js` |
| 换时区、淘汰明细或首过时间矛盾时扣掉其他题的首过 | 上海记分后在上海、UTC、洛杉矶分别迁移。核对相邻月份、旧版日期保留、存疑报告、校准与恢复后重试 | `progress-migration.test.js`、`joint-progress.test.js` |
| 两入口判题预算不同或截断时误算字节 | 真实 Python 九组输出、混合 stdout 和 stderr、临界多字节字符、取消清理和可控时钟截止 | `batch-budget.test.js` |
| 编辑后迟到的成绩或诊断仍然生效 | 阻塞判题、诊断和记账，覆盖改回、重试、恢复草稿和切题，再用隔离宿主验证 | `context.test.js`、`tests-view.test.js`、`scripts/diff-host.js` |

## 本地执行

推荐 Node.js 22 和 npm，使用锁文件。运行完整的多语言测试需要 GCC/G++、Python 3、JDK。Windows 用 `python`，Linux 和 macOS 用 `python3`。检查测试输出中的失败和跳过数量。构建依赖放在 `node_modules`，不要把它打入 VSIX。

```sh
npm ci
npm run verify
```

已有匹配锁文件的依赖时可从 `npm run verify` 开始。只复测数据和收题逻辑可用 `node --test test/context.test.js test/library.test.js test/server.test.js`。静态检查可运行 `git diff --check`，同时人工核对新增文件已列入提交范围。CI 在 Windows 和 Ubuntu 各自构建、测试、打包，标签发布另走独立任务。

## 隔离的 VS Code 宿主

先构建。使用桌面版可执行文件，不能填 `code.cmd`。Windows 默认寻找当前用户安装的 VS Code。其他安装位置可设置 `VSCODE_EXE`。可选的 `CPH_DIR` 要包含可信的、本机已构建的 CPH 扩展清单和入口，省略它只跑前三种场景。

```powershell
$env:VSCODE_EXE = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe"
$env:CPH_DIR = (Resolve-Path '.temp/cph').Path
npm run test:host
```

脚本在系统临时目录创建 `att-host-*`，为各窗口指定独立的用户数据和扩展目录，测试共用临时题库。读取输出中的 `host.log`，核对以下项目。

1. 项目 A 与项目 B 同时打开同一份源码。B 断言高对比度主题。两个窗口互相等待就绪，再分别运行 Python，核对两次判题的合并进度。项目内没有新建 `.att`。
2. 项目窗口均退出后，`scripts/smoke.js` 的 `checkMigration` 将临时旧库同源题 #42 的一次 AC 合至 #1。核对三次尝试、一次首过和重复迁移进度字节不变。空窗口断言浅色主题，从同一目录打开源码、全测后累计四次尝试。各窗口检查题面、设置、测试、口胡、训练与对拍等入口。`scripts/host-suite.js` 的 `checkCalibration` 在独占的临时库中把复刷多记一次首过。调用 `att.calibrateTraining`，通过原生 Quick Pick 依次操作「预览校准建议 → Esc」「预览校准建议 → 继续确认校准 → 确认校准」「预览校准建议 → 没有可更改的日期」「从备份恢复 → 最新备份 → 继续确认恢复 → 确认恢复」。断言取消不写入、二次无新增备份、热力图变化及恢复后原始字节一致。跨日、时区和失败分支另跑 `node --test test/joint-progress.test.js test/calibration.test.js test/context.test.js`。
3. 若指定 CPH，检查两扩展都已激活，ATT 未生成工作目录缓存、未显示 CPH 提交 CodeLens。使用两份按上游规则生成的临时样本。对 `external.cpp` 执行 `att.importCph`，核对入库的题目与样例，宿主退出后对比外部源码和 `.prob` 的字节、文件标识和修改时间。仅对 `refresh.cpp` 的缓存模拟外部更新，检查 CodeLens 样例数按 1 → 2 → 1 刷新，逐次核对缓存内容，退出后再与初始内容比较。
4. 在隔离窗口切换到临时自定义端口，发一条本地样本 POST，核对响应和题库内容。关掉 ATT CodeLens 并确认命令消失。不会向默认端口发送测试题，也不会向真实 OJ 交题。
5. 每个窗口退出后，脚本检查该窗口的 `user-*/logs/**/exthost.log`，输出以 `[webview]` 开头的检查结果。若找不到宿主日志，或发现 ATT 的 `webview-missing-csp`、题库树分组或题目节点丢失，联测会失败。仍应单独复核其他异常，不要直接转发原始日志。

### 模板与算法库

在 Windows 10.0.26300、i7-13620H、Node 24.15.0 上运行 node scripts/code-library-benchmark.js。各行均为合成题库，另含随包 52 条内置内容。时间单位为毫秒。冷读取是新实例首次加载，首屏是随后检索并序列化前 80 条摘要，均为单次测量，不清系统缓存。热查询取 51 次中位数，连续输入取 21 轮中位数，每轮六个前缀。三档查询阶段均仅读取一次索引。

| 题目 / 模板 / 片段 / 分类 | 冷读取 | 首屏 | 摘要字节 | 热搜索 | 连续输入 | 分类 | 标签 | 单条 | 插入准备 | 模板保存 | 第二窗口刷新 | 打开读取并释放 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1000 / 10 / 50 / 10 | 6.461 | 18.914 | 26010 | 0.330 | 1.997 | 0.085 | 0.159 | 0.123 | 0.007 | 6.211 | 2.658 | 3.327 |
| 10000 / 30 / 300 / 30 | 6.548 | 0.719 | 26727 | 0.949 | 4.797 | 0.112 | 0.051 | 0.038 | 0.007 | 17.163 | 7.744 | 9.394 |
| 50000 / 100 / 1000 / 100 | 20.979 | 0.944 | 29109 | 1.951 | 10.991 | 0.182 | 0.199 | 0.048 | 0.006 | 44.800 | 22.595 | 21.151 |

第二窗口是独立仓储实例，旧版本写入被拒绝。每档循环十次打开、取内置正文和释放并断言缓存清空，末列为整轮中位数。保存会同步替换个人 JSON。首行包含首次初始化开销，表中时间不包含真实 UI。

运行 node scripts/code-library-host.js。VS Code 1.151.1 隔离副本在深色、高对比度和浅色主题下检查真实 Webview、310px 容器和关闭。一次实测从命令到首次 DOM 回执分别为 824、1150、835 毫秒，深色重开两次为 556、472 毫秒。包含探针轮询。使用临时数据，DOM 探针操作表单，验证默认模板、变量、已有源码、选区、检索、原生 QuickPick 和管理页插入、撤销、收藏、补全候选、另一窗口刷新、备份到独立目录恢复与释放。命名、分类、路径、导入选项及确认由替身应答，快选由脚本驱动，未验证系统文件对话框外观、屏幕阅读器或真实键盘接受补全。

node --test test/builtin-snippets.test.js 单独编译运行 12 份模板，批量运行 30 个 C++17、10 个 Python 片段和示例。工具链为 g++ 16.2、gcc、Python 3.14.7、Java 21。固定种子对照覆盖并查集、区间操作、最短路、字符串匹配、LIS、快速幂等。无对应工具链时查看跳过项。其余专项测试见 test/code-library.test.js、test/template-variables.test.js、test/snippet-search.test.js、test/snippet-insertion.test.js 和 test/snippet-import.test.js。详见[使用指南](CODE-LIBRARY.md)。

### 题库高级筛选、随机抽题与组赛

执行 `node --test --test-concurrency=3 test/problem-filters.test.js test/problem-search.test.js test/context.test.js test/training.test.js test/architecture.test.js test/compatibility.test.js`，再运行 `node scripts/problem-filter-host.js`。脚本用 esbuild 在系统临时目录构建扩展，在临时用户目录与扩展目录启动三个隔离的 VS Code 窗口。只在副本注入 DOM 探针，不读个人题库。默认使用 Windows 安装路径，也可用 `VSCODE_EXE` 指定桌面程序。

1. A 库 46 道虚构题。命令 `att.problems.filter` 打开筛选页，翻到第 2 页，再选 Codeforces、dp、中等、2026-05-10 至 12 日、尝试 2 至 3 次、有测试。#2 至 #7 各违反一项，#9 起无练习记录，应仅命中 #1、#8。
2. 保存「周练」、重名重试、切换浅色、高对比度、深色主题，将内容区限制到 300px 检查水平溢出。返回题库再开，移除 OJ 应增加 #2，清空应恢复 46 题。搜索 #999 时禁止抽题和开赛，再加载方案。
3. 重启到 B 库应无方案和条件，再重启到 A 应恢复「周练」及 2 题。追加关键词 #8，随机抽题应打开 #8。重新加载「周练」并设置 15 分钟，取消一次原生选题，再勾选一题确认。检查比赛成员和截止时间。
4. 单元测试另覆盖更新与删除确认、损坏文件、并发修改、过期查询、超量选题、已有比赛和选中题删除。宿主脚本不自动点击系统模态确认框。

### 自动对拍

**独立面板**　先执行 `node --test test/stress-panel.test.js test/context.test.js test/stress.test.js` 和 `node scripts/build.js`。四种语言的模板用例会按编译器可用性标记跳过。继续运行以下两个隔离宿主用例。

1. `node scripts/stress-host.js --panel` 打开临时扩展副本，在真实 Webview 中运行 `att.stress.open` 并点击 DOM 控件。文件与确认对话框由夹具应答，检查实际审阅文档。验证当前源、取消、冲突、拒绝覆盖、深色/浅色/高对比度下 260px 容器无横向溢出。按 [面板模板步骤](../README.md#自动对拍与指定轮次重放) 验证全通过、第 3 轮即停、重放、修改参数与运行控制。将隔离宿主的 PATH 临时指向空工具链目录验证编译失败，再恢复并验证 RE。最后让临时生成器写出 PID 后等待，关闭并立即重开面板，确认进程已退出、清理队列为空、没有旧结果回写。
2. `node scripts/stress-host.js --panel --untrusted` 保持工作区未受信任，验证扩展未激活且对拍命令均未注册。信任检查、伪造消息、切题切库后迟到的文件对话框另有控制器测试。

**AI 对拍程序和反例分析**

1. 运行 `node --test test/stress-ai.test.js test/context.test.js test/stress-panel.test.js test/stress.test.js test/counterexamples.test.js test/verification.test.js test/ai-tests.test.js test/architecture.test.js`。核对非法响应、缺配置、重生成失败、版本失效、编译失败、超时、取消和试跑信任边界。
2. 准备 VS Code 和 Python 3，运行 `node scripts/build.js`，再运行 `node scripts/stress-host.js --ai`。脚本使用临时配置、合成题库、回环地址上的模型替身与隔离扩展副本，实际操作 Webview 和只读文档。原生确认由夹具应答，临时副本在执行器调用编译与运行命令前分别计数。
3. 选第一题当前源，生成 Python 双角色，取消后重试，切换角色、修改草稿、拒绝预览、恢复、重发旧消息，确认期间切到第二题。检查两个计数均为 0。返回第一题重新生成，再单独生成参考解，在浅色、高对比度和深色下检查 260 px 布局。
4. 设置 5 轮、主种子 42、规模 100、单次 10000 ms。确认运行应在第 3 轮出现差异。按种子和按原始输入各重放一次，应累计编译 8 次、执行 14 次。检查试跑不能加入测试。分别返回有效与无效分析，检查历史、源码和测试未变。点「按范围造测试…」只打开边界配置。

**按规模比较性能**

1. `node --test test/stress-performance.test.js test/stress.test.js test/stress-panel.test.js` 核对固定计时、空样本、全失败、计时缺失、百万轮累积、暂停和终止。待测 2、4、6 ms 的平均、最小、最大、合计为 4、2、6、12 ms，参考 9、3、6 ms 为 6、3、9、18 ms。第 4 轮待测超时，两边均不入统计。
2. 执行 `node scripts/build.js` 后运行 `node scripts/stress-host.js --panel`。临时项目中审阅 Python 求和示例，主种子 42，总轮数 6，输入 `256，8`。按 8、256 升序各得到 3 对。比较两条线、4 个点的提示、表格四项数值和宿主快照，不断言绝对耗时。切换浅色、高对比度、深色检查 260px 容器和图表焦点。第 6 轮重放输入应有 256 个数。
3. 改为 `8 32 256`，总轮数 3，关闭遇错即停，让待测仅在长度 32 时多加 1。该规模应显示无可比样本、输出不一致，两条线均在中间断开。另核对编译失败、RE、暂停后终止、关闭重开、进程清理及原测试、比赛和训练记录不变。可手动用 Tab 聚焦图、表和说明，用方向键滚动、回车展开说明。

**反例历史与确认追加**

1. `node --test test/counterexamples.test.js test/context.test.js` 覆盖首错事件在下一轮前已落盘、无生成器重跑、跨库和同号换来源、限量、原子写失败、截断、损坏、确认期间切题切库和 CPH 副本。测试只用临时目录。
2. 准备 Python 3 和 VS Code，执行 `node scripts/build.js`、`node scripts/stress-host.js --history`。脚本用两个全新配置分两次启动 VS Code，共用一份合成题库。通过临时扩展副本驱动真实 Webview DOM、编辑器、Python 和侧栏。文件选择、确认答复和剪贴板使用替身，不改系统剪贴板。
3. 首次运行关闭「遇错即停」，严格比较 2 轮，两轮均 WA。生成器按字节输出包含轮次、混合换行、空行、制表符和尾空格的输入。用临时普通文件阻挡历史目录创建，验证写入失败提示，解除后重试，只保存第 1 轮。修改生成器后退出。
4. 第二次打开原题，核对三主题 260px 显示、三份复制原文和「下一处」。原文重跑两解须逐字回显第 1 轮输入，种子重放须提示版本和生成结果变化。回到原记录，先取消，再确认加入，最后重复点击。原样例保持不变，侧栏只增加一条已标记参考来源的用例。切题再切回，令参考解部分输出后异常退出，检查禁止加入。破坏该条临时历史再刷新，确认其余三条仍可读。两次运行均核对进度与比赛未变。

**反例调试**

1. 运行 `node --test test/counterexample-debug.test.js test/counterexamples.test.js test/context.test.js`。核对原文和缩减记录、无尾换行、拒绝错误来源和版本、未信任、缺少扩展、启动失败、迟到会话、取消与停用。
2. Windows 上安装 VS Code、Python、Microsoft Python 与 Python Debugger。C/C++ 另备 Microsoft C/C++ 及 MinGW 的 GCC、G++、GDB。脚本从 `~/.vscode/extensions` 复制所需扩展到隔离目录，使用新配置和合成题库。执行 `node scripts/build.js`，依次运行 `node scripts/stress-host.js --debug`、`node scripts/stress-host.js --debug-c` 和 `node scripts/stress-host.js --debug-cpp`。用 `node scripts/stress-host.js --panel --untrusted` 检查受限模式。
3. 宿主在含中文、空格、括号、美元符和 & 的路径生成一次 WA，先拒绝，再双击「调试待测程序」。文件选择和确认由夹具答复，面板、调试适配器和进程使用真实实现。核对一次启动事件、原文件堆栈和断点（Python 第 3 行，C/C++ 第 9 行），GDB 若先暂停则继续。逐字节比较收到的中文、引号、反斜杠、特殊字符、空白、CRLF/LF 和末尾双换行，检查退出事件、临时目录、源码、启动配置、测试和成绩。Python 再于断点处终止，验证未运行下一行且目录已回收。

**约束内缩减**

1. 执行 `node --test test/shrink.test.js test/context.test.js test/counterexamples.test.js`，覆盖格式、边界、两次复现、异常输出、预算、取消、自定义校验、过期消息、满额保留来源与原件复现。
2. 准备 Python 3 和 VS Code，执行 `node scripts/build.js` 和 `node scripts/stress-host.js --shrink`。脚本在独立配置、扩展副本及临时库中点击真实 Webview，使用文件选择、通知答复和剪贴板替身。打开第 1 题，在「自动对拍」选择当前源、参考解和生成器，严格模式跑 1 轮。生成器给出 8 个整数 `4 1 5 6 7 3 2 31`，待测解在最大值 ≥ 8 时多加 1。
3. 展开「自动缩减失败输入」，确认未选格式不能启动。声明 n 为 1～8、元素为 0～100。三主题切至 260px，检查无横向溢出。依次验证上界填 10、拒绝源码确认、手选异常退出的缩减器、运行中取消、次数设为 1 均保留原件。
4. 恢复 64 次、60000 ms，核对原件与最佳预览、停止原因和单个 8 的新记录。复制输入，取消一次追加，再确认一次。核对只增加一条参考答案为 8 的测试。分别重跑缩减版和原件，都应为 WA，比赛和日常进度不变。

**调度和原命令**

1. 准备 Python 3，运行 `node --test test/stress.test.js test/program-task.test.js test/output-comparison.test.js test/verification.test.js`。核对超时、异常退出、无效输入、严格模式、预算、取消以及 PID 和临时目录回收。
2. 运行 `node scripts/build.js`，再运行 `node scripts/stress-host.js`。脚本在系统临时目录中建立独立用户目录、扩展副本、两题题库和进行中的比赛。仅在这个合成项目中关闭信任提示。文件对话框与源码确认使用夹具答复，脚本先检查只读文档中三份源码。原生快捷输入用宿主命令选择，进度由真实通知转发给检查器。
3. 按 [README 的三个 Python 文件](../README.md#自动对拍与指定轮次重放)复验。运行「开始自动对拍」，输入 `5 42 100 2000`，确认首错报告含 `3 53`，重放第 3 轮确认输入一致。改选继续模式，准备时暂停，重复启动应被拒绝，继续后完成 5 轮，首错仍是第 3 轮。再次暂停后终止应为 0 轮。
4. 拒绝确认或在确认时改生成器，均不得启动。分别在暂停时关闭当前审阅标签、直接切换另一题源码和更改隔离的题库路径。检查无过期结果，原测试和完整进度（含比赛）未变。直接切换编辑器可避免「打开题目」命令自身更新浏览时间。

### 普通测试 WA 卡片

运行 `node --test --test-reporter=spec test/output-comparison.test.js test/tests-view.test.js test/ui-theme.test.js test/context.test.js test/architecture.test.js` 检查判定、页面消息、异常、草稿、AI 未配置及取消、过期响应和分层。再在有 Python 和桌面版 VS Code 的 Windows 环境执行以下命令。

```powershell
node scripts/diff-host.js
node scripts/diff-host.js 'Default Light Modern'
node scripts/diff-host.js 'Default High Contrast'
node scripts/diff-host.js 'Default High Contrast Light'
```

每次在系统临时目录 `att-diff-*` 建立独立开发副本、用户数据、扩展目录和合成题库。只在此测试实例信任合成程序，关闭 Companion，替换 AI 配置、模型和剪贴板写入。探针仅插入临时副本，操作真实 Webview 控件并检查 DOM、焦点、滚动和保存结果。主题编号 1、2、3、4 分别为浅色、深色、高对比度深色、高对比度浅色。可设置 `VSCODE_EXE` 指向桌面程序。

1. 打开第一题的「测试」，运行 Python 回显程序。9 组覆盖多处差异、缺行、Tab、默认忽略空白、RE、HTML、空输出和行尾。检查第 1 行第 5 列的 3 与 8 及所属数字。恶意标签应为纯文本，AC 和 RE 无差异控件。
2. 以 228 像素内容宽度切换并排与上下、显示空白。聚焦「下一处」后激活，检查按钮焦点和第 2 行第 50001 列的 5 与 6。展开后高亮仍可见，折叠后位置不变。「复制差异」和「AI 找错」使用同一处片段。
3. 在第九组连续点击「下一处」，核对第 1 行第 5、9 列的高亮、复制与 AI 替身收到的片段，检查单处循环、回绕和多卡独立。
4. 修改输入后立刻切换第二题，核对新题没有旧卡片，第一题的 `tests.json` 收到编辑。测试使用编程方式激活真实按钮，手工复核键盘时可按 Tab 到「下一处」，再用 Enter 或空格循环。
5. 第二题启动真实 Python 后等待程序写出启动标记。回显前通过 DOM 把期望从 `other` 改成 `changed`，核实旧程序返回时磁盘仍是旧期望、尝试数为 0。保存后聚焦输入框，分发 Ctrl+Enter 键盘事件重跑，只产生一次 WA。再验证仅编译、非首例单测和独立文件运行不记题库进度。浅色两组请求最大化，深色两组使用默认窗口，记录 Webview 实际视口。228px 是探针限制的内容宽度。

### AI 思路分级评估与双解法对比

在有桌面版 VS Code 的 Windows 环境运行以下命令。宿主使用独立配置和扩展目录、内存密钥存储、临时题库与回环 HTTP 替身。仅在临时扩展副本注入 DOM 探针和文件对话框应答。题意、两份算法和分档应答见 `test/fixtures/idea-coach.js`。

```powershell
node --test --test-concurrency=1 test/idea-coach.test.js test/code-analysis.test.js test/context.test.js test/core.test.js test/ai-tests.test.js test/architecture.test.js test/compatibility.test.js test/ui-theme.test.js
node scripts/build.js
node scripts/ai-tests-host.js --coach
```

1. 空窗口执行 `att.openPanel`，填入最大非空连续子段和题意和遗漏全负边界的思路。检查限制不足提示及没有「当前代码」选项。打开第一题，添加超过 28000 字符的未保存注释。点「AI 助手 → 思路训练 → 思路分级评估」，依次选三档。核对自查问题、局部建议与未运行反例、归纳证明。替身断言文字评估没有附带源码。
2. 点「双解法对比」，先留空 B，再依次对比双文字、当前源码与文字、显式选择的 `main.py` 与 `fast.py`。核对 A 枚举、B 递推，文件名、复杂度和依据逐项对齐，模型伪链接按字面展示。在深色、浅色、高对比度深浅两色下分别设置面板宽度 260、320、640 像素，检查上下和并排布局及按钮边界。
3. 重选时取消 B，再选另一题的文件，确认旧报告清空且无新增调用。模拟损坏响应，点「重试 → 停止 → 重试」，检查回环连接断开和重新选文件。点原「方向」提示和「打开口胡通道」，核对独立面板。请求中切题，确认再次断连、表单清空，首题源码和成绩文件未改变。完整流程预期 12 次请求。
4. `test/context.test.js` 另测切库、关闭、旧请求号、未配置与迟到响应，`test/idea-coach.test.js` 覆盖单侧 30000 字符上限、同文件、源码变化和模型判异题。宿主中的文件选择和确认由替身应答，模型内容来自夹具，不能据此评定真实模型的算法判断质量。

### 单场模拟赛复盘

1. 运行 `node --test test/contest-review.test.js test/context.test.js test/training.test.js` 核对跨年、赛前通过、赛内失败后通过、提前结束、截止回执、补练、明细截断、迁入和过期消息。再运行 `node scripts/build.js` 和 `node scripts/ai-tests-host.js --contest-review`。
2. 启动器隔离用户目录、题库、扩展副本和本机回环模型。训练中心 DOM 探针执行 `att.contest` 打开后的操作，只有保存路径与取消答复使用对话框替身。历史应排除进行中比赛。先预览零通过场，再选「跨年历史」，核对通过 1/2、总尝试 4、首过 00:15:00、截止回执与赛后本地补练。
3. 点击「生成 AI 建议」，拒绝没有 MLE 依据的内存推测。取消一次保存，再保存事实版。第二次建议应忽略模型自报的 999 次尝试和额外断言。依次选择同名、缺失目录、新文件。检查原件保留、失败可重试、两份 Markdown 的事实段完全一致。
4. 在深色、浅色、高对比度主题下分别检查 260 和 320 像素宽度的正文和按钮。三次延迟请求分别点击取消、切换比赛、关闭训练中心，确认连接中止。最后逐字节比较合成题库的进度文件。另用窗口测试覆盖切题、切库和保存期间另一窗口淘汰记录。

### 专项训练推荐

1. 执行 `node --test --test-concurrency=2 --test-reporter=spec test/recommendations.test.js test/context.test.js test/training.test.js test/problem-search.test.js test/problem-filters.test.js test/contest-review.test.js test/architecture.test.js test/compatibility.test.js`。覆盖空库、旧记录、重复归属、失误下限、取消、同号切库、并发删除、同名保护、写入失败及选题中另开比赛。
2. 运行 `node scripts/build.js`，再执行 `node scripts/ai-tests-host.js --recommendations`。脚本以临时用户目录、内存凭据存储、临时题库和回环模型启动 VS Code。仅向扩展副本注入 DOM 探针。可用 `VSCODE_EXE` 指定桌面程序。
3. 在 `att.training` 的「专项训练」输入图论、5 题、中等优先，勾选 AI。替身混入重复、伪造及方向外编号和假链接。应只出现本地 #1、#2、#3，#3 排首位，提示还差 2 题。深色、浅色、高对比度各测 260 和 320 像素。第二次请求挂起，点取消并核对服务端断连。
4. 关闭 AI，重新生成并依次打开三题。回到专项训练取消勾选 #1，创建「图论周练」，再点一次验证同名拒绝。重新从磁盘比对题目、原分组和工作目录。填写 15 分钟，第一次在原生选题框按 Esc，第二次确认 #2、#3。核对计时、比赛名称和落盘题号，重复开赛应拒绝。

### 按题隔离的 AI 多轮追问

在已安装 VS Code 的 Windows 桌面上运行。脚本使用临时题库和配置、内存密钥存储、合成源码与测试结果、回环 HTTP 服务，DOM 探针只注入临时扩展副本。

```powershell
node --test test/ai-conversation.test.js test/context.test.js test/architecture.test.js test/code-analysis.test.js test/regression.test.js
node scripts/build.js
node scripts/ai-tests-host.js --chat
```

1. 打开第一题和题目面板，选「AI 助手」，回车提问。修改未保存源码，勾选第一轮代码和测试 #2，不选标准错误。点「问 AI」后在回环服务等待期间打开第二题，检查连接关闭、第二题没有旧记录且请求不含第一题材料。
2. 切回第一题，重试中断轮，检查旧代码与所选测试片段。再重新生成第一轮，核对原版源码，保留第二轮回答。切换深色、浅色和高对比度，分别检查 260 和 320 像素宽度。
3. 关闭并重开面板，核对两轮回答。新建对话、发送、停止，再发送并确认清空。两次请求都应断连，清空后记录为空。下拉选回原对话，核对旧回答和磁盘源码。
4. Node 测试额外覆盖同号跨库、独立文件、无题、过期请求、失败脱敏、上下文上限、三种协议的角色顺序及参数重试期间断连。

### AI 复杂度分析与竞赛代码审查

在 Windows 的 VS Code 桌面环境依次运行以下命令。脚本使用临时用户目录、内存密钥存储、合成题库、扩展副本和回环 HTTP 替身。DOM 探针只注入该副本。

```powershell
node --test test/code-analysis.test.js test/context.test.js test/core.test.js test/ai-tests.test.js test/architecture.test.js test/compatibility.test.js
node scripts/build.js
node scripts/ai-tests-host.js --analysis
```

1. 用 `test/fixtures/code-analysis.js` 的多组乘积和题，打开第一题并添加未保存修改。运行 `att.ai.complexity`，检查本机替身收到约束、时限、内存及准确行号。核对整体、双重循环、超限风险与优化建议，点击选中第 8 行。
2. 点击「竞赛代码审查」，核对越界、溢出、跨组残留的排序与触发条件。第 999 行无法定位，HTML 与伪链接按字面展示。切换深色、浅色、高对比度，分别检查 260 和 320 像素下的报告宽度与按钮边界。点击溢出项，选中第 9 行。
3. 编辑后检查旧报告没有定位按钮。重新分析收到损坏响应，重试并停止挂起请求，确认替身连接断开。再次重试应使用新源码。启动 `att.ai.review` 后切题，连接再次断开且新题无旧报告。
4. 清空第二题源码后点「复杂度分析」，确认未发请求。恢复代码后重试，检查范围未知时的假设。依次点击分级提示、找错、题解和翻译。替身共收到 11 次调用，首题磁盘源码不变。未配置、超时、伪造消息、切库及关闭由控制器替身测试覆盖。

### 任务 21 · AI 找反例

在 Windows 已安装 VS Code、Python 与仓库依赖的环境执行以下命令。宿主脚本使用系统临时目录、新配置和扩展目录、内存凭据存储、合成题库及回环 HTTP 模型替身。仅临时扩展副本注入 DOM 操作，不改日常工作区。

```powershell
node --test --test-concurrency=1 --test-reporter=spec test/counterexample-search.test.js test/context.test.js test/ai-tests.test.js test/verification.test.js test/counterexamples.test.js test/stress.test.js test/tests-view.test.js test/stress-panel.test.js test/architecture.test.js test/stress-ai.test.js test/output-comparison.test.js
node scripts/build.js
node scripts/ai-tests-host.js --hunt
```

1. 宿主打开非负整数求和题，待测程序在首数为零时固定输出 0，参考程序求两数之和。在 AI 页填写「零边界错误」，点击「AI 找反例 → 生成候选」。确认空白输入被过滤，剩余两组未核验。
2. 选择 `brute.py`，核对两份源码后认可独立参考并运行。`0 8` 实测为 0，参考为 8，显示 WA。`2 3` 的模型答案为 4，两程序均为 5，显示未复现。依次使用深色、浅色和高对比度主题检查高亮、显示空白、切换布局和下一处。
3. 点击「继续找同类」，新增 `0 9` 并保留第一组证据。把第一组送入对拍，核对只读文档中的两份源码及原始输入，再确认运行。检查历史差异、隐藏的种子按钮及「AI 分析失败」的结构化结果。
4. 从记录确认追加两次，第二次应提示重复。检查侧栏只新增一项，答案与参考原始输出逐字相同，保留核验来源。关闭候选后单跑该项，从 WA 卡片再次发起找反例，验证失败摘录。比较训练和比赛进度文件，应保持不变。
5. Node 回归另覆盖模型错猜、无参考、参考失败和超时、待测崩溃和超时、同源拒绝、取消、切题、切库、面板关闭、历史原文重跑和未认可的 AI 草稿。

### 任务 22 · 独立口胡通道

在安装了 VS Code、Python 和仓库依赖的 Windows 上运行以下命令。脚本只在系统临时目录创建题库、编辑器配置和扩展副本，使用内存凭据存储与回环 AI 替身。DOM 驱动只注入临时副本，实际差异、Quick Pick、编译运行及保存使用 VS Code 和本机执行器。

```powershell
node --test --test-concurrency=2 --test-reporter=spec test/kouhu.test.js test/context.test.js test/architecture.test.js test/ai-conversation.test.js test/idea-coach.test.js test/stress-panel.test.js test/stress-ai.test.js test/stress.test.js test/verification.test.js
npm.cmd run verify -- --test-concurrency=3 --test-reporter=spec
node scripts/ai-tests-host.js --kouhu
node scripts/ai-tests-host.js --untrusted
git diff --check
```

1. 打开求和题与 `att.kouhu.open`。输入「求和」，只能检查。分别补充「读两个数」「包括零也相加」，每次再检查。到第三次检查才可生成。生成后看当前源码差异。
2. 先拒绝临时运行再确认。样例 `1 1` 期望 2，结果 AC。空配置点对拍，检查参考解提示和保留的 AC。依次生成两份 Python 草稿，逐项确认三个程序。首轮 `0 8` 实测 0、参考 8，WA。切换深色、浅色、高对比度，缩窄面板至不超过 480 像素检查首差、按钮及页面横向溢出。
3. 关闭重开，使用保存的参考解，修正零边界并保存一版。检查旧结果失效和前版差异，重新确认样例，并只确认候选与参考解重放原输入，期望 AC 和 PASS。
4. 在临时配置启用保存后自动运行。拒绝写入，再独立确认覆盖。每步对比原稿、测试及进度文件，只有最后一步可改变原稿，不能触发判题。重开核对 10 条历史，切第二题检查隔离。
5. Node 测试另覆盖模型格式异常、编译失败、无样例、样例差异、旧授权、取消、切库、原稿冲突、旧历史迁移、删除清空、上限及普通问答隔离。受限宿主验证未信任时扩展不激活。

### AI 测试候选

在仓库根目录执行以下命令。桌面程序路径沿用上面的 `VSCODE_EXE`。

```powershell
node --test --test-reporter=spec test/verification.test.js test/ai-tests.test.js test/output-comparison.test.js test/tests-view.test.js test/context.test.js test/core.test.js test/architecture.test.js test/compatibility.test.js test/regression.test.js test/library.test.js test/samples.test.js
npm run verify
node scripts/ai-tests-host.js
```

核验测试和宿主步骤需要 Python 3（Windows 的 `python`，其他平台的 `python3`）。最后一条命令创建独立的用户数据、扩展目录、临时项目、两道虚构题及一场模拟赛。只在临时扩展副本加载 DOM 探针。模型替身仅监听本机随机端口，无需账号。宿主脚本自动完成以下交互。

1. 打开第一题，执行 `att.ai.generateTests`，选择代码弱点并勾选源码。第一次响应非法，核对参数保留后重试。核对意图中的 HTML 按原文显示、未验证标识和缺失输出警告。关闭面板，核对 `tests.json` 原文不变。
2. 用 `att.openPanel` 打开题面，点击「AI 助手 → AI 造测试数据」。生成中点击取消，核对本机连接断开。再次生成后切到第二题，检查两题测试均未改变。
3. 回到第一题重新生成，在深色、浅色、高对比度下检查 286 px 宽的预览卡片。核对已有重复、候选间重复、缺失和冲突项均不可选。取消全选、全选、再取消第 6 项，只选第 1 和第 5 项。
4. 连续两次重生成第 6 项。第一次替身响应非法，检查旧值和勾选仍在。第二次检查仅该项替换成功。按 Esc 取消追加，检查原文件不变。在临时题库占用写锁后双击追加并确认，检查失败时保留选择。释放锁再双击确认，核对只追加两项，首行换行、首尾空格和空输出完整保留。
5. 切走并重开第一题，打开测试侧栏。检查两处「AI · 未验证」，修改最后一项答案，等到自动保存，检查该项变为「手动修改 · 未验证」且另一项来源不变。
6. 打开临时外部 CPH 样例和同名 Markdown。确认框打开后模拟另一窗口向 `.prob` 加入与第 5 项同输入、不同答案的用例。确认被拒绝，未创建 ATT 副本。点击「重新核对」，只剩第 1 项选中。再次确认并重新解析，检查 ATT 副本保留外部两项并只追加一项，外部文件与并发修改后逐字节一致。

7. 第二题保存原测试、两份源码和进度快照，预览六项。检查 280 和 320 px 下长文本滚动、脚本文本和按钮边界。取消第 6 项并勾选第 5 项仅运行，重生成第 6 项后检查选择。第 3 项无参考试跑先取消再确认，匹配仍为未验证。
8. 第 1、2、5 项选本地 brute.py，预览后改成未保存的求和程序，旧版本确认应失败。重新核对完整源码，先仅试跑，再单独认可并运行。检查三主题的核验、冲突、未验证及差异。
9. 取消再确认采用第 2 项，补齐第 5 项后重新判重。仅勾第 1、2、3 项，取消再确认追加。切题重开检查来源，单跑已核验 WA 和未验证匹配，修改已核验答案检查失效。确认原样例、磁盘源码和除最近打开时间外的进度与比赛不变。

另运行 `node scripts/ai-tests-host.js --untrusted` 确认受限窗口未激活 ATT。仓库内的 `docs/AI-TESTS-ACCEPTANCE.md` 记录了真实 Python 长输出、切题与取消回收、替身范围和未验证边界。

### 跨模块复验

1. 按上面的隔离宿主流程核对迁移到恢复。迁移由夹具调用 `migrateLibrary`，校准和恢复走扩展的原生选择器。
2. 先构建并准备 Python 调试扩展，运行 `node scripts/ai-tests-host.js --hunt --chain`。首行长度为 3，数组为 `0 0 8`。经参考核验与 WA 高亮后送入对拍，声明长度 1 至 3、元素 0 至 9。检查缩减到 `0 1`、重跑仍 WA，在原文件第 3 行核对调试变量。返回原件分析并确认追加，重复点击后仍只追加一次。此项在临时副本中核对完整源码后应答通知，调试器、编辑器和本地运行真实。普通造例另跑 `node scripts/ai-tests-host.js`。
3. `node --test test/recommendations.test.js` 用同一临时库串联多条件筛选、组赛、三次判题记录、结束、保存复盘、过滤替身伪造编号和按题单重开。界面操作分别用 `node scripts/problem-filter-host.js`、`node scripts/ai-tests-host.js --contest-review` 和 `node scripts/ai-tests-host.js --recommendations`。
4. 运行 `node scripts/ai-tests-host.js --kouhu` 核对两轮补充、差异、样例、对拍、重开修正和独立写入。再用 `--chat`、`--analysis`、`--coach` 分别复核普通追问、代码分析和思路入口。

## 从安装包复测

`npm run package` 在创建文件前用 vsce 预检清单，打包后重新核对 ZIP 内条目。扩展入口、`package.json`、许可证、清单内的媒体、资源和文档与本地逐字节比较。检查 VSIX 标识、发布者和版本，生成的元数据及改写链接的 README 和 CHANGELOG 必须非空。混入源码、交接文件或未列出的内容会报错。新增资源时同步核对 `scripts/vsix.js` 的 `packageSources`，用 `node --test test/vsix.test.js` 验证忽略规则和异常分支。

按上文准备桌面版 VS Code 和可选的 `CPH_DIR`。直接运行 `npm run package` 会使用根目录的同名包路径。保留原包时，在同一 PowerShell 会话中使用唯一的临时路径。

```powershell
$dir = Join-Path (Join-Path $PWD.Path '.temp') ('att-check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
$vsix = Join-Path $dir 'att-candidate.vsix'
npm run package -- --out "$vsix"
if ($LASTEXITCODE -ne 0) { throw '临时包构建失败' }
npm run test:vsix -- "$vsix"
if ($LASTEXITCODE -ne 0) { throw '解包宿主失败' }
node scripts/smoke.js --install-vsix "$vsix"
if ($LASTEXITCODE -ne 0) { throw '隔离安装失败' }
Get-Item -LiteralPath $vsix | Select-Object FullName, Length
Get-FileHash -LiteralPath $vsix -Algorithm SHA256
```

`test:vsix` 会重新构建扩展入口，比对现有 VSIX，再把已校验的内容写到新建的 `att-host-*/vsix/`。宿主会检查实际加载路径并执行上面的场景。该命令不会重打包、发布或替换日常安装。使用自定义输出路径时，运行 `npm run test:vsix -- ./my-build.vsix`。若需单独测试已经解包的可信目录，仍可设置 `ATT_EXTENSION_PATH` 指向其 `extension` 子目录，运行 `npm run test:host`。

Windows 上的 `--install-vsix` 使用桌面 CLI 安装到新建的独立扩展目录，验证安装入口字节、实际加载位置和视图激活，再执行同一套宿主检查。保留先前包。若再修改扩展、静态资源或随包文档，用新目录重做打包和两轮宿主复测。已打包的 README、CHANGELOG 可能被 vsce 改写，单独复测不能证明这两份文档与工作区同步。

## 发布前人工核对与边界

- 代码和题面分屏、同组切换，题面缩放，窄侧栏、高对比度与浅色主题。打开两道题快速切换，在测试输入框修改内容后立即运行，确认原题保存且没有串题。
- 使用测试项目备份演练旧库迁移、重复迁移、编号冲突、多个窗口修改同一份测试、重载后恢复。不要用唯一的真实题库做破坏性演练。
- 宿主联测验证命令、CodeLens、样例文件、接收器与实际评测，不验证每个像素、浏览器扩展按钮、在线服务状态或账户权限。浏览器和 OJ 版本变化需另行核对。真实提交、付费模型调用、市场发布都是独立操作。
- 多文件迁移不能提供断电时的整库原子性。正式迁移前备份，异常时按 [恢复指南](GLOBAL-LIBRARY.md) 对照报告和快照处理。
