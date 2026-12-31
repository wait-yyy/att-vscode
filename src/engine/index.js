'use strict';

/*
 * att-vscode engine 入口
 * 以下模块迁自 Algorithm Training Tool (att-web, MIT)：
 *   services/evaluator, codeforces, luogu, translator, llm, kouhu, test-cases
 *   utils/http-client, codeforces-html, rich-text-source, balanced-json, escape-html
 * 平台协议已按站点迁入 src/platforms，保留 MIT 许可，见 docs/LICENSE-att-web.txt。
 */

const evaluator = require('./services/evaluator');
const llm = require('./services/llm');
const codeforces = require('./services/codeforces');
const luogu = require('./services/luogu');
const kouhu = require('./services/kouhu');
const testCases = require('./services/test-cases');
const ojCrawlers = require('./services/oj-crawlers');
const ojSubmit = require('./services/oj-submit');
const ojLogin = require('./services/oj-login');
const browserLogin = require('./services/browser-login');
const { createTranslator } = require('./services/translator');

const translator = createTranslator();

module.exports = {
  evaluator,
  llm,
  codeforces,
  luogu,
  kouhu,
  testCases,
  ojCrawlers,
  ojSubmit,
  ojLogin,
  browserLogin,
  translator,
  createTranslator,
};
