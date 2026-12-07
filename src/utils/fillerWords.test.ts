import { BUILT_IN_FILLER_WORDS } from './fillerWords';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { classifyFiller, removeFillerWords } = require('../main/voice/fillerWords');

describe('built-in filler words shown in the Dictionary', () => {
    test('every listed word is one the clean-up removes', () => {
        BUILT_IN_FILLER_WORDS.forEach(({ word, note }) => {
            expect([word, classifyFiller(word)]).toEqual([word, note ? 'ambiguous' : 'always']);
            expect(removeFillerWords(`So, ${word}, yes.`, { languages: ['en'] })).toBe('So, yes.');
        });
    });
});
