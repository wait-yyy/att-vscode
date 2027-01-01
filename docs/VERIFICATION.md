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
| 重建侧栏丢草稿或旧页面更新新视图 | 运行侧栏脚本，模拟回执丢失、接收磁盘前再次编辑、面板关闭重开和重复状态 | `tests-view.test.js`、`context.test.js` |
| 激活、打开和运行时重复刷新，或站点图标始终回退 | 首次读根前跳过刷新，两次读根之间只发一次通知。检查读取结果及站点与比赛图标，宿主日志检查找不到的 ATT 节点 | `context.test.js`、`scripts/smoke.js` |
| 新增模块未接入、形成依赖环或反向引用宿主 | 以激活文件为起点检查全部运行时模块可达、无环及分层依赖，递归核对纯规则入口 | `architecture.test.js` |
| 控制器误取完整窗口或调用未声明的方法 | 真实构造窗口、注册命令，检查各组字段与服务方法，离线 QOJ 抓取、侧栏保存、判题、模拟提交与另一实例读回 | `context.test.js` |
| 双进程编辑冲突或过期成绩写入 | 两个独立进程争写同一题，核对一次成功、一份冲突副本与 16 条记录。另测诊断等待、后台判题和单例评测期间换用例 | `library.test.js`、`context.test.js` |
| 目录操作失败、拖放期间换题或删除时新增成员 | 在选择、编辑器移动、索引提交和回迁阶段注入变更或故障，核对题号、归属、目录、源码及自测 | `context.test.js` |
| 迁移关闭后仍继续、重试重复累计 | 经真实命令导入临时旧库，重复并删除报告后再运行，核对代码和进度。另测关闭时选择框迟到 | `context.test.js`、`library.test.js` |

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
2. 空窗口断言浅色主题，从同一目录打开源码、运行第三次评测，调用题面、设置、测试和口胡面板命令。
3. 若指定 CPH，检查两扩展都已激活，ATT 未生成工作目录缓存、未显示 CPH 提交 CodeLens。打开带本地测试缓存的外部文件，确认读取样例且原文件逐字一致。
4. 在隔离窗口切换到临时自定义端口，发一条本地样本 POST，核对响应和题库内容。关掉 ATT CodeLens 并确认命令消失。不会向默认端口发送测试题，也不会向真实 OJ 交题。
5. 每个窗口退出后，脚本检查该窗口的 `user-*/logs/**/exthost.log`，输出以 `[webview]` 开头的检查结果。若找不到宿主日志，或发现 ATT 的 `webview-missing-csp`、题库树分组或题目节点丢失，联测会失败。仍应单独复核其他异常，不要直接转发原始日志。

## 从安装包复测

`npm run package` 生成安装包后自动检查文件清单。扩展入口、`package.json`、许可证、`media/`、`resources/` 和 `docs/` 中的文件与本地内容逐字节比较。打包工具生成的元数据及改写链接的 README 和 CHANGELOG 检查存在且非空。文件缺失、重复、内容不一致或混入项目源码、测试、依赖、交接文件时会报错。

按上文准备桌面版 VS Code 和可选的 `CPH_DIR`。直接运行 `npm run package` 会使用根目录的同名包路径。保留原包时，在同一 PowerShell 会话中使用唯一的临时路径。

```powershell
$dir = Join-Path '.temp' ('att-check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
$vsix = Join-Path $dir 'att-candidate.vsix'
npm run package -- --out "$vsix"
if ($LASTEXITCODE -ne 0) { throw '临时包构建失败' }
npm run test:vsix -- "$vsix"
```

`test:vsix` 会重新构建扩展入口，比对现有 VSIX，再把已校验的内容写到新建的 `att-host-*/vsix/`。宿主会检查实际加载路径并执行上面的场景。该命令不会重打包、发布或替换日常安装。使用自定义输出路径时，运行 `npm run test:vsix -- ./my-build.vsix`。若需单独测试已经解包的可信目录，仍可设置 `ATT_EXTENSION_PATH` 指向其 `extension` 子目录，运行 `npm run test:host`。

## 发布前人工核对与边界

- 代码和题面分屏、同组切换，题面缩放，窄侧栏、高对比度与浅色主题。打开两道题快速切换，在测试输入框修改内容后立即运行，确认原题保存且没有串题。
- 使用测试项目备份演练旧库迁移、重复迁移、编号冲突、多个窗口修改同一份测试、重载后恢复。不要用唯一的真实题库做破坏性演练。
- 宿主联测验证命令、CodeLens、样例文件、接收器与实际评测，不验证每个像素、浏览器扩展按钮、在线服务状态或账户权限。浏览器和 OJ 版本变化需另行核对。真实提交、付费模型调用、市场发布都是独立操作。
- 多文件迁移不能提供断电时的整库原子性。正式迁移前备份，异常时按 [恢复指南](GLOBAL-LIBRARY.md) 对照报告和快照处理。
