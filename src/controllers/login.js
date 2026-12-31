'use strict';

const vscode = require('vscode');
const config = require('../config');
const engine = require('../engine');
const ojCore = require('../core/oj');

/** 当前 OJ 有效 Cookie：本地当前账号 → 旧版单 Cookie；缺失且允许自动登录时用保存的账号密码刷新。 */
async function cookieForOj(ctx, oj) {
  let cookie = await config.getEffectiveCookie(ctx.ext, oj);
  if (cookie) return cookie;
  if (!config.submitSettings().autoLogin) return '';
  if (!engine.ojLogin.supportsPasswordLogin(oj)) return '';
  const account = await config.getActiveAccount(ctx.ext, oj);
  if (!account || !account.username || !account.password) return '';
  try {
    ctx.log(`使用已保存账号自动登录 ${ojCore.ojLabel(oj)}：${account.username}`);
    const res = await engine.ojLogin.loginWithPassword(oj, account.username, account.password, { log: (message) => ctx.log(message) });
    if (res && res.cookie) {
      await config.saveAccount(ctx.ext, oj, { id: account.id, username: account.username, cookie: res.cookie });
      if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
      return res.cookie;
    }
  } catch (error) {
    ctx.log(`自动登录 ${ojCore.ojLabel(oj)} 失败：${error && error.message ? error.message : error}`);
  }
  return '';
}

/** 统一登录流程：浏览器登录（通解）/ 账号密码 / 粘贴 Cookie / 浏览器提交兜底；失败后循环重选，不会卡死。 */
async function ensureLoggedIn(ctx, oj, options = {}) {
  const label = ojCore.ojLabel(oj);
  const meta = engine.ojLogin.loginMeta(oj);
  const guide = engine.ojLogin.cookieGuide(oj);
  const requiredText = guide.required.length ? guide.required.join('、') : '完整 Cookie';
  const waitSec = Math.max(30, Number(config.loginSettings().timeoutSec) || 300);
  let reason = options.reason || `需要登录 ${label} 才能继续自动提交`;
  for (let round = 0; round < 10; round++) {
    const items = [
      {
        label: '$(globe) 浏览器登录（自动获取 Cookie，推荐）',
        description: `打开独立浏览器窗口，扫码 / 验证码 / 密码登录均可；自动获取全部 Cookie（含 HttpOnly），${waitSec} 秒内未完成会自动退出`,
        value: 'browser',
      },
    ];
    if (engine.ojLogin.supportsPasswordLogin(oj)) {
      items.push({ label: '$(sign-in) 账号密码登录', description: meta.hint, value: 'password' });
    }
    items.push({
      label: '$(key) 粘贴浏览器 Cookie',
      description: `手动复制整段 Cookie（必需：${requiredText}），粘贴后立即校验`,
      value: 'paste',
    });
    items.push({
      label: '$(question) 查看需要哪些 Cookie / 如何获取',
      description: `${label}：必需 ${requiredText}${guide.optional.length ? '；可选 ' + guide.optional.join('、') : ''}`,
      value: 'help',
    });
    items.push({ label: '$(link-external) 浏览器提交（跳过登录）', description: '复制代码并打开 OJ 提交页，手动粘贴提交', value: 'browserSubmit' });
    const pick = await vscode.window.showQuickPick(items, { title: `${label} · 登录`, placeHolder: reason, ignoreFocusOut: true });
    if (!pick) return { cancelled: true };
    if (pick.value === 'browserSubmit') return { browserSubmit: true };
    if (pick.value === 'help') {
      await ctx.showCookieGuide(oj);
      reason = `已查看 ${label} 的 Cookie 说明，请选择登录方式`;
      continue;
    }
    let ok = false;
    if (pick.value === 'browser') ok = await ctx.browserLoginInteractive(oj, { silent: true });
    else if (pick.value === 'password') ok = await ctx.loginWithPasswordInteractive(oj, '', { silent: true });
    else if (pick.value === 'paste') ok = await ctx.pasteCookieInteractive(oj, { silent: true });
    if (ok) {
      const cookie = await config.getEffectiveCookie(ctx.ext, oj);
      if (cookie) return { cookie };
    }
    reason = `${label} 还没有可用的登录状态，请换一种方式重试（按 Esc 取消后可改用浏览器提交）`;
    const next = await vscode.window.showWarningMessage(`${label} 登录未完成，没有可用 Cookie。`, '换一种登录方式', '浏览器提交（跳过登录）');
    if (next === '浏览器提交（跳过登录）') return { browserSubmit: true };
    if (next !== '换一种登录方式') return { cancelled: true };
  }
  return { cancelled: true };
}

