'use strict';

// 纯函数：把界面设置（字号、行高、文字颜色等）转换为 CSS 变量，供面板 / 侧边栏 / 设置页注入。
// 不依赖 vscode，可直接单测。

const DEFAULT_UI = {
  fontSize: 13,
  codeFontSize: 12.5,
  lineHeight: 1.6,
  contentMaxWidth: 940,
  textStyle: 'auto',
  textColor: '',
  mutedColor: '',
  accentColor: '',
};

const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|(?:rgb|hsl)a?\(\s*[\d.]+%?\s*[, ]\s*[\d.]+%?\s*[, ]\s*[\d.]+%?(?:\s*[,/]\s*[\d.]+%?)?\s*\))$/;

function isColor(value) {
  return COLOR_RE.test(String(value || '').trim());
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * 生成 CSS 变量声明文本（不含 :root 包裹）。可直接作为内联 <style> 内容或写进样式表。
 * @param {object} [ui] config.uiSettings() 的结果
 * @returns {string}
 */
function buildThemeCss(ui) {
  const s = { ...DEFAULT_UI, ...(ui && typeof ui === 'object' ? ui : {}) };
  const fontSize = clampNumber(s.fontSize, 11, 20, DEFAULT_UI.fontSize);
  const codeFontSize = clampNumber(s.codeFontSize, 10, 20, DEFAULT_UI.codeFontSize);
  const lineHeight = clampNumber(s.lineHeight, 1.3, 2.2, DEFAULT_UI.lineHeight);
  const maxWidth = clampNumber(s.contentMaxWidth, 640, 1600, DEFAULT_UI.contentMaxWidth);
  const lines = [
    `--att-font-size:${fontSize}px`,
    `--att-md-size:${Math.round((fontSize + 1) * 100) / 100}px`,
    `--att-code-size:${codeFontSize}px`,
    `--att-line-height:${lineHeight}`,
    `--att-content-max:${maxWidth}px`,
  ];

  const style = String(s.textStyle || 'auto');
  if (style === 'high-contrast') {
    lines.push('--att-text:var(--att-fg)', '--att-muted:color-mix(in srgb, var(--att-fg) 84%, var(--att-bg))');
  } else if (style === 'soft') {
    lines.push('--att-text:color-mix(in srgb, var(--att-fg) 86%, #e8d8b8 14%)', '--att-muted:color-mix(in srgb, var(--att-fg) 62%, var(--att-bg))');
  } else if (style === 'custom') {
    lines.push('--att-text:var(--att-fg)');
  }

  if (isColor(s.textColor)) lines.push(`--att-text:${String(s.textColor).trim()}`);
  if (isColor(s.mutedColor)) lines.push(`--att-muted:${String(s.mutedColor).trim()}`);
  if (isColor(s.accentColor)) lines.push(`--att-accent:${String(s.accentColor).trim()}`);

  return lines.join(';');
}

/** 生成可直接插入 HTML 的 <style> 标签内容。 */
function buildThemeStyleTag(ui) {
  return `<style>:root{${buildThemeCss(ui)}}</style>`;
}

module.exports = { DEFAULT_UI, COLOR_RE, isColor, buildThemeCss, buildThemeStyleTag };
