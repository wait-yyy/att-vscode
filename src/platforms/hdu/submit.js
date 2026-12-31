'use strict';

const { smartRequest: smartFetch } = require('../../engine/utils/http-request');
const oj = require('../../core/oj');
const { stripTags, textOf, parseCookieInput, authError, normalizeVerdict } = require('../submit-common');

// ===== HDU =====

function parseHduUsername(html) {
  const source = String(html || '');
  const m = /userstatus\.php\?user=([^"'&\s<>]+)/i.exec(source);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch (_) {
    return m[1];
  }
}

function parseHduStatusRows(html) {
  const rows = [];
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(String(html || '')))) {
    const block = m[1];
    const tds = [];
    const tdRe = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;
    let tm;
    while ((tm = tdRe.exec(block))) tds.push(tm[1]);
    if (tds.length < 8) continue;
    const runIdStr = stripTags(tds[0]);
    if (!/^\d+$/.test(runIdStr)) continue;
    const verdictText = stripTags(tds[2]);
    const pidMatch = /pid=(\d+)/i.exec(block);
    const userMatch = /userstatus\.php\?user=([^"'&\s<>]+)/i.exec(block);
    let user = '';
    if (userMatch) {
      try {
        user = decodeURIComponent(userMatch[1]);
      } catch (_) {
        user = userMatch[1];
      }
    }
    rows.push({
      runId: Number(runIdStr),
      runIdStr,
      when: stripTags(tds[1]),
      verdict: verdictText,
      pid: pidMatch ? pidMatch[1] : stripTags(tds[3]),
      time: stripTags(tds[4]),
      memory: stripTags(tds[5]),
      length: stripTags(tds[6]),
      language: stripTags(tds[7]),
      user,
    });
  }
  return rows;
}

function pickLatestHduRow(rows, { user, pid, afterRunId }) {
  const list = (rows || []).filter((row) => {
    if (user && row.user && row.user.toLowerCase() !== String(user).toLowerCase()) return false;
    if (pid && row.pid && String(row.pid) !== String(pid)) return false;
    if (afterRunId != null && row.runId <= Number(afterRunId)) return false;
    return true;
  });
  if (!list.length) return null;
  return list.reduce((best, row) => (row.runId > best.runId ? row : best), list[0]);
}

async function submitHdu({ ref, language, code, cookie, options }) {
  const spec = oj.languageSpecFor('hdu', language);
  if (!spec) throw new Error('HDU 自动提交支持 C++ / C / Java');
  const cookies = parseCookieInput(cookie);
  if (!Object.keys(cookies).length) throw authError('HDU Cookie 为空，请先登录 HDU');
  let username = String((options && options.hduUsername) || '').trim();
  if (!username) {
    const home = await smartFetch('https://acm.hdu.edu.cn/', { cookies, accept: 'text/html', timeoutMs: 15000 });
    username = parseHduUsername(home.data);
  }
  if (!username) throw new Error('无法从 Cookie 识别 HDU 用户名：请在设置 att.submit.hduUsername 填入 HDU 用户名（或重新复制已登录 Cookie）');
  // 记录提交前该用户的最大 runid，轮询时只认更新的记录
  let baseline = 0;
  try {
    const before = await smartFetch(`https://acm.hdu.edu.cn/status.php?user=${encodeURIComponent(username)}`, { cookies, accept: 'text/html', timeoutMs: 15000 });
    if (before.status === 200) {
      const latest = pickLatestHduRow(parseHduStatusRows(before.data), { user: username });
      if (latest) baseline = latest.runId;
    }
  } catch (_) {}
  const res = await smartFetch('https://acm.hdu.edu.cn/submit.php?action=submit', {
    method: 'POST',
    form: { check: '0', problemid: ref.pid, language: String(spec.id), usercode: code },
    cookies,
    referer: `https://acm.hdu.edu.cn/submit.php?pid=${ref.pid}`,
    headers: { Origin: 'https://acm.hdu.edu.cn' },
    accept: 'text/html',
    timeoutMs: 30000,
  });
  const finalUrl = String(res.url || '');
  if (/userloginex/i.test(finalUrl)) throw authError('HDU 登录已失效，请重新登录后重试');
  const pageText = textOf(res.data).slice(0, 1500);
  if (res.status >= 400) throw new Error(`HDU 提交失败（HTTP ${res.status}）`);
  if (/sign in|please login|please log in/i.test(pageText) && !/status|run id|queuing|accepted/i.test(pageText)) {
    throw authError('HDU 登录已失效，请重新登录后重试');
  }
  return { id: '', url: `https://acm.hdu.edu.cn/status.php?user=${encodeURIComponent(username)}&pid=${ref.pid}`, info: { username, baseline } };
}

async function pollHdu({ ref, cookie, extra }) {
  const info = extra || {};
  const cookies = parseCookieInput(cookie);
  const username = String(info.username || '').trim();
  const url = `https://acm.hdu.edu.cn/status.php?pid=${ref.pid}${username ? '&user=' + encodeURIComponent(username) : ''}`;
  const res = await smartFetch(url, { cookies, accept: 'text/html', timeoutMs: 15000 });
  if (/userloginex\.php\?action=login/i.test(String(res.url || ''))) throw authError('HDU 登录已失效，请重新登录');
  if (res.status !== 200) return { done: false, verdict: '', text: `HTTP ${res.status}` };
  const rows = parseHduStatusRows(res.data);
  const latest = pickLatestHduRow(rows, { user: username, pid: ref.pid, afterRunId: info.baseline });
  if (!latest) return { done: false, verdict: '', text: '等待评测记录出现…' };
  const nv = normalizeVerdict(latest.verdict);
  return {
    done: nv.done,
    verdict: nv.verdict,
    verdictText: latest.verdict,
    submissionId: latest.runIdStr,
    submissionUrl: `https://acm.hdu.edu.cn/status.php?first=${latest.runIdStr}`,
    timeMs: NaN,
    memory: latest.memory,
    time: latest.time,
    compileError: nv.verdict === 'CE' ? latest.verdict : '',
  };
}

module.exports = {
  submit: submitHdu,
  poll: pollHdu,
  parseHduUsername,
  parseHduStatusRows,
  pickLatestHduRow,
};