/** 展示某平台需要的 Cookie 名称与手动获取步骤（弹窗 + 输出日志）。 */
async function showCookieGuide(ctx, oj) {
  const guide = engine.ojLogin.cookieGuide(oj);
  const detail = engine.ojLogin.formatCookieGuide(oj);
  ctx.log(`【${guide.label} Cookie 说明】\n${detail}`);
  const pick = await vscode.window.showInformationMessage(
    `${guide.label} 需要的 Cookie 与获取方法`,
    { modal: true, detail },
    '浏览器登录（推荐）',
    '粘贴 Cookie',
  );
  if (pick === '浏览器登录（推荐）') return ctx.browserLoginInteractive(oj);
  if (pick === '粘贴 Cookie') return ctx.pasteCookieInteractive(oj);
  return false;
}

/** 命令入口：浏览器登录 OJ（可先选平台）。 */
async function browserLoginCommand(ctx, preselectedOj) {
  let oj = preselectedOj && ojCore.OJ_META[preselectedOj] ? preselectedOj : '';
  if (!oj) {
    const pick = await vscode.window.showQuickPick(
      ojCore.OJ_ORDER.map((id) => {
        const g = engine.ojLogin.cookieGuide(id);
        return {
          label: ojCore.ojLabel(id),
          description: `必需 Cookie：${g.required.length ? g.required.join('、') : '完整 Cookie'}（浏览器登录自动获取）`,
          oj: id,
        };
      }),
      { title: 'ATT · 浏览器登录 OJ', placeHolder: '选择要登录的平台：打开独立浏览器窗口完成登录后自动保存 Cookie' },
    );
    if (!pick) return;
    oj = pick.oj;
  }
  await ctx.browserLoginInteractive(oj);
}

