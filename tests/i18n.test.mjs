// The language switch: which language a visitor gets, how text is looked up, and that the two
// dictionaries are complete and well formed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LANGS, pickLanguage, compile, translate, formats } from '../i18n.js';
import zhHans from '../lang/zh-Hans.js';
import yue from '../lang/yue.js';

test('a saved choice wins; otherwise the browser language decides; otherwise English', () => {
  assert.equal(pickLanguage('yue', ['en-US']), 'yue');
  assert.equal(pickLanguage('en', ['zh-CN']), 'en');
  assert.equal(pickLanguage(null, ['zh-CN', 'en']), 'zh-Hans');
  assert.equal(pickLanguage(null, ['zh-SG']), 'zh-Hans');
  assert.equal(pickLanguage(null, ['zh-HK']), 'yue');
  assert.equal(pickLanguage(null, ['zh-TW']), 'yue');
  assert.equal(pickLanguage(null, ['yue']), 'yue');
  assert.equal(pickLanguage(null, ['en-GB', 'zh-CN']), 'en');
  assert.equal(pickLanguage(null, ['fr-FR']), 'en');
  assert.equal(pickLanguage('klingon', []), 'en');
  assert.deepEqual(LANGS.map((l) => l.code), ['en', 'zh-Hans', 'yue']);
});

test('text is found whatever its spacing, and unknown text is left alone', () => {
  const c = compile({ 'Log in': '登录', 'Starts in {0}': '{0}后开始', '{0#} min': '{0} 分钟', 'Hello, {0}.': '你好，{0}。' });
  assert.equal(translate('  Log   in\n', c), '登录');
  assert.equal(translate('Log out', c), null);
  assert.equal(translate('', c), null);
  assert.equal(translate('Starts in 12 min', c), '12 分钟后开始');     // a gap is translated too
  assert.equal(translate('Hello, Mei-Wong.', c), '你好，Mei-Wong。');     // or kept when unknown
  assert.equal(translate('admin min', c), null);                         // {0#} takes numbers only
});

test('dates and times written in English are rewritten', () => {
  const zh = compile(zhHans, formats('zh-Hans'));
  const hk = compile(yue, formats('yue'));
  assert.equal(translate('Tue, Dec 8', zh), '12月8日 周二');
  assert.equal(translate('Tue, Dec 8', hk), '12月8日 星期二');
  assert.equal(translate('3:00 AM', zh), '上午 3:00');
  assert.equal(translate('November 2026', zh), '2026年11月');
  assert.equal(translate('Friends since Nov 2026', zh), '2026年11月成为好友');
  assert.equal(translate('Nightly 7 at 7 PM Pacific (3:00 AM your time) · Starts in 16 h 42 min', hk),
    'Nightly 7 太平洋時間夜晚 7 點（你嘅時間 上午 3:00）· 16 個鐘 42 分鐘後開始');
  assert.equal(translate('4th', zh), '第 4 名');
  assert.equal(translate('North', zh), '北');
  assert.equal(translate('Seventh', zh), null);
});

test('both dictionaries cover the same text, with every gap carried over', () => {
  assert.deepEqual(Object.keys(yue).sort(), Object.keys(zhHans).sort());
  assert.ok(Object.keys(zhHans).length > 900);
  const gaps = (text) => [...text.matchAll(/\{(\d)#?\}/g)].map((m) => m[1]).sort().join();
  for (const [name, dict] of [['zh-Hans', zhHans], ['yue', yue]]) {
    for (const [key, value] of Object.entries(dict)) {
      assert.equal(typeof value, 'string', `${name}: ${key}`);
      assert.ok(value.trim().length > 0 || /’s\}?$/.test(key), `${name}: empty value for ${key}`);
      assert.equal(gaps(value), gaps(key), `${name}: gaps differ for ${key}`);
    }
  }
});

test('the two Chinese scripts are not mixed up', () => {
  // A few characters that exist only in one script.
  assert.ok(!/[們這個說對時間還點]/.test(Object.values(zhHans).join('')), 'Traditional characters in the Simplified file');
  assert.ok(!/[们这个说对时间还点]/.test(Object.values(yue).join('')), 'Simplified characters in the Cantonese file');
});
