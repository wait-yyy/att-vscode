# ATT 开发指南

## 安全启动

使用 Node.js 22 或兼容版本、npm 和桌面版 VS Code。从干净副本开始时执行 `npm ci`。本地完整评测还需要 GCC、G++、Python 3 及 JDK。请使用临时题库、模拟站点和虚构数据，另存现有安装包。F5 开发窗口可能沿用本机设置，验证数据写入优先选[隔离宿主](VERIFICATION.md#隔离的-vs-code-宿主)。

```powershell
git status --short
npm run verify
npm run test:host
```

`verify` 先构建 `dist/extension.js`，再枚举一级 `test/*.test.js`。宿主默认验证两个项目和空窗口。如果有可信的 CPH 测试副本，在运行宿主前为当前终端设置 `CPH_DIR`。临时打包与成品复测命令见[从安装包复测](VERIFICATION.md#从安装包复测)。

## 本机部署

通过测试后执行 npm run deploy:local。脚本在系统临时目录生成独立 VSIX，打包前后核对清单，安装到桌面版 VS Code 后逐字节比对入口、页面和资源，同时核对命令和配置。已安装文件一致时跳过重复安装，检测到更高版本时停止。Windows 默认定位用户版 VS Code，其他位置可指定 VSCODE_EXE。运行中的窗口请保存工作后执行 Developer: Reload Window。此操作保留项目根目录正式附件，不打标签或发布。

## 增加一个 OJ

先确定支持哪些入口，再决定哪些协议需要实现。以下示例可在仓库根目录用 Node 执行，通过 AtCoder 的单题和整场输入检查分派，无需访问网络。

```js
const assert = require('node:assert/strict')
const oj = require('./src/core/oj')
const catalog = require('./src/platforms/catalog')
const single = oj.parseCrawlInput('at:abc402/a')
const contest = oj.parseCrawlInput('at:abc402')
assert.equal(single.task, 'abc402_a')
assert.equal(oj.planOj(contest), 'atcoder')
const services = { ojCrawlers: { crawlAtCoderContest: id => id } }
assert.equal(catalog.crawl(services, contest), 'abc402')
```

1. 在 `src/platforms/<站点>/definition.js` 定义唯一 `id`、`meta`、语言映射和显示名称。`matches` 判定站点，`parse` 返回单题引用，`single` 转为抓取计划，`input` 解析简写或比赛链接。提供 `origin` 解析分组，存在题单时提供 `describeList`，并按能力设置提交页、题号和 CPH 支持。图标默认取 `resources/icons/sites/<id>.png`，其他扩展名通过 `icon` 指定。无法识别的输入返回 `null`。
2. 在 `catalog.js` 注册定义，配置唯一 `singleTarget`、`lists` 以及覆盖全部入口的 `descriptions`。`crawlSingle`、`crawlList` 从注入的服务中取方法，按协议传递比赛号、场次、题号和选项。保留站点差异，例如 AtCoder 的 `contest` 与 QOJ 的 `contestId`。
3. 用 `crawler.js` 解析样例、题面和题单，`login.js` 提供 `verify`。自动提交仅在能提交且能查询结果时启用，在 `submit.js` 分别实现 `submit` 和 `poll`。将协议加入 `platforms/index.js`，保持 `meta.autoSubmit` 一致。VJudge 可作为仅浏览器提交的参考。
4. 核对 `engine/services/oj-crawlers.js` 的具名导出是否重名。Codeforces 和洛谷保留独立服务。检查 `oj-login.js`、`core/problem-origin.js`、`controllers/crawl.js`、账号选择、图标及前端站点提示。站点识别、题单展示和提交能力需要分别验证。
5. 在 `test/oj.test.js`、`test/samples.test.js` 补单题、整场、链接歧义、缺样例和解析失败。用本地替身验证登录和提交，模拟收到编号后查询失败，断言发送次数保持一次。注册测试会遍历所有站点。

```sh
node --test test/platforms.test.js test/oj.test.js test/samples.test.js test/oj-login.test.js test/operations.test.js
```

## 增加代码库条目

模板放在 src/core/builtin-templates.js。算法在 resources/snippets/catalog.json 登记稳定 ID、复杂度、边界与可运行示例，正文按前缀和语言独立存放。同步 scripts/vsix.js 白名单、test/builtin-snippets.test.js、test/fixtures/builtin-check.*、scripts/host-suite.js 与使用指南。测试仅执行仓库内置代码。运行 node scripts/code-library-host.js 验证临时副本，node scripts/code-library-benchmark.js 使用合成数据测量性能。

## 增加命令和设置

- 在 `package.json` 的 `contributes.commands` 定义稳定 ID，按需配置菜单、键位和可见条件。用 `src/commands.js` 的 `reg` 注册。命令来自 CodeLens 时先按传入文件执行 `ensureTargetFor`，验证分屏且焦点在另一文件的情况。
- 先写直接测试，再在 `src/controllers/` 添加用例，在 `src/controller-ports.js` 登记读写字段与具体方法，给 `Context` 增加显式转发。命令、页面和库监听各自使用独立接口。增加运行时模块后，静态图必须从 `src/extension.js` 可达。纯规则放在 `core/`。新任务在 `await` 前捕获发起目标，在写盘、更新界面和重试前检查有效性。让旧任务结束时只能清理自己的状态。
- 配置项在 `contributes.configuration.properties` 中声明类型、范围、作用域和默认值。同步 `src/config.js`、`src/settings-schema.js`、设置面板和 README。需要即时生效时补 `application/lifecycle.js` 的配置变化处理。敏感信息只通过 `config.js` 的 VS Code 安全存储接口管理。
- `test/compatibility.json` 保存旧版契约。新增公开入口时审查新增差异并保留原有断言，不能用当前清单整份覆盖快照来绕过失败。运行 `node --test test/compatibility.test.js test/settings-schema.test.js test/context.test.js`，再通过宿主确认每个声明的命令均可用。

## 修改任务与页面

下面的模式适合可被新操作取代的只读查询。`capture` 在任务内部调用，才能同时感知本次信号和题目代次。

```js
async function refreshPreview(ctx, load, display) {
  const target = ctx.currentTarget
  if (!target) return
  return ctx.tasks.run('preview', async () => {
    const active = ctx.tasks.capture()
    const result = await load(target)
    if (active() && ctx.currentTarget?.key === target.key) display(result)
  })
}
```

若希望切题立即停止底层查询，还需在 `TaskScope.changeTarget` 中取消对应任务，并让底层调用响应取消信号。面板专属操作在关闭时取消，回写用创建时的会话对象。已经发出的提交要独立跟踪回执，不能套用预览的替换策略。

新页面通过 `ui/webview.js` 绑定会话后设置 HTML。脚本和样式从本地资源加载，题面与用户输入通过消息传递。修改消息时同时核对生产者、接收者、关闭和重开场景。参考 `test/tests-view.test.js` 验证重复状态不重建输入框、过期回执不覆盖新编辑。

## 修改存储

- 用 `new Store({ root })` 创建临时实例，在同步 `transaction` 内按最新数据构造字段变更。跨网络或等待确认的操作，返回后重新读取目标并检查来源和版本。
- 在 `test/context.test.js` 中用 `registeredWindow(t)` 经真实 Context 和注册的命令验证新链路，避免只测控制器替身。通过两个 `Store` 交替写入，注入第二份索引替换失败、磁盘损坏、未读全量保存和恢复旧目录等情况。检查原文件内容、编号、锁和临时文件。参见 `test/library.test.js` 与 `test/compatibility.test.js`。
- 如评估 SQLite，先实现仓储的读写、变更检测和同步事务契约，用同一组回归验证版本冲突及恢复。另行设计 JSON 导入导出、双向校验和回退方案。源码、题面快照和独立测试仍在文件系统内，需要独立的一致性方案。

## 提交前检查

运行 `npm run verify`，确认没有意外跳过。执行 `git diff --check` 并复核新增文件、`.vscodeignore` 和打包清单。检查依赖边界可单跑 `node --test test/architecture.test.js`。性能对照使用[同一测量脚本](PERFORMANCE.md)。涉及界面或打包时，按[完整验收步骤](VERIFICATION.md)联测源码和临时包。禁止把本地题库、真实账号材料、原始日志、抓包或交接文件放入安装包。