/** 账号密码登录 OJ（成功后保存账号与 Cookie 到本机安全存储，并设为当前账号）。 */
async function loginWithPasswordInteractive(ctx, oj, presetUsername = '', options = {}) {
  const label = ojCore.ojLabel(oj);
  const meta = engine.ojLogin.loginMeta(oj);
  const silent = !!options.silent;
  if (!engine.ojLogin.supportsPasswordLogin(oj)) {
    if (silent) return false;
    const pick = await vscode.window.showInformationMessage(`${label} 不支持账号密码接口登录：${meta.hint}`, '浏览器登录', '粘贴 Cookie');
    if (pick === '浏览器登录') return ctx.browserLoginInteractive(oj);
    if (pick === '粘贴 Cookie') return ctx.pasteCookieInteractive(oj);
    return false;
  }
  const accounts = await config.getAccountsFor(ctx.ext, oj);
  const active = await config.getActiveAccount(ctx.ext, oj);
  const username = presetUsername
    ? presetUsername
    : await vscode.window.showInputBox({
        title: `${label} 账号登录`,
        prompt: `输入 ${label} 账号（${meta.hint}）${accounts.length ? `；已保存 ${accounts.length} 个账号` : ''}`,
        value: active ? active.username : '',
        placeHolder: '用户名 / 邮箱',
        ignoreFocusOut: true,
        validateInput: (value) => (String(value || '').trim() ? null : '请输入账号'),
      });
  if (!username) return false;
  const trimmedUser = String(username).trim();
  const saved = accounts.find((item) => item.username.toLowerCase() === trimmedUser.toLowerCase());
  const password = await vscode.window.showInputBox({
    title: `${label} 账号登录`,
    prompt: saved && saved.password ? `已保存账号「${saved.username}」的密码；直接回车沿用已保存密码，或输入新密码` : '输入密码（仅保存在本机 VS Code 安全存储，不写入 settings.json）',
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => (value || (saved && saved.password) ? null : '请输入密码'),
  });
  if (password === undefined) return false;
  const finalPassword = password || (saved ? saved.password : '');
  if (!finalPassword) return false;

  let res;
  try {
    res = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `正在登录 ${label}…`, cancellable: false }, () =>
      engine.ojLogin.loginWithPassword(oj, trimmedUser, finalPassword, { log: (message) => ctx.log(message) }),
    );
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    ctx.log(`登录 ${label} 失败：${message}`);
    if (silent) return false;
    const pick = await vscode.window.showErrorMessage(`登录 ${label} 失败：${message}`, '重试', '浏览器登录', '粘贴 Cookie');
    if (pick === '重试') return ctx.loginWithPasswordInteractive(oj, presetUsername);
    if (pick === '浏览器登录') return ctx.browserLoginInteractive(oj);
    if (pick === '粘贴 Cookie') return ctx.pasteCookieInteractive(oj);
    return false;
  }
  const keepPassword = config.accountSettings().rememberPassword;
  await config.saveAccount(ctx.ext, oj, { username: trimmedUser, password: keepPassword ? finalPassword : '', cookie: res.cookie });
  if (oj === 'hdu' && !config.submitSettings().hduUsername) {
    try {
      await config.cfg().update('submit.hduUsername', trimmedUser, vscode.ConfigurationTarget.Global);
    } catch (error) {
      ctx.log('保存 HDU 用户名设置失败：' + error.message);
    }
  }
  ctx.log(`已保存 ${label} 账号：${res.username}`);
  vscode.window.showInformationMessage(`已登录 ${label} 并保存账号「${res.username}」（${keepPassword ? 'Cookie 与密码' : '仅 Cookie'}保存在 VS Code 安全存储），已设为当前账号。`);
  ctx.pushState();
  if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
  return true;
}

