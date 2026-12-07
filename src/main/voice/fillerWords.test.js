const test = require('node:test');
const assert = require('node:assert/strict');

const {
  classifyFiller,
  removeFillerWords,
  resolveAmbiguousFillerPolicy,
} = require('./fillerWords');

const en = { languages: ['en'] };
const es = { languages: ['es'] };
const auto = { languages: [] };

test('drops a filler set off by commas and keeps the sentence punctuation', () => {
  assert.equal(removeFillerWords('So, um, the deploy failed.', en), 'So, the deploy failed.');
  assert.equal(removeFillerWords('So, uh, the deploy failed.', auto), 'So, the deploy failed.');
});

test('capitalizes the next word when the filler started the sentence', () => {
  assert.equal(removeFillerWords('Um, so the deploy failed.', en), 'So the deploy failed.');
  assert.equal(removeFillerWords('Uh, um, so we ship it.', en), 'So we ship it.');
  assert.equal(removeFillerWords('It broke. Uh, we rolled back.', en), 'It broke. We rolled back.');
});

test('moves sentence-ending punctuation back onto the previous word', () => {
  assert.equal(removeFillerWords('The deploy failed, um.', en), 'The deploy failed.');
  assert.equal(removeFillerWords('Is it ready, uh?', en), 'Is it ready?');
  assert.equal(removeFillerWords('Yes, uh. Then we ship.', en), 'Yes. Then we ship.');
  assert.equal(removeFillerWords('We should, um', en), 'We should');
});

test('removes unpunctuated fillers and hesitation ellipses', () => {
  assert.equal(removeFillerWords('so um the deploy failed because the uh cache key changed', en),
    'so the deploy failed because the cache key changed');
  assert.equal(removeFillerWords('the uh... deploy', en), 'the deploy');
  assert.equal(removeFillerWords('I was thinking, hmm...', en), 'I was thinking...');
});

test('keeps words that only contain a filler', () => {
  const text = 'Bring an umbrella, uh-huh, mhm, and the ER report. Ah, I see. Ummah? Humid.';
  assert.equal(removeFillerWords(text, en), text);
});

test('keeps upper-case acronyms', () => {
  assert.equal(removeFillerWords('Take her to the ER, then UM review.', en), 'Take her to the ER, then UM review.');
});

test('a transcript made only of fillers becomes empty', () => {
  assert.equal(removeFillerWords('Um.', en), '');
  assert.equal(removeFillerWords('Uh, um...', en), '');
});

test('Spanish: removes ehm and emm but keeps eh and este', () => {
  assert.equal(removeFillerWords('Entonces, ehm, el despliegue falló.', es), 'Entonces, el despliegue falló.');
  assert.equal(removeFillerWords('Emm, creo que sí.', es), 'Creo que sí.');
  assert.equal(removeFillerWords('Está bien, ¿eh?', es), 'Está bien, ¿eh?');
  assert.equal(removeFillerWords('Este proyecto, eh, va bien.', es), 'Este proyecto, eh, va bien.');
  assert.equal(removeFillerWords('Uh, este es el plan.', es), 'Este es el plan.');
});

test('Spanish: drops fillers between inverted question marks', () => {
  assert.equal(removeFillerWords('¿Uh, cuándo es la reunión?', es), '¿Cuándo es la reunión?');
});

test('"um" is kept when it can be Portuguese or German', () => {
  assert.equal(removeFillerWords('Comprei um carro novo.', { languages: ['pt'] }), 'Comprei um carro novo.');
  assert.equal(removeFillerWords('Um, um carro.', { languages: ['pt-BR'] }), 'Um, um carro.');
  assert.equal(removeFillerWords('Wir treffen uns um 10 Uhr.', { languages: ['de'] }), 'Wir treffen uns um 10 Uhr.');
  assert.equal(removeFillerWords('Er kommt um zehn, äh, morgen.', { languages: ['de'] }), 'Er kommt um zehn, morgen.');
  // Auto-detect: unpunctuated "um" is kept, set-off "um" goes.
  assert.equal(removeFillerWords('Comprei um carro.', auto), 'Comprei um carro.');
  assert.equal(removeFillerWords('So, um, the deploy.', auto), 'So, the deploy.');
  assert.equal(removeFillerWords('Não sei, um, talvez.', auto), 'Não sei, um, talvez.');
});

test('mixed English and Spanish dictation', () => {
  assert.equal(removeFillerWords('Um, the meeting is mañana, ehm, a las diez.', { languages: ['en', 'es'] }),
    'The meeting is mañana, a las diez.');
});

test('keeps meeting transcript lines and speaker labels intact', () => {
  const transcript = 'You: Um, can we start?\n\nThem: Sure, uh, give me a second.\nYou:   spaced   line';
  assert.equal(removeFillerWords(transcript, en),
    'You: Can we start?\n\nThem: Sure, give me a second.\nYou:   spaced   line');
});

test('returns the same string when there is nothing to remove', () => {
  const text = 'Nothing  to   remove here.';
  assert.equal(removeFillerWords(text, en), text);
  assert.equal(removeFillerWords('', en), '');
});

test('keeps an opening quote that preceded a filler', () => {
  assert.equal(removeFillerWords('He said "um, maybe" and left.', en), 'He said "maybe" and left.');
});

test('classifies fillers', () => {
  assert.equal(classifyFiller('Uhm'), 'always');
  assert.equal(classifyFiller('ähm'), 'always');
  assert.equal(classifyFiller('euh'), 'always');
  assert.equal(classifyFiller('um'), 'ambiguous');
  assert.equal(classifyFiller('eh'), null);
  assert.equal(classifyFiller('este'), null);
  assert.equal(classifyFiller('UH'), null);
});

test('ambiguous filler policy follows the configured languages', () => {
  assert.equal(resolveAmbiguousFillerPolicy(['en']), 'always');
  assert.equal(resolveAmbiguousFillerPolicy('en-US'), 'always');
  assert.equal(resolveAmbiguousFillerPolicy(['en', 'pt']), 'never');
  assert.equal(resolveAmbiguousFillerPolicy(['es']), 'punctuated');
  assert.equal(resolveAmbiguousFillerPolicy([]), 'punctuated');
  assert.equal(resolveAmbiguousFillerPolicy(['multi'], 'Ich weiß nicht'), 'never');
});

test("the user's own words and phrases are removed in any language", () => {
  const options = { languages: ['pt'], extraFillers: ['you know', 'o sea', 'ER', 'えーと'] };
  assert.equal(removeFillerWords('So, you know, the deploy failed.', options), 'So, the deploy failed.');
  assert.equal(removeFillerWords('You know, it broke.', options), 'It broke.');
  assert.equal(removeFillerWords('Bueno, o sea, mañana.', options), 'Bueno, mañana.');
  // Only whole phrases, and not across punctuation.
  assert.equal(removeFillerWords('Do you know this? You, know that.', options), 'Do this? You, know that.');
  // Case-insensitive, and the next word is only capitalised at a sentence start.
  assert.equal(removeFillerWords('Take her to the ER now.', options), 'Take her to the now.');
  // Scripts without spaces: removed wherever they appear.
  assert.equal(removeFillerWords('えーと、明日です', options), '明日です');
  // A user's "um" is removed even where the built-in rule would keep it.
  assert.equal(removeFillerWords('Comprei um carro.', { languages: ['pt'], extraFillers: ['um'] }), 'Comprei carro.');
});
