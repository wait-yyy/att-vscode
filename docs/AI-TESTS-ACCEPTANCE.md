# ATT 第 2 阶段 AI 测试点联合验收

**结论为修复后通过。** 05、06、07 各自通过复验，生成到侧栏单测的完整链路已在真实扩展宿主跑通。修复 P0 一项、P1 三项，无已知未解决的 P0、P1 或 P2。具备进入 08 的前置条件。本次仅验收 05～07 与 03、04 的衔接，未开发或验收后续任务。

## 环境与基线

- 2027-01-01，Windows 10.0.26300，VS Code 1.151.1，Node.js 24.15.0，npm 11.12.1，Python 3.14.7。分支 `refactor/att-architecture`，HEAD `0f8affb`，清单版本 2.0.0。
- 开始时 `git status --short` 显示 58 个已修改文件、34 个未跟踪条目（含折叠目录），无暂存变更。候选模块、宿主脚本和多份测试原已存在但尚未跟踪。未清理、回退或提交。验收期间工作区仍有同期改动，统计按各轮实际发现的测试计算。
- 对照第 05 至 07 项的验收清单及 README、ARCHITECTURE、DATA-FLOW、VERIFICATION。仅使用独立临时库、虚构输入和本机替身。未使用日常配置、真实模型、OJ、上游账号或个人题库。

## 证据索引与实跑结果

在项目根目录按下列命令复验。构建产物用于隔离宿主，不需要 VSIX。

```powershell
node --test --test-reporter=spec test/ai-tests.test.js test/verification.test.js test/output-comparison.test.js test/tests-view.test.js test/context.test.js test/core.test.js test/architecture.test.js test/compatibility.test.js test/regression.test.js test/library.test.js test/samples.test.js

npm run verify -- --test-reporter=spec
node scripts/ai-tests-host.js
node scripts/ai-tests-host.js --untrusted
node scripts/diff-host.js 'Default Dark Modern'
node scripts/diff-host.js 'Default Light Modern'
node scripts/diff-host.js 'Default High Contrast'
git diff --check
```

| 范围 | 通过 | 失败 | 跳过 | 观察 |
| --- | ---: | ---: | ---: | --- |
| 11 文件首次基线 | 228 | 0 | 0 | 未加本轮回归 |
| 11 文件最后一轮 | 261 | 0 | 0 | 含真实 Python 取消和失效回归 |
| 最后一次 verify | 503 | 0 | 0 | 构建成功，取消和待办均为零 |
| H 可信宿主 | 1 | 0 | 0 | 完整运行，10 次本地 HTTP 请求 |
| U 未信任宿主 | 1 | 0 | 0 | 实测 isTrusted 为 false，ATT 未激活，相关命令不可用，0 次请求 |
| D 差异宿主 | 3 | 0 | 0 | 深、浅、高对比度各一次，窄栏 228 px |
| 变更空白检查 | 1 | 0 | 0 | git diff --check 退出 0，另检未跟踪的本次文件 |

宿主按脚本进程计数，测试集相互包含，不相加。H、U 对应 `scripts/ai-tests-host.js` 的两种模式，D 对应 `scripts/diff-host.js`。下表 A、C、V、O、S、L 分别对应 `test/` 下的 `ai-tests.test.js`、`context.test.js`、`verification.test.js`、`output-comparison.test.js`、`tests-view.test.js`、`architecture.test.js`。C 使用 VS Code 接口替身，标注真实批跑的用例实际启动 Python。H、U、D 启动桌面版 VS Code。

### 中间异常及复验

