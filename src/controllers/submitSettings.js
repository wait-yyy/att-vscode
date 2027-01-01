'use strict';

const vscode = require('vscode');
const config = require('../config');
const { byId } = require('../platforms/catalog');

async function rememberSubmitUsername(oj, username, log) {
  const key = byId(oj)?.submitUsernameSetting;
  if (!key || !username || config.submitSettings()[key]) return;
  try {
    await config.cfg().update('submit.' + key, username, vscode.ConfigurationTarget.Global);
  } catch (error) {
    log('保存提交用户名设置失败：' + error.name);
  }
}

module.exports = { rememberSubmitUsername };
