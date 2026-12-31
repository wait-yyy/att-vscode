'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const config = require('../config');
const engine = require('../engine');
const ojCore = require('../core/oj');

/** 浏览器登录（通解）：打开本机 Edge/Chrome 独立窗口，用户手动登录后自动抓取并保存完整 Cookie。 */
async function browserLoginInteractive(ctx, oj, options = {}) {
  const label = ojCore.ojLabel(oj);
  const meta = engine.ojLogin.loginMeta(oj);
  const browserLogin = engine.browserLogin;
  const settings = config.loginSettings();
  const silent = !!options.silent;
  const executablePath = browserLogin.findBrowserExecutable({ browserPath: settings.browserPath });
  if (!executablePath) {
    const message = '未找到可用的浏览器（Edge / Chrome / Chromium）。可在设置中填写 att.login.browserPath，或改用手动粘贴 Cookie。';
    ctx.log(message);
    if (!silent) {
      const pick = await vscode.window.showErrorMessage(message, '粘贴 Cookie');
      if (pick === '粘贴 Cookie') return ctx.pasteCookieInteractive(oj);
    }
    return false;
  }
  if (ctx._loginBrowser) {
    try {
      await ctx._loginBrowser.close();
    } catch (_) {}
    ctx._loginBrowser = null;
  }
  let profileDir = path.join(ctx.ext.globalStorageUri.fsPath, 'browser-login-profile');
  let preserveExisting = false;
  if (settings.useDefaultProfile) {
    const defaultDir = browserLogin.defaultProfileDirFor(executablePath);
    if (defaultDir && fs.existsSync(defaultDir)) {
      // 绝不自动结束日常浏览器进程：占用时先提示用户自己关闭，避免丢失标签页
      const busy = browserLogin.findProfileBrowserProcesses(defaultDir);
      if (busy.length) {
        if (silent) {
          ctx.log('日常浏览器正在运行，跳过复用日常配置');
        } else {
          const pick = await vscode.window.showWarningMessage(
            '检测到日常浏览器正在运行。为避免影响你当前的标签页，扩展不会自动关闭它；请先关闭浏览器后再继续，或改用扩展专用登录窗口。',
            '我已关闭，继续',
            '改用专用窗口',
          );
          if (!pick) return false;
          if (pick === '我已关闭，继续') {
            if (browserLogin.findProfileBrowserProcesses(defaultDir).length) {
              vscode.window.showWarningMessage('仍检测到日常浏览器进程，请先完全关闭浏览器再试。');
              return false;
            }
            profileDir = defaultDir;
            preserveExisting = true;
          }
        }
      } else {
        profileDir = defaultDir;
        preserveExisting = true;
      }
    } else {
      ctx.log(`未找到日常浏览器配置目录（${defaultDir || '未知'}），改用扩展专用登录窗口`);
    }
  }
  const loginUrl = options.url || meta.browserUrl || meta.loginUrl;
  const timeoutMs = Math.max(30, Number(settings.timeoutSec) || 300) * 1000;
  ctx.log(`打开浏览器登录 ${label}：${loginUrl}（${preserveExisting ? '复用日常浏览器配置' : '扩展专用登录窗口'}）`);
  let session = null;
  try {
    session = await browserLogin.launchLoginBrowser({ executablePath, profileDir, url: loginUrl, waitMs: 20000, preserveExisting });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    ctx.log(`启动登录浏览器失败：${message}`);
    if (error && error.code === 'BROWSER_LAUNCH_FAILED' && !options._cleanupRetried) {
      ctx.log('已清理残留浏览器进程，自动重试一次打开登录窗口…');
      return ctx.browserLoginInteractive(oj, Object.assign({}, options, { _cleanupRetried: true }));
    }
    if (silent) return false;
    const pick = await vscode.window.showErrorMessage(`无法启动浏览器登录：${message}`, '重试', '粘贴 Cookie');
    if (pick === '重试') return ctx.browserLoginInteractive(oj, options);
    if (pick === '粘贴 Cookie') return ctx.pasteCookieInteractive(oj);
    return false;
  }
  if (ctx._disposed) { await session.close(); return false; }
  ctx._loginBrowser = session;
  const totalSec = Math.max(1, Math.round(timeoutMs / 1000));
  let result = null;
  try {
    result = await browserLogin.withTimeout(
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `请在打开的浏览器窗口登录 ${label}`, cancellable: true },
        async (progress, token) => {
          progress.report({ message: `登录成功后自动保存 Cookie；${totalSec} 秒内未完成会自动退出；关闭浏览器窗口或点「取消」立即中止` });
          return browserLogin.waitForLogin(session, {
            domain: meta.cookieDomain || meta.domain || '',
            timeoutMs,
            intervalMs: 1200,
            verifyEveryMs: 2400,
            isCancelled: () => ctx._disposed || ctx._loginBrowser !== session || token.isCancellationRequested,
            // 牛客登录页常自动跳回首页（URL 不含 /login），此时可能仍是访客态：
            // 禁用「离开登录页即推断成功」，必须经服务端登录态校验。
            urlCheck: oj === 'nowcoder' ? null : (active) => ctx.browserLoginUrlLooksDone(active, meta),
            verify: (cookie) => engine.ojLogin.verifyLogin(oj, cookie, { timeoutMs: 12000 }),
            onTick: (tick) => {
              if (token.isCancellationRequested) return;
              const elapsed = Math.max(0, Math.round((tick && tick.elapsedMs ? tick.elapsedMs : 0) / 1000));
              const left = Math.max(0, totalSec - elapsed);
              progress.report({ message: `等待登录完成…已等待 ${elapsed}s / 剩余 ${left}s（关闭窗口或点「取消」可中止）` });
            },
          });
        },
      ),
      timeoutMs + 25000,
      { ok: false, timeout: true, message: `等待登录超时（已超过 ${totalSec} 秒）` },
    );
  } finally {
    if (ctx._loginBrowser === session) {
      ctx._loginBrowser = null;
      try {
        await session.close();
      } catch (_) {}
    }
  }
  if (ctx._disposed) return false;
  if (!result || !result.ok) {
    const reason =
      result && result.cancelled
        ? '已取消浏览器登录'
        : result && result.closed
          ? '浏览器窗口已关闭，未检测到登录完成'
          : result && result.timeout
            ? `等待登录超时（已超过 ${totalSec} 秒），登录窗口已自动关闭`
            : '未获取到有效登录状态';
    ctx.log(`${label} 浏览器登录未完成：${reason}`);
    if (silent) return false;
    const pick = await vscode.window.showWarningMessage(`${label} 浏览器登录未完成：${reason}。`, '再试一次', '粘贴 Cookie', '浏览器提交');
    if (pick === '再试一次') return ctx.browserLoginInteractive(oj, options);
    if (pick === '粘贴 Cookie') return ctx.pasteCookieInteractive(oj);
    if (pick === '浏览器提交') {
      await ctx.submitBrowser();
      return false;
    }
    return false;
  }
  // 牛客最终强校验：登录页跳回首页时可能仍是访客态，绝不能保存访客 Cookie
  if (oj === 'nowcoder') {
    const finalCheck = await engine.ojLogin.verifyLogin(oj, result.cookie, { timeoutMs: 12000 });
    if (finalCheck.ok !== true) {
      ctx.log(`牛客登录保存前校验未通过，拒绝保存访客 Cookie：${finalCheck.message || '未登录'}`);
      if (silent) return false;
      const pick = await vscode.window.showWarningMessage(
        `牛客尚未真正登录（${finalCheck.message || '仍是访客态'}），未保存 Cookie。请在浏览器窗口完成登录后重试。`,
        '再试一次',
        '粘贴 Cookie',
      );
      if (pick === '再试一次') return ctx.browserLoginInteractive(oj, options);
      if (pick === '粘贴 Cookie') return ctx.pasteCookieInteractive(oj);
      return false;
    }
    result.verify = finalCheck;
  }
  const verify = result.verify || {};
  const active = await config.getActiveAccount(ctx.ext, oj);
  const username = String((active && active.username) || verify.username || '浏览器登录').trim();
  if (ctx._disposed) return false;
  const account = await config.saveAccount(ctx.ext, oj, { id: active ? active.id : undefined, username, cookie: result.cookie });
  if (oj === 'hdu' && verify.username && !config.submitSettings().hduUsername) {
    try {
      await config.cfg().update('submit.hduUsername', verify.username, vscode.ConfigurationTarget.Global);
    } catch (error) {
      ctx.log('保存 HDU 用户名设置失败：' + (error && error.message ? error.message : error));
    }
  }
  const coverage = engine.ojLogin.describeCookieCoverage(oj, result.cookie);
  const guide = engine.ojLogin.cookieGuide(oj);
  const keyNote = guide.required.length
    ? coverage.missing.length
      ? `；但缺少关键 Cookie：${coverage.missing.join('、')}（可能导致提交失败，可重新浏览器登录）`
      : `；关键 Cookie 已齐全（${coverage.present.join('、')}）`
    : '';
  ctx.log(`浏览器登录 ${label} 成功，已保存账号「${account.username}」的 Cookie：共 ${coverage.total} 个${keyNote}（${verify.inferred ? '根据页面跳转推断' : '已校验'}）`);
  const doneMessage = `已通过浏览器登录 ${label}${verify.username ? '（' + verify.username + '）' : ''}，已保存 ${coverage.total} 个 Cookie 到账号「${account.username}」${keyNote}。`;
  if (coverage.missing.length) vscode.window.showWarningMessage(doneMessage);
  else vscode.window.showInformationMessage(doneMessage);
  ctx.pushState();
  if (ctx.settingsPanel.exists) ctx.settingsPanel.sendState().catch(() => {});
  return true;
}

/** 根据浏览器页面 URL 判断是否已离开登录页（风控拦截导致无法校验 Cookie 时的兜底判断）。 */
async function browserLoginUrlLooksDone(ctx, session, meta) {
  try {
    const pages = await session.listPageUrls();
    const domain = String((meta && (meta.cookieDomain || meta.domain)) || '').replace(/^\./, '').toLowerCase();
    return pages.some((page) => {
      const url = String((page && page.url) || '').toLowerCase();
      if (!url.startsWith('http')) return false;
      if (domain && !url.includes(domain)) return false;
      if (/\/login|\/signin|\/sign-in|\/enter|\/auth\/|userloginex|\/register/.test(url)) return false;
      return true;
    });
  } catch (_) {
    return false;
  }
}

module.exports = {
  browserLoginInteractive,
  browserLoginUrlLooksDone,
};
