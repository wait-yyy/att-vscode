'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildThemeCss, isColor, DEFAULT_UI } = require('../src/ui-theme');

test('isColor 只接受合法颜色值', () => {
  assert.equal(isColor('#fff'), true);
  assert.equal(isColor('#1a2b3c'), true);
  assert.equal(isColor('#1a2b3c80'), true);
  assert.equal(isColor('rgb(10, 20, 30)'), true);
  assert.equal(isColor('rgba(10,20,30,0.5)'), true);
  assert.equal(isColor('hsl(200, 50%, 40%)'), true);
  assert.equal(isColor('red; background:url(x)'), false);
  assert.equal(isColor('javascript:alert(1)'), false);
  assert.equal(isColor(''), false);
});

test('buildThemeCss 输出字号 / 行高 / 宽度变量并夹紧越界值', () => {
  const css = buildThemeCss({ fontSize: 16, codeFontSize: 14, lineHeight: 1.8, contentMaxWidth: 1200 });
  assert.match(css, /--att-font-size:16px/);
  assert.match(css, /--att-md-size:17px/);
  assert.match(css, /--att-code-size:14px/);
  assert.match(css, /--att-line-height:1\.8/);
  assert.match(css, /--att-content-max:1200px/);

  const clamped = buildThemeCss({ fontSize: 999, codeFontSize: 1, lineHeight: 9, contentMaxWidth: 10 });
  assert.match(clamped, /--att-font-size:20px/);
  assert.match(clamped, /--att-code-size:10px/);
  assert.match(clamped, /--att-line-height:2\.2/);
  assert.match(clamped, /--att-content-max:640px/);
});

test('buildThemeCss 文字风格预设与自定义颜色', () => {
  assert.match(buildThemeCss({ textStyle: 'high-contrast' }), /--att-text:var\(--att-fg\)/);
  assert.match(buildThemeCss({ textStyle: 'soft' }), /--att-text:color-mix/);
  const custom = buildThemeCss({ textStyle: 'custom', textColor: '#f5f5f5', mutedColor: '#b0b0b0', accentColor: '#ff8800' });
  assert.match(custom, /--att-text:#f5f5f5/);
  assert.match(custom, /--att-muted:#b0b0b0/);
  assert.match(custom, /--att-accent:#ff8800/);
});

test('自定义颜色拒绝非法注入内容', () => {
  const css = buildThemeCss({ textStyle: 'custom', textColor: 'red}</style><script>', mutedColor: '#abc', accentColor: 'url(x)' });
  assert.equal(css.includes('<script>'), false);
  assert.equal(css.includes('red}'), false);
  assert.match(css, /--att-muted:#abc/);
  assert.equal(css.includes('--att-accent:url'), false);
});

test('空参数回退到默认值', () => {
  const css = buildThemeCss();
  assert.match(css, new RegExp(`--att-font-size:${DEFAULT_UI.fontSize}px`));
  assert.match(css, new RegExp(`--att-content-max:${DEFAULT_UI.contentMaxWidth}px`));
});
