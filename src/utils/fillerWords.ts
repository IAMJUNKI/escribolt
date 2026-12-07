/**
 * Filler words Escribolt removes from every finished transcript, in every
 * language, as the Dictionary page lists them. The rules live in src/main/voice/fillerWords.js;
 * fillerWords.test.ts checks that this list matches them.
 */
export interface BuiltInFillerWord {
    word: string;
    /** Shown when the word is only removed in some cases. */
    note?: string;
}

const AMBIGUOUS_NOTE = 'Kept when it can be a real word: Portuguese or German selected, or not set apart by commas when detecting the language.';

export const BUILT_IN_FILLER_WORDS: BuiltInFillerWord[] = [
    { word: 'um', note: AMBIGUOUS_NOTE },
    { word: 'umm' },
    { word: 'uh' },
    { word: 'uhm' },
    { word: 'er', note: AMBIGUOUS_NOTE },
    { word: 'erm' },
    { word: 'hm' },
    { word: 'hmm' },
    { word: 'ehm' },
    { word: 'emm' },
    { word: 'äh' },
    { word: 'ähm' },
    { word: 'öhm' },
    { word: 'euh' },
];
