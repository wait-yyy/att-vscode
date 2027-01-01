'use strict';

const fs = require('node:fs');

function watchLibrary(root, refresh, onError) {
  let timer;
  let closed = false;
  const watcher = fs.watch(root, { persistent: false }, (_, file) => {
    if (closed || (file && !/^(problems|progress|folders|lists)\.json$/i.test(file))) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!closed) refresh(); }, 150);
  });
  watcher.on('error', error => { if (!closed) onError(error); });
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      watcher.close();
    },
  };
}

module.exports = { watchLibrary };
