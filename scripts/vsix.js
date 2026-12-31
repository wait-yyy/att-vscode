'use strict';

// 对本地构建的 VSIX 做内容核对，宿主联测也使用核对过的同一份文件。
const fs = require('node:fs');
const path = require('node:path');
const { buffer } = require('node:stream/consumers');
const yauzl = require('yauzl');
const manifest = require('../package.json');

const root = path.resolve(__dirname, '..');
const defaultVsix = path.join(root, `${manifest.name}-${manifest.version}.vsix`);
// vsce 会生成元数据、改写 Markdown 中的相对链接，并对许可证重命名。
const generated = new Set(['extension.vsixmanifest', '[Content_Types].xml', 'extension/readme.md', 'extension/changelog.md']);

function expectedFiles() {
  const names = new Set([...generated, 'extension/LICENSE.txt', 'extension/package.json',
    'extension/' + path.posix.normalize(manifest.main), 'extension/' + manifest.icon,
    'extension/media/tests-view.js', 'extension/resources/kouhu/SKILL.md',
    'extension/docs/CPH-PARITY.md', 'extension/docs/GLOBAL-LIBRARY.md',
    'extension/docs/TROUBLESHOOTING.md', 'extension/docs/VERIFICATION.md']);
  for (const dir of ['media', 'resources', 'docs']) {
    for (const file of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      if (file.split(path.sep).some((part) => part.startsWith('.'))) continue;
      if (fs.lstatSync(path.join(root, dir, file)).isFile()) {
        names.add(path.posix.join('extension', dir, ...file.split(path.sep)));
      }
    }
  }
  return names;
}

async function verifyVsix(file = defaultVsix, destination) {
  const missing = expectedFiles();
  const files = new Map();
  const zip = await yauzl.openPromise(file, { strictFileNames: true });
  try {
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      if (name.endsWith('/')) continue;
      if (!missing.delete(name)) throw new Error('VSIX 出现未预期或重复的文件 ' + name);
      if (!entry.uncompressedSize) throw new Error('VSIX 文件为空 ' + name);
      const data = await buffer(await zip.openReadStreamPromise(entry));
      if (!generated.has(name)) {
        const source = name === 'extension/LICENSE.txt' ? 'LICENSE' : name.slice('extension/'.length);
        if (!data.equals(fs.readFileSync(path.join(root, source)))) {
          throw new Error(`VSIX 中的 ${source} 与本地构建不一致，请重新运行 npm run package`);
        }
      }
      files.set(name, data);
    }
  } finally {
    zip.close();
  }
  if (missing.size) throw new Error('VSIX 缺少文件 ' + [...missing].join(', '));
  if (destination) {
    fs.mkdirSync(destination);
    for (const [name, data] of files) {
      const output = path.join(destination, name);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, data, { flag: 'wx' });
    }
  }
  console.log(`[vsix] ${path.basename(file)} · 已核对 ${files.size} 个文件`);
}

module.exports = { verifyVsix, defaultVsix };
