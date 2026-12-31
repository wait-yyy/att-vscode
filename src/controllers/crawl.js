'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const config = require('../config');
const engine = require('../engine');
const statement = require('../core/statement');
const companionCore = require('../core/companion');
const ojCore = require('../core/oj');
const problemOrigin = require('../core/problem-origin');
const { samePath } = require('../core/library');

async function crawlInteractive(ctx) {
  const input = await vscode.window.showInputBox({
    title: 'ATT · 爬取题目 / 题单',
    prompt: '粘贴题目或题单链接（自动识别单题 / 题单）：CF(contest/gym/group)、洛谷(problem / training / problemSet)、AtCoder(contest)、牛客(problem / contest)、QOJ(problem / contest)、HDU(pid / listproblem?vol=)、VJudge(problem / contest)。简写：cf:2278、ps:123、at:abc402、nc:5657/A、ncc:16692、qoj:9、qojc:123、hdu:1000、hdu:vol:1、vjc:123、vj:CodeForces-1A',
    placeHolder: '例：https://codeforces.com/contest/2278 ｜ https://www.luogu.com.cn/training/123 ｜ https://ac.nowcoder.com/acm/contest/5657 ｜ hdu:1000',
    ignoreFocusOut: true,
    validateInput: (value) => (ojCore.parseCrawlInput(value) ? null : '无法识别：支持 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge 的题目或题单链接，以及 cf:/ps:/P1000/at:/nc:/ncc:/qoj:/qojc:/hdu:/hdu:vol:/vj:/vjc: 简写'),
  });
  if (!input) return;
  await ctx.crawl(input);
}

/** 爬取题目时的自动翻译配置：开启翻译时优先走 AI 翻译，否则回退免费翻译。 */
async function crawlTranslateOptions(ctx) {
  if (!config.crawlSettings().translate) return null;
  if (config.crawlSettings().useAI) {
    try {
      const cfg = await config.getLLMConfig(ctx.ext);
      if (cfg.apiKey || cfg.provider === 'custom') return { llmConfig: cfg, label: `AI（${cfg.model || cfg.provider}）` };
    } catch (error) {
      ctx.log('读取 AI 配置失败，改用免费翻译：' + error.message);
    }
  }
  return { label: '免费翻译' };
}