- 首轮 D 深、浅通过，高对比度报“等待界面刷新”。单独执行高对比度通过，之后两轮三主题均通过。期间该脚本有同期变更，未能确定首次超时原因，不把重跑成功视为已修复根因。
- 同期 `src/commands.js` 引入尚未出现的模块。单跑 C 报 `Cannot find module './controllers/stress'`，单独解析为 `MODULE_NOT_FOUND`。当时 11 文件统计为 130 通过、2 失败、0 跳过，分别是架构构建和 C 文件加载。verify 在构建时因 `Could not resolve "./controllers/stress"` 停止，未进入测试。没有补桩或改动相关模块。文件出现后重新构建，11 文件 257 通过，全库 489 通过。补齐四个真实进程场景后，末轮结果见上表。不同轮次还包括同期新增测试。
- 额外超时实验用 Node HTTP 服务只监听 127.0.0.1 随机端口。以 custom 和虚构模型调用 `generateCandidates` 及真实 `llmChat`，第一个请求不响应，90 秒收到 `ETIMEDOUT`，相同参数重试返回一组。C 另用超时错误替身验证界面状态。没有缩短生产超时。
- 另用 `verifyInputs` 启动 Python 和独立管道子进程，启动标记出现后 abort。两进程查询均返回 ESRCH，批跑目录无残留，取消项没有输出。相同检查现已纳入 C 的四个“候选真实批跑”用例。

## 验收矩阵

