const {
  getProBrandedLlmModel,
  normalizeProLlmModelAlias,
} = require('../data/settingsStore');

const ASK_RECENT_TURN_LIMIT = 3;
const ASK_RELEVANT_TURN_LIMIT = 5;
const ASK_RELEVANCE_THRESHOLD = 0.12;
const ASK_PRIOR_CONTEXT_CHAR_BUDGET = 6000;
const ASK_TURN_CHAR_LIMIT = 700;
const ASK_TURN_HEAD_CHAR_LIMIT = 420;
const ASK_TURN_TAIL_CHAR_LIMIT = 250;
const ASK_SUMMARY_CHAR_LIMIT = 1200;
const ASK_SPEAK_SENTENCE_REGEX = /(.+?[.!?;]+(?:\s+|$))/gs;
const GLOBAL_ASK_DEFAULT_CONTEXT_CHAR_LIMIT = 26000;
const GLOBAL_ASK_HISTORY_TURN_LIMIT = 12;
const GLOBAL_ASK_HISTORY_CHAR_LIMIT = 5200;
const GLOBAL_ASK_ALL_RECORDINGS_LIMIT = 10;
const GLOBAL_ASK_FOLDER_NOTES_LIMIT = 14;
const GLOBAL_ASK_RECORDING_EXCERPT_LIMIT = 2800;
const GLOBAL_ASK_NOTE_EXCERPT_LIMIT = 1800;
const GLOBAL_ASK_APPROX_CHARS_PER_TOKEN = 4;

const ASK_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'by', 'for', 'from', 'has', 'have', 'he', 'her', 'hers', 'him', 'his',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'ours', 'she', 'that', 'the', 'their',
  'theirs', 'them', 'they', 'this', 'to', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with',
  'you', 'your', 'yours', 'can', 'could', 'should', 'would', 'do', 'does', 'did', 'not', 'no', 'yes', 'about', 'after', 'before',
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'y', 'o', 'u', 'que', 'como', 'cuando', 'donde',
  'por', 'para', 'con', 'sin', 'sobre', 'entre', 'hacia', 'desde', 'hasta', 'mi', 'mis', 'tu', 'tus', 'su', 'sus', 'es',
  'son', 'fue', 'fueron', 'era', 'eran', 'ser', 'estar', 'hay', 'si', 'se', 'lo', 'le', 'les', 'nos', 'yo', 'me', 'te',
]);

function splitAskSpeakableSentences(text, flushRemainder = false) {
  const source = String(text || '');
  if (!source) {
    return { sentences: [], remainder: '' };
  }

  const sentences = [];
  let lastIndex = 0;
  let match;
  while ((match = ASK_SPEAK_SENTENCE_REGEX.exec(source)) !== null) {
    const sentence = String(match[1] || '').trim();
    if (sentence) {
      sentences.push(sentence);
    }
    lastIndex = ASK_SPEAK_SENTENCE_REGEX.lastIndex;
  }

  let remainder = source.slice(lastIndex);
  if (flushRemainder && remainder.trim()) {
    sentences.push(remainder.trim());
    remainder = '';
  }

  ASK_SPEAK_SENTENCE_REGEX.lastIndex = 0;
  return { sentences, remainder };
}