async function crawl(ctx, rawText) {
  const plan = ojCore.parseCrawlInput(rawText);
  if (!plan) {
    vscode.window.showWarningMessage('无法识别输入：支持 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge 的题目或题单链接，以及 cf:比赛ID、ps:题单ID、P1000、at:abc402、nc:16692、ncc:16692、qoj:9、qojc:123、hdu:1000、hdu:vol:1、vjc:123、vj:CodeForces-1A 等简写。');
    return;
  }
  let localized;
  let translateError = '';
  const translateOptions = await ctx.crawlTranslateOptions();
  const cookieOj = ojCore.planOj(plan);
  try {
    localized = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: ojCore.describeCrawlPlan(plan), cancellable: false }, async (progress) => {
      const cookie = cookieOj ? await ctx.cookieForOj(cookieOj) : '';
      let raw;
      if (plan.target === 'cf-single') raw = await engine.codeforces.crawlCodeforcesSingle(plan.url, { cookie });
      else if (plan.target === 'cf-contest' || plan.target === 'cf-group-contest') {
        raw = await engine.codeforces.crawlCodeforcesContest(plan.contestId, { cookie, gym: plan.gym, groupId: plan.groupId });
      } else if (plan.target === 'lg-single') raw = await engine.luogu.crawlLuoguSingle(plan.pid, { cookie });
      else if (plan.target === 'lg-set') raw = await engine.luogu.crawlLuoguProblemSet(plan.psId, { kind: plan.kind, cookie });
      else if (plan.target === 'atcoder-single') raw = await engine.ojCrawlers.crawlAtCoderSingle(plan, { cookie });
      else if (plan.target === 'atcoder-contest') raw = await engine.ojCrawlers.crawlAtCoderContest(plan.contest, { cookie });
      else if (plan.target === 'nc-single') raw = await engine.ojCrawlers.crawlNowcoderSingle(plan.url, { cookie });
      else if (plan.target === 'nc-contest') raw = await engine.ojCrawlers.crawlNowcoderContest(plan.contestId, { cookie });
      else if (plan.target === 'vj-single') raw = await engine.ojCrawlers.crawlVjudgeSingle(plan.handle, { cookie });
      else if (plan.target === 'vj-contest') raw = await engine.ojCrawlers.crawlVjudgeContest(plan.contestId, { cookie });
      else if (plan.target === 'qoj-single') raw = await engine.ojCrawlers.crawlQojSingle(plan.problemId, { cookie });
      else if (plan.target === 'qoj-contest') raw = await engine.ojCrawlers.crawlQojContest(plan.contestId, { cookie });
      else if (plan.target === 'hdu-single') raw = await engine.ojCrawlers.crawlHduSingle(plan.pid, { cookie });
      else if (plan.target === 'hdu-volume') raw = await engine.ojCrawlers.crawlHduVolume(plan.vol, { cookie });
      else throw new Error('不支持的抓取类型：' + plan.target);

      let result = raw;
      if (translateOptions) {
        progress.report({ message: `正在用${translateOptions.label}转换为简体中文…` });
        try {
          result = await engine.translator.translateCrawledResultToChinese(
            raw,
            (done, total, item) => {
              progress.report({ message: `中文题面 ${done}/${total}：${(item && item.title) || ''}` });
            },
            translateOptions,
          );
          if (result.translationErrors?.length) {
            translateError = `${result.translationErrors.length} 道题未翻译，已保留原文`;
            ctx.log(translateError + '：' + result.translationErrors.slice(0, 3).join('；'));
          } else ctx.log(`自动翻译（${translateOptions.label}）完成：${raw && raw.title ? raw.title : plan.target}`);
        } catch (error) {
          translateError = error.message || String(error);
          ctx.log('自动翻译失败，保留原文：' + translateError);
        }
      }
      return result;
    });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    ctx.log('爬取失败：' + message);
    vscode.window.showErrorMessage('爬取失败：' + message);
    return;
  }

  const openAfterCrawl = config.crawlSettings().openAfterCrawl;
  if (ctx._disposed) return;
  const listMode = ojCore.isListPlan(plan);
  try {
    if (localized && Array.isArray(localized.problems)) {
      const proposed = listMode ? problemOrigin.listInfoForPlan(plan, { name: localized.title || localized.contestName }) : null;
      // 重新抓取沿用用户改过的题单名和目录。
      const listInfo = proposed && ctx.store.transaction(() => ctx.store.getList(proposed.key) || ctx.store.ensureList(proposed));
      const records = localized.problems.map((item) => {
        const normalized = ctx.normalizeCrawled(item);
        if (listInfo) {
          Object.assign(normalized, {
            listKey: listInfo.key,
            listName: listInfo.name,
            listKind: listInfo.kind,
            listUrl: listInfo.url,
            listFolder: listInfo.folder,
          });
        }
        return normalized;
      });
      const added = ctx.store.upsertProblems(records, { matchById: false, fromCrawl: true }).map((item) => item.problem);
      let folderCount = 0;
      if (listInfo && config.crawlSettings().createListFolder) {
        const index = ctx.store.indexWorkDirs();
        for (const problem of added) {
          try {
            if (ctx.prepareProblem(problem.id, index)) folderCount += 1;
          } catch (error) {
            ctx.log(`生成题目文件夹失败（${problem.title}）：${error && error.message ? error.message : error}`);
          }
        }
      }
      ctx.refreshTree();
      ctx.pushState();
      const partial = Number(localized.total) > added.length;
      const notes = [];
      if (partial) notes.push(`题单共 ${localized.total} 题，本次获取 ${added.length} 题，${localized.truncated ? '已达到批量抓取上限' : '部分题面未能获取'}，可单独爬取缺少的题目`);
      if (translateError) notes.push('自动翻译提示：' + translateError);
      if (listInfo && config.crawlSettings().createListFolder && folderCount < added.length) {
        notes.push(`${added.length - folderCount} 个工作目录未能生成，请查看 ATT 输出日志`);
      }
      const folderNote = listInfo
        ? folderCount > 0
          ? `已生成 ${folderCount} 个题目文件夹：.att/work/${listInfo.folder}/`
          : `题单文件夹：.att/work/${listInfo.folder}/`
        : '';
      if (notes.length) vscode.window.showWarningMessage(`已入库 ${added.length} 道题。` + notes.join('；'));
      else {
        const parts = [];
        parts.push(listInfo ? `已爬取题单「${listInfo.name}」：${added.length} 道题` : `已添加 ${added.length} 道题到「我的题目」`);
        if (folderNote) parts.push(folderNote);
        vscode.window.showInformationMessage(parts.join('；') + '。');
      }
      ctx.log(
        `爬取完成（${plan.target}）：${added.length} 道题${listInfo ? `，题单「${listInfo.name}」（${listInfo.key}），文件夹 .att/work/${listInfo.folder}/` : ''}`,
      );
      if (!openAfterCrawl) return;
      if (added.length === 1) {
        await ctx.openProblem(added[0].id);
        return;
      }
      const items = [];
      if (listInfo) {
        items.push({
          label: `$(folder-opened) 打开题单文件夹（.att/work/${listInfo.folder}/）`,
          description: path.join(ctx.store.workRoot, listInfo.folder),
          action: 'folder',
          listKey: listInfo.key,
        });
      }
      items.push(
        ...added.map((problem) => ({
          label: `$(file-code) ${problem.title}`,
          description: `${problem.tests.length} 组样例 · ${problem.time_limit} ms`,
          action: 'open',
          id: problem.id,
        })),
      );
      const pick = await vscode.window.showQuickPick(items, {
        title: listInfo ? `题单「${listInfo.name}」· 选择一道题打开` : '选择一道题打开',
        placeHolder: '选择要打开的题目（Esc 跳过）',
      });
      if (pick && pick.action === 'folder') await ctx.openListFolder(pick.listKey);
      else if (pick && pick.action === 'open') await ctx.openProblem(pick.id);
    } else {
      const [{ problem }] = ctx.store.upsertProblems([ctx.normalizeCrawled(localized)], { matchById: false, fromCrawl: true });
      ctx.refreshTree();
      ctx.pushState();
      if (translateError) vscode.window.showWarningMessage(`题目已添加，但自动翻译失败（保留原文）：${translateError}`);
      if (openAfterCrawl) {
        // 与旧版 ATT / CPH 一致：爬完立即创建并打开模板源文件 + 题面面板
        await ctx.openProblem(problem.id);
      } else {
        vscode.window.showInformationMessage(`已添加「${problem.title}」（${problem.tests.length} 组样例）。可在「我的题目」中打开。`);
      }
    }
  } catch (error) {
    vscode.window.showErrorMessage('保存题目失败：' + (error.message || error));
  }
}