| 编号 | 验收项 | 验证方式 | 预期结果 | 实际结果 | 证据 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| 03-1 | 全文判定与定位 | O、V 真实长行与模拟截断 | 仅用完整文本判定 | 30001 列才不同仍定位正确，截断无比较、无采用 | core/output-comparison、application/verification.assessment | 已通过 |
| 04-1 | 侧栏 WA 联动 | H、D、S | 首差、两侧高亮、未验证匹配可分辨 | H 首行首列高亮 8 和 2，D 定位第 2 行 50001 列并可导航 | media/output-diff.js、tests-view.js | 已通过 |
| 05-1 | 双入口 | H、C 命令注册与题面按钮 | 同一配置和授权流程 | 两处均到配置页，未确认不追加 | controllers/ai.runTestGeneration | 已通过 |
| 05-2 | 基础、边界、极端、随机、特殊、易错、代码弱点、大规模压力 | A 八组逐一检查替身收到的提示 | 题面、输入输出格式、约束、样例、数量、规模、附加要求均生效 | 8 种策略、2 组、规模 73 和补充要求均匹配 | core/ai.generateTestsMessages | 已通过 |
| 05-3 | 参数与不支持场景 | A、C、V | 数量 1～20，规模 1～10000，要求最多 500 字符 | 上下界有效，越界、非整数、未知类型、空题面、必需源码缺失被拒绝，支持同名 Markdown，核验拒绝 txt | core/test-candidates、application/verification.snapshot | 已通过 |
| 05-4 | 源码授权 | A 计读取次数、C 未保存文档 | 默认不读不发，弱点必须授权 | 默认读取 0 次，勾选后使用编辑文本，忽略重生成时伪造的开关 | application/ai-tests.generateCandidates、controllers/layout.readSource | 已通过 |
| 05-5 | JSON 容错和数量 | A、H | 正常、围栏、常用包裹及可恢复成员可用 | 非法响应可重试，部分损坏仅保留完整项，少报提示、多报限量 | engine/services/test-cases.parseCandidates | 已通过 |
| 05-6 | 空值和体积 | A 边界与压力 | 缺输入跳过，缺输出保留为缺失，空串有效 | 32/16 KiB 单项、96 KiB 合计、256 KiB 正文限制及深嵌套检查生效 | A 非法、超大响应及压力数据 | 已通过 |
| 05-7 | 模型伪造与脚本 | A、H 实际 DOM | 不执行代码、不采信伪造来源 | 拒绝生成器字段，HTML 与 script 只显示文本，模型 verified 无效 | parseCandidates、media/webview.renderGeneration | 已通过 |
| 05-8 | 失败、超时、取消、重试 | C、H、本地 HTTP | 保留参数、可重试、关闭无写回 | 网络和解析异常不显示正文，取消断开连接，重试成功，切题或关闭未追加 | requestCandidates、H retry/cancel | 已通过 |
| 05-9 | 后续请求隔离 | C 核验采纳后重开，再生成及重生成 | 不发送本地参考答案、代码或试跑结果 | 修复前样例含参考值，修复后共用题面和两次请求均无本地标记 | core/ai.promptSamples | 修复后通过 |
| 06-1 | 预览、选择和按钮 | H choose、preview | 展示输入输出、意图、来源、状态、原因及可选数 | 取消全选禁用追加，全选 3 项，再取消一项显示 2 项 | media/webview.updateSelection | 已通过 |
| 06-2 | 已有 A 与 A、B、B、C | C 保存重开 | 只增 B、C | A 不变，B、C 按序各一次 | application/ai-tests.selectedTests | 已通过 |
| 06-3 | 严格去重及冲突 | A、H | 有意义空白保留，不套用判题宽松比较 | CRLF 与 LF 等价，非空末行一个终止换行可省，空输入、额外空行、制表符、行内空格及孤立 CR 区分，原文保存 | core/test-candidates.reviewCandidates | 已通过 |
| 06-4 | 原题或候选内同输入不同输出、缺失和空答案 | A、H | 整组冲突禁导，缺失不抢占名额 | 同值重复标出序号，冲突提示，缺失可仅运行，空串可导入 | reviewCandidates、H fill | 已通过 |
| 06-5 | 单项替换与恢复 | A、C、H | 只换目标，非法、过期、失败和取消不误改 | 旧请求丢弃，破坏已选项的重复或冲突被拒绝，替换后目标旧核验清除 | replaceCandidate、C 重生成只清除目标 | 已通过 |
| 06-6 | 保留其他项的仅运行勾选 | H jointReplaced、C | 替换第 6 项保留第 5 项仅运行 | 原宿主丢失，修复后两类选择分开保留，仅运行不进入追加 | media/webview、controllers/ai、candidateReview | 修复后通过 |
| 06-7 | 取消、双击、容量和重试 | H 写锁、C 回执失败、A 上限 | 未确认零写入，重试不重复 | 取消前后原文一致，写锁失败选择仍在，双击仅一次，500 组上限拒绝超额 | importPreview、selectedTests | 已通过 |
| 06-8 | 草稿、跨窗口与坏文件 | C、H 重新核对 | 拒绝旧版本且能恢复 | 未保存草稿、确认期间改测试、损坏文件阻止写入，核对后剔除冲突 | application/test-cases.saveTests | 已通过 |
| 06-9 | 旧格式及外部 CPH | C 原始字段、H 修改 .prob | 保留 ATT 原字段，外部只读 | 旧文件及扩展字段保留，无法识别项阻止追加，外部变化后 ATT 副本有两旧一新，外部字节不变 | core/workspace.testsRecord、H refresh | 已通过 |
| 07-1 | 同文件和别名 | V 真实文件 | 不可自证 | 绝对、相对、硬链接、目录联接均拒绝，同内容换文件需重新确认 | infrastructure/storage/files.sourceIdentity、checkPrograms | 已通过 |
| 07-2 | 同源码及空白副本 | V 磁盘与编辑缓冲区 | 拒绝相同逻辑文本 | 相同、BOM、换行、末尾及逐行行尾空白变体均拒绝 | application/verification.independent | 修复后通过 |
| 07-3 | 完整预览和确认版本 | H staleSource、V | 变更后阻止旧版本运行 | 旧预览被拒绝，重选显示未保存的求和源码，运行得到 8，磁盘仍为原程序 | controllers/verification、preparePrograms | 已通过 |
| 07-4 | 运行许可与可靠认可 | H、C | 取消不执行，未经认可只试跑 | 默认取消无结果，传伪造路径和认可无效，选择含 AI 代码的仅试跑项不生成依据 | verificationAction、H confirmReference | 已通过 |
| 07-5 | 多项核验和错误程序 | V、H | 分离候选与实际差异 | 逐项对照见下表，保留程序名、版本、原值、参考值和实际值 | verifyInputs、media/webview.checkDetails | 已通过 |
| 07-6 | 资源异常与归因 | V 真实 Python | 失败项无可采用值，后项正常 | 编译错误、超时、退出 7、超限和正常输出混跑按槽处理，长输出只展示前 4096 字符 | core/judge.runProgram、evaluator.handleRunBatch | 已通过 |
| 07-7 | 中途取消、单侧完成 | V、C 真实进程 | 保留完成项和进度，不伪造空串 | 参考侧完成 2/4 后取消，另测 4/6 和 1/3，未运行项无输出，父子进程退出、执行目录清除 | verifyInputs、C 候选真实批跑 | 已通过 |
| 07-8 | A→B→A、关闭、切库、旧消息 | C 真实运行加生命周期事件、H 关闭切题 | 清空旧状态并阻止写回 | 题库路径变更事件、切题返回和关闭均取消，旧题原测试不变，旧编号无效 | application/lifecycle、view-ports、TaskScope | 已通过 |
| 07-9 | 采用及复核 | H、V | 单独确认，原值可追溯，再判重 | 取消保留 9，确认仅改成 8，缺失项补 6 后成为重复，失败不可采用，后续取消、失败、试跑保留旧依据 | checkedReview、acceptReference | 已通过 |
| 07-10 | 来源持久化和编辑 | C、S、H | 只保留宿主认可的来源，编辑后失效 | 重开两项已核验、一项未验证，改输入或答案撤核验，伪造来源和输出不能升级 | application/test-cases.saveTests、core/problem-record.cleanTest | 修复后通过 |
| 联-1 | 主题与窄栏 | H 深、浅、高对比度及 D | 状态有文字，长文本能滚动 | 280、320 px 长输入输出可滚动，按钮在卡片内，286 px 核验卡无水平溢出，有进度、取消和错误提示 | jointPreview、checked、D | 已通过 |
| 联-2 | 未信任与分层 | U、C、L | 不执行，底层不依赖 vscode | 真实受限窗口未激活，控制器拒绝试跑和核验，依赖图检查通过 | package.json、requireTrust、architecture.test.js | 已通过 |
| 联-3 | 端到端、数据一致性 | H 同题连续流程 | 不写训练或模拟赛成绩 | 原样例及两份磁盘源码不变，采用和追加前后核对进度，重开仅排除 lastOpenedAt，比赛完整一致 | H 测试文件、progress、sidebarDiff、editVerified | 已通过 |
| 补-1 | 人工视觉、完整键盘与读屏体验 | 未安排人工操作 | 检查实际遮挡与可访问性 | 已测 DOM 边界、焦点与文本，未做逐键及读屏检查 | H、D 范围说明 | 未验证 |