function clampAskText(text, maxChars) {
  const source = typeof text === 'string' ? text : '';
  const clean = source.trim();
  if (!clean || clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 3)).trim()}...`;
}

function truncateAskTurnText(text, {
  maxChars = ASK_TURN_CHAR_LIMIT,
  headChars = ASK_TURN_HEAD_CHAR_LIMIT,
  tailChars = ASK_TURN_TAIL_CHAR_LIMIT,
} = {}) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;

  const safeHead = Math.max(0, Math.min(headChars, maxChars));
  const safeTail = Math.max(0, Math.min(tailChars, maxChars - safeHead));
  const head = clean.slice(0, safeHead).trim();
  const tail = clean.slice(-safeTail).trim();
  if (!tail) return clampAskText(head, maxChars);
  return `${head}\n...\n${tail}`;
}

function tokenizeForRetrieval(text) {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];

  return clean
    .split(' ')
    .filter((token) => token.length >= 3 && !ASK_STOPWORDS.has(token));
}

function computeTermFrequency(tokens = []) {
  const tf = new Map();
  const safe = Array.isArray(tokens) ? tokens : [];
  if (!safe.length) return tf;
  safe.forEach((token) => {
    tf.set(token, (tf.get(token) || 0) + 1);
  });
  const total = safe.length;
  Array.from(tf.keys()).forEach((token) => {
    tf.set(token, tf.get(token) / total);
  });
  return tf;
}

function cosineSimilarityFromMaps(vecA = new Map(), vecB = new Map()) {
  if (!vecA.size || !vecB.size) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  vecA.forEach((value) => {
    normA += value * value;
  });
  vecB.forEach((value) => {
    normB += value * value;
  });
  if (normA <= 0 || normB <= 0) return 0;

  vecA.forEach((value, token) => {
    dot += value * (vecB.get(token) || 0);
  });
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function buildAskTurns(messages = []) {
  const source = Array.isArray(messages) ? messages : [];
  const turns = [];
  let currentTurn = null;

  const flushTurn = () => {
    if (!currentTurn) return;
    turns.push({
      ...currentTurn,
      text: currentTurn.lines.join('\n'),
    });
    currentTurn = null;
  };

  source.forEach((message, index) => {
    const role = message && message.role === 'assistant' ? 'assistant' : 'user';
    const text = String(message && message.text ? message.text : '').trim();
    if (!text) return;

    const createdAtRaw = Number(message && message.createdAt ? message.createdAt : Date.now());
    const createdAt = Number.isFinite(createdAtRaw) ? createdAtRaw : Date.now();
    const messageId = message && typeof message.id === 'string' && message.id
      ? message.id
      : `msg-${createdAt}-${index}`;

    if (role === 'user' || !currentTurn) {
      flushTurn();
      currentTurn = {
        id: `turn-${messageId}`,
        userMessageId: messageId,
        createdAt,
        messageIds: [messageId],
        lines: [`User: ${text}`],
      };
      return;
    }

    currentTurn.messageIds.push(messageId);
    currentTurn.lines.push(`Assistant: ${text}`);
  });
  flushTurn();

  return turns.map((turn, index) => ({
    ...turn,
    index,
  }));
}

function scoreTurns(question, turns = []) {
  const safeTurns = Array.isArray(turns) ? turns : [];
  if (!safeTurns.length) return [];

  const questionTokens = tokenizeForRetrieval(question);
  const questionTokenSet = new Set(questionTokens);
  const turnTokens = safeTurns.map((turn) => tokenizeForRetrieval(turn.text));
  const docFrequency = new Map();

  turnTokens.forEach((tokens) => {
    const uniqueTokens = new Set(tokens);
    uniqueTokens.forEach((token) => {
      docFrequency.set(token, (docFrequency.get(token) || 0) + 1);
    });
  });

  const docCount = safeTurns.length;
  const idf = (token) => {
    const df = docFrequency.get(token) || 0;
    return Math.log((1 + docCount) / (1 + df)) + 1;
  };

  const questionTf = computeTermFrequency(questionTokens);
  const questionVec = new Map();
  questionTf.forEach((value, token) => {
    questionVec.set(token, value * idf(token));
  });

  return safeTurns.map((turn, index) => {
    const tokens = turnTokens[index];
    const turnTf = computeTermFrequency(tokens);
    const turnVec = new Map();
    turnTf.forEach((value, token) => {
      turnVec.set(token, value * idf(token));
    });

    const cosineSim = cosineSimilarityFromMaps(questionVec, turnVec);
    let overlapCount = 0;
    if (questionTokenSet.size > 0) {
      questionTokenSet.forEach((token) => {
        if (turnTf.has(token)) overlapCount += 1;
      });
    }
    const keywordOverlapRatio = questionTokenSet.size > 0
      ? overlapCount / questionTokenSet.size
      : 0;
    const ageTurns = Math.max(0, (safeTurns.length - 1) - index);
    const recencyDecay = Math.exp(-(ageTurns / 6));
    const score = (cosineSim * 0.55) + (keywordOverlapRatio * 0.30) + (recencyDecay * 0.15);

    return {
      ...turn,
      cosineSim,
      keywordOverlapRatio,
      recencyDecay,
      score,
    };
  });
}

function formatAskTurnEntry(turn, { maxChars = ASK_TURN_CHAR_LIMIT, includeScore = false } = {}) {
  if (!turn || typeof turn.text !== 'string') return null;
  const truncated = truncateAskTurnText(turn.text, {
    maxChars,
    headChars: Math.min(ASK_TURN_HEAD_CHAR_LIMIT, maxChars),
    tailChars: Math.min(ASK_TURN_TAIL_CHAR_LIMIT, Math.max(0, maxChars - Math.min(ASK_TURN_HEAD_CHAR_LIMIT, maxChars))),
  });
  if (!truncated) return null;

  const scorePart = includeScore && Number.isFinite(turn.score)
    ? ` | score=${turn.score.toFixed(3)}`
    : '';
  const promptText = `[${turn.id}${scorePart}]\n${truncated}`;
  return {
    id: turn.id,
    score: Number.isFinite(turn.score) ? turn.score : 0,
    promptText,
    rawText: truncated,
    charCount: promptText.length,
  };
}

function selectAskContextTurns({
  question,
  messages,
  rollingSummary = '',
}) {
  const turns = buildAskTurns(messages);
  const scoredTurns = scoreTurns(question, turns);
  const recentTurns = scoredTurns.slice(-ASK_RECENT_TURN_LIMIT);
  const recentIds = new Set(recentTurns.map((turn) => turn.id));
  const relevantTurns = scoredTurns
    .filter((turn) => !recentIds.has(turn.id) && turn.score >= ASK_RELEVANCE_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, ASK_RELEVANT_TURN_LIMIT)
    .sort((a, b) => a.index - b.index);

  const summaryText = clampAskText(rollingSummary, ASK_SUMMARY_CHAR_LIMIT);
  let remainingBudget = ASK_PRIOR_CONTEXT_CHAR_BUDGET;
  if (summaryText) {
    remainingBudget -= (`Thread summary:\n${summaryText}\n\n`).length;
  }
  remainingBudget = Math.max(0, remainingBudget);

  const packedRelevant = [];
  relevantTurns.forEach((turn) => {
    if (remainingBudget < 80) return;
    const maxChars = Math.max(120, Math.min(ASK_TURN_CHAR_LIMIT, remainingBudget - 24));
    const entry = formatAskTurnEntry(turn, { maxChars, includeScore: true });
    if (!entry) return;
    packedRelevant.push(entry);
    remainingBudget -= (entry.charCount + 2);
  });

  const packedRecent = [];
  recentTurns.forEach((turn) => {
    if (remainingBudget < 80) return;
    const maxChars = Math.max(120, Math.min(ASK_TURN_CHAR_LIMIT, remainingBudget - 24));
    const entry = formatAskTurnEntry(turn, { maxChars, includeScore: false });
    if (!entry) return;
    packedRecent.push(entry);
    remainingBudget -= (entry.charCount + 2);
  });

  const scoresByTurnId = {};
  scoredTurns.forEach((turn) => {
    scoresByTurnId[turn.id] = Number(turn.score.toFixed(6));
  });

  const selectedTurnIds = Array.from(new Set([
    ...packedRelevant.map((entry) => entry.id),
    ...packedRecent.map((entry) => entry.id),
  ]));
  const contextCharCount = ASK_PRIOR_CONTEXT_CHAR_BUDGET - remainingBudget;

  return {
    summaryText,
    packedRelevant,
    packedRecent,
    selectedTurnIds,
    scoresByTurnId,
    contextCharCount,
    totalTurnCount: turns.length,
  };
}

function buildFallbackAskContext({
  messages,
  rollingSummary = '',
}) {
  const turns = buildAskTurns(messages);
  const recentTurns = turns.slice(-ASK_RECENT_TURN_LIMIT);
  const summaryText = clampAskText(rollingSummary, ASK_SUMMARY_CHAR_LIMIT);
  const packedRecent = recentTurns
    .map((turn) => formatAskTurnEntry(turn, { maxChars: ASK_TURN_CHAR_LIMIT, includeScore: false }))
    .filter(Boolean);

  const selectedTurnIds = packedRecent.map((entry) => entry.id);
  let contextCharCount = 0;
  if (summaryText) contextCharCount += summaryText.length;
  packedRecent.forEach((entry) => { contextCharCount += entry.charCount; });

  return {
    summaryText,
    packedRelevant: [],
    packedRecent,
    selectedTurnIds,
    scoresByTurnId: {},
    contextCharCount,
    totalTurnCount: turns.length,
    isFallback: true,
  };
}

function resolveGlobalAskContextCharLimit(route = {}) {
  if (route && route.mode === 'pro') {
    const entry = getProBrandedLlmModel(route.modelAlias || '');
    const tokens = Number(entry && entry.contextWindowTokens ? entry.contextWindowTokens : 0);
    if (Number.isFinite(tokens) && tokens > 0) {
      return Math.max(
        GLOBAL_ASK_DEFAULT_CONTEXT_CHAR_LIMIT,
        Math.floor(tokens * GLOBAL_ASK_APPROX_CHARS_PER_TOKEN)
      );
    }
  }
  return GLOBAL_ASK_DEFAULT_CONTEXT_CHAR_LIMIT;
}

function normalizeGlobalAskContextSelection(selection = {}) {
  const rawKind = String(selection && selection.kind ? selection.kind : '').trim().toLowerCase();
  const rawId = String(selection && selection.id ? selection.id : '').trim();
  if (rawKind === 'recording') {
    return { kind: 'recording', id: rawId || '' };
  }
  if (rawKind === 'note') {
    return { kind: 'note', id: rawId || '' };
  }
  if (rawKind === 'folder') {
    return { kind: 'folder', id: rawId || '' };
  }
  return { kind: 'all_recordings' };
}

function normalizeGlobalAskModelSelection(selection = {}) {
  const rawMode = String(selection && selection.mode ? selection.mode : '').trim().toLowerCase();
  if (rawMode === 'local') {
    return { mode: 'local' };
  }
  if (rawMode === 'byok') {
    return {
      mode: 'byok',
      provider: String(selection && selection.provider ? selection.provider : '').trim().toLowerCase(),
      model: String(selection && selection.model ? selection.model : '').trim(),
    };
  }
  if (rawMode === 'pro') {
    return {
      mode: 'pro',
      modelAlias: normalizeProLlmModelAlias(selection && selection.modelAlias ? selection.modelAlias : ''),
    };
  }
  return { mode: 'auto' };
}

function normalizeGlobalAskHistoryMessages(history = []) {
  const source = Array.isArray(history) ? history : [];
  const normalized = source
    .map((entry, index) => {
      const role = entry && entry.role === 'assistant' ? 'assistant' : 'user';
      const content = String(entry && entry.content ? entry.content : '').trim();
      const createdAtRaw = Number(entry && entry.createdAt ? entry.createdAt : Date.now() + index);
      return {
        role,
        content,
        createdAt: Number.isFinite(createdAtRaw) ? createdAtRaw : Date.now() + index,
      };
    })
    .filter((entry) => entry.content.length > 0)
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  return normalized.slice(-GLOBAL_ASK_HISTORY_TURN_LIMIT);
}

function buildGlobalAskPrompt({ question }) {
  return [
    'You are answering questions over the user\'s private knowledge base (recordings, notes, and folders).',
    '',
    'Behavior:',
    '1. Use the provided context as the primary source of truth.',
    '2. If context is missing or incomplete, say so directly before inferring.',
    '3. Clearly label inferred statements with "Inference:".',
    '4. Prefer concise, practical responses with bullets when helpful.',
    '5. Preserve nuance and uncertainty instead of overconfident claims.',
    '',
    `Current user question:\n${question}`,
  ].join('\n');
}

function buildGlobalAskHistoryText(history = []) {
  const source = Array.isArray(history) ? history : [];
  if (!source.length) return 'None.';

  let remainingChars = GLOBAL_ASK_HISTORY_CHAR_LIMIT;
  const lines = [];
  source.slice(-GLOBAL_ASK_HISTORY_TURN_LIMIT).forEach((entry) => {
    if (remainingChars < 40) return;
    const prefix = entry.role === 'assistant' ? 'Assistant' : 'User';
    const maxForTurn = Math.max(20, Math.min(800, remainingChars - (prefix.length + 4)));
    const clipped = truncateAskTurnText(entry.content, {
      maxChars: maxForTurn,
      headChars: Math.floor(maxForTurn * 0.68),
      tailChars: Math.floor(maxForTurn * 0.26),
    });
    if (!clipped) return;
    const line = `${prefix}: ${clipped}`;
    lines.push(line);
    remainingChars -= (line.length + 1);
  });

  return lines.length ? lines.join('\n') : 'None.';
}

function formatGlobalAskDate(timestamp) {
  const parsed = Number(timestamp || 0);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 'Unknown date';
  }
  return new Date(parsed).toLocaleString();
}

function buildGlobalAskRecordingSection(
  recording = {},
  { transcriptLimit = GLOBAL_ASK_RECORDING_EXCERPT_LIMIT } = {}
) {
  const title = String(recording.title || '').trim() || 'Untitled recording';
  const summary = clampAskText(String(recording.summary || '').trim(), 1100);
  const transcriptExcerpt = truncateAskTurnText(String(recording.transcript || '').trim(), {
    maxChars: transcriptLimit,
    headChars: Math.floor(transcriptLimit * 0.65),
    tailChars: Math.floor(transcriptLimit * 0.28),
  });

  return [
    `### Recording: ${title}`,
    `- Recorded: ${formatGlobalAskDate(recording.createdAt)}`,
    summary ? `- Summary:\n${summary}` : '- Summary: Not available.',
    transcriptExcerpt ? `- Transcript excerpt:\n${transcriptExcerpt}` : '- Transcript excerpt: Not available.',
  ].join('\n');
}

