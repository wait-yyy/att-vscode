'use strict';

const vscode = require('vscode');
const config = require('../config');
const engine = require('../engine');
const ojCore = require('../core/oj');

/** 单个 OJ 的账号管理：登录 / 粘贴 Cookie / 切换已保存账号 / 删除 / 清除 Cookie。 */
async function manageAccountForOj(ctx, oj) {
  const label = ojCore.ojLabel(oj);
  const accounts = await config.getAccountsFor(ctx.ext, oj);
  const active = await config.getActiveAccount(ctx.ext, oj);
  const legacyCookie = (await config.getSubmitCookies(ctx.ext))[oj] || '';
  const items = [];
  const guide = engine.ojLogin.cookieGuide(oj);
  const requiredText = guide.required.length ? guide.required.join('、') : '完整 Cookie';
  const coverage = active && active.cookie ? engine.ojLogin.describeCookieCoverage(oj, active.cookie) : null;
  const cookieStatus = coverage
    ? coverage.missing.length
      ? `已保存 ${coverage.total} 个 Cookie，但缺少关键项：${coverage.missing.join('、')}`
      : `已保存 ${coverage.total} 个 Cookie（关键项齐全：${coverage.present.join('、') || '完整 Cookie'}）`
    : '当前账号无 Cookie';
  items.push({ label: '$(globe) 浏览器登录（自动获取 Cookie，推荐）', description: `打开本机浏览器登录 ${label}，自动抓取全部 Cookie（含 HttpOnly），无需手动复制`, action: 'browserLogin' });
  if (engine.ojLogin.supportsPasswordLogin(oj)) {
    items.push({ label: '$(sign-in) 账号密码登录', description: engine.ojLogin.loginMeta(oj).hint, action: 'login' });
  } else {
    items.push({ label: '$(info) 该平台不支持账号密码直连', description: engine.ojLogin.loginMeta(oj).hint, action: 'hint' });
  }
  items.push({
    label: '$(key) 粘贴浏览器 Cookie',
    description: `必需：${requiredText}；当前账号「${active ? active.username || active.id : '无'}」${cookieStatus}（可替换或清除）`,
    action: 'paste',
  });
  items.push({
    label: '$(question) 需要哪些 Cookie / 如何获取',
    description: `查看 ${label} 的必需 / 可选 Cookie 名称与手动复制步骤（推荐浏览器登录自动获取）`,
    action: 'cookieHelp',
  });
  if (accounts.length) {
    items.push({ label: `$(account) 切换已保存账号（${accounts.length}）`, description: active ? `当前：${active.username || active.id}` : '选择要使用的账号', action: 'switch' });
    if (active) items.push({ label: '$(circle-slash) 清除当前账号 Cookie', description: active.username || active.id, action: 'clear' });
    items.push({ label: '$(trash) 删除已保存账号', description: '从本地安全存储移除账号（可多选）', action: 'delete' });
  }
  if (legacyCookie && !accounts.length) items.push({ label: '$(trash) 清除旧版 Cookie', description: '之前通过「设置 Cookie」保存的 Cookie', action: 'clearLegacy' });
  const pick = await vscode.window.showQuickPick(items, { title: `${label} · 账号与登录`, placeHolder: accounts.length ? `已保存 ${accounts.length} 个账号` : '还没有保存的账号' });
  if (!pick) return;
  if (pick.action === 'browserLogin') {
    await ctx.browserLoginInteractive(oj);
    return;
  }
  if (pick.action === 'cookieHelp') {
    await ctx.showCookieGuide(oj);
    return;
  }
  if (pick.action === 'hint') {
    const again = await vscode.window.showInformationMessage(engine.ojLogin.loginMeta(oj).hint, '查看需要哪些 Cookie', '浏览器登录', '粘贴 Cookie');
    if (again === '查看需要哪些 Cookie') await ctx.showCookieGuide(oj);
    else if (again === '浏览器登录') await ctx.browserLoginInteractive(oj);
    else if (again === '粘贴 Cookie') await ctx.pasteCookieInteractive(oj);
    return;
  }
  if (pick.action === 'login') {
    await ctx.loginWithPasswordInteractive(oj);
    return;
  }
  if (pick.action === 'paste') {
    await ctx.pasteCookieInteractive(oj);
    return;
  }
  if (pick.action === 'clear') {
    if (!active) return;
    await config.saveAccount(ctx.ext, oj, { id: active.id, username: active.username, cookie: '' });
    vscode.window.showInformationMessage(`已清除 ${label} 账号「${active.username || active.id}」的 Cookie。`);
    ctx.pushState();
    return;
  }
  if (pick.action === 'clearLegacy') {
    await config.setSubmitCookie(ctx.ext, oj, '');
    vscode.window.showInformationMessage(`已清除 ${label} 旧版 Cookie。`);
    return;
  }
  if (pick.action === 'switch') {
    const chosen = await vscode.window.showQuickPick(
      accounts.map((item) => ({ label: `${active && active.id === item.id ? '$(check) ' : ''}${item.username || item.id}`, description: `${item.cookie ? '已保存 Cookie' : '没有 Cookie'}${item.password ? ' · 已保存密码' : ''}${active && active.id === item.id ? ' · 当前' : ''}`, id: item.id })),
      { title: `${label} · 切换账号` },
    );
    if (!chosen) return;
    await config.setActiveAccountId(ctx.ext, oj, chosen.id);
    if (!chosen.description.startsWith('已保存 Cookie')) await ctx.cookieForOj(oj);
    const now = await config.getActiveAccount(ctx.ext, oj);
    vscode.window.showInformationMessage(`已将 ${label} 当前账号切换为「${now ? now.username || now.id : chosen.id}」。`);
    ctx.pushState();
    if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
    return;
  }
  if (pick.action === 'delete') {
    const chosen = await vscode.window.showQuickPick(
      accounts.map((item) => ({ label: `${item.username || item.id}`, description: `${item.cookie ? '有 Cookie' : '无 Cookie'}${item.password ? ' · 有密码' : ''}`, picked: false, id: item.id })),
      { title: `${label} · 删除账号（可多选）`, canPickMany: true },
    );
    if (!chosen || !chosen.length) return;
    const ok = await vscode.window.showWarningMessage(`删除 ${label} 的 ${chosen.length} 个本地账号？`, { modal: true, detail: chosen.map((item) => item.label).join('、') }, '删除');
    if (ok !== '删除') return;
    for (const item of chosen) await config.removeAccount(ctx.ext, oj, item.id);
    vscode.window.showInformationMessage(`已删除 ${chosen.length} 个 ${label} 账号。`);
    ctx.pushState();
    if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
  }
}