## 07 的批跑组合

| AI 候选 | 参考 | 待测 | 观察及证据 | 结论 |
| --- | --- | --- | --- | --- |
| 正确 | 正确 | 正确 | V 输入 1，两侧均为 2，可靠核验 | 已通过 |
| 正确 | 正确 | 错误 | H 输入 2 4，候选和参考为 6，待测为 2，已核验仍有实际差异 | 已通过 |
| 错误 | 正确暴力解 | 正确 | V 输入 2 3，AI 为 0，两侧为 5，候选冲突 | 已通过 |
| 错误 | 正确 | 错误 | H 输入 3 5，9、8、2 分别显示，两处首差 | 已通过 |
| 与待测相同 | 无 | 正常 | H 输入 11 2，仅匹配 2，保留未验证 | 已通过 |
| 任意 | 未认可 | 正常 | V 故意错误程序输出 -2，H 仅试跑模式，均无可靠依据 | 已通过 |
| 缺失 | 正确 | 正常 | H 第 5 项采用前为缺失，补齐后重新判重 | 已通过 |
| 空串 | 空串 | 空串 | V 双方均无输出，正常核验 | 已通过 |
| 任意 | 超时或异常退出 | 正常 | V 失败原因分别显示，原值保留，后续正常项不受影响 | 已通过 |

