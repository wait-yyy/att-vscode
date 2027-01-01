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

// 不能把资源目录里偶然出现的任意文件视为应交付文件。新增资源须同时核对打包清单。
function packageSources() {
  const names = new Set(['LICENSE', 'package.json', 'README.md', 'CHANGELOG.md',
    path.posix.normalize(manifest.main), manifest.icon, 'resources/kouhu/SKILL.md',
    'media/vendor/markdown-it/LICENSE', 'media/vendor/markdown-it/markdown-it.min.js',
    'media/vendor/katex/LICENSE', 'media/vendor/katex/katex.min.js', 'media/vendor/katex/katex.min.css']);
  const add = (dir, files) => files.forEach(file => names.add(dir + '/' + file));
  add('resources/snippets', ['catalog.json',
    'binary.cpp', 'prefix.cpp', 'diff.cpp', 'prefix2.cpp', 'compress.cpp', 'twoptr.cpp',
    'stack.cpp', 'deque.cpp', 'dsu.cpp', 'bit.cpp', 'seg.cpp', 'lazyseg.cpp',
    'st.cpp', 'trie.cpp', 'bfs.cpp', 'dfs.cpp', 'dijkstra.cpp', 'floyd.cpp', 'topo.cpp',
    'kruskal.cpp', 'tarjan.cpp', 'lca.cpp', 'knapsack.cpp', 'unbounded.cpp', 'lis.cpp',
    'kmp.cpp', 'zfunc.cpp', 'gcd.cpp', 'qpow.cpp', 'sieve.cpp', 'binary.py', 'prefix.py',
    'dsu.py', 'bfs.py', 'dfs.py', 'dijkstra.py', 'topo.py', 'lis.py', 'qpow.py',
    'sieve.py']);
  add('media', ['code-library.js', 'code-library.css', 'att-activity.svg', 'icon.svg', 'conversation.js', 'idea-coach.js', 'kouhu.css', 'kouhu.js',
    'output-diff.js', 'problem-filter.js', 'recommendations.js', 'rich-text.js', 'settings.css', 'settings.js',
    'shrink.js', 'stress-performance.js', 'stress.css', 'stress.js', 'tests-view.js', 'training.css',
    'training.js', 'webview.css', 'webview.js']);
  add('resources/icons/sites', ['atcoder.png', 'codeforces.png', 'hdu.png', 'luogu.png', 'nowcoder.png',
    'qoj.svg', 'vjudge.png']);
  add('docs', ['CODE-LIBRARY.md', 'ARCHITECTURE-AUDIT.md', 'ARCHITECTURE.md', 'CPH-PARITY.md', 'DATA-FLOW.md', 'DEVELOPMENT.md',
    'GLOBAL-LIBRARY.md', 'LICENSE-att-web.txt', 'MODULES.md', 'PAT生成与发布指南.md', 'PERFORMANCE.md',
    'REFACTORING-PLAN.md', 'REFACTORING-REPORT.md', 'TROUBLESHOOTING.md', 'VERIFICATION.md', 'VERSIONING.md']);
  const katex = 'media/vendor/katex';
  const css = fs.readFileSync(path.join(root, katex, 'katex.min.css'), 'utf8');
  for (const [, font] of css.matchAll(/url\(["']?(fonts\/KaTeX_[\w-]+\.woff2)["']?\)/g)) names.add(katex + '/' + font);
  return names;
}

function verifyPackageList(files) {
  const missing = packageSources();
  for (const file of files) {
    if (!missing.delete(file)) throw new Error('打包清单含未批准或重复的文件，请核对 .vscodeignore');
  }
  if (missing.size) throw new Error('打包清单缺少 ' + [...missing].join(', '));
}

function expectedFiles() {
  const names = new Set(generated);
  for (const file of packageSources()) {
    if (!['README.md', 'CHANGELOG.md'].includes(file)) names.add('extension/' + (file === 'LICENSE' ? 'LICENSE.txt' : file));
  }
  return names;
}

function verifyIdentity(xml) {
  const identities = xml.match(/<Identity\b[^>]*>/g) || [];
  if (identities.length !== 1 || !['Id', 'Publisher', 'Version'].every((key, index) =>
    identities[0].includes(' ' + key + '="' + [manifest.name, manifest.publisher, manifest.version][index] + '"'))) {
    throw new Error('VSIX 标识、发布者或版本与 package.json 不一致');
  }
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
      if (name === 'extension.vsixmanifest') verifyIdentity(data.toString('utf8'));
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

module.exports = { verifyVsix, defaultVsix, verifyPackageList, packageSources, verifyIdentity };
