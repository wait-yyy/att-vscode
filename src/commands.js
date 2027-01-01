'use strict';

// 命令注册。所有命令统一在 package.json 的 contributes.commands 中声明。

const vscode = require('vscode');
const ports = require('./controller-ports');
const { calibrateTraining } = require('./controllers/calibration');
const { registerCodeLibrary } = require('./controllers/codeLibrary');
const { registerStress } = require('./controllers/stress');

function registerCommands(window) {
  const ctx = ports.commands(window);
  const reg = (id, handler) => {
    ctx.subscribe(vscode.commands.registerCommand(id, handler));
  };
  const targetUri = (arg) => (arg && arg.fsPath ? arg : null);
  window.codeUI = registerCodeLibrary(reg, ports.codeLibrary(window));
  window.runCandidateStress = registerStress(reg, ports.stress(window));

  reg('att.openPanel', async (arg) => {
    if (targetUri(arg)) {
      if (!ctx.ensureTargetFor(arg)) return;
    } else if (vscode.window.activeTextEditor) ctx.syncActive();
    ctx.panel.ensure(false);
    ctx.pushState();
  });

  reg('att.tests.open', (arg) => {
    if (targetUri(arg) && !ctx.ensureTargetFor(arg)) return;
    ctx.refreshActiveFile();
    return ctx.openTestsView();
  });

  reg('att.kouhu.open', async () => {
    ctx.kouhuPanel.ensure(false);
  });

  reg('att.settings.open', () => ctx.openSettingsPanel());
  reg('att.training', () => ctx.training.ensure('stats'));
  reg('att.calibrateTraining', () => ctx.tasks.run('calibration', () => calibrateTraining(ports.calibration(window))));
  reg('att.contest', () => ctx.training.ensure('contest'));
  reg('att.welcome', () => ctx.training.ensure('guide'));
  reg('att.diagnose', () => ctx.training.ensure('guide', true));
  reg('att.getActivityHeatmap', year => ctx.heatmap(year));
  reg('att.importCph', () => ctx.importCph());

  reg('att.openProblem', arg => ctx.openProblemQuickPick(arg?.query));

  reg('att.problems.filter', () => ctx.training.ensure('filter'));
  reg('att.problems.view', () => ctx.problemViewOptions());

  reg('att.setProblemCategory', (arg) => ctx.setProblemCategory(arg));

  reg('att.saveProblemToList', (arg) => ctx.saveProblemToList(arg));

  reg('att.openListFolder', (arg) => ctx.openListFolder(arg));

  // 标题栏「新建文件夹」按钮固定在最外层新建；来源下 / 子文件夹 / 顶层另有右键菜单入口
  reg('att.newFolder', () => ctx.createFolderInteractive('', { topLevel: true }));

  // 右键菜单：在任意节点上都能新建顶层文件夹；在网站来源节点（如「牛客」）上新建该来源下的文件夹
  reg('att.newRootFolder', () => ctx.createFolderInteractive('', { topLevel: true }));

  reg('att.newSiteFolder', (arg) => ctx.createFolderInteractive(arg));

  reg('att.newSubfolder', (arg) => ctx.createFolderInteractive(arg));

  reg('att.renameFolder', (arg) => ctx.renameFolder(arg));

  reg('att.deleteFolder', (arg) => ctx.deleteFolder(arg));

  reg('att.openFolderDisk', (arg) => ctx.openFolderDisk(arg));

  reg('att.moveProblemToFolder', (arg) => ctx.moveProblemToFolderInteractive(arg));

  reg('att.renameProblem', (arg) => ctx.renameProblem(arg));

  reg('att.renameList', (arg) => ctx.renameList(arg));

  reg('att.panel.cycleLayout', () => ctx.cyclePanelLayout());

  reg('att.template.manage', () => ctx.manageTemplates());

  reg('att.template.reset', () => ctx.resetTemplates());

  reg('att.openProblemById', (arg) => {
    const id = typeof arg === 'number' ? arg : arg && arg.problem ? arg.problem.id : arg && arg.problemId;
    return ctx.openProblem(id);
  });

  reg('att.randomProblem', arg => ctx.randomProblem(arg?.query));

  reg('att.deleteProblem', (arg) => ctx.deleteProblem(arg));

  reg('att.runSamples', async (arg) => {
    if (targetUri(arg) && !ctx.ensureTargetFor(arg)) return;
    await ctx.runTests({});
  });

  reg('att.compile', async (arg) => {
    if (targetUri(arg) && !ctx.ensureTargetFor(arg)) return;
    await ctx.compileCheck();
  });

  reg('att.crawl', () => ctx.crawlInteractive());

  reg('att.refetchStatement', () => ctx.refetchStatement());

  reg('att.importProblems', () => ctx.importProblems());

  reg('att.companion', () => ctx.showCompanionStatus());

  reg('att.toggleCompanion', () => ctx.toggleCompanion());

  reg('att.cphSubmit', (arg) => {
    if (targetUri(arg) && !ctx.ensureTargetFor(arg)) return;
    return ctx.cphSubmit();
  });

  reg('att.submit', (arg) => {
    if (targetUri(arg) && !ctx.ensureTargetFor(arg)) return;
    return ctx.submitAuto();
  });

  reg('att.submitBrowser', (arg) => {
    if (targetUri(arg) && !ctx.ensureTargetFor(arg)) return;
    return ctx.submitBrowser();
  });

  reg('att.setCookies', (arg) => ctx.setCookiesInteractive(typeof arg === 'string' ? arg : ''));

  reg('att.accounts', () => ctx.accountsInteractive());

  reg('att.account.login', (arg) => ctx.loginInteractive(typeof arg === 'string' ? arg : ''));

  reg('att.login.browser', (arg) => ctx.browserLoginCommand(typeof arg === 'string' ? arg : ''));

  // 主动打开牛客登录页：登录后 Cookie 持久保存，提交时自动复用，不必每次提交重新登录
  reg('att.login.nowcoder', () => ctx.browserLoginCommand('nowcoder'));

  reg('att.ai.hint', async (arg) => {
    if (targetUri(arg) && !ctx.ensureTargetFor(arg)) return;
    if (!ctx.currentTarget) {
      vscode.window.showWarningMessage('请先把光标放在一道题的源文件里（.cpp / .c / .py / .java）。');
      return;
    }
    const active = ctx.tasks.capture();
    const pick = await vscode.window.showQuickPick(
      [
        { label: '$(lightbulb) 方向', description: '关键观察 / 用哪类算法 / 目标复杂度', level: 1 },
        { label: '$(list-ordered) 步骤', description: '状态定义、转移或贪心策略，不给完整代码', level: 2 },
        { label: '$(code) 伪代码', description: '结构清晰的伪代码，仍不给可直接提交的代码', level: 3 },
      ],
      { title: 'AI 提示 · 选择级别（教练模式）', placeHolder: '逐级给提示，不直接剧透完整代码' },
    );
    if (pick && active()) await ctx.runAi('hint', { level: pick.level });
  });

  reg('att.ai.debug', async () => {
    if (!ctx.currentTarget) return void vscode.window.showWarningMessage('请先把光标放在一道题的源文件里。');
    const active = ctx.tasks.capture();
    const symptom = await vscode.window.showInputBox({
      title: 'AI 找错',
      prompt: '错误症状（可留空）：WA / TLE / RE / 样例不过，或某个具体反例',
      placeHolder: '例：第 2 个样例输出比期望大 1；或：n 很大时 TLE',
      ignoreFocusOut: true,
    });
    if (symptom === undefined || !active()) return;
    await ctx.runAi('debug', { symptom });
  });

  reg('att.ai.complexity', () => ctx.runAi('complexity'));
  reg('att.ai.review', () => ctx.runAi('review'));

  reg('att.ai.ask', async () => {
    if (!ctx.currentTarget) return void vscode.window.showWarningMessage('请先把光标放在一道题的源文件里。');
    const active = ctx.tasks.capture();
    const revision = ctx.conversations.revision;
    const question = await vscode.window.showInputBox({
      title: '问 AI',
      prompt: '结合当前题面与代码提问',
      placeHolder: '例：我的贪心为什么不对？/ 这个转移方程对吗？',
      ignoreFocusOut: true,
    });
    if (!question || !active()) return;
    await ctx.runAi('ask', { op: 'send', revision, question, refs: [] });
  });

  reg('att.ai.editorial', async () => {
    if (!ctx.currentTarget) return void vscode.window.showWarningMessage('请先把光标放在一道题的源文件里。');
    await ctx.runAi('editorial', {});
  });

  reg('att.ai.translate', async () => {
    if (!ctx.currentTarget) return void vscode.window.showWarningMessage('请先把光标放在一道题的源文件里。');
    await ctx.runAi('translate', {});
  });

  reg('att.ai.generateTests', async () => {
    if (!ctx.currentTarget) return void vscode.window.showWarningMessage('请先把光标放在一道题的源文件里。');
    await ctx.runAi('generateTests', {});
  });

  reg('att.ai.kouhu', async () => {
    if (!ctx.currentTarget) return void vscode.window.showWarningMessage('请先把光标放在一道题的源文件里。');
    await ctx.openKouhuInteractive();
  });

  reg('att.ai.setApiKey', async () => {
    const active = ctx.tasks.capture(false);
    const cfg = await ctx.getLLMConfig();
    if (!active()) return;
    const value = await vscode.window.showInputBox({
      title: '设置 AI API Key',
      prompt: `当前：${cfg.provider} · ${cfg.baseUrl} · ${cfg.model}。Key 保存在 VS Code 安全存储中；留空并回车可清除。`,
      placeHolder: cfg.apiKey ? '已配置（输入新值可替换）' : 'sk-…',
      password: true,
      ignoreFocusOut: true,
    });
    if (value === undefined || !active()) return;
    const key = value.trim();
    await ctx.setApiKey(key);
    if (!active()) return;
    await ctx.refreshAiStatus();
    vscode.window.showInformationMessage(key ? 'AI API Key 已保存到安全存储。可以运行「ATT: 测试 AI 连接」验证。' : '已清除 AI API Key。');
  });

  reg('att.ai.test', () => ctx.tasks.run('testAI', async () => {
    const active = ctx.tasks.capture(false);
    const cfg = await ctx.getLLMConfig();
    if (!active()) return;
    if (!cfg.apiKey && cfg.provider !== 'custom') {
      const pick = await vscode.window.showWarningMessage('尚未配置 AI API Key。', '设置 API Key');
      if (pick && active()) await vscode.commands.executeCommand('att.ai.setApiKey');
      return;
    }
    try {
      const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `正在测试 AI 连接（${cfg.model}）…` }, () => ctx.testConnection(cfg));
      if (!active()) return;
      vscode.window.showInformationMessage(`AI 连接成功：${cfg.provider} · ${cfg.model} · ${result.latency} ms · 回复「${String(result.text || '').trim().slice(0, 24)}」`);
    } catch (error) {
      if (active()) vscode.window.showErrorMessage('AI 连接失败：' + (error.message || error));
    }
  }));

  reg('att.ai.settings', () => vscode.commands.executeCommand('workbench.action.openSettings', 'att.ai'));

  reg('att.refresh', () => {
    ctx.store.invalidate();
    if (vscode.window.activeTextEditor) ctx.syncActive();
    else ctx.refreshActiveFile();
    ctx.lensesChanged.fire();
    ctx.refreshTree();
    ctx.pushState();
    vscode.window.setStatusBarMessage('$(check) ATT：已重新读取题库与做题记录', 2500);
  });

  reg('att.migrateLibrary', () => ctx.library.choose());

  reg('att.openWorkDir', async () => {
    ctx.store.ensureRoot();
    await vscode.env.openExternal(vscode.Uri.file(ctx.storageRoot));
  });
}

module.exports = { registerCommands };
