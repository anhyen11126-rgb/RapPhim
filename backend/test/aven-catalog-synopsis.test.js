import assert from 'node:assert/strict';
import test from 'node:test';
import { detectMessageLanguage } from '../src/services/ai/intentService.js';
import { localizeCatalogSynopsis } from '../src/services/ai/catalogSynopsis.js';

test('a requested reply language takes priority over the language of the question', () => {
  assert.equal(detectMessageLanguage('Tóm tắt phim bằng tiếng Anh nhé'), 'en');
  assert.equal(detectMessageLanguage('What is the plot? Please answer in Vietnamese.'), 'vi');
});

test('official descriptions already in the requested language do not need the provider', async () => {
  const text = 'Hai người bạn cùng nhau khám phá một hòn đảo.';
  const request = () => assert.fail('Unnecessary provider call');
  assert.deepEqual(await localizeCatalogSynopsis(text, 'vi', { request }), { text, translated: false });
});

test('translations follow source edits and remain available when the provider is unavailable', async () => {
  const source = 'Một cô bé tìm lại 2 chú chim đã bay đi.';
  const text = 'A girl finds the 2 birds that flew away.';
  const request = async (_system, payload, _schema, options) => {
    assert.deepEqual(JSON.parse(payload), { targetLanguage: 'English', synopsis: source });
    assert.equal(options.customerBudget, true);
    return { value: { translation: text } };
  };
  assert.deepEqual(await localizeCatalogSynopsis(source, 'en', { request }), { text, translated: true });
  assert.deepEqual(await localizeCatalogSynopsis(source, 'en', { allowProvider: false }), { text, translated: true });
  assert.deepEqual(await localizeCatalogSynopsis(source.replace('2', '3'), 'en', { request: async () => null }),
    { text: '', translated: false });
});

test('a changed number or sensitive input is never used as a localized synopsis', async () => {
  const source = 'Một cậu bé đếm 4 ngôi sao trên bầu trời.';
  assert.deepEqual(await localizeCatalogSynopsis(source, 'en', {
    request: async () => ({ value: { translation: 'A boy counts 6 stars in the sky.' } }),
  }), { text: '', translated: false });
  assert.deepEqual(await localizeCatalogSynopsis(source + ' abc@example.invalid', 'en',
    { request: () => assert.fail('Private source was sent') }), { text: '', translated: false });
});
