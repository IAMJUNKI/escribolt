/**
 * The user's speech dictionary, shared by dictation and meetings.
 *
 * Two kinds of entries:
 * - Words ({ term }): names, products and jargon. Sent to the speech engine as
 *   vocabulary (Deepgram key terms, Whisper glossary prompt).
 * - Replacements ({ heardAs, term }): applied to the finished transcript, so
 *   "escrow bolt" always becomes "Escribolt". These work with every engine
 *   and language, including where vocabulary is weak.
 * - Removals ({ heardAs, term: '' }): a replacement with nothing to write.
 *   The words are removed like filler words ("um"), see fillerWords.js.
 *
 * `addedAt` is a millisecond timestamp, or null for entries migrated from
 * the older plain word list.
 */

const MAX_DICTIONARY_WORDS = 50;
const MAX_DICTIONARY_REPLACEMENTS = 200;
const MAX_DICTIONARY_TEXT_LENGTH = 60;
// Scripts written without spaces between words: match replacements as
// substrings there instead of on word boundaries.
const UNSPACED_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const PLACEHOLDER_BASE = 0xE000;

function cleanDictionaryText(value) {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_DICTIONARY_TEXT_LENGTH)
    .trim();
}

function normalizeAddedAt(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
}

/**
 * Normalize stored entries; when there are none yet, migrate the older plain
 * key-term list into word entries.
 */
function normalizeSpeechDictionary(rawEntries, legacyKeyterms = []) {
  const source = Array.isArray(rawEntries)
    ? rawEntries
    : (Array.isArray(legacyKeyterms) ? legacyKeyterms : []).map((term) => ({ term, addedAt: null }));

  const words = [];
  const replacements = [];
  const seenWords = new Set();
  const seenReplacements = new Set();

  source.forEach((raw) => {
    const entry = raw && typeof raw === 'object' ? raw : { term: raw };
    const term = cleanDictionaryText(entry.term);
    const heardAs = cleanDictionaryText(entry.heardAs);
    // A replacement with nothing to write removes the words.
    if (!term && !heardAs) return;
    const addedAt = normalizeAddedAt(entry.addedAt);

    if (heardAs) {
      const key = heardAs.toLowerCase();
      if (key === term.toLowerCase() || seenReplacements.has(key)) return;
      if (replacements.length >= MAX_DICTIONARY_REPLACEMENTS) return;
      seenReplacements.add(key);
      replacements.push({ term, heardAs, addedAt });
      return;
    }

    const key = term.toLowerCase();
    if (seenWords.has(key) || words.length >= MAX_DICTIONARY_WORDS) return;
    seenWords.add(key);
    words.push({ term, addedAt });
  });

  return [...words, ...replacements];
}

/**
 * Terms sent to speech engines as vocabulary: every word, then replacement
 * targets while there is room (they are the spellings the user wants).
 */
function deriveDictionaryVocabulary(entries = []) {
  const terms = [];
  const seen = new Set();
  const push = (term) => {
    if (!term) return;
    const key = term.toLowerCase();
    if (seen.has(key) || terms.length >= MAX_DICTIONARY_WORDS) return;
    seen.add(key);
    terms.push(term);
  };
  entries.filter((entry) => !entry.heardAs).forEach((entry) => push(entry.term));
  entries.filter((entry) => entry.heardAs).forEach((entry) => push(entry.term));
  return terms;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildReplacementPattern(heardAs) {
  const body = escapeRegExp(heardAs).replace(/\s+/g, '\\s+');
  if (UNSPACED_SCRIPT_PATTERN.test(heardAs)) {
    return new RegExp(body, 'giu');
  }
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu');
}

/**
 * Apply replacement entries to a transcript. Longer phrases win, matching is
 * case-insensitive on word boundaries, and a replacement's output is never
 * replaced again.
 */
function applyDictionaryReplacements(text, entries = []) {
  const input = String(text || '');
  const rules = (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && entry.heardAs && entry.term)
    .sort((a, b) => b.heardAs.length - a.heardAs.length);
  if (!input || !rules.length) {
    return input;
  }

  let output = input;
  rules.forEach((rule, index) => {
    const placeholder = String.fromCharCode(PLACEHOLDER_BASE + index);
    output = output.replace(buildReplacementPattern(rule.heardAs), placeholder);
  });
  rules.forEach((rule, index) => {
    output = output.split(String.fromCharCode(PLACEHOLDER_BASE + index)).join(rule.term);
  });
  return output;
}

/** Words the user asked to remove (replacements with nothing to write). */
function getDictionaryRemovals(entries = []) {
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && entry.heardAs && !entry.term)
    .map((entry) => entry.heardAs);
}

module.exports = {
  MAX_DICTIONARY_REPLACEMENTS,
  MAX_DICTIONARY_WORDS,
  applyDictionaryReplacements,
  cleanDictionaryText,
  deriveDictionaryVocabulary,
  getDictionaryRemovals,
  normalizeSpeechDictionary,
};
