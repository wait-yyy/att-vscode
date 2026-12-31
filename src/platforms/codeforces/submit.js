'use strict';

const { smartRequest: smartFetch } = require('../../engine/utils/http-request');
const oj = require('../../core/oj');
const { stripTags, textOf, firstMatch, parseCookieInput, authError, getHiddenInputs, normalizeVerdict } = require('../submit-common');

// ===== Codeforces =====

function cfBase(ref) {
  if (ref.kind === 'gym') return `https://codeforces.com/gym/${ref.contestId}`;
  if (ref.kind === 'group') return `https://codeforces.com/group/${ref.groupId}/contest/${ref.contestId}`;
  return `https://codeforces.com/contest/${ref.contestId}`;
}

function parseCodeforcesMyVerdict(html, id) {
  const source = String(html || '');
  const rows = source.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
  const idRe = new RegExp(`/submission/${id}(?:["'?#/\\s]|$)`, 'i');
  for (const row of rows) {
    if (!idRe.test(row)) continue;
    return normalizeVerdict(textOf(row));
  }
  return null;
}

function parseCodeforcesSubmissionPage(html) {
  const source = String(html || '');
  const m =
    /<span[^>]*class=["'][^"']*verdict[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(source) ||
    /<td[^>]*class=["'][^"']*(?:status-cell|verdict)[^"']*["'][^>]*>([\s\S]*?)<\/td>/i.exec(source);
  if (m) return normalizeVerdict(m[1]);
  const text = textOf(source);
  const hit = /\b(Accepted|Happy New Year|Wrong answer|Time limit exceeded|Memory limit exceeded|Runtime error|Compilation error|Output limit exceeded|Presentation error|Skipped|Testing|In queue|Judging|Partially accepted)\b/i.exec(text);
  return hit ? normalizeVerdict(hit[1]) : { done: false, verdict: '', text: '' };
}

function parseCodeforcesMySubmissionId(html) {
  const source = String(html || '');
  let max = 0;
  const re = /\/(?:contest|gym)\/\d+\/submission\/(\d+)|group\/[^/]+\/contest\/\d+\/submission\/(\d+)/gi;
  let m;
  while ((m = re.exec(source))) {
    const id = Number(m[1] || m[2]);
    if (Number.isFinite(id) && id > max) max = id;
  }
  return max || null;
}

async function submitCodeforces({ ref, language, code, cookie }) {
  const spec = oj.languageSpecFor('codeforces', language);
  if (!spec) throw new Error('Codeforces 不支持语言：' + language);
  const cookies = parseCookieInput(cookie);
  const base = cfBase(ref);
  const submitUrl = `${base}/submit`;
  const page = await smartFetch(submitUrl, { cookies, accept: 'text/html', timeoutMs: 25000, referer: base });
  if (page.status === 403) throw authError('Codeforces 提交页返回 403（可能被 Cloudflare 拦截或登录已失效；可改用「浏览器登录」后重试）');
  if (page.status !== 200) throw new Error(`Codeforces 提交页获取失败（HTTP ${page.status}）`);
  if (/name=["']handleOrEmail["']/i.test(page.data)) throw authError('Codeforces 登录已失效，请重新登录后重试');
  const hidden = getHiddenInputs(page.data);
  const csrf = hidden.csrf_token || firstMatch(page.data, /name=["']csrf_token["'][^>]*value=["']([^"']+)["']/i);
  if (!csrf) throw authError('未在 Codeforces 提交页找到 csrf_token（可能未登录或登录已失效）');
  const options = oj.parseSelectOptions(page.data, 'programTypeId');
  if (!options.length) throw new Error('未在 Codeforces 提交页找到语言列表（可能未登录、比赛未开放提交或被 Cloudflare 拦截）');
  const chosen = oj.pickOptionByKeywords(options, spec.keywords);
  if (!chosen) throw new Error(`未在 Codeforces 语言列表中找到 ${spec.label}（页面选项：${options.slice(0, 6).map((o) => o.text).join(' / ')}）`);
  const form = {
    csrf_token: csrf,
    action: 'submitSolutionFormSubmitted',
    contestId: ref.contestId,
    submittedProblemIndex: ref.index,
    programTypeId: chosen.value,
    source: code,
    tabSize: '4',
    sourceFile: '',
  };
  const res = await smartFetch(submitUrl, {
    method: 'POST',
    form,
    cookies,
    referer: submitUrl,
    headers: { Origin: 'https://codeforces.com' },
    accept: 'text/html',
    timeoutMs: 35000,
  });
  if (res.status === 403) throw new Error('Codeforces 提交请求被 403 拦截（Cloudflare）；请稍后重试或检查网络');
  const finalUrl = String(res.url || '');
  const errorText = firstMatch(res.data, /<span[^>]*class=["'][^"']*error[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
  if (errorText) throw new Error('Codeforces 拒绝了提交：' + stripTags(errorText).slice(0, 200));
  if (/\/enter(?:[/?#]|$)/i.test(finalUrl)) throw authError('Codeforces 登录已失效，请重新登录后重试');
  if (!/\/(?:my|submit)(?:[/?#]|$)/i.test(finalUrl) && !/submitted|success/i.test(textOf(res.data).slice(0, 300))) {
    // 不直接失败：仍尝试从 /my 页面找最新提交
  }
  const myUrl = `${base}/my`;
  const myRes = await smartFetch(myUrl, { cookies, referer: submitUrl, accept: 'text/html', timeoutMs: 20000 });
  let id = myRes.status === 200 ? parseCodeforcesMySubmissionId(myRes.data) : null;
  if (!id && res.status === 200) id = parseCodeforcesMySubmissionId(res.data);
  if (!id) throw new Error('提交请求已发送，但未能在 Codeforces「我的提交」页面找到提交记录（请稍后在浏览器确认）');
  return { id: String(id), url: `${base}/submission/${id}` };
}

async function pollCodeforces({ ref, id, cookie }) {
  const cookies = parseCookieInput(cookie);
  const base = cfBase(ref);
  const myRes = await smartFetch(`${base}/my`, { cookies, referer: `${base}/submit`, accept: 'text/html', timeoutMs: 20000 });
  if (myRes.status === 200) {
    const v = parseCodeforcesMyVerdict(myRes.data, id);
    if (v) return v;
  }
  if (myRes.status === 403) return { done: false, verdict: '', text: '被 Codeforces 拦截（403），继续重试' };
  const subRes = await smartFetch(`${base}/submission/${id}`, { cookies, referer: `${base}/my`, accept: 'text/html', timeoutMs: 20000 });
  if (subRes.status === 200) return parseCodeforcesSubmissionPage(subRes.data);
  return { done: false, verdict: '', text: '' };
}

module.exports = {
  submit: submitCodeforces,
  poll: pollCodeforces,
  parseCodeforcesMyVerdict,
  parseCodeforcesSubmissionPage,
  parseCodeforcesMySubmissionId,
};
