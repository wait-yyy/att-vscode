'use strict';

const oj = require('../../core/oj');
const { getHiddenInputs, parseSelects, parseFormAround, buildMultipart, normalizeVerdict } = require('../../platforms/submit-common');

const { adapters, getPlatform } = require('../../platforms');
const { setTimeout: delay } = require('node:timers/promises');
const { taskSignal } = require('../../infrastructure/operation');

function supportsOj(ojName) {
  return !!getPlatform(ojName)?.submission;
}

async function submitToOj(params) {
  const id = params?.ref?.oj;
  if (!id) throw new Error('缺少题目信息（无法识别 OJ 链接）');
  const service = getPlatform(id)?.submission;
  if (!service) throw new Error(oj.ojLabel(id) + ' 暂不支持 Cookie 自动提交，请使用「浏览器提交」');
  return service.submit(params);
}

async function pollOj(params) {
  const id = params?.ref?.oj;
  if (!id) throw new Error('缺少题目信息');
  const service = getPlatform(id)?.submission;
  if (!service) throw new Error(oj.ojLabel(id) + ' 暂不支持评测结果查询');
  return service.poll(params);
}

async function submitAndPoll(params, { send = submitToOj, poll = pollOj } = {}) {
  const signal = params.signal || taskSignal();
  signal?.throwIfAborted();
  const submit = await send(params);
  if (params.onUpdate) params.onUpdate({ phase: 'submitted', id: submit.id, url: submit.url });
  const started = Date.now();
  const timeoutMs = Number(params.pollTimeoutMs) > 0 ? Number(params.pollTimeoutMs) : 120000;
  const intervalMs = Number(params.pollIntervalMs) > 0 ? Number(params.pollIntervalMs) : 3000;
  const wait = typeof params.sleepFn === 'function' ? params.sleepFn : ms => delay(ms, undefined, { signal });
  let last = null;
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    const remaining = timeoutMs - (Date.now() - started);
    try {
      await wait(Math.min(intervalMs, remaining));
      signal?.throwIfAborted();
    } catch (error) {
      if (!signal?.aborted) throw error;
      return { ...submit, done: false, verdict: 'PENDING', timeout: true, verdictText: '已停止查询，请在原站查看这次提交' };
    }
    if (Date.now() - started >= timeoutMs) break;
    try {
      last = await poll({ ...params, id: submit.id, extra: submit.info });
      lastError = '';
      if (params.onUpdate) params.onUpdate({ phase: 'polling', status: last });
      if (last && last.done) return { ...submit, ...last };
    } catch (error) {
      // 已收到提交编号后，轮询失败不能再自动触发一次交题。
      if (error && error.auth) return { ...submit, done: false, verdict: 'PENDING', timeout: true, verdictText: '判题查询需要重新登录，请在原站查看这次提交' };
      lastError = error && error.message ? error.message : String(error);
      if (params.onUpdate) params.onUpdate({ phase: 'polling', error: lastError });
    }
  }
  return {
    ...submit,
    done: false,
    verdict: 'PENDING',
    verdictText: last && last.verdictText ? last.verdictText : lastError || '仍在评测中',
    timeout: true,
  };
}

// 保留原有解析函数，平台内部的发送入口只通过 submitToOj / pollOj 分派。
const parsers = {};
for (const { submission } of adapters) {
  if (!submission) continue;
  for (const [key, fn] of Object.entries(submission)) {
    if (key !== 'submit' && key !== 'poll') parsers[key] = fn;
  }
}
module.exports = {
  submitToOj, pollOj, submitAndPoll, supportsOj,
  normalizeVerdict, getHiddenInputs, parseSelects, parseFormAround, buildMultipart,
  ...parsers,
};
