const test = require('node:test');
const assert = require('node:assert/strict');

const { countDeepgramLanguages, detectDeepgramLanguage, dominantLanguage } = require('./detectedLanguage');

test('counts word-level languages from Nova-3 multilingual results', () => {
  const counts = new Map();
  countDeepgramLanguages({ channel: { alternatives: [{ words: [
    { word: 'the', language: 'en' }, { word: 'meeting', language: 'en' }, { word: 'mañana', language: 'es' },
  ] }] } }, counts);
  countDeepgramLanguages({ channel: { alternatives: [{ transcript: 'a las diez de la mañana', languages: ['es'] }] } }, counts);
  assert.equal(counts.get('en'), 2);
  assert.equal(counts.get('es'), 7);
  assert.equal(dominantLanguage(counts), 'es');
});

test('falls back to detected_language and ignores multi/auto', () => {
  assert.equal(detectDeepgramLanguage({ results: { channels: [{ detected_language: 'de', alternatives: [{ transcript: 'hallo' }] }] } }), 'de');
  assert.equal(dominantLanguage(countDeepgramLanguages({ channel: { detected_language: 'multi', alternatives: [] } })), '');
  assert.equal(dominantLanguage(countDeepgramLanguages(null)), '');
});
