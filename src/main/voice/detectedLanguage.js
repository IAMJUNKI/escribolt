/**
 * The language a speech engine says it heard, for dictation history.
 *
 * Deepgram Nova-3 with language=multi tags each word with a language and
 * lists the languages of each result; with detect_language it reports
 * channel.detected_language. The language most of the words were in wins.
 */

function normalizeLanguageCode(value) {
  const code = String(value || '').trim().toLowerCase();
  return code && code !== 'multi' && code !== 'auto' ? code : '';
}

/** Add the languages of one Deepgram result (live or pre-recorded) to `counts`. */
function countDeepgramLanguages(message, counts = new Map()) {
  const channel = message && message.channel ? message.channel : message;
  const alternative = channel && Array.isArray(channel.alternatives) ? channel.alternatives[0] : null;
  const add = (code, weight = 1) => {
    const normalized = normalizeLanguageCode(code);
    if (normalized) counts.set(normalized, (counts.get(normalized) || 0) + weight);
  };
  const words = alternative && Array.isArray(alternative.words) ? alternative.words : [];
  const taggedWords = words.filter((word) => word && word.language);
  if (taggedWords.length) {
    taggedWords.forEach((word) => add(word.language));
  } else if (alternative && Array.isArray(alternative.languages) && alternative.languages.length) {
    const weight = Math.max(1, words.length || String(alternative.transcript || '').split(/\s+/).filter(Boolean).length);
    add(alternative.languages[0], weight);
  } else if (channel && channel.detected_language) {
    add(channel.detected_language);
  }
  return counts;
}

function dominantLanguage(counts) {
  let best = '';
  let bestCount = 0;
  (counts instanceof Map ? counts : new Map()).forEach((count, code) => {
    if (count > bestCount) {
      best = code;
      bestCount = count;
    }
  });
  return best;
}

function detectDeepgramLanguage(response) {
  const channel = response && response.results && Array.isArray(response.results.channels)
    ? response.results.channels[0]
    : null;
  return channel ? dominantLanguage(countDeepgramLanguages(channel)) : '';
}

module.exports = {
  countDeepgramLanguages,
  detectDeepgramLanguage,
  dominantLanguage,
  normalizeLanguageCode,
};