function buildGlobalAskNoteSection(
  note = {},
  { folderName = '', recordingsById = new Map(), noteLimit = GLOBAL_ASK_NOTE_EXCERPT_LIMIT } = {}
) {
  const title = String(note.title || '').trim() || 'Untitled note';
  const noteText = truncateAskTurnText(String(note.text || '').trim(), {
    maxChars: noteLimit,
    headChars: Math.floor(noteLimit * 0.7),
    tailChars: Math.floor(noteLimit * 0.24),
  });
  const sourceRecordingIds = Array.isArray(note.sourceRecordingIds) ? note.sourceRecordingIds : [];
  const sourceRecordingTitles = sourceRecordingIds
    .map((recordingId) => recordingsById.get(recordingId))
    .filter(Boolean)
    .slice(0, 4)
    .map((recording) => String(recording.title || '').trim() || 'Untitled recording');
  const sourceLine = sourceRecordingTitles.length
    ? sourceRecordingTitles.join(', ')
    : 'None linked';

  return [
    `### Note: ${title}`,
    `- Folder: ${folderName || 'Loose note'}`,
    `- Updated: ${formatGlobalAskDate(note.lastModified || note.updatedAt || note.createdAt)}`,
    `- Linked recordings: ${sourceLine}`,
    noteText ? `- Note excerpt:\n${noteText}` : '- Note excerpt: Not available.',
  ].join('\n');
}