/** 账号与登录管理入口：选择 OJ → 管理该平台的多个本地账号。 */
async function accountsInteractive(ctx) {
  const accounts = await config.getAccounts(ctx.ext);
  const items = [];
  for (const id of ojCore.OJ_ORDER) {
    const list = accounts[id] || [];
    const active = list.length ? await config.getActiveAccount(ctx.ext, id) : null;
    const activeCoverage = active && active.cookie ? engine.ojLogin.describeCookieCoverage(id, active.cookie) : null;
    const activeNote = activeCoverage
      ? activeCoverage.missing.length
        ? `当前 Cookie 缺少 ${activeCoverage.missing.join('、')}`
        : '当前 Cookie 有效'
      : '当前账号无 Cookie';
    items.push({
      label: `${ojCore.ojLabel(id)}${active ? ` · ${active.username || active.id}` : ''}`,
      description: list.length
        ? `${list.length} 个账号 · ${activeNote}`
        : engine.ojLogin.supportsPasswordLogin(id)
          ? '未保存账号 · 可用浏览器登录 / 账号密码 / 粘贴 Cookie'
          : '未保存账号 · 用浏览器登录自动获取 Cookie，或粘贴 Cookie',
      oj: id,
    });
  }
  const pick = await vscode.window.showQuickPick(items, {
    title: 'ATT · 账号与登录管理',
    placeHolder: '选择平台：浏览器登录自动获取 Cookie / 粘贴 Cookie / 切换或删除已保存账号（均保存于本机 VS Code 安全存储）',
  });
  if (pick) await ctx.manageAccountForOj(pick.oj);
}

/** 兼容旧命令：设置 / 管理各 OJ 的登录 Cookie（已升级为多账号管理）。 */
async function setCookiesInteractive(ctx, preselectedOj) {
  const oj = preselectedOj && ojCore.OJ_META[preselectedOj] ? preselectedOj : '';
  if (!oj) {
    await ctx.accountsInteractive();
    return;
  }
  await ctx.manageAccountForOj(oj);
}

/** 登录 OJ 账号入口（命令面板）：先选平台，再账号密码登录或粘贴 Cookie。 */
async function loginInteractive(ctx, preselectedOj) {
  let oj = preselectedOj && ojCore.OJ_META[preselectedOj] ? preselectedOj : '';
  if (!oj) {
    const pick = await vscode.window.showQuickPick(
      ojCore.OJ_ORDER.map((id) => ({
        label: ojCore.ojLabel(id),
        description: engine.ojLogin.supportsPasswordLogin(id) ? '浏览器登录（推荐）/ 账号密码 / 粘贴 Cookie' : '浏览器登录自动获取 Cookie（推荐）/ 粘贴 Cookie',
        oj: id,
      })),
      { title: 'ATT · 登录 OJ 账号', placeHolder: '选择要登录的平台（保存后可自动用于爬题与提交）' },
    );
    if (!pick) return;
    oj = pick.oj;
  }
  await ctx.manageAccountForOj(oj);
}

module.exports = {
  manageAccountForOj,
  accountsInteractive,
  setCookiesInteractive,
  loginInteractive,
};