## 真实宿主复现

1. 运行 H。脚本在系统临时目录下创建独立用户数据、扩展目录、项目、题库和模拟赛，复制本次构建，只在副本注入 DOM 探针。替身只监听 127.0.0.1 随机端口，使用虚构 OpenAI 兼容响应。命令、Webview 消息、原生选择框、真实 Python 和保存路径均实际执行。
2. 第一题用命令面板和题面按钮依次启动。替身先给非法 JSON，再给含 HTML、缺失、重复和冲突的混合数据，第三次挂起直到取消。验证重试、关闭、切题、单项失败再成功、取消确认、写锁和双击。打开外部 CPH 文件，确认期间改样例，拒绝后重新核对再写 ATT 副本。
3. 第二题记录原测试、待测源码、参考文件、训练与比赛快照。第九次请求给六项，含正确、错误、未验证、已有重复、缺失答案和长文本。取消第 6 项，勾第 5 项仅运行，第十次请求只替换第 6 项为 10 5。核对未动的前五项。
4. 第 3 项无参考试跑，先取消再确认。固定输出 2 的错误待测解仍显示未验证。勾选第 1、2、5 项，预览 brute.py 后把编辑器改为求和程序，验证旧确认失效。重新预览两份完整源码，先只试跑，再另行认可并运行。核对三主题状态、进度与差异。
5. 取消一次采用，再确认采用第 2 项。补齐第 5 项后与第 1 项重复。选第 1、2、3 项，取消导入并比对原文件，再确认追加，得到一旧三新。切题返回，侧栏单跑第 2 个新增项查看 WA 高亮，单跑第 3 个新增项查看未验证匹配。编辑已核验答案，检查磁盘仅该项改为手动未验证。
6. 追加前后按字节核对进度，重开后只去掉题目的 lastOpenedAt 再深比较全部进度和比赛。两份磁盘源码逐字节一致。另运行 U 检查未信任场景，D 检查侧栏在三种主题下的独立导航和定位。

## 缺陷与风险

| 级别 | 最短复现与失败证据 | 处理及复验 |
| --- | --- | --- |
| P0 | 参考副本只在中间行末加空格或制表符，原独立性测试报 Missing expected rejection，可用同一实现自证 | 逐行去尾空白只用于比较，预览、摘要和运行仍取原文。V 拒绝副本并验证换文件 |
| P1 | 采纳参考值并导入到前三组，重开再生成，替身收到本地答案，公共题面也含该值 | 组装样例前剔除参考解来源，C 对共用题面、生成及重生成检查均通过 |
| P1 | 侧栏把普通或 AI 输出自报为 reference，原逻辑虽拒绝核验仍误标参考解 | 宿主按已有内容恢复来源，陌生记录降为手动未验证。C 和 H 通过 |
| P1 | 勾第 5 项仅运行后重生成第 6 项，原宿主 jointReplaced 失败，C 实测选择为 undefined | 分别保存和校验两类下标，重算资格，H 与 C 通过 |

- 上述四项均先复现后修复。没有确认的 P2 缺陷。首次差异宿主超时保留为稳定性观察项。
- 独立性检查覆盖文件身份和文本副本，无法证明不同实现的算法正确。用户误认可错误程序仍可能得到错误期望。未核验非唯一答案题的专用判题器，版本绑定也不能认证外部手工改写的数据库。
- 真实运行主要使用 Python。未逐语言复测 C、C++、Java，未在其他操作系统或真实付费服务上测试。链接实测硬链接和目录联接，未单独测试文件符号链接。并发修改用隔离文件写入和锁竞争复现，未在两个真实桌面窗口同时手工编辑。切库实测配置事件触发取消，完整重载后加载另一题库未在桌面复演。
- 宿主以实际 Webview 卡片宽度和 DOM 断言为准。临时程序目录已检查回收，宿主脚本仍按原有方式在系统临时目录保留隔离测试资料。没有改日常配置、版本、标签，没有提交、推送、打包或发布。