function buildGlobalAskContextBundle({
  selection,
  contextCharLimit = GLOBAL_ASK_DEFAULT_CONTEXT_CHAR_LIMIT,
  recordings = [],
  notes = [],
  folders = [],
} = {}) {
  const normalizedSelection = normalizeGlobalAskContextSelection(selection || {});
  const sortedRecordings = Array.isArray(recordings) ? recordings.slice() : [];
  const sortedNotes = Array.isArray(notes) ? notes.slice() : [];
  sortedNotes.sort((a, b) => Number(b.lastModified || b.updatedAt || b.createdAt || 0) - Number(a.lastModified || a.updatedAt || a.createdAt || 0));
  const safeFolders = Array.isArray(folders) ? folders : [];
  const foldersById = new Map(
    safeFolders.map((folder) => [String(folder.id || ''), String(folder.name || '').trim() || 'Untitled folder'])
  );
  const recordingsById = new Map(
    sortedRecordings.map((recording) => [String(recording.id || ''), recording])
  );

  const safeContextCharLimit = Math.max(2000, Math.floor(Number(contextCharLimit) || GLOBAL_ASK_DEFAULT_CONTEXT_CHAR_LIMIT));
  const largeWindowMode = safeContextCharLimit > (GLOBAL_ASK_DEFAULT_CONTEXT_CHAR_LIMIT * 4);
  const allRecordingsLimit = largeWindowMode ? 64 : GLOBAL_ASK_ALL_RECORDINGS_LIMIT;
  const folderNotesLimit = largeWindowMode ? 96 : GLOBAL_ASK_FOLDER_NOTES_LIMIT;
  const recordingExcerptLimit = largeWindowMode ? 120000 : GLOBAL_ASK_RECORDING_EXCERPT_LIMIT;
  const noteExcerptLimit = largeWindowMode ? 64000 : GLOBAL_ASK_NOTE_EXCERPT_LIMIT;

  let scopeLabel = 'All recordings';
  let sections = [];

  if (normalizedSelection.kind === 'recording' && normalizedSelection.id) {
    const target = recordingsById.get(normalizedSelection.id);
    if (target) {
      scopeLabel = `Recording: ${String(target.title || '').trim() || 'Untitled recording'}`;
      sections = [buildGlobalAskRecordingSection(target, { transcriptLimit: recordingExcerptLimit })];
    }
  } else if (normalizedSelection.kind === 'note' && normalizedSelection.id) {
    const target = sortedNotes.find((entry) => String(entry.id || '') === normalizedSelection.id);
    if (target) {
      const folderName = foldersById.get(String(target.folderId || '')) || '';
      scopeLabel = `Note: ${String(target.title || '').trim() || 'Untitled note'}`;
      sections = [buildGlobalAskNoteSection(target, {
        folderName,
        recordingsById,
        noteLimit: noteExcerptLimit,
      })];
    }
  } else if (normalizedSelection.kind === 'folder' && normalizedSelection.id) {
    const folderName = foldersById.get(normalizedSelection.id) || 'Untitled folder';
    const folderNotes = sortedNotes
      .filter((entry) => String(entry.folderId || '') === normalizedSelection.id)
      .slice(0, folderNotesLimit);
    scopeLabel = `Folder: ${folderName}`;
    sections = folderNotes.map((entry) => buildGlobalAskNoteSection(entry, {
      folderName,
      recordingsById,
      noteLimit: noteExcerptLimit,
    }));
  }

  if (!sections.length) {
    const fallbackRecordings = sortedRecordings.slice(0, allRecordingsLimit);
    sections = fallbackRecordings.map((entry) => buildGlobalAskRecordingSection(entry, {
      transcriptLimit: recordingExcerptLimit,
    }));
    scopeLabel = 'All recordings';
  }

  let contextText = sections.join('\n\n');
  let wasTruncated = false;
  if (!contextText.trim()) {
    contextText = 'No context was available.';
  }
  if (contextText.length > safeContextCharLimit) {
    const headChars = Math.max(1200, safeContextCharLimit - 180);
    contextText = `${contextText.slice(0, headChars).trim()}\n\n[Context truncated to fit request limits.]`;
    wasTruncated = true;
  }

  return {
    selection: normalizedSelection,
    scopeLabel,
    contextText,
    itemCount: sections.length,
    contextCharCount: contextText.length,
    wasTruncated,
  };
}

