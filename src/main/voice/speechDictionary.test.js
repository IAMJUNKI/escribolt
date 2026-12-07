const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MAX_DICTIONARY_WORDS,
  applyDictionaryReplacements,
  deriveDictionaryVocabulary,
  normalizeSpeechDictionary,
} = require('./speechDictionary');

test('old plain word lists migrate into dated-unknown word entries', () => {
  assert.deepEqual(normalizeSpeechDictionary(undefined, ['Acme', 'acme', ' Zed ']), [
    { term: 'Acme', addedAt: null },
    { term: 'Zed', addedAt: null },
  ]);
  // An existing (even empty) dictionary is never overwritten by the old list.
  assert.deepEqual(normalizeSpeechDictionary([], ['Acme']), []);
});

test('entries are cleaned, deduplicated, and capped', () => {
  const entries = normalizeSpeechDictionary([
    { term: 'Escribolt', addedAt: 1700000000000 },
    { term: 'escribolt' },
    { term: 'Escribolt', heardAs: 'escrow bolt', addedAt: 'bad' },
    { term: 'Same', heardAs: 'same' },
    { term: '', heardAs: 'nothing' },
    ...Array.from({ length: 80 }, (_, i) => ({ term: `Word ${i}` })),
  ]);
  const words = entries.filter((entry) => !entry.heardAs);
  assert.equal(words.length, MAX_DICTIONARY_WORDS);
  assert.deepEqual(words[0], { term: 'Escribolt', addedAt: 1700000000000 });
  assert.deepEqual(entries.filter((entry) => entry.heardAs), [
    { term: 'Escribolt', heardAs: 'escrow bolt', addedAt: null },
    // Nothing to write: removes "nothing" from transcripts.
    { term: '', heardAs: 'nothing', addedAt: null },
  ]);
});

test('vocabulary sent to engines lists words first, then replacement targets', () => {
  const entries = normalizeSpeechDictionary([
    { term: 'Quillbridge', heardAs: 'quill bridge' },
    { term: 'Okonkwo' },
    { term: 'okonkwo', heardAs: 'oconquo' },
  ]);
  assert.deepEqual(deriveDictionaryVocabulary(entries), ['Okonkwo', 'Quillbridge']);
});

test('replacements match whole words, ignore case, and prefer longer phrases', () => {
  const entries = normalizeSpeechDictionary([
    { term: 'Escribolt', heardAs: 'escrow bolt' },
    { term: 'Bolt Inc', heardAs: 'bolt' },
    { term: 'Q3 OKRs', heardAs: 'cue three okay ares' },
  ]);
  assert.equal(
    applyDictionaryReplacements('The Escrow  Bolt team; escrow bolted stays; bolt. Cue three okay ares!', entries),
    'The Escribolt team; escrow bolted stays; Bolt Inc. Q3 OKRs!'
  );
});

test('replacements never chain and work in scripts without spaces', () => {
  const chained = normalizeSpeechDictionary([
    { term: 'A', heardAs: 'B' },
    { term: 'B', heardAs: 'C' },
  ]);
  assert.equal(applyDictionaryReplacements('C then B', chained), 'B then A');

  const japanese = normalizeSpeechDictionary([{ term: 'Zarvexa', heardAs: 'ゾーベクサ' }]);
  assert.equal(applyDictionaryReplacements('ゾーベクサのロードマップ', japanese), 'Zarvexaのロードマップ');
  assert.equal(applyDictionaryReplacements('', japanese), '');
  assert.equal(applyDictionaryReplacements('unchanged', []), 'unchanged');
});

test('a replacement with nothing to write is kept as a removal', () => {
  const {
    applyDictionaryReplacements: apply,
    deriveDictionaryVocabulary: vocabulary,
    getDictionaryRemovals,
    normalizeSpeechDictionary: normalize,
  } = require('./speechDictionary');
  const entries = normalize([
    { heardAs: 'you know', term: '', addedAt: 2 },
    { heardAs: 'escrow bolt', term: 'Escribolt', addedAt: 1 },
    { heardAs: '', term: '' },
  ]);
  assert.deepEqual(entries, [
    { term: '', heardAs: 'you know', addedAt: 2 },
    { term: 'Escribolt', heardAs: 'escrow bolt', addedAt: 1 },
  ]);
  assert.deepEqual(getDictionaryRemovals(entries), ['you know']);
  assert.deepEqual(vocabulary(entries), ['Escribolt']);
  // Removal happens in filler clean-up, not as a plain replacement.
  assert.equal(apply('you know, escrow bolt', entries), 'you know, Escribolt');
});