function normalizeCrawled(ctx, problem) {
  const { _cfInfo, _lgInfo, _ojInfo, descriptionIsNote, ...rest } = problem || {};
  const id = Number(rest.id);
  return { ...rest, id: Number.isSafeInteger(id) && id > 0 ? id : undefined };
}

async function importProblems(ctx) {
  const uris = await vscode.window.showOpenDialog({ canSelectMany: true, filters: { '题目 JSON': ['json'] }, title: '选择要导入的题目 JSON（数组，或 { problems: [...] }）' });
  if (!uris || !uris.length) return;
  let added = 0;
  const errors = [];
  for (const uri of uris) {
    try {
      const parsed = JSON.parse((await fs.promises.readFile(uri.fsPath, 'utf8')).replace(/^\uFEFF/, ''));
      const records = [];
      const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.problems) ? parsed.problems : [parsed];
      for (const raw of list) {
        if (!raw || typeof raw !== 'object' || !(raw.title || raw.name)) {
          errors.push(`${path.basename(uri.fsPath)}：有一项缺少 title`);
          continue;
        }
        records.push(companionCore.problemFromImport(raw));
      }
      added += ctx.store.upsertProblems(records, { matchById: false }).length;
    } catch (error) {
      errors.push(`${path.basename(uri.fsPath)}：${error.message}`);
    }
  }
  ctx.refreshTree();
  ctx.pushState();
  if (added) vscode.window.showInformationMessage(`已导入 ${added} 道题到「我的题目」。${errors.length ? `（${errors.length} 项被跳过）` : ''}`);
  if (errors.length) vscode.window.showWarningMessage('部分内容未导入：' + errors.slice(0, 3).join('；'));
}

