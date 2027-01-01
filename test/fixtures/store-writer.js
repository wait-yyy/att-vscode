'use strict';

// 先让两个进程都持有同一份旧快照，父进程收到 ready 后才同时放行。
const { Store } = require('../../src/core/store');
const { resolveFile } = require('../../src/core/target');
const { saveTests } = require('../../src/application/test-cases');

const [root, file, name] = process.argv.slice(2);
const store = new Store({ root });
const target = resolveFile(file, root);
store.loadProgress();
process.once('message', () => {
  let saved = true;
  try {
    saveTests({ root, workdirOptions: () => ({ writeCphCache: false }) }, target, [{ input: name, output: '42' }]);
  } catch (error) {
    if (!error.message.includes('另一个窗口已修改测试')) throw error;
    saved = false;
  }
  for (let i = 0; i < 8; i++) {
    store.recordRun({ problemId: target.problem.id, language: name, verdict: i === 0 ? 'AC' : 'WA' });
  }
  process.send({ saved, name }, () => process.disconnect());
});
process.send('ready');
