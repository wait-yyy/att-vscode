'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { SETTINGS_SCHEMA, FIELDS_BY_KEY, SETTING_DEFAULTS, coerceSettingValue, validateSettingsPayload } = require('../src/settings-schema');

test('设置项 schema：key 唯一、默认值齐全、动作项不进入 FIELDS_BY_KEY', () => {
  const seen = new Set();
  for (const section of SETTINGS_SCHEMA) {
    assert.ok(section.id && section.title, '每个分区都需要 id 与 title');
    for (const field of section.fields) {
      assert.ok(field.key, '字段缺少 key');
      assert.ok(!seen.has(field.key), `重复的 key: ${field.key}`);
      seen.add(field.key);
      if (field.key.startsWith('__action:')) {
        assert.equal(FIELDS_BY_KEY.has(field.key), false);
      } else {
        assert.equal(FIELDS_BY_KEY.get(field.key), field);
        assert.notEqual(SETTING_DEFAULTS[field.key], undefined, `缺少默认值: ${field.key}`);
      }
    }
  }
  for (const key of FIELDS_BY_KEY.keys()) {
    assert.notEqual(SETTING_DEFAULTS[key], undefined, `默认值表缺少: ${key}`);
  }
});

test('coerceSettingValue：数字夹紧、布尔转换、列表拆分', () => {
  const font = FIELDS_BY_KEY.get('ui.fontSize');
  assert.deepEqual(coerceSettingValue(font, '16'), { ok: true, value: 16 });
  assert.deepEqual(coerceSettingValue(font, 99), { ok: true, value: 20 });
  assert.deepEqual(coerceSettingValue(font, 'abc'), { ok: false, error: '界面字号 (px) 需要是数字' });

  const toggle = FIELDS_BY_KEY.get('crawl.openAfterCrawl');
  assert.deepEqual(coerceSettingValue(toggle, 'false'), { ok: true, value: false });
  assert.deepEqual(coerceSettingValue(toggle, true), { ok: true, value: true });
  assert.deepEqual(coerceSettingValue(toggle, '0'), { ok: true, value: false });

  const args = FIELDS_BY_KEY.get('compiler.extraArgs');
  assert.deepEqual(coerceSettingValue(args, '-DDEBUG  -O3 '), { ok: true, value: ['-DDEBUG', '-O3'] });
  assert.deepEqual(coerceSettingValue(args, ['-DDEBUG', ' -O3 ']), { ok: true, value: ['-DDEBUG', '-O3'] });
  assert.deepEqual(coerceSettingValue(args, ''), { ok: true, value: [] });
});

test('coerceSettingValue：颜色与枚举校验', () => {
  const color = FIELDS_BY_KEY.get('ui.textColor');
  assert.deepEqual(coerceSettingValue(color, '#e6e6e6'), { ok: true, value: '#e6e6e6' });
  assert.deepEqual(coerceSettingValue(color, '  '), { ok: true, value: '' });
  assert.equal(coerceSettingValue(color, 'red;}</style>').ok, false);

  const style = FIELDS_BY_KEY.get('ui.textStyle');
  assert.deepEqual(coerceSettingValue(style, 'high-contrast'), { ok: true, value: 'high-contrast' });
  assert.equal(coerceSettingValue(style, 'neon').ok, false);
});

test('validateSettingsPayload 过滤未知键并收集错误', () => {
  const { updates, errors } = validateSettingsPayload({
    'ui.fontSize': '15',
    'ui.textStyle': 'soft',
    'ui.textColor': '#ffffff',
    'crawl.translate': 'false',
    'compiler.extraArgs': '-DDEBUG -O2',
    'submit.hduUsername': '  student1  ',
    'unknown.key': 'x',
    'ui.mutedColor': 'not-a-color',
  });
  assert.deepEqual(errors, ['次要文字颜色 不是合法颜色（示例 #e6e6e6、rgb(230,230,230)）']);
  assert.equal(updates['ui.fontSize'], 15);
  assert.equal(updates['ui.textStyle'], 'soft');
  assert.equal(updates['ui.textColor'], '#ffffff');
  assert.equal(updates['crawl.translate'], false);
  assert.deepEqual(updates['compiler.extraArgs'], ['-DDEBUG', '-O2']);
  assert.equal(updates['submit.hduUsername'], 'student1');
  assert.equal('unknown.key' in updates, false);
  assert.equal('ui.mutedColor' in updates, false);
});

test('设置项 schema 与 package.json contributes.configuration 保持同步', () => {
  const pkg = require('../package.json');
  const properties = (pkg.contributes && pkg.contributes.configuration && pkg.contributes.configuration.properties) || {};
  for (const key of FIELDS_BY_KEY.keys()) {
    const prop = properties[`att.${key}`];
    assert.ok(prop, `package.json 缺少配置项 att.${key}`);
    assert.deepEqual(prop.default, SETTING_DEFAULTS[key], `配置项 att.${key} 的默认值与 schema 不一致`);
  }
  for (const [name, prop] of Object.entries(properties)) {
    const fieldKey = name.replace(/^att\./, '');
    if (FIELDS_BY_KEY.has(fieldKey)) continue;
    // 动作项对应的不是配置项；其余配置都必须能在设置面板中找到入口。
    assert.ok(fieldKey === 'ai.apiKey', `package.json 配置项 ${name} 未加入设置面板 schema`);
  }
});
