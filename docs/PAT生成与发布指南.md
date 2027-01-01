# VS Code Marketplace 发布配置

每次正式更新都要同步 GitHub 和 VS Code Marketplace。以 [GitHub 最新正式版](https://github.com/wait-yyy/att-vscode/releases/latest) 的 VSIX 为准，市场扩展为 `waityyy.algorithm-training-tool`。

## 首次授权与到期续期

1. 用有权更新 `waityyy` 的账户打开[发布者管理页](https://marketplace.visualstudio.com/manage/publishers/waityyy)，确认目标扩展可管理。网页登录仅适用于手工操作。
2. 在 [Azure DevOps](https://dev.azure.com/) 用户设置的 **Personal access tokens** 中新建令牌。组织选择 **All accessible organizations**，权限仅授予 **Marketplace → Publish**，设置有效期并安排续期。
3. 在仓库的 [Settings → Secrets and variables → Actions](https://github.com/wait-yyy/att-vscode/settings/secrets/actions) 中新建或更新 Repository secret，名称填 `VSCE_PAT`。只在 GitHub 的密钥输入框粘贴令牌。不要通过聊天、工单、命令行、代码或日志传递。
4. 在 [Actions → CI](https://github.com/wait-yyy/att-vscode/actions/workflows/ci.yml) 选择 **Run workflow**，分支选 `main`。该操作仅同步最新正式版，两边相同时直接通过。版本一致的检查不会调用上传接口，因此不能证明密钥仍然有效。

续期后及时撤销旧令牌。若疑似泄露，立即在 Azure DevOps 撤销令牌，再创建新令牌并替换仓库密钥。

## 失败时如何补发

- **市场仍在审核**。先查发布者管理页。若上传已被接受，等待审核结果后重新运行同步，勿改动正式标签或覆盖附件。
- **权限或密钥失效**。核实发布者成员权限、令牌有效期、权限范围和仓库密钥名称，更新后重新运行同步。
- **摘要、版本或扩展名不一致**。暂停上传，检查 GitHub 正式版和附件来源。禁止使用同名本地旧包代替。若发布包本身有误，按[发布流程](../RELEASING.md)发布修复版本。
- **紧急手工补发**。从 GitHub 正式版下载并核对附件 SHA-256，在发布者管理页选择现有扩展的 **Update**，上传该 VSIX。确认[市场公开页面](https://marketplace.visualstudio.com/items?itemName=waityyy.algorithm-training-tool)版本一致后重跑同步。

本地运行 `npm run publish:marketplace -- --dry-run` 可检查版本差异和待发布文件，不需要发布密钥。自动流程仅在市场正式版落后时调用发布工具。
