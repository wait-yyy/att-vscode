'use strict';

const vscode = require('vscode');
const { MAX_RUNS } = require('../core/progress');

function item(row) {
  const ids = row.ids.map(id => '#' + id).join('、');
  return {
    label: row.period ? `${row.period}  首过 ${row.before} → ${row.after}` : '无法确定日期',
    description: row.period ? `${row.status} · 尝试 ${row.runs}` : '保留',
    detail: [ids, row.reason].filter(Boolean).join(' · '),
  };
}

async function review(plan, active) {
  const action = plan.name ? '恢复' : '校准';
  const { days, changeCount } = plan;
  const proceed = {
    label: changeCount ? `继续确认${action} · ${changeCount} 天有变化` : '没有可更改的日期 · 关闭',
    detail: plan.name ? '只恢复备份中的首过数，保留全部尝试。' :
      `只扣证实的重复。明细最多保留 ${MAX_RUNS} 条，缺少证据的汇总原样保留。`,
  };
  const rows = [
    proceed,
    ...days.filter(day => day.before !== day.after).map(item),
    ...plan.totals.map(item),
    ...plan.unresolved.map(item),
    ...days.filter(day => day.before === day.after).map(item),
  ];
  while (active()) {
    const pick = await vscode.window.showQuickPick(rows, {
      title: `ATT · ${action}预览（原值 → 建议值） · ${plan.root}`,
      placeHolder: '搜索日期、题号或「明细不足」 · 选择统计行查看依据 · Esc 取消',
      matchOnDescription: true, matchOnDetail: true,
    });
    if (!pick || !active()) return false;
    if (pick === proceed) break;
    await vscode.window.showInformationMessage(pick.label, {
      modal: true, detail: [pick.description, pick.detail].join('\n'),
    }, '返回预览');
  }
  if (!changeCount || !active()) return false;
  const confirm = {
    label: `确认${action} ${changeCount} 天的首过数`,
    description: '写入前将创建并校验备份',
    detail: plan.root,
  };
  const result = await vscode.window.showQuickPick([
    { label: '取消', detail: '保留当前统计，不写入题库' }, confirm,
  ], { title: 'ATT · ' + (plan.name ? '恢复 ' + plan.name : '校准训练统计'), placeHolder: '请选择是否写入当前题库' });
  return result === confirm;
}

async function work(title, active, operation, writing = false) {
  return vscode.window.withProgress({
    location: vscode.ProgressLocation.Notification, title, cancellable: true,
  }, async (_, token) => {
    const ready = () => active() && !token?.isCancellationRequested;
    // 让出事件循环处理切题或取消，进入同步写锁后不等待界面。
    await new Promise(resolve => setImmediate(resolve));
    if (!ready()) return;
    const result = operation(ready);
    if (writing) return result;
    await new Promise(resolve => setImmediate(resolve));
    if (ready()) return result;
  });
}

async function calibrateTraining(ctx) {
  const valid = ctx.tasks.capture();
  const live = ctx.tasks.capture(false);
  const active = () => valid() && ctx.currentLibrary();
  try {
    if (!active()) return;
    const action = await vscode.window.showQuickPick([
      { label: '预览校准建议', detail: '按日、月、年核对首过统计，确认前只读' },
      { label: '从备份恢复', restore: true, detail: '选择当前题库的备份，查看差异后确认' },
    ], { title: 'ATT · 校准训练统计' });
    if (!action || !active()) return;
    let name;
    if (action.restore) {
      const names = await work('ATT · 查找本库备份', active, () => ctx.listBackups());
      if (!names || !active()) return;
      if (!names.length) {
        vscode.window.showInformationMessage('当前题库还没有训练统计备份。');
        return;
      }
      const pick = await vscode.window.showQuickPick(names.map(file => ({
        label: new Date(Number(file.slice(0, 13))).toLocaleString(), detail: file,
      })), { title: 'ATT · 选择备份（最新在前）', matchOnDetail: true });
      if (!pick || !active()) return;
      name = pick.detail;
    }
    const plan = await work('ATT · 核对日汇总与首过明细', active, () => ctx.preview(name));
    if (!plan || !await review(plan, active) || !active()) return;
    const saved = await work('ATT · 校验版本、备份并写入进度', active, plan.apply, true);
    if (!saved || !active()) return;
    try {
      ctx.refreshTree();
      ctx.updateStatusBar();
      ctx.pushState();
    } catch {
      vscode.window.showWarningMessage('统计已写入，界面刷新失败。请重新打开训练中心核对。');
    }
    vscode.window.showInformationMessage(
      `已${name ? '恢复' : '校准'} ${plan.changeCount} 天。题库 ${plan.root}，备份 backups/calibration/${saved}。可在「ATT：校准训练统计 → 从备份恢复」撤销。`);
  } catch (error) {
    if (active()) vscode.window.showErrorMessage('ATT · ' + ctx.failure(error));
  } finally {
    if (live() && !active()) vscode.window.showWarningMessage('题目或题库已切换，请重新预览。更改数据目录后请先重载窗口。');
  }
}

module.exports = { calibrateTraining };
