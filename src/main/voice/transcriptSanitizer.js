const DICTATION_REPETITIVE_TRANSCRIPT_MESSAGE = 'Transcription looked like repeated speech, so nothing was pasted.';

function tokenizeTranscriptWords(text = '') {
  const tokens = [];
  const pattern = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)?/gu;
  let match;
  while ((match = pattern.exec(String(text || ''))) !== null) {
    tokens.push({
      value: String(match[0] || '').toLocaleLowerCase(),
      index: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

function transcriptUnitsMatch(tokens, firstStart, secondStart, unitSize) {
  for (let offset = 0; offset < unitSize; offset += 1) {
    if (tokens[firstStart + offset]?.value !== tokens[secondStart + offset]?.value) {
      return false;
    }
  }
  return true;
}

function findRepeatedTranscriptTail(tokens = []) {
  const tokenCount = tokens.length;
  let best = null;
  const maxUnitSize = Math.min(6, Math.floor(tokenCount / 2));

  for (let unitSize = 1; unitSize <= maxUnitSize; unitSize += 1) {
    const tailStart = tokenCount - unitSize;
    let repeatedUnits = 1;
    let cursor = tailStart - unitSize;
    while (cursor >= 0 && transcriptUnitsMatch(tokens, cursor, tailStart, unitSize)) {
      repeatedUnits += 1;
      cursor -= unitSize;
    }

    const repeatedTokens = repeatedUnits * unitSize;
    const minRepeatedUnits = unitSize === 1 ? 8 : 4;
    const minRepeatedTokens = Math.max(10, unitSize * minRepeatedUnits);
    if (repeatedUnits < minRepeatedUnits || repeatedTokens < minRepeatedTokens) {
      continue;
    }

    const startTokenIndex = tokenCount - repeatedTokens;
    const candidate = {
      startTokenIndex,
      repeatedTokens,
      repeatedUnits,
      unitSize,
      cutIndex: tokens[startTokenIndex].index,
    };
    if (!best
      || candidate.startTokenIndex < best.startTokenIndex
      || (candidate.startTokenIndex === best.startTokenIndex && candidate.unitSize < best.unitSize)) {
      best = candidate;
    }
  }

  return best;
}

function getTranscriptRepetitionStats(tokens = []) {
  const counts = new Map();
  tokens.forEach((token) => {
    counts.set(token.value, (counts.get(token.value) || 0) + 1);
  });
  let maxCount = 0;
  counts.forEach((count) => {
    maxCount = Math.max(maxCount, count);
  });
  return {
    uniqueTokens: counts.size,
    maxTokenCount: maxCount,
    maxTokenRatio: tokens.length ? maxCount / tokens.length : 0,
  };
}

function sanitizeVoiceActionTranscript(text, { context = 'dictation' } = {}) {
  const originalText = String(text || '').trim();
  if (!originalText) {
    return {
      text: '',
      blocked: true,
      changed: false,
      message: 'Transcription is empty.',
    };
  }

  const tokens = tokenizeTranscriptWords(originalText);
  const repeatedTail = findRepeatedTranscriptTail(tokens);
  let sanitizedText = originalText;
  let removedTokens = 0;

  if (repeatedTail) {
    sanitizedText = originalText.slice(0, repeatedTail.cutIndex).trim();
    removedTokens = repeatedTail.repeatedTokens;
  }

  const sanitizedTokens = tokenizeTranscriptWords(sanitizedText);
  const originalStats = getTranscriptRepetitionStats(tokens);
  const removedTokenRatio = tokens.length ? removedTokens / tokens.length : 0;
  const looksGloballyRepetitive = tokens.length >= 24
    && originalStats.maxTokenRatio >= 0.65
    && originalStats.uniqueTokens <= Math.max(3, Math.ceil(tokens.length * 0.15));

  if (!sanitizedText || (repeatedTail && removedTokenRatio >= 0.65 && sanitizedTokens.length < 3) || (!repeatedTail && looksGloballyRepetitive)) {
    console.warn(`[dictation][sanitize] blocked repetitive transcript context=${context} tokens=${tokens.length} removed=${removedTokens} max_token_ratio=${originalStats.maxTokenRatio.toFixed(2)}`);
    return {
      text: '',
      blocked: true,
      changed: repeatedTail !== null,
      message: DICTATION_REPETITIVE_TRANSCRIPT_MESSAGE,
    };
  }

  if (repeatedTail) {
    console.warn(`[dictation][sanitize] stripped repetitive transcript tail context=${context} tokens=${tokens.length} removed=${removedTokens} unit=${repeatedTail.unitSize} repeats=${repeatedTail.repeatedUnits}`);
    return {
      text: sanitizedText,
      blocked: false,
      changed: true,
      message: '',
    };
  }

  return {
    text: originalText,
    blocked: false,
    changed: false,
    message: '',
  };
}

module.exports = {
  DICTATION_REPETITIVE_TRANSCRIPT_MESSAGE,
  findRepeatedTranscriptTail,
  getTranscriptRepetitionStats,
  sanitizeVoiceActionTranscript,
  tokenizeTranscriptWords,
  transcriptUnitsMatch,
};
