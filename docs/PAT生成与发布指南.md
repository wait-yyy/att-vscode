# 重新生成 PAT 并发布插件指南

本文档用于：把 `att-vscode` 项目发布（覆盖更新）到 VS Code 官方插件市场，替换掉线上已有的 `waityyy.algorithm-training-tool`。

---

## 一、背景与目标

- **发布者 ID**：`waityyy`（显示名 `wait..yyy`）
- **线上插件**：`waityyy.algorithm-training-tool`（当前版本 `1.0.0`）
- **本次目标**：把本地 `1.3.10` 版本发布上去，覆盖更新为最新版

VS Code 插件市场发布接口不认密码，只认 **Azure DevOps PAT（Personal Access Token，个人访问令牌）**。因此需要先正确生成一条带 `Marketplace → publish` 权限的 PAT。

> ⚠️ 上次发布失败报错：
> `TF400813: The user 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' is not authorized to access this resource.`
> 说明之前用的 token 要么不是 PAT，要么所属账号不是 `waityyy` 发布者的所有者。

---

## 二、前提确认（很重要）

1. **必须用创建 `waityyy` 发布者时的那个微软账号登录**。如果忘了账号，先到 https://marketplace.visualstudio.com/manage 登录，看右上角显示的管理者账号。
2. 浏览器不要开代理、不要用无痕模式，避免登录态异常。

---

## 三、生成 PAT 的详细步骤

### 第 1 步：登录 Azure DevOps

打开浏览器，访问：

```
https://dev.azure.com/
```

用你**创建 `waityyy` 发布者时的那个微软账号**登录（邮箱 + 密码，可能需要验证码 / 二步验证）。

> 如果这个账号从未使用过 Azure DevOps，首次登录会提示创建组织（Organization），任意起个名字即可，不影响生成 PAT。

---

### 第 2 步：进入「个人访问令牌」页面

登录后，点击页面**右上角的头像**，在弹出菜单里选择：

```
Personal access tokens（个人访问令牌）
```

（中文界面显示为「个人访问令牌」。）

---

### 第 3 步：新建令牌

在「个人访问令牌」页面点击：

```
+ New Token（新建令牌）
```

---

### 第 4 步：填写令牌信息

按下面逐项填写：

| 字段 | 填写内容 |
|------|----------|
| **Name（名称）** | `vsce-publish`（随便填，便于识别） |
| **Organization（组织）** | 选 `All accessible organizations`（所有可访问组织） |
| **Expiration（过期时间）** | 选 `Custom defined`，设 30 天或 90 天（最短够用即可；最长 1 年） |
| **Scopes（权限范围）** | 点 `Custom defined`（自定义） |

**Scopes 展开后：**

1. 找到并展开 **Marketplace** 分类；
2. 只勾选其中一项：**`publish`**（发布）；
3. 其余所有分类（Code、Work Items 等）**一律不勾选**。

> 确认「仅勾选了 Marketplace → publish」即可，不要多勾其它权限。

---

### 第 5 步：创建并复制 token

点击页面底部的：

```
Create（创建）
```

创建成功后，页面会显示一串 token，**只会完整显示这一次**，请立即点复制按钮复制。

**正常的 PAT 长这样**（以字母开头的一长串字符，不是 UUID 格式）：

```
xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

复制后立即粘贴保存到安全的地方（例如本对话里发给我，或自己记在本地临时文件中）。

---

## 四、把 PAT 发给我（或自己发布）

### 方式 A：发给我，我来发布（推荐）

把复制到的完整 token 直接粘贴到对话里发给我即可。我会用脚本执行一次 `vsce publish`（token 不写入仓库、不写日志、不进命令行历史），发布完成后你随时可以去 Azure DevOps 吊销这条 token。

### 方式 B：自己在本机终端发布

如果不想把 token 贴出来，可以在本机终端执行（PowerShell）：

```powershell
cd "C:\Users\12980\WorkBuddy\spaces\2026_12_30_04-59-13\att-vscode"
$env:VSCE_PAT = "<你的token>"
npm run publish:marketplace
```

发布成功会看到类似输出：

```
INFO  Publishing 'waityyy.algorithm-training-tool v1.3.10'...
INFO  Extension URL: https://marketplace.visualstudio.com/items?itemName=waityyy.algorithm-training-tool
```

---

## 五、常见问题

| 报错 | 原因 | 解决 |
|------|------|------|
| `TF400813 ... not authorized` | token 不是 PAT，或账号不是 `waityyy` 所有者 | 用正确账号重新生成 PAT，勾选 Marketplace → publish |
| `401 Unauthorized` | token 过期 / 复制不完整 | 重新生成，复制完整字符串 |
| `Access Denied: publisher not found` | 发布者 ID 拼错 | 确认 `publisher` 为 `waityyy` |
| 提示「版本已存在」 | 该版本号已发布过 | 用 `npm run release:bump -- patch` 升级版本号后再发 |

---

## 六、发布后如何验证

1. 打开 https://marketplace.visualstudio.com/items?itemName=waityyy.algorithm-training-tool
2. 确认版本号已变为 `1.3.10`；
3. 在 VS Code 扩展商店搜索「算法训练」，安装即是最新版。

---

## 七、发布完成后（可选）吊销 PAT

为避免 token 长期有效带来的风险，发布成功后建议吊销它：

1. 回到 https://dev.azure.com/ → 右上角头像 → Personal access tokens；
2. 找到 `vsce-publish` 这一条，点击 **Revoke（吊销）**。

下次需要发布时再重新生成即可。
