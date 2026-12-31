# 版本与发布说明

本文档说明 `att-vscode` 的版本号规则与发布流程。版本管理基于 Git 分支、语义化版本标签（`vX.Y.Z`）与 GitHub Releases，所有发布产物（`.vsix`）统一附加在对应的 GitHub Release 上。

## 1. 版本号规则（SemVer）

版本号格式为 `MAJOR.MINOR.PATCH`，与 `package.json` 的 `version` 字段保持一致：

| 位 | 何时递增 | 示例 |
| --- | --- | --- |
| `MAJOR` | 不兼容的大改（数据结构 / 配置键迁移、最低 VS Code 版本提高、核心工作流变更） | `1.0.0 → 2.0.0` |
| `MINOR` | 向后兼容的新功能（新面板 / 新 OJ / 新命令 / 新设置项） | `1.0.0 → 1.1.0` |
| `PATCH` | 向后兼容的缺陷修复与文档更新 | `1.0.0 → 1.0.1` |

- 预发布可先使用 `vX.Y.Z-beta.N` 之类的标签并勾选 GitHub Release 的 *pre-release*（`scripts/package.js --pre-release` 可给 `.vsix` 打上预发布标记）。
- 同一版本号只发布一次；已发布的 tag 不移动、不重发（如需修复请升 `PATCH`）。

## 2. 分支与历史约定

- `main`：始终可构建、测试全绿、可发布。
- 功能 / 修复在主题分支开发，通过 Pull Request 合入 `main`（CI 在 `ubuntu-latest` 与 `windows-latest` 上跑构建、测试与打包）。
- 提交信息使用 Conventional Commits 风格，与版本号对应：
  - `feat: …` → MINOR（新功能）
  - `fix: …` → PATCH（修复）
  - `feat!: …` / `BREAKING CHANGE:` → MAJOR
  - `chore(release): vX.Y.Z` → 发布提交
- `CHANGELOG.md` 采用 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 风格：最新版本在最上方，按 `新增 / 修复 / 变更` 归类，面向用户描述「改了什么、怎么用」。

## 3. 发布流程（标准）

1. **确认工作区干净、测试通过**

   ```bash
   git status
   npm run verify        # 构建并运行 test/*.test.js
   ```

   执行 `npm run test:host`，再按 [验证清单](docs/VERIFICATION.md) 检查受影响的界面和 CPH 共存行为。发布前对解包的 VSIX 重复验证。

2. **升版本号并整理 CHANGELOG**

   ```bash
   npm run release:bump -- minor      # 或 patch / major / 1.2.0；--dry-run 只预览
   ```

   脚本会同步更新 `package.json`、`package-lock.json` 与 `CHANGELOG.md`（把 `## [Unreleased]` 改为 `## [X.Y.Z] — 日期`，没有则插入新小节）。随后手工补全该版本的变更条目。

3. **打包并检查产物**

   ```bash
   npm run verify
   npm run package                    # 生成并检查 algorithm-training-tool-X.Y.Z.vsix
   npm run test:vsix                  # 解包后在隔离的 VS Code 中验证
   ```

   可选：本地安装验证后再提交

   ```bash
   code --install-extension algorithm-training-tool-X.Y.Z.vsix --force
   ```

4. **提交、打标签、推送**

   ```bash
   git add -A
   git commit -m "chore(release): vX.Y.Z"
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin main
   git push origin vX.Y.Z
   ```

5. **GitHub Release 自动生成**

   推送 `v*` 标签后，GitHub Actions 的 `release` job 会构建、测试、打包，通过 `softprops/action-gh-release` 创建对应版本的 Release，自动生成 Release Notes（按提交与 PR 归类），并上传 `algorithm-training-tool-X.Y.Z.vsix`。需要在仓库设置中确认 Actions 拥有 `contents: write` 权限（工作流已声明）。

6. **发布后检查**

   - 打开 <https://github.com/wait-yyy/att-vscode/releases> 确认 Release 非草稿、附件存在且大小正常；
   - 用 Release 中的 `.vsix` 在干净的 VS Code 中安装一次，验证激活、面板与 Companion 接收器正常；
   - 如需撤回，将 Release 标记为 *pre-release* 或删除 Release / tag，并发布新的 `PATCH` 版本说明原因。

## 4. 热修复流程（PATCH）

1. 从最新 `vX.Y.Z` 标签切出修复分支：`git switch -c fix/<issue> vX.Y.Z`
2. 提交修复（`fix: …`）并补测试，`npm run verify`
3. 合入 `main`，然后按标准流程 `npm run release:bump -- patch` 发布 `vX.Y.(Z+1)`
4. 若旧大版本仍需维护，可在 `release/X.Y` 维护分支上按同样方式打 `vX.Y.(Z+1)` 标签

## 5. 版本号来源与构建注入

- `package.json` 的 `version` 是唯一版本源；`scripts/version.js` 负责同步 lock 文件与 CHANGELOG。
- `src/context.js` 读取 `context.extension.packageJSON.version`，设置面板顶部显示的 `vX.Y.Z` 即来自打包时的 `package.json`。因此**先升版本再打包**。
- `.vsix` 产物命名规则为 `algorithm-training-tool-<version>.vsix`（见 `scripts/package.js`），已被 `.gitignore` 忽略，不进入版本库，只作为 Release 附件分发。

## 6. 相关文件

- [`CHANGELOG.md`](CHANGELOG.md)：版本变更记录
- [`scripts/version.js`](scripts/version.js)：版本升级脚本（`npm run release:bump`）
- [`scripts/package.js`](scripts/package.js)：构建并打包 `.vsix`
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：CI（测试矩阵 + tag 自动发布）
- [`docs/VERSIONING.md`](docs/VERSIONING.md)：版本管理速查（面向维护者）
