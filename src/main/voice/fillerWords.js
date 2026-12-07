/**
 * Built-in filler-word removal for finished transcripts (dictation, quick
 * notes and meetings). Runs after the user's Dictionary replacements.
 *
 * What counts as a filler is deliberately conservative: a token is only
 * dropped when it is a whole word on its own (never part of "umbrella",
 * "uh-huh" or "Uhr") and only when it cannot be a real word in a language
 * the user may be speaking.
 *
 * Always removed (not a word in any language Escribolt transcribes):
 *   English  uh, uhh, uhm, umm, erm, hm, hmm
 *   Spanish  ehm, emm            (Italian uses the same)
 *   German   äh, ähm, öhm
 *   French   euh
 *
 * Removed only when it cannot be a real word ("ambiguous"):
 *   um   a filler in English, but "um" means "a/one" in Portuguese
 *        ("um carro") and "around/at" in German ("um 10 Uhr").
 *   er   a filler in English, but "he" in German.
 *   These go when English is the only configured language. With no language
 *   configured (auto-detect), they go only when punctuation sets them apart
 *   ("So, um, the deploy") and the text does not look Portuguese or German.
 *   When Portuguese or German is configured they are always kept.
 *
 * Never removed, because they carry meaning:
 *   eh       Spanish/Catalan tag question ("Está bien, ¿eh?"), Canadian "eh"
 *   este     Spanish "this" (also a filler, but cannot be told apart)
 *   ah, oh   interjections ("Ah, I see")
 *   mhm, uh-huh, mm-hmm   mean "yes"
 *   o sea, pues, bueno, like, you know, I mean   discourse markers
 *
 * Fully upper-case tokens (acronyms like "ER" or "UM") are never touched.
 *
 * Users can add their own: a Dictionary replacement with nothing in "Write
 * it as" (e.g. "you know", "like"). Those are removed whatever the language,
 * as whole words, with the same punctuation and capital-letter clean-up.
 */

const ALWAYS_FILLERS = [
  /^u+h+$/u, // uh, uhh
  /^u+h+m+$/u, // uhm
  /^u+m{2,}$/u, // umm, ummm (single "um" is ambiguous)
  /^e+r+m+$/u, // erm
  /^h+m+$/u, // hm, hmm
  /^e+h+m+$/u, // ehm
  /^e+m{2,}$/u, // emm ("em" is Portuguese "in")
  /^ä+h+m*$/u, // äh, ähm
  /^ö+h+m+$/u, // öhm
  /^e+u+h+$/u, // euh
];

const AMBIGUOUS_FILLERS = new Set(['um', 'er']);

// Languages where an ambiguous filler is a real word.
const AMBIGUOUS_FILLER_CONFLICT_LANGUAGES = new Set(['pt', 'de']);

// Signals that an auto-detected transcript is Portuguese or German.
const PORTUGUESE_OR_GERMAN_SIGNAL = /[ãõß]|(?<![\p{L}])(?:não|você|uma|und|nicht|ich|ist|wir|ein|eine)(?![\p{L}])/iu;

