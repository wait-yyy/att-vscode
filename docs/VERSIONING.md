# 版本管理速查

面向维护者的版本管理要点；完整的发布步骤见仓库根目录的 [`RELEASING.md`](../RELEASING.md)。

## 版本号在哪里

| 位置 | 说明 |
| --- | --- |
| `package.json` → `version` | 唯一版本源，打包时写入 `package.json` 并显示在设置面板 / VSIX 文件名 |
| `package-lock.json` → `version` / `packages[""].version` | 由 `npm run release:bump` 同步 |
| `CHANGELOG.md` | 每个版本一节，标题格式 `## [X.Y.Z] — YYYY-MM-DD` |
| Git 标签 | `vX.Y.Z`（附注标签 `git tag -a`），与 `package.json` 版本一一对应 |
| GitHub Release | 标题 `vX.Y.Z`，附件 `algorithm-training-tool-X.Y.Z.vsix`，由 CI 在标签推送时自动创建 |
| VS Code Marketplace | 正式版使用 GitHub Release 原附件，市场公开版本与正式标签去掉 `v` 后一致 |

## 一键命令

```bash
npm run release:bump -- patch          # 1.0.0 → 1.0.1
npm run release:bump -- minor          # 1.0.0 → 1.1.0
npm run release:bump -- major          # 1.0.0 → 2.0.0
npm run release:bump -- 1.2.0          # 指定版本号
npm run release:bump -- patch --dry-run   # 只预览，不写文件
```

脚本做三件事：校验新版本大于当前版本 → 更新 `package.json` / `package-lock.json` → 把 `CHANGELOG.md` 的 `## [Unreleased]` 改为新版本标题（没有则插入空条目）。之后手工补全 CHANGELOG 内容。

## 发布检查清单

- [ ] `npm run verify` 构建和自动测试通过，核对跳过项
- [ ] 按 [验证清单](VERIFICATION.md) 执行隔离宿主、CPH 共存和界面检查
- [ ] `CHANGELOG.md` 新版本条目已补全（新增 / 修复 / 变更）
- [ ] `npm run package` 生成并校验 `algorithm-training-tool-X.Y.Z.vsix`，再用 `npm run test:vsix` 验证成品
- [ ] 核对暂存文件，提交发布版本，推送 main 并确认双系统测试通过
- [ ] `git tag -a vX.Y.Z -m "vX.Y.Z"` 并 `git push origin vX.Y.Z`
- [ ] GitHub Release 已由 Actions 创建，附件 `algorithm-training-tool-X.Y.Z.vsix` 可下载
- [ ] 正式版的 `marketplace` 任务通过，公开市场版本与 GitHub 一致，并已在隔离环境安装验证

## 升级类型判定

- **MAJOR**：破坏性变更，例如配置键改名 / 移除、`.att` 数据目录结构或 `.cph` 缓存字段不兼容、最低 VS Code 版本提高。
- **MINOR**：新增 OJ 支持、新面板 / 命令 / 设置项、AI 能力扩展等向后兼容的新功能。
- **PATCH**：爬虫选择器修复、登录流程修复、UI 细节与文档修正等向后兼容的修复。

## 自动发布（CI）

`.github/workflows/ci.yml`：

- `push` 到 `main` 与所有 PR：在 `ubuntu-latest` / `windows-latest` 上执行 `npm ci` → `npm run build` → `npm test` → `npm run package`，上传 VSIX 构建产物归档。
- 推送 `v*` 标签：额外执行发布 job（`contents: write` 权限）——重新测试与打包，创建 GitHub Release 并附加 `algorithm-training-tool-*.vsix`。
- 正式标签发布成功及主分支测试通过后，自动检查并同步最新 GitHub 正式版到 VS Code Marketplace。预发布标签和 PR 不发布到市场。配置密钥和单独重试见[市场发布配置](PAT生成与发布指南.md)。

## 兼容性约定

- 扩展最低支持 VS Code `1.85`（`engines.vscode`），Node 运行时要求 `>= 18`。
- 设置项只增不改名；废弃设置保留读取至少一个 MINOR 周期，并在 CHANGELOG 中注明替代项。
- `.att/` 数据（`problems.json`、`progress.json`、`work/`）与 `.cph/` 缓存格式变化时必须在 CHANGELOG 中写明迁移方式，并按 MAJOR 处理。
- 账号、Cookie、AI Key 存于 VS Code SecretStorage，不随版本升级丢失。
