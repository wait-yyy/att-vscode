'use strict';

// 只回填自请求开始以来未被其他窗口编辑的字段。独立文件不持久化翻译。
function mergeTranslation(store, original, translation) {
  const translatedFields = (current) => {
    const patch = {};
    for (const key of ['title', 'description', 'input_format', 'output_format', 'constraints']) {
      if (key === 'title' && current.customTitle) continue;
      if (current[key] === original[key] && typeof translation[key] === 'string' && translation[key].trim()) patch[key] = translation[key];
    }
    return patch;
  };
  if (!store) return { ...original, ...translatedFields(original) };
  return store.transaction(() => {
    const latest = store.getProblem(original.id);
    if (!latest || latest.source_url !== original.source_url) return null;
    const patch = translatedFields(latest);
    return Object.keys(patch).length ? store.updateProblem(original.id, patch) : latest;
  });
}

module.exports = { mergeTranslation };