function buildGlobalAskSelectedText({ contextBundle, history }) {
  const safeBundle = contextBundle && typeof contextBundle === 'object'
    ? contextBundle
    : { scopeLabel: 'All recordings', contextText: 'No context was available.' };
  const historyText = buildGlobalAskHistoryText(history);
  return [
    `Context scope: ${safeBundle.scopeLabel || 'All recordings'}`,
    '',
    'Knowledge context:',
    safeBundle.contextText || 'No context was available.',
    '',
    'Conversation history:',
    historyText,
  ].join('\n');
}

function buildGlobalAskMessages({ question, selectedText }) {
  return [
    {
      role: 'system',
      content: 'You are a context-grounded assistant for notes and recordings. Use provided context first, mark inferred statements clearly, and be concise.',
    },
    {
      role: 'user',
      content: `${buildGlobalAskPrompt({ question })}\n\n${selectedText}`,
    },
  ];
}

async function runByokGlobalAsk({
  provider,
  apiKey,
  model,
  question,
  selectedText,
  requestJson,
  runByokAnthropicCompletion,
  runByokGeminiCompletion,
  anthropicAgentModel,
  geminiAgentModel,
  groqAgentModel,
  openaiAgentModel,
  extractMessageContent,
  byokController,
} = {}) {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new Error(`Missing BYOK API key for ${provider}`);
  }

  const messages = buildGlobalAskMessages({ question, selectedText });

  if (byokController && typeof byokController.complete === 'function') {
    const result = await byokController.complete({
      provider,
      apiKey,
      model,
      messages,
      maxTokens: 2048,
    });
    if (!result.text) throw new Error(`${provider} global ask response did not include text output`);
    return result.text;
  }

  if (provider === 'anthropic') {
    return runByokAnthropicCompletion({
      requestJson,
      apiKey,
      model: model || anthropicAgentModel,
      messages,
      errorLabel: 'global ask',
    });
  }

  if (provider === 'gemini') {
    return runByokGeminiCompletion({
      requestJson,
      apiKey,
      model: model || geminiAgentModel,
      messages,
      errorLabel: 'global ask',
    });
  }

  const endpoint = provider === 'groq'
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const selectedModel = model || (provider === 'groq' ? groqAgentModel : openaiAgentModel);
  const result = await requestJson({
    targetUrl: endpoint,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: {
      model: selectedModel,
      temperature: 0.2,
      messages,
    },
  });

  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error(`${provider} global ask request failed with status ${result.statusCode}`);
  }

  const text = extractMessageContent(result.payload);
  if (!text) {
    throw new Error(`${provider} global ask response did not include text output`);
  }
  return text;
}

