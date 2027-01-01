'use strict';

const { chat } = require('../core/ai');
const {
  limits, clip, conversationKey, codeSnapshot, statementSnapshot, resultReferences, conversationMessages,
} = require('../core/ai-conversation');

const fields = new Map([
  ['send', ['question', 'refs']], ['regenerate', ['turnId']], ['select', ['threadId']],
  ['stop', []], ['new', []], ['clear', []],
]);

function validAction(payload, revision) {
  const required = fields.get(payload?.op);
  return required && payload.revision === revision && Object.keys(payload).length === required.length + 2 &&
    required.every(key => Object.hasOwn(payload, key));
}

function thread(id) {
  return { id, turns: [], next: 1 };
}

function references(turns, target, result) {
  const choices = new Map();
  for (const ref of resultReferences(target, result)) choices.set(ref.id, ref);
  for (const turn of [...turns].reverse()) {
    if (turn.code?.text) choices.set(turn.code.id, turn.code);
    for (const ref of turn.refs) if (!choices.has(ref.id)) choices.set(ref.id, ref);
  }
  return choices;
}

// 每个扩展窗口一份。revision 同时绑定本次选题、面板和对话状态，避免 A → B → A 接收旧操作。
class Conversations {
  constructor() {
    this.books = new Map();
    this.revision = 0;
    this.key = null;
  }

  attach(key) {
    this.invalidate();
    this.key = key;
    this.book = key && (this.books.get(key) || { threads: [thread(1)], next: 2 });
    if (this.books.has(key)) this.remember();
  }

  dispose() {
    this.attach(null);
    this.books.clear();
  }

  remember() {
    this.books.delete(this.key);
    this.books.set(this.key, this.book);
    if (this.books.size > limits.targets) this.books.delete(this.books.keys().next().value);
  }

  invalidate() {
    if (this.pending) this.finish(this.pending, 'stopped');
    this.scope = ++this.revision;
  }

  get current() { return this.book.threads[0]; }

  view(target, result) {
    if (!this.book || !target) return null;
    const { turns } = this.current;
    return {
      scope: this.scope, revision: this.revision, threadId: this.current.id, busy: !!this.pending,
      threads: this.book.threads.map(({ id, turns }) => ({ id, title: clip(turns[0]?.question || '新对话', 36) })),
      turns: turns.map(({ id, question, answer, code, refs, status, error }) => ({
        id, question, answer, status, error, code: code?.label, refs: refs.map(ref => ref.label),
      })),
      choices: [...references(turns, target, result).values()].map(({ id, label }) => ({ id, label })),
      limits,
    };
  }

  // 所有操作在首个 await 之前消费版本，重复点击和旧引用不能占用另一个请求的位置。
  change(payload, target, result) {
    if (!this.book || !validAction(payload, this.revision)) return;
    const { op, threadId, turnId, question, refs } = payload;
    const { threads } = this.book;
    const { turns } = this.current;
    if (op === 'clear') {
      this.invalidate();
      threads[0] = thread(this.book.next++);
    } else if (op === 'new') {
      if (!turns.length) return;
      this.invalidate();
      threads.unshift(thread(this.book.next++));
      if (threads.length > limits.threads) threads.pop();
    } else if (op === 'stop') {
      if (!this.pending) return;
      this.finish(this.pending, 'stopped');
    } else if (this.pending) {
      return;
    } else if (op === 'select') {
      const index = threads.findIndex(item => item.id === threadId);
      if (index <= 0) return;
      threads.unshift(...threads.splice(index, 1));
      this.revision++;
    } else {
      let turn;
      if (op === 'regenerate') {
        turn = turns.find(item => item.id === turnId);
        if (!turn) return;
      } else {
        if (typeof question !== 'string' || question.length > limits.question || !question.trim() ||
            !Array.isArray(refs) || refs.length > limits.references || new Set(refs).size !== refs.length) return;
        const choices = references(turns, target, result);
        if (refs.some(id => !choices.has(id))) return;
        const selected = refs.map(id => {
          const ref = choices.get(id);
          return { id, label: ref.label, text: clip(ref.read ? ref.read() : ref.text, limits.excerpt) };
        });
        turn = { id: this.current.next++, question: question.trim(), statement: statementSnapshot(target), refs: selected };
        turns.push(turn);
        if (turns.length > limits.turns) turns.shift();
        this.remember();
      }
      turn.status = 'start';
      turn.error = '';
      this.pending = { turn, turns };
      this.revision++;
    }
    return true;
  }

  finish(job, status, error = '', answer) {
    if (this.pending !== job) return;
    if (answer) job.turn.answer = clip(answer, limits.answer);
    Object.assign(job.turn, { status, error });
    this.pending = null;
    this.revision++;
  }
}

async function generateAnswer(ctx, target, job) {
  const book = ctx.conversations;
  const live = ctx.tasks.capture();
  const active = () => live() && book.pending === job && ctx.currentTarget?.key === target.key &&
    book.key === conversationKey(ctx.storageRoot, ctx.currentTarget);
  try {
    const cfg = await ctx.getLLMConfig();
    if (!active()) return;
    if (!cfg?.apiKey && cfg?.provider !== 'custom') {
      return book.finish(job, 'error', '尚未配置 AI，请在设置中配置服务后重试。');
    }
    const { turn, turns } = job;
    if (!turn.code) {
      const source = await ctx.readSource(target.filePath);
      if (!active()) return;
      turn.code = codeSnapshot(target.filePath, source, turn.id);
    }
    const text = await chat(ctx.llm, cfg, conversationMessages(turns, turn), 4096);
    if (!active()) return;
    if (!text || (cfg.apiKey && text.includes(cfg.apiKey))) {
      return book.finish(job, 'error', 'AI 没有返回可展示的正文，请重试。');
    }
    book.finish(job, 'done', '', text);
  } catch (error) {
    if (!active()) return;
    const status = /^HTTP ([45]\d{2})\b/.exec(error?.message)?.[1];
    book.finish(job, 'error', error?.code === 'ETIMEDOUT' ? 'AI 请求超时，请重试。' :
      (status ? 'HTTP ' + status + ' · ' : '') + '请求失败，请检查源码、网络或 AI 配置后重试。');
  }
}

function publishConversation(ctx) {
  const target = ctx.currentTarget;
  if (target) ctx.panel.post({ type: 'chat', key: target.key, chat: ctx.conversations.view(target, ctx.lastResult) });
}

module.exports = { Conversations, generateAnswer, publishConversation };