async function refetchStatement(ctx) {
  const t = ctx.currentTarget;
  if (!t) {
    vscode.window.showWarningMessage('请先打开一道题的源文件。');
    return;
  }
  if (t.kind === 'work' && t.problem.id > 0) {
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: '正在重新抓取题面…', cancellable: false }, async () => {
        await ctx.enrichProblem(t.problem.id, { notify: true });
      });
    } catch (error) {
      vscode.window.showErrorMessage('重新抓取题面失败：' + (error.message || error));
    }
    return;
  }
  vscode.window.showWarningMessage('独立文件没有题库记录，无法自动重新抓取；请在「我的题目」中打开题目后重试。');
}

/**
 * 用爬虫补全 / 刷新题目题面（Codeforces / 洛谷），自动翻译并同步工作目录与面板。
 * @returns {Promise<boolean>}
 */
async function enrichProblem(ctx, problemId, { notify = true } = {}) {
  const active = ctx.tasks.capture(false);
  const problem = ctx.store.getProblem(problemId);
  if (!problem) throw new Error('题目不存在');
  const url = String(problem.source_url || '');
  if (!url) throw new Error('该题没有原题链接');
  const ref = ojCore.parseProblemUrl(url);
  if (!ref) throw new Error('无法识别原题链接（支持 Codeforces / 洛谷 / AtCoder / 牛客 / QOJ / HDU / VJudge）：' + url);
  const cookie = await ctx.cookieForOj(ref.oj);
  let crawled;
  if (ref.oj === 'codeforces') {
    crawled = await engine.codeforces.crawlCodeforcesSingle(ref.url, { cookie });
  } else if (ref.oj === 'luogu') {
    crawled = await engine.luogu.crawlLuoguSingle(ref.pid, { cookie });
  } else {
    crawled = await engine.ojCrawlers.crawlUrl(ref.url, { cookie });
  }

  let localized = crawled;
  const translateOptions = await ctx.crawlTranslateOptions();
  if (translateOptions) {
    try {
      localized = await engine.translator.translateCrawledProblemToChinese(crawled, translateOptions);
      ctx.log(`题面自动翻译（${translateOptions.label}）完成：${localized.title}`);
    } catch (error) {
      ctx.log('题面自动翻译失败（保留原文）：' + error.message);
    }
  }

  // 网络请求期间其他窗口可能已改名、翻译、更新样例或移除题目。
  if (!active()) return false;
  const saved = ctx.store.transaction(() => {
    const latest = ctx.store.getProblem(problemId);
    if (!latest || latest.source_url !== url) return null;
    const patch = { tags: [...new Set([...statement.tagsOf(latest), ...statement.tagsOf(localized)])] };
    for (const key of ['title', 'difficulty', 'description', 'input_format', 'output_format', 'constraints']) {
      if (key === 'title' && latest.customTitle) continue;
      if (latest[key] === problem[key] && localized[key]) patch[key] = localized[key];
    }
    for (const key of ['time_limit', 'memory_limit']) {
      if (latest[key] === problem[key] && Number(localized[key]) > 0) patch[key] = localized[key];
    }
    if (Array.isArray(localized.tests) && localized.tests.length && JSON.stringify(latest.tests) === JSON.stringify(problem.tests)) {
      patch.tests = localized.tests;
    }
    return ctx.store.updateProblem(problemId, patch);
  });
  if (!saved) return false;
  const workDir = ctx.store.findWorkDir(saved.id) || ctx.store.workDirFor(saved);
  ctx.refreshWorkdirCaches(workDir, saved);

  // 当前正在编辑这道题：刷新面板
  if (ctx.currentTarget?.kind === 'work' && samePath(ctx.currentTarget.workDir, workDir)) ctx.refreshActiveFile();
  ctx.refreshTree();
  if (notify) vscode.window.showInformationMessage(`题面已更新：${saved.title}`);
  return true;
}

module.exports = {
  crawlInteractive,
  crawlTranslateOptions,
  crawl,
  normalizeCrawled,
  importProblems,
  refetchStatement,
  enrichProblem,
};
