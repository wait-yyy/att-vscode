# CPH 共存指南与功能对照

已经启用 [Competitive Programming Helper](https://github.com/agrawal-d/cph) 时，**保留两款扩展，默认让 CPH 收题**。打开 CPH 生成的源文件，在左侧「ATT 算法训练 → 测试」查看样例。想把题面、代码和进度放入 ATT 题库，可单独使用「ATT: 爬取题目」或导入 JSON。

## 选择收题方式

| 想得到的效果 | VS Code 操作 | 浏览器操作 | 预期现象 |
| --- | --- | --- | --- |
| 保持现有 CPH 工作流 | 两款扩展都启用，保持 ATT 默认端口 | [Competitive Companion](https://github.com/jmerle/competitive-companion) 保持默认配置 | CPH 收题，ATT 状态显示已让出 27121。独立文件用例可读，ATT 不自动建题 |
| 只让 ATT 收题并建库 | 在 CPH 齿轮菜单选「禁用（工作区）」并重载窗口。关闭占用同端口的其他接收窗口 | 保持默认配置 | 「ATT: Companion 接收器状态」显示运行中和 `127.0.0.1:27121` |
| 两边都收题 | CPH 保留默认，ATT 设为其他空闲端口，例如下方配置 | 在 Companion 的 Custom ports **追加** `27122` 并保存 | 两边都收到一次，ATT 只入库。两边各自管理代码与样例 |
| 只用 ATT 跑样例 | 关闭 `att.companion.enabled` | 不需要浏览器扩展 | ATT 不启动接收器，仍可打开文件、爬取和运行 |

```json
{
  "att.companion.port": 27122,
  "att.companion.autoOpen": false,
  "att.cph.writeCache": false
}
```

**为什么换端口仍开两个文件？** Companion 把 Custom ports 与默认端口合并后分别发送。自定义端口不会移走 27121。如果希望只有一份题，使用表中第一或第二种方案。恢复默认时，在浏览器移除新增端口，重置 ATT 的端口与自动打开设置，再按需重新启用 CPH。

ATT 只检查当前扩展宿主可见的 `DivyanshuAgrawal.competitive-programming-helper`，不主动激活它、不修改其设置，也不结束占用端口的进程。其他窗口、CPH 分支版本或另一台远程主机的状态可能不同。命令「启用 / 停用 Companion 接收器」只影响当前窗口本次会话，长期关闭请改设置。ATT 不会自动改用随机端口。

## 样例怎么选、怎么恢复

1. **题库中的源码** 使用本题 `tests.json`，没有该文件才回退至题目快照。后台补全与重开保留和旧快照不同的手工用例，手动清空也有效。在 ATT 题目工作目录中修改 CPH 的缓存不会替换 ATT 的测试。
2. **库外源码** 先查带测试数组的同名 JSON，再查 `cph.general.saveLocation` 指定的绝对目录和源码旁的 `.cph`。有多份缓存时按文件名和源码绝对路径精确匹配。在 Windows 兼容盘符大小写。源码搬家后只在本地 `.cph` 有唯一同名候选时尝试读取。集中目录不会按同名猜测。
3. **侧栏显示「当前读取 CPH 样例」** 时，运行全部前会重新读取。如果其他程序在点击单测前改变了测试，请核对新序号后再点运行。切回窗口、重新打开测试侧栏或刷新题库也可重读。
4. **编辑后显示「当前使用 ATT 用例」**。全局 `standalone/` 的副本优先于原始样例，包括主动清空后的空数组。若无全局记录，也兼容源码旁旧版 `<文件名去扩展名>.att-tests.json`。要继续接收 CPH 更新，点「备份并重新跟随 CPH 样例」并确认。原 ATT 用例备份在 `standalone/backups/`，旧版文件不会被删除。想恢复某组用例，打开备份 JSON，把对应的输入和期望输出添加回侧栏。
5. **ATT 自己的缓存** 仅在未检测到 CPH 且 `att.cph.writeCache` 开启时维护。只更新带有有效 `attSnapshot` 的 ATT 生成文件。外部缓存、无标记的旧缓存、CPH 已修改的文件和自定义 checker 等额外字段会保留。移动或重命名后旧路径的缓存可能仍在，避免手动批量清空。

## 运行与提交分开检查

| 入口 | 作用与前提 |
| --- | --- |
| `Ctrl+Alt+R` | ATT 本地运行全部测试，macOS 使用 `Cmd+Alt+R` |
| `Ctrl+Alt+Enter` | ATT 提交到 OJ，依赖当前账号与站点权限。macOS 使用 `Cmd+Alt+Enter` |
| 「ATT: CPH 提交」 | 仅适用于可识别的 Codeforces 题目，且本窗口 ATT 正在监听默认端口。自定义端口或已让出时会隐藏题面与代码上的快捷入口，命令面板仍能查看原因 |
| 「ATT: 浏览器提交」 | 复制当前代码并打开提交页，由你在浏览器核对和提交 |
| CPH 自己的命令 | 由 CPH 单独管理。参考版本的运行、提交和打开判题视图为 `Ctrl+Alt+B`、`Ctrl+Alt+S`、`Ctrl+Alt+D`，以本机快捷键设置为准 |

使用 [cph-submit](https://github.com/agrawal-d/cph-submit) 前，先确认浏览器启用了扩展并登录目标账号。ATT 弹窗会显示文件路径、题号和语言 ID。确认后浏览器可能直接交题。**待取件、已交付都不代表 OJ 已接受**，请查看原站记录。待取件期间不能用新代码覆盖，60 秒后清除，也可在接收器状态里「取消待提交」。交付后无法通过 ATT 撤销。若不会使用此通道，请不要发起 CPH 提交。

cph-submit 轮询 `http://localhost:27121/getSubmit`，通过 `cph-submit: true` 请求头取一次代码。该请求头用于协议识别，本机程序和其他浏览器扩展也可能发出同类请求。请在可信环境使用。ATT 接收器只绑定 IPv4 回环地址，允许浏览器扩展来源与无 Origin 的本地工具，普通页面携带网页 Origin 请求会被拒绝。

## 如何复验双扩展共存

按[验证清单](VERIFICATION.md)将 `CPH_DIR` 指向可信的已构建上游扩展目录。源码宿主、解包宿主和隔离安装宿主均可使用同一目录。确认输出中有独立的 `cph` 窗口、两扩展版本及共存检查结果。没有设置该目录时，只覆盖 ATT 单独运行的场景。

联测使用合成的源码和两份 `.prob`。只读样本用于导入，退出后核对内容、文件标识和修改时间。另一份由夹具改动并恢复，观察 CodeLens 从 1 组到 2 组再回到 1 组。ATT 让出默认端口后，只向自定义回环端口发送测试题。浏览器插件收题、真实 OJ 提交和登录不在这项检查内。

## 常见冲突

| 现象 | 检查与处理 |
| --- | --- |
| 已让出端口，但 CPH 也没收到 | 确认 CPH 在该窗口启用并正常启动。打开单个窗口复测，检查浏览器扩展是否支持该题页。也可以暂时禁用工作区的 CPH 并重载，用 ATT 接收 |
| 提示端口已占用 | 先检查其他 VS Code 窗口。保留一个接收窗口即可，其他窗口通过共享库打开题目。端口释放后用状态命令「启用」重试 |
| 点击「+」后只有题库新增 | 检查 `att.companion.autoOpen` 和 `att.panel.autoOpen`，前者控制打开源码，后者控制同时打开题面 |
| 收不到、只在另一台机器出现 | 浏览器的 localhost 与扩展宿主需指向同一环境。使用 WSL、SSH、容器时先核对扩展运行位置。可以改用链接爬题或 JSON 导入 |
| 源码上方按钮重复 | 关掉 `att.editor.codeLens` 只隐藏 ATT 按钮。若快捷键执行了其他命令，在 VS Code「键盘快捷方式」按组合键搜索冲突 |
| 代码语言选择不正确 | 重置 `att.cphSubmit.languageId` 恢复按扩展名选择。若 OJ 更新了语言列表，手动核对当前语言 ID 或改用浏览器提交 |
| 文件已有 CPH 用例却显示空白 | 确认打开的是 CPH 原始源码，查看侧栏是否已有 ATT 覆盖、同名 JSON 有无空测试数组、集中目录是否正确。旧缓存不唯一时先在 CPH 中确认对应文件 |

协议核对依据为 [Companion 端口列表](https://github.com/jmerle/competitive-companion/blob/df90fabb52e8f566ea3382405e22d246af5d6a69/src/hosts/hosts.ts)、[CPH 缓存路径](https://github.com/agrawal-d/cph/blob/5ac95878969b6009f3e5271cff6dd0116a93db0b/src/parser.ts) 和 [cph-submit 端点](https://github.com/agrawal-d/cph-submit/blob/d55ff8c9cc3fd0f13e4b246ba9a71553b8235485/src/config.ts)。第三方版本可能有差异。其他故障见 [排查指南](TROUBLESHOOTING.md)。

## 功能与实现位置

| CPH 功能 | 本扩展实现 | 位置 |
| --- | --- | --- |
| Competitive Companion 接收题目（默认端口 27121，任意路径 POST） | ✅ 本地 HTTP 服务，JSON 入库并返回 `{status:'OK', title, tests, created}` | `src/companion-server.js`、`src/controllers/companion.js#receiveCompanion` |
| 收到题目后自动建源文件并打开 | ✅ 在全局库的 `work/` 下生成源文件并打开面板；`att.companion.autoOpen` 可关 | `src/core/workspace.js#scaffoldWorkdir` |
| 侧边栏测试点 / 题目面板 | 侧边栏题库和测试视图，题面与 AI 两个标签 | `src/tree.js`、`src/panel.js`、`src/tests-view.js` |
| 编辑与增删测试点 | 450 ms 防抖，运行前发送保存。恢复的未确认草稿暂停运行，等待用户核对 | `media/tests-view.js`、`src/controllers/testCases.js#handleTestsViewMessage` |
| Run All | ✅ 面板「▶ 运行全部测试」、`Ctrl+Alt+R`、CodeLens | `src/controllers/judgeActions.js#runTests` |
| 单个测试点 | 在对应测试卡片点击运行 | `src/controllers/judgeActions.js#runTests` |
| 仅编译（Compile） | ✅ 面板「仅编译」、CodeLens | `src/controllers/judgeActions.js#compileCheck`、`src/core/judge.js#compileOnly` |
| 编译错误定位（问题面板 + 波浪线） | ✅ GCC/G++、javac、Python Traceback 解析为行/列诊断 | `src/core/diagnostics.js`、`src/controllers/judgeActions.js#applyDiagnostics` |
| 结果显示 | AC / WA / TLE / RE / CE / OLE、耗时、实际输出与标准错误 | `media/tests-view.js` |
| 输出对比规则 | ✅ 默认统一换行，去行尾空格、Tab 和首尾空行，保留行内空白与内部空行 | `src/core/output-comparison.js#compareOutputs`，旧 `statement.normalizeOutput` 继续可用 |
| 资源限制 | 全平台墙钟超时和输出截断，支持时使用系统内存限制，Java 使用堆上限 | `src/engine/services/evaluator.js` |
| 多语言支持（C++/C/Python/Java） | ✅ 自动识别语言，也可用 `att.template.language` 指定新题语言 | `src/core/judge.js#detectLanguage`、`src/engine/services/evaluator.js` |
| 编译参数 / 标准设置 | ✅ `-O2 -DONLINE_JUDGE` 起，可调 C++/C 标准、栈大小、追加参数 | `src/core/judge.js#buildCompileOptions`、`package.json` 配置 |
| 代码模板 | ✅ 内置 4 语言模板，可指定自定义模板文件 | `src/core/workspace.js#DEFAULT_TEMPLATES`、`src/config.js#templateText` |
| `.cph` 缓存 | 可读取本地及集中目录，写入只维护 ATT 自己的快照 | `src/core/companion.js`、`src/core/workspace.js` |
| 已有 `.cph` 题目识别 | ✅ 独立文件模式读取同目录 `.cph` 缓存作为题目与测试 | `src/core/workspace.js#readStandalone` |
| `cph-submit` 提交（`/getSubmit`，`cph-submit: true` 头） | ✅ 与浏览器扩展 `cph-submit` 对接；语言 ID 可配 | `src/companion-server.js#handle`、`src/controllers/companion.js#cphSubmit` |
| 浏览器提交回退 | ✅「浏览器提交」复制代码并打开 OJ 提交页 | `src/controllers/submit.js#submitBrowser` |
| 快捷键 | 运行、ATT 在线提交、AI 提示 | `package.json#contributes.keybindings` |
| CodeLens 操作入口 | ✅ 源文件顶部：运行测试 / 仅编译 / AI 提示 / 题面与测试 / CPH 或浏览器提交 | `src/extension.js#AttCodeLensProvider` |
| 进度与状态 | 题库标题栏展示进度，状态栏显示当前题与 AI 状态，接收器见设置面板 | `src/controllers/status.js`、`src/controllers/companion.js` |
| 无工作区时仍可用 | 全部窗口使用同一数据根目录 | `src/config.js#storageRoot` |
| 输出面板（日志） | ✅ OutputChannel「ATT 算法训练」记录 Companion / 爬题 / AI / 运行事件 | `src/context.js`、`src/infrastructure/logging.js` |

## 本扩展额外提供（非 CPH）

- **题面渲染**：Markdown + LaTeX（离线 KaTeX），支持 `<details>` 折叠，样例代码块高亮。
- **爬取 Codeforces / 洛谷**：单题、比赛、题单，自动翻译为中文；「重新抓取题面」随时刷新。
- **导入题目 JSON**：兼容 att-web 导出与精简格式。
- **AI 教练**：分级提示、找错、问答、题解、翻译、造测试数据。
- **口胡生成**：口述思路 → 生成当前语言代码，并审查是否擅自补全。
- **进度与打卡**：已通过题数、今日运行/通过、连续打卡天数（存于 `.att/progress.json`）。
- **测试持久化** 使用题库工作目录中的 `tests.json` 或全局独立测试副本。详见 [迁移与恢复](GLOBAL-LIBRARY.md)。

## 与 CPH 的已知行为差异

- 没有内置「默认测试点」之外的自动追加逻辑：测试完全来自 Companion、爬虫、导入、AI 造数据或你手动编辑。
- 输出对比无浮点容差；交互题不提供本地交互判题。
- 测试点和运行结果集中在 ATT 侧边栏的「测试」视图。
- 运行队列为单次串行执行；一次运行全部测试点共用一次编译产物。