async function runProGlobalAsk({
  question,
  selectedText,
  modelAlias,
  normalizeProLlmModelAlias,
  proRequestWithAutoRefresh,
  requestJson,
  capabilityIssueUrl,
  relayLlmTransformUrl,
  proLlmProviderId,
  proAskMaxTokens,
  extractApiErrorMessage,
  extractMessageContent,
} = {}) {
  const normalizedModelAlias = normalizeProLlmModelAlias(modelAlias);
  const capability = await proRequestWithAutoRefresh((jwt) => requestJson({
    targetUrl: capabilityIssueUrl,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
    body: {
      service: 'llm',
      action: 'transform',
      provider: proLlmProviderId,
      metadata: {
        intent: 'global_ask',
        actionType: 'global_ask',
        aiActionType: 'global_ask',
        modelAlias: normalizedModelAlias,
      },
    },
  }));

  if (capability.statusCode < 200 || capability.statusCode >= 300) {
    const capabilityError = extractApiErrorMessage(capability.payload);
    throw new Error(
      `Capability issue failed with status ${capability.statusCode}${capabilityError ? `: ${capabilityError}` : ''}`
    );
  }

  const capabilityToken = capability.payload && capability.payload.capability && capability.payload.capability.token;
  if (!capabilityToken) {
    throw new Error('Capability token missing in issue response');
  }

  const relay = await requestJson({
    targetUrl: relayLlmTransformUrl,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${capabilityToken}`,
    },
    body: {
      actionType: 'global_ask',
      question,
      selectedText,
      maxTokens: proAskMaxTokens,
      provider: proLlmProviderId,
      modelAlias: normalizedModelAlias,
    },
  });

  if (relay.statusCode < 200 || relay.statusCode >= 300) {
    const relayError = extractApiErrorMessage(relay.payload);
    throw new Error(
      `PRO relay global ask request failed with status ${relay.statusCode}${relayError ? `: ${relayError}` : ''}`
    );
  }

  const text = extractMessageContent(relay.payload);
  if (!text) {
    throw new Error('PRO relay global ask response did not include text output');
  }
  return text;
}

async function runLocalGlobalAsk({
  question,
  selectedText,
  runLocalPromptCompletion,
} = {}) {
  return runLocalPromptCompletion({
    prompt: buildGlobalAskPrompt({ question }),
    selectedText: selectedText || null,
  });
}

async function executeGlobalAsk({
  question,
  contextBundle,
  history,
  modelSelection,
  routeOverride = null,
  resolveGlobalAskRoute,
  getLlmRoutingPreview,
  runLocalGlobalAsk: runLocalAsk,
  runProGlobalAsk: runProAsk,
  runByokGlobalAsk: runByokAsk,
  getByokApiKey,
  byokController,
} = {}) {
  const selectedText = buildGlobalAskSelectedText({ contextBundle, history });
  const route = routeOverride || resolveGlobalAskRoute(modelSelection || { mode: 'auto' });
  const providerOverride = route.mode === 'byok' ? route.provider : null;
  const plan = getLlmRoutingPreview({
    intent: 'global-ask',
    ...(providerOverride ? { providerOverride } : {}),
  });

  console.log(`[llm-router] global-ask adapter=${plan.adapter.id}, mode=${route.mode}, provider=${route.provider}`);

  if (route.mode === 'local') {
    const text = await runLocalAsk({ question, selectedText });
    return { text, route, selectedTextChars: selectedText.length };
  }
  if (route.mode === 'pro') {
    const text = await runProAsk({
      question,
      selectedText,
      modelAlias: route.modelAlias,
    });
    return { text, route, selectedTextChars: selectedText.length };
  }

  const apiKey = getByokApiKey(route.provider);
  const text = await runByokAsk({
    provider: route.provider,
    apiKey,
    model: route.model,
    question,
    selectedText,
  });
  return { text, route, selectedTextChars: selectedText.length };
}

function createGlobalAskController({
  resolveGlobalAskRoute,
  getLlmRoutingPreview,
  runLocalPromptCompletion,
  getByokApiKey,
  byokController,
  requestJson,
  runByokAnthropicCompletion,
  runByokGeminiCompletion,
  anthropicAgentModel,
  geminiAgentModel,
  groqAgentModel,
  openaiAgentModel,
  normalizeProLlmModelAlias,
  proRequestWithAutoRefresh,
  capabilityIssueUrl,
  relayLlmTransformUrl,
  proLlmProviderId,
  proAskMaxTokens,
  extractApiErrorMessage,
  extractMessageContent,
} = {}) {
  async function controllerRunByokGlobalAsk({ provider, apiKey, model, question, selectedText }) {
    return runByokGlobalAsk({
      provider,
      apiKey,
      model,
      question,
      selectedText,
      requestJson,
      runByokAnthropicCompletion,
      runByokGeminiCompletion,
      anthropicAgentModel,
      geminiAgentModel,
      groqAgentModel,
      openaiAgentModel,
      extractMessageContent,
      byokController,
    });
  }

  async function controllerRunProGlobalAsk({ question, selectedText, modelAlias }) {
    return runProGlobalAsk({
      question,
      selectedText,
      modelAlias,
      normalizeProLlmModelAlias,
      proRequestWithAutoRefresh,
      requestJson,
      capabilityIssueUrl,
      relayLlmTransformUrl,
      proLlmProviderId,
      proAskMaxTokens,
      extractApiErrorMessage,
      extractMessageContent,
    });
  }

  async function controllerRunLocalGlobalAsk({ question, selectedText }) {
    return runLocalGlobalAsk({
      question,
      selectedText,
      runLocalPromptCompletion,
    });
  }

  async function controllerExecuteGlobalAsk({
    question,
    contextBundle,
    history,
    modelSelection,
    routeOverride = null,
  }) {
    return executeGlobalAsk({
      question,
      contextBundle,
      history,
      modelSelection,
      routeOverride,
      resolveGlobalAskRoute,
      getLlmRoutingPreview,
      runLocalGlobalAsk: controllerRunLocalGlobalAsk,
      runProGlobalAsk: controllerRunProGlobalAsk,
      runByokGlobalAsk: controllerRunByokGlobalAsk,
      getByokApiKey,
      byokController,
    });
  }

  return {
    executeGlobalAsk: controllerExecuteGlobalAsk,
    runByokGlobalAsk: controllerRunByokGlobalAsk,
    runLocalGlobalAsk: controllerRunLocalGlobalAsk,
    runProGlobalAsk: controllerRunProGlobalAsk,
  };
}

module.exports = {
  GLOBAL_ASK_APPROX_CHARS_PER_TOKEN,
  GLOBAL_ASK_DEFAULT_CONTEXT_CHAR_LIMIT,
  buildAskTurns,
  buildFallbackAskContext,
  buildGlobalAskContextBundle,
  buildGlobalAskHistoryText,
  buildGlobalAskMessages,
  buildGlobalAskNoteSection,
  buildGlobalAskPrompt,
  buildGlobalAskRecordingSection,
  buildGlobalAskSelectedText,
  clampAskText,
  computeTermFrequency,
  cosineSimilarityFromMaps,
  createGlobalAskController,
  formatAskTurnEntry,
  formatGlobalAskDate,
  normalizeGlobalAskContextSelection,
  normalizeGlobalAskHistoryMessages,
  normalizeGlobalAskModelSelection,
  resolveGlobalAskContextCharLimit,
  executeGlobalAsk,
  runByokGlobalAsk,
  runLocalGlobalAsk,
  runProGlobalAsk,
  scoreTurns,
  selectAskContextTurns,
  splitAskSpeakableSentences,
  tokenizeForRetrieval,
  truncateAskTurnText,
};