/** 粘贴浏览器 Cookie 并保存为本地账号（支持多个账号，默认设为当前账号；会先校验是否有效）。 */
async function pasteCookieInteractive(ctx, oj, options = {}) {
  const label = ojCore.ojLabel(oj);
  const silent = !!options.silent;
  const guide = engine.ojLogin.cookieGuide(oj);
  const requiredText = guide.required.length ? guide.required.join('、') : '完整 Cookie';
  const accounts = await config.getAccountsFor(ctx.ext, oj);
  const active = await config.getActiveAccount(ctx.ext, oj);
  const value = await vscode.window.showInputBox({
    title: `粘贴 ${label} 登录 Cookie（必需：${requiredText}）`,
    prompt: `打开 ${guide.domain || label} 后按 F12 → Network → 任意请求 → Request Headers → 复制 Cookie 整行（需含 ${requiredText}）；推荐直接用「浏览器登录」自动获取。留空并回车可清除当前账号 Cookie。`,
    placeHolder: `例如：${guide.required.length ? guide.required.map((name) => name + '=...').join('; ') : 'name1=value1; name2=value2'}`,
    password: true,
    ignoreFocusOut: true,
  });
  if (value === undefined) return false;
  const cookie = String(value || '').trim();
  if (!cookie) {
    if (active) {
      await config.saveAccount(ctx.ext, oj, { id: active.id, username: active.username, cookie: '' });
      vscode.window.showInformationMessage(`已清除 ${label} 账号「${active.username || active.id}」的 Cookie。`);
    } else {
      await config.setSubmitCookie(ctx.ext, oj, '');
      vscode.window.showInformationMessage(`已清除 ${label} Cookie。`);
    }
    ctx.pushState();
    if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
    return false;
  }

  let verified = null;
  try {
    verified = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `正在校验 ${label} Cookie…`, cancellable: false }, () =>
      engine.ojLogin.verifyLogin(oj, cookie, { timeoutMs: 12000 }),
    );
  } catch (_) {
    verified = null;
  }
  const missing = verified && Array.isArray(verified.missing) ? verified.missing : engine.ojLogin.missingCookies(oj, cookie);
  const verifyNote = !verified
    ? '未校验'
    : verified.ok === true
      ? '有效'
      : verified.ok === false
        ? '无效：' + (verified.message || '不是登录态')
        : (verified.timeout ? '校验超时：' : '无法判定：') + (verified.message || '站点风控拦截');
  ctx.log(`校验 ${label} Cookie：${verifyNote}${missing.length ? `（缺少关键 Cookie：${missing.join('、')}）` : ''}`);

  if (verified && verified.ok === false) {
    if (silent) return false;
    const pick = await vscode.window.showWarningMessage(
      `粘贴的 ${label} Cookie 校验未通过：${verified.message || '不是有效登录态'}`,
      '重新粘贴',
      '查看需要哪些 Cookie',
      '浏览器登录',
      '仍然保存',
    );
    if (pick === '重新粘贴') return ctx.pasteCookieInteractive(oj, options);
    if (pick === '查看需要哪些 Cookie') return ctx.showCookieGuide(oj);
    if (pick === '浏览器登录') return ctx.browserLoginInteractive(oj);
    if (pick !== '仍然保存') return false;
  }

  let remark = options.remark;
  if (remark === undefined && !silent) {
    remark = await vscode.window.showInputBox({
      title: `保存 ${label} 登录 Cookie`,
      prompt: accounts.length
        ? `给这个账号起个名字（留空沿用当前账号「${(active && (active.username || active.id)) || '默认账号'}」）`
        : '给这个账号起个名字，便于在多个账号之间切换（留空记为「默认账号」）',
      placeHolder: '用户名 / 备注',
      value: '',
      ignoreFocusOut: true,
    });
    if (remark === undefined) return false;
  }
  const remarkText = String(remark || '').trim();
  const username = remarkText || (verified && verified.username) || (active && active.username) || '默认账号';
  const account = await config.saveAccount(ctx.ext, oj, { id: active && !remarkText ? active.id : undefined, username, cookie });
  if (oj === 'hdu' && verified && verified.username && !config.submitSettings().hduUsername) {
    try {
      await config.cfg().update('submit.hduUsername', verified.username, vscode.ConfigurationTarget.Global);
    } catch (_) {}
  }
  const note =
    verified && verified.ok === true
      ? '（已校验有效）'
      : verified && verified.ok === null
        ? verified.timeout
          ? '（校验超时，暂时无法判定）'
          : '（站点风控拦截，暂时无法校验）'
        : '';
  const missingNote = missing.length
    ? `；注意：缺少关键 Cookie ${missing.join('、')}，提交可能失败（请重新登录或使用「浏览器登录」）`
    : '';
  ctx.log(`已保存 ${label} Cookie 到账号「${account.username}」${note}${missingNote}`);
  const savedMessage = `已保存 ${label} Cookie 到账号「${account.username}」并设为当前账号${note}${missingNote}（仅存于 VS Code 安全存储）。`;
  if (missing.length && !(verified && verified.ok === false)) {
    const pick = await vscode.window.showWarningMessage(savedMessage, '查看需要哪些 Cookie', '浏览器登录');
    if (pick === '查看需要哪些 Cookie') return ctx.showCookieGuide(oj);
    if (pick === '浏览器登录') return ctx.browserLoginInteractive(oj);
  } else {
    vscode.window.showInformationMessage(savedMessage);
  }
  if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
  ctx.pushState();
  return true;
}

module.exports = {
  cookieForOj,
  ensureLoggedIn,
  showCookieGuide,
  browserLoginCommand,
  loginWithPasswordInteractive,
  pasteCookieInteractive,
};
