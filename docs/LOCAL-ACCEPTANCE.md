# ATT 任务 25 本地验收报告

**本地交付通过。** Windows、VS Code 1.151.1、Node.js 24.15.0、npm 11.12.1。以 `0f8affb` 上的当前工作区构建，包含任务开始前已有的未提交及未跟踪实现。本次验收使用升级版本号前的 2.0.0 候选包。下表仅记录历史测试产物，正式安装请使用 [GitHub Releases](https://github.com/wait-yyy/att-vscode/releases/latest) 的附件。

| 交付项 | 核对结果 |
| --- | --- |
| 本地 VSIX | `att-candidate.vsix`（隔离测试） |
| 大小 | 1,069,871 字节 |
| SHA-256 | `E881A53393070EDA030C34E8871A440CD8E5D4D1EDB99F3930982F230A4484ED` |
| 扩展 | `waityyy.algorithm-training-tool` 2.0.0，70 条贡献命令均已注册 |
| 文件范围 | vsce 打包前 75 件，根目录 4、dist 1、media 47、resources 8、docs 15。包内 77 件含两份生成元数据。扩展身份、许可证、入口和静态资源已核对。无 ref、源码、测试、依赖、临时库、抓包、日志、凭据文件或交接 |
| 安装 | 测试期间仅将该候选包安装到新建的隔离目录，并按上方摘要核对原件 |

## 四条主线

1. 双项目真实判题 → 夹具迁移另一库同源题 → 空窗口复测 → 原生校准预览取消、确认、二次零变化 → 恢复。两次项目判题加一次旧库 AC，合并为三次尝试和一次首过。空窗口再运行后为四次尝试。人为构造的多计在恢复后与校准前字节一致。
2. 普通 AI 造例验证导入和侧栏重跑。另用同一 AI 反例贯穿参考核验、WA 高亮、送入对拍、缩减、重放、debugpy 与分析。数组从 `[0,0,8]` 缩到 `[0,1]`，重放仍为 WA，断点求值确认 `n == 2 and a == [0,1]`。选回原件分析，重复追加仅新增一条，单测不改变训练或比赛。
3. 同库应用层联测用高级条件选 #2、#3，开赛后通过正式记录接口写两次 WA 和一次 AC，结束后复盘为 3 次尝试、1 题通过。重名保存不覆盖，替身返回的库外或不符方向编号被过滤，勾选 #2 建单并重开，进度字节未变。筛选、复盘和推荐的真实 UI 分别使用独立夹具。
4. 同一口胡面板两轮补充、生成、与原稿看差异、拒绝后再确认、样例 AC、对拍 WA。重开修正后对比前一版，重新确认并重放 PASS。拒绝写入时保持原稿，单独确认后才写入合成源码。

## 模块核验

以下记录对应本次工作区。每行给出实现位置、操作入口和实际证据。测试列的短名对应 `test/<短名>.test.js`。命令后的参数对应下方的宿主脚本。源码专项场景使用临时扩展副本，未把探针或应答替身写入 VSIX。

| 编号 | 实现及入口 | 实测与边界 |
| --- | --- | --- |
| 01 | `src/core/library.js` · 迁移命令 `att.migrateLibrary` | `progress-migration`、`joint-progress` 跨时区、跨年、明细截断。宿主夹具调用同一迁移服务合并 #42 至 #1，重复迁移不增量。未操作真实旧库选择器 |
| 02 | `src/application/calibration.js` · `att.calibrateTraining` | `calibration` 错库、损坏、并发保护。原生选择器取消、确认、二次零变化、恢复字节和 `att.getActivityHeatmap` 一致 |
| 03 | `src/core/output-comparison.js` · `att.runSamples` | `output-comparison`、`batch-budget` 核对空白、换行、Unicode、严格模式与批量输出边界。Python 回显首差第 1 行第 5 列 |
| 04 | `media/output-diff.js` · 测试侧栏 | `tests-view`、四主题 `diff-host`，9 例、缺行、HTML 转义、50001 列、复制、焦点回绕、运行中编辑旧 AC 作废，键盘重跑一次 WA |
| 05 | `src/application/ai-tests.js` · AI 页及 `att.ai.generateTests` | `ai-tests`、`context`、普通 AI 宿主，参数与畸形响应、失败重试、取消和切题 |
| 06 | `src/core/test-candidates.js` · 预览与追加 | `ai-tests`、`context`、普通 AI 宿主，重复与冲突、重生成、取消、再确认、外部样例副本，重开可见来源 |
| 07 | `src/application/verification.js` · 核验/仅试跑 | `verification` 拒绝同源副本、超时、空输出、长输出和取消。宿主核验、采纳、重开、单测 WA 不计分 |
| 08 | `src/engine/services/execution-scope.js` · 批跑和对拍 | `program-task` 双任务三角色编译共六次、输出洪泛、停用、后台进程回收。面板关闭后实际生成器 PID 退出 |
| 09 | `src/application/stress.js` · `att.stress.start` 与 `att.stress.replay` | `stress`、对拍命令宿主，第 3 轮即停、继续跑满 5 轮、首错不覆盖、暂停与停止，不记比赛成绩 |
| 10 | `src/stress-panel.js` · `att.stress.open` | `stress-panel`、`--panel`，模板 5/5、重复启动、参数变化、缺编译器与 RE 恢复、关窗重开。受限宿主未激活 |
| 11 | `src/application/counterexamples.js` · 反例历史 | `counterexamples`、`--history`，保存失败重试、重启、种子漂移和精确重跑、故障记录隔离、追加判重、切题切回 3 条。首次超时见下文 |
| 12 | `src/application/shrink.js` · 审阅并缩减 | `shrink`、`--shrink`，10 次尝试把 8 个整数缩成单个 8，双版均 WA。取消、非法约束、自定义失败、关闭不追加 |
| 13 | `src/core/stress-performance.js` · 面板规模列表 | `stress-performance` 固定计时、空样本、百万轮。面板 8 与 256 各 3 对，表、图点和快照一致，260px 三主题，图表可聚焦 |
| 14 | `src/application/counterexample-debug.js` · 历史中调试待测程序 | `counterexample-debug`、debugpy 第 3 行断点及主动终止。MinGW C、C++ 各两次均至第 9 行，字节、目录回收通过。历史间歇性超时仍列为风险 |
| 15 | `src/application/ai-stress.js` · 生成程序与分析 | `stress-ai`、`--ai`，未确认、拒绝、修改、过期及切题均零编译零执行。确认后第 3 轮 WA，双重放和分析失败保留 |
| 16 | `src/application/problem-search.js` · 题库检索、旧打开入口 | `problem-search`、`context`，组合筛选、索引与失效。万题实测见下文 |
| 17 | `src/application/problem-filters.js` · `att.problems.filter` | `problem-filters`、筛选宿主六条件命中 2/46，跨库隔离，重开抽中 #8，取消与二选一开赛 15 分钟 |
| 18 | `src/application/code-analysis.js` · `att.ai.complexity`、`att.ai.review` | `code-analysis`、`--analysis`，定位第 8、9 行，改码失效、停止切题、旧提示、找错、题解、翻译 |
| 19 | `src/application/idea-coach.js` · AI 页评估与对比 | `idea-coach`、`--coach`，三档、文字及文件来源、四主题、取消重试和切题断连 |
| 20 | `src/application/conversations.js` · `att.ai.ask` 和继续追问 | `ai-conversation`、`--chat`，引用、切题、重建、旧轮替换。切题、停止、清空共三次断连，含 Enter 事件 |
| 21 | `src/application/counterexample-search.js` · AI 找反例 | `counterexample-search`、`--hunt` 和 `--hunt --chain`，模型错算不算 WA，零边界复现，缩减重放断点与分析，侧栏追加及反向发起 |
| 22 | `src/application/kouhu.js` · `att.kouhu.open` | `kouhu`、`--kouhu`，两轮补充、看差异、拒绝与确认、样例 AC 对拍 WA、重开修正重放 PASS、单独确认写入，10 条历史 |
| 23 | `src/application/contest-review.js` · `att.contest` 历史复盘 | `contest-review` 跨日、赛后补练、截止和缺明细。宿主事实版和 AI 版 Markdown 回读，拒绝虚构事实、取消、切场和关闭 |
| 24 | `src/application/recommendations.js` · `att.training` 专项推荐 | `recommendations`、`--recommendations`，图论 3/5，逐题打开，仅 #2、#3 建单并组赛，保留原分组与路径。新联测核对同一场比赛的记录和题单 |

## 命令、交互与结果

在仓库根目录执行。详细夹具设置、操作次序与预期见 [VERIFICATION.md](VERIFICATION.md)。以下 VS Code 主宿主三条命令都使用可信的本地上游 CPH 构建 `2077.0.0`（`5ac9587`）作为 `CPH_DIR`。没有安装到个人扩展目录。

| 命令 | 结果 |
| --- | --- |
| `git diff --check` | 通过。另核对本项新增和原本未跟踪的脚本、测试与交接文件 |
| `node --test --test-reporter=spec test/recommendations.test.js`、`node --test --test-reporter=spec test/vsix.test.js` | 14/14、3/3。后者在合成目录用真实 vsce 验证忽略规则 |
| `node --test --test-reporter=spec --test-concurrency=3 test/vsix.test.js test/recommendations.test.js test/joint-progress.test.js test/contest-review.test.js test/counterexample-debug.test.js test/counterexample-search.test.js test/compatibility.test.js test/architecture.test.js test/shrink.test.js test/stress.test.js` | 76/76，零失败、取消和跳过 |
| `npm run verify` | 构建成功，704/704，零失败、取消、跳过、待办。已含仓库测试 |
| `node scripts/benchmark-problem-search.js` | 合成 10,000 题、100 个工作目录，冷查命中 2,270 题，594.473 ms、204 次读取、1 次扫描。连续 40 次平均 6.046 ms，0 读取、0 扫描。仅作本机观测 |
| `npm run test:host` | 源码构建入口。双项目、空窗口、上游 CPH 四场景通过 |
| `npm run package -- --out "$vsix"` | 新目录绝对路径见报告首表，预检与打包后检查均通过 |
| `npm run test:vsix -- "$vsix"` | 重建比对，解包后实际从指定路径激活并通过四场景 |
| `node scripts/smoke.js --install-vsix "$vsix"` | 桌面 CLI 临时安装，视图激活安装版，路径、入口与四场景通过。三次取 SHA-256 相同 |

三种主宿主均检查实际扩展路径、命令、Python 判题及上述第一条主线、热力图、题面、设置、口胡和对拍标签页。独立窗口激活真实 CPH 与 ATT，默认端口让出、导入外部样例、CodeLens 计数 1 → 2 → 1、切换自定义回环端口收题与关闭 CodeLens 均通过。退出后只读源码和样例字节、文件标识和修改时间未变。另一个刷新样本恢复原始内容。未检出 ATT Webview 缺失内容安全策略或题库树节点失效。

专项宿主先执行 `node scripts/build.js`。下表同一行列出的参数分别运行，组合参数按一个命令传入。除下述一次历史切题失败外，最终均通过。

| 命令 | 参数与操作 |
| --- | --- |
| `node scripts/stress-host.js` | 无参数、`--panel`、`--panel --untrusted`、`--history`、`--shrink`、`--ai`、`--debug`、`--debug-c`、`--debug-cpp` |
| `node scripts/ai-tests-host.js` | 无参数、`--hunt`、`--hunt --chain`、`--kouhu`、`--untrusted`、`--analysis`、`--coach`、`--chat`、`--contest-review`、`--recommendations` |
| `node scripts/problem-filter-host.js` | A、B、再回 A，三个隔离窗口和 300px 布局 |
| `node scripts/diff-host.js` | 分别传入 `'Default Dark Modern'`、`'Default Light Modern'`、`'Default High Contrast'`、`'Default High Contrast Light'`。默认窗口测得侧栏视口 297 × 322，最大化为 297 × 438，均另限内容宽 228px。DOM 分发 Ctrl+Enter，核对焦点恢复、仅一次 WA 与旧结果丢弃 |

## 变更与剩余风险

- `scripts/smoke.js`、`scripts/host-suite.js` 增加同库迁移和对拍面板。首次历史恢复在「激活编辑器 2」超时。调整 `scripts/counterexamples-host.js` 为先打开目标文档再聚焦第一组，保留真实编辑器与当前题目两项断言，连续三轮通过。未更改生产切题逻辑。
- `scripts/ai-tests-host.js`、`scripts/ai-counterexamples-host.js`、`scripts/debug-host.js` 增加同一反例链并复用适配器安装。仅临时副本应答指定源码审阅通知。`scripts/diff-host.js` 增加窗口和键盘验证。`test/recommendations.test.js` 新增跨模块回归。
- `.vscodeignore`、`scripts/package.js`、`scripts/vsix.js` 与新增 `test/vsix.test.js` 处理本地材料排除、打包前清单与包内标识。以后增删交付资源要同步维护清单。
- `README.md`、`docs/ARCHITECTURE.md`、`docs/DATA-FLOW.md`、`docs/CPH-PARITY.md`、`docs/VERIFICATION.md`、本报告、`HANDOFF.md` 和任务清单 25 更新使用及交付说明。其余任务状态保留，包括 14 先前的部分通过记录。
- 本轮未复现历史 Windows GDB 绑定后超时，无法证明间歇问题已根治。保留实验性标注，出现系统暂停时继续至用户断点，若仍无响应请终止并按输入重跑。未实测 Java 调试、非 Windows 系统、物理键盘逐键遍历、读屏、浏览器 Companion 按钮或在线服务。
- 专项宿主驱动真实 Webview、编辑器与进程，部分原生选择、通知、剪贴板和模型由夹具应答。安装版跑主宿主四场景，未向安装版注入专项探针。未使用真实账户、登录、提交或外网模型。未修改正式版本或执行提交、标签、推送及发布。仅在本地比较 Git HEAD、标签与远程跟踪引用，未联网核对远端服务器状态。