const LEADING_PUNCTUATION = /^[\p{Ps}\p{Pi}"'¿¡«‹—–-]+/u;
const TRAILING_PUNCTUATION = /[\p{Pe}\p{Pf}\p{Po}"'»›—–-]+$/u;
const SENTENCE_END = /[.?!…]/u;
const SOFT_TRAILING = /[,;:—–-]+$/u;

function normalizeLanguageCodes(languages) {
  const source = Array.isArray(languages) ? languages : [languages];
  const codes = new Set();
  source.forEach((entry) => {
    const code = String(entry || '').trim().toLowerCase().split(/[-_]/)[0];
    if (code && code !== 'multi' && code !== 'auto') {
      codes.add(code);
    }
  });
  return codes;
}

/**
 * How ambiguous fillers ("um", "er") are treated for a set of languages:
 * 'always', 'punctuated' (only when punctuation sets them apart) or 'never'.
 */
function resolveAmbiguousFillerPolicy(languages, text = '') {
  const codes = normalizeLanguageCodes(languages);
  if ([...codes].some((code) => AMBIGUOUS_FILLER_CONFLICT_LANGUAGES.has(code))) {
    return 'never';
  }
  if (codes.size === 1 && codes.has('en')) {
    return 'always';
  }
  if (PORTUGUESE_OR_GERMAN_SIGNAL.test(String(text || ''))) {
    return 'never';
  }
  return 'punctuated';
}

function splitChunk(chunk) {
  const leading = (chunk.match(LEADING_PUNCTUATION) || [''])[0];
  const rest = chunk.slice(leading.length);
  const trailing = (rest.match(TRAILING_PUNCTUATION) || [''])[0];
  const core = rest.slice(0, rest.length - trailing.length);
  return { leading, core, trailing };
}

function isUpperCaseAcronym(core) {
  return core.length > 1 && core === core.toLocaleUpperCase() && core !== core.toLocaleLowerCase();
}

function classifyFiller(core) {
  if (!core || isUpperCaseAcronym(core)) return null;
  const lower = core.toLocaleLowerCase();
  if (ALWAYS_FILLERS.some((pattern) => pattern.test(lower))) return 'always';
  if (AMBIGUOUS_FILLERS.has(lower)) return 'ambiguous';
  return null;
}

// Scripts written without spaces between words (see speechDictionary.js).
const UNSPACED_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The user's own words to remove, split into single words, phrases and unspaced text. */
function compileExtraFillers(extraFillers = []) {
  const single = new Set();
  const phrases = [];
  const unspaced = [];
  (Array.isArray(extraFillers) ? extraFillers : []).forEach((raw) => {
    const text = String(raw || '').trim();
    if (!text) return;
    if (UNSPACED_SCRIPT_PATTERN.test(text)) {
      unspaced.push(text);
      return;
    }
    const tokens = text.split(/\s+/).map((token) => splitChunk(token).core.toLocaleLowerCase()).filter(Boolean);
    if (tokens.length === 1) single.add(tokens[0]);
    else if (tokens.length > 1) phrases.push(tokens);
  });
  return { single, phrases, unspaced };
}

function capitalizeFirstLetter(chunk) {
  const index = chunk.search(/\p{L}/u);
  if (index < 0) return chunk;
  const letter = chunk[index];
  if (letter !== letter.toLocaleLowerCase()) return chunk;
  return `${chunk.slice(0, index)}${letter.toLocaleUpperCase()}${chunk.slice(index + 1)}`;
}

function endsSentence(chunk) {
  return SENTENCE_END.test(splitChunk(chunk).trailing);
}

/**
 * Remove fillers from one line. Returns the line unchanged (same string) when
 * nothing was removed, so whitespace in untouched lines is preserved.
 */
function removeFillersFromLine(line, ambiguousPolicy, extras = compileExtraFillers()) {
  const indent = (line.match(/^\s*/) || [''])[0];
  const chunks = line.slice(indent.length).split(/\s+/).filter(Boolean);
  if (!chunks.length) return line;

  const parts = chunks.map(splitChunk);
  const isFiller = parts.map((part, index) => {
    const kind = classifyFiller(part.core);
    if (kind === 'always') return true;
    if (kind !== 'ambiguous' || ambiguousPolicy === 'never') return false;
    if (ambiguousPolicy === 'always') return true;
    // 'punctuated': set off by punctuation on both sides.
    const before = index === 0 || /[,.;:?!…]$/u.test(chunks[index - 1]);
    const after = /[,.;:?!…]/u.test(part.trailing) || index === chunks.length - 1;
    return before && after;
  });

  // The user's own words: any language, case-insensitive.
  parts.forEach((part, index) => {
    if (extras.single.has(part.core.toLocaleLowerCase())) isFiller[index] = true;
  });
  extras.phrases.forEach((tokens) => {
    for (let start = 0; start + tokens.length <= parts.length; start += 1) {
      const matches = tokens.every((token, offset) => {
        const part = parts[start + offset];
        if (part.core.toLocaleLowerCase() !== token) return false;
        // Punctuation may only sit around the phrase, not inside it.
        if (offset < tokens.length - 1 && part.trailing) return false;
        if (offset > 0 && part.leading) return false;
        return true;
      });
      if (matches) {
        for (let offset = 0; offset < tokens.length; offset += 1) isFiller[start + offset] = true;
      }
    }
  });
  if (!isFiller.some(Boolean)) return line;

  const kept = [];
  let capitalizeNext = false;
  let pendingLeading = '';

  chunks.forEach((chunk, index) => {
    if (!isFiller[index]) {
      let next = chunk;
      if (pendingLeading) {
        next = `${pendingLeading}${next}`;
        pendingLeading = '';
      }
      if (capitalizeNext) {
        next = capitalizeFirstLetter(next);
        capitalizeNext = false;
      }
      kept.push(next);
      return;
    }

    const { leading, core, trailing } = parts[index];
    // An opening quote belongs to the words after the filler.
    const quote = leading.replace(/[^"'“‘«‹]/gu, '');
    if (quote) pendingLeading += quote;
    // So does an inverted mark the filler did not close: "¿Uh, cuándo...?"
    if (leading.includes('¿') && !trailing.includes('?')) pendingLeading += '¿';
    if (leading.includes('¡') && !trailing.includes('!')) pendingLeading += '¡';

    // A capitalised filler at the start of a sentence (or after a label
    // like "You:") hands its capital to the next word; "the ER now" does not.
    const previousKept = kept[kept.length - 1];
    const atSentenceStart = !previousKept || endsSentence(previousKept) || /:$/u.test(previousKept);
    const fillerStartedSentence = atSentenceStart && core[0] !== core[0].toLocaleLowerCase();
    if (fillerStartedSentence) capitalizeNext = true;

    const sentenceEnd = trailing.replace(/[^.?!…]/gu, '');
    const isEllipsis = /\.\.\.|…/u.test(trailing);
    const restIsFiller = isFiller.slice(index + 1).every(Boolean);
    if (sentenceEnd && (!isEllipsis || restIsFiller) && kept.length) {
      // "failed, um." -> "failed." / "Yes, um. Then" -> "Yes. Then"
      const previous = kept[kept.length - 1];
      if (!endsSentence(previous)) {
        const closing = (previous.match(/[\p{Pe}\p{Pf}"'»›]+$/u) || [''])[0];
        const body = previous.slice(0, previous.length - closing.length).replace(SOFT_TRAILING, '');
        kept[kept.length - 1] = `${body}${sentenceEnd}${closing}`;
      }
      if (!restIsFiller) capitalizeNext = true;
    }
  });

  if (kept.length) {
    // "We should, um" -> "We should"
    const lastIndex = kept.length - 1;
    kept[lastIndex] = kept[lastIndex].replace(/[,;:]+$/u, '');
  }
  return `${indent}${kept.join(' ')}`;
}

/**
 * Remove filler words from a finished transcript.
 *
 * @param {string} text
 * @param {object} [options]
 * @param {string[]|string} [options.languages] configured speech languages
 *   (e.g. ['en'], ['es', 'en'], 'pt-BR'); empty means auto-detect.
 * @param {string[]} [options.extraFillers] the user's own words or phrases to
 *   remove (Dictionary replacements with nothing to write).
 * @returns {string}
 */
function removeFillerWords(text, { languages = [], extraFillers = [] } = {}) {
  let input = String(text || '');
  if (!input.trim()) return input;
  const extras = compileExtraFillers(extraFillers);
  const original = input;
  // Unspaced scripts have no word boundaries: remove the text wherever it is.
  extras.unspaced.forEach((phrase) => {
    input = input
      .replace(new RegExp(`${escapeRegExp(phrase)}[、，,]?`, 'gu'), '')
      .replace(/(^|\n)[ \t]+/g, '$1');
  });
  const ambiguousPolicy = resolveAmbiguousFillerPolicy(languages, input);
  const lines = input.split(/(\r?\n)/);
  let changed = false;
  const output = lines.map((segment) => {
    if (segment === '\n' || segment === '\r\n') return segment;
    const cleaned = removeFillersFromLine(segment, ambiguousPolicy, extras);
    if (cleaned !== segment) changed = true;
    return cleaned;
  });
  if (changed) return output.join('');
  return input === original ? original : input;
}

module.exports = {
  classifyFiller,
  removeFillerWords,
  resolveAmbiguousFillerPolicy,
};
