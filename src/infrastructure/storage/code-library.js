'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { JsonRepository } = require('./json-repository');
const { revision, checkedLibraryPath, replaceFile } = require('./files');

function readUtf8(file, limit = 32 * 1024 * 1024) {
  const info = fs.statSync(file);
  if (!info.isFile() || info.size > limit) throw new Error('文件类型或大小不符合限制');
  return new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
}

class CodeStorage {
  constructor(root, resources) {
    this.root = root;
    this.resources = path.join(resources, 'snippets');
    this.file = path.join(root, 'code-library', 'index.json');
    this.repo = new JsonRepository(root);
  }

  isIndex(file) { return path.relative(this.file, file) === ''; }

  version() { return revision(checkedLibraryPath(this.root, this.file)); }

  read(fallback) {
    try {
      const { version, text } = this.repo.snapshot(this.file);
      const data = version ? JSON.parse(text.replace(/^\uFEFF/, '')) : fallback;
      this.repo.versions.set(this.file, version);
      return { version, data };
    } catch {
      throw new Error('无法读取 code-library/index.json，已保留原件。请检查 UTF-8、JSON 格式及访问权限。');
    }
  }

  write(data) {
    this.repo.write(this.file, data);
    return this.repo.versions.get(this.file);
  }

  catalog() { return JSON.parse(readUtf8(path.join(this.resources, 'catalog.json'))); }

  code(item) {
    const ext = item.language === 'cpp' ? 'cpp' : 'py';
    return readUtf8(path.join(this.resources, item.prefix + '.' + ext));
  }
}

module.exports = { CodeStorage, readUtf8, replaceFile };
