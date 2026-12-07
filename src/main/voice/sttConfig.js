const DEEPGRAM_BATCH_MODEL_NOVA3 = 'nova-3';
const DEEPGRAM_BATCH_LANGUAGE_MULTILINGUAL = 'multi';
const PRO_STT_MODEL = DEEPGRAM_BATCH_MODEL_NOVA3;
const PRO_STT_LANGUAGE = DEEPGRAM_BATCH_LANGUAGE_MULTILINGUAL;
const DEEPGRAM_NOVA3_STREAMING_MODEL = 'nova-3';
const DEEPGRAM_NOVA3_STREAMING_ENDPOINT = 'wss://api.deepgram.com/v1/listen';
const STT_STREAMING_PROFILE_MULTILINGUAL = 'nova3-multilingual';
const STT_STREAMING_PROFILE_MONOLINGUAL = 'nova3-monolingual';
// Deepgram bills keyterm prompting per audio minute, so we only send the
// user's own vocabulary (no built-in default terms).
const DEFAULT_STREAMING_KEYTERMS = [];
// Nova-3 `language=multi` coverage (55 languages). Only these base codes are
// valid `language_hint` values; Deepgram rejects anything else with HTTP 400.
const NOVA3_MULTILINGUAL_LANGUAGE_CODES = [
  'af', 'ar', 'be', 'bn', 'bs', 'bg', 'ca', 'zh-HK', 'zh', 'hr', 'cs', 'da', 'nl', 'nl-BE', 'en', 'et',
  'fi', 'fr', 'gl', 'de', 'el', 'gu', 'he', 'hi', 'hu', 'id', 'it', 'ja', 'kn', 'ko', 'lv', 'lt', 'mk',
  'ms', 'mr', 'no', 'fa', 'pl', 'pt', 'ro', 'ru', 'sr', 'sk', 'sl', 'es', 'sv', 'tl', 'ta', 'te', 'th',
  'tr', 'uk', 'vi', 'xh', 'zu',
];
const NOVA3_MULTILINGUAL_LANGUAGE_CODE_LOOKUP = new Map(
  NOVA3_MULTILINGUAL_LANGUAGE_CODES.map((code) => [code.toLowerCase(), code])
);
const MAX_STT_LANGUAGE_HINTS = 5;
// Deepgram recommends 20-50 key terms; more dilutes the boost.
const MAX_STT_VOCABULARY_TERMS = 50;
// Live tests (Nov 2026): Nova-3 Korean monolingual returned empty transcripts
// when several key terms were sent. Skip cloud key terms there until verified;
// on-device vocabulary still applies.
const KEYTERM_UNSAFE_CLOUD_LANGUAGES = new Set(['ko']);
const MEETING_LANGUAGE_MODE_SHARED = 'shared';
const MEETING_LANGUAGE_MODE_AUTO = 'auto';
const NOVA3_MONOLINGUAL_LANGUAGE_CODES = [
  'ar', 'ar-AE', 'ar-SA', 'ar-QA', 'ar-KW', 'ar-SY', 'ar-LB', 'ar-PS', 'ar-JO', 'ar-EG', 'ar-SD', 'ar-TD',
  'ar-MA', 'ar-DZ', 'ar-TN', 'ar-IQ', 'ar-IR', 'be', 'bn', 'bs', 'bg', 'ca', 'zh-HK', 'zh', 'zh-CN',
  'zh-Hans', 'zh-TW', 'zh-Hant', 'hr', 'cs', 'da', 'da-DK', 'nl', 'en', 'en-US', 'en-AU', 'en-GB',
  'en-IN', 'en-NZ', 'et', 'fi', 'nl-BE', 'fr', 'fr-CA', 'de', 'de-CH', 'el', 'gu', 'gu-IN', 'he',
  'hi', 'hu', 'id', 'it', 'ja', 'kn', 'ko', 'ko-KR', 'lv', 'lt', 'mk', 'ms', 'mr', 'no', 'fa', 'pl',
  'pt', 'pt-BR', 'pt-PT', 'ro', 'ru', 'sr', 'sk', 'sl', 'es', 'es-419', 'sv', 'sv-SE', 'tl', 'ta',
  'te', 'th', 'th-TH', 'tr', 'uk', 'ur', 'vi',
];
const NOVA3_MONOLINGUAL_LANGUAGE_CODE_LOOKUP = new Map(
  NOVA3_MONOLINGUAL_LANGUAGE_CODES.map((code) => [code.toLowerCase(), code])
);
const DEEPGRAM_STREAMING_TARGET_CHUNK_MS = 90;
const DEEPGRAM_STREAMING_SAMPLE_RATE = 16000;
const DEEPGRAM_STREAMING_BYTES_PER_SAMPLE = 2;
const DEEPGRAM_STREAMING_TARGET_CHUNK_BYTES = Math.max(
  320,
  Math.floor((DEEPGRAM_STREAMING_SAMPLE_RATE * DEEPGRAM_STREAMING_BYTES_PER_SAMPLE * DEEPGRAM_STREAMING_TARGET_CHUNK_MS) / 1000)
);

function resolveDeepgramBatchLanguage(model = DEEPGRAM_BATCH_MODEL_NOVA3, language = null) {
  const explicitLanguage = typeof language === 'string' ? language.trim() : '';
  if (explicitLanguage) {
    return explicitLanguage;
  }
  const normalizedModel = String(model || '').trim().toLowerCase();
  return normalizedModel === DEEPGRAM_BATCH_MODEL_NOVA3
    ? DEEPGRAM_BATCH_LANGUAGE_MULTILINGUAL
    : null;
}

function normalizeSttKeyterms(rawKeyterms = [], legacyKeyterms = []) {
  const source = [
    ...(Array.isArray(rawKeyterms) ? rawKeyterms : []),
    ...(Array.isArray(legacyKeyterms) ? legacyKeyterms : []),
  ];
  const normalized = [];
  const seen = new Set();
  source.forEach((entry) => {
    const clean = String(entry || '').trim().replace(/\s+/g, ' ');
    if (!clean) return;
    const dedupeKey = clean.toLowerCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    normalized.push(clean);
  });
  return normalized.slice(0, MAX_STT_VOCABULARY_TERMS);
}

function normalizeMeetingLanguageMode(value = '') {
  return value === MEETING_LANGUAGE_MODE_AUTO ? MEETING_LANGUAGE_MODE_AUTO : MEETING_LANGUAGE_MODE_SHARED;
}

function isMeetingIntent(intent = '') {
  return intent === 'record' || intent === 'meeting-transcription';
}

function canSendCloudKeyterms(language = '') {
  const base = String(language || '').trim().toLowerCase().split('-')[0];
  return !KEYTERM_UNSAFE_CLOUD_LANGUAGES.has(base);
}

/**
 * One language + vocabulary plan shared by dictation and meetings, on cloud
 * (Deepgram Nova-3) and on this device (Whisper).
 *
 * - "One language" -> Nova-3 monolingual model for that language, and a fixed
 *   Whisper language locally.
 * - "Detect automatically" -> Nova-3 multilingual (`multi`, with optional
 *   preferred-language hints) and Whisper auto-detect locally.
 * - Meetings can opt out of a fixed language (`meetingLanguageMode: 'auto'`).
 */
function resolveSpeechPlanForSettings(aiEngineSettings = {}, {
  intent = 'transcription',
  defaultLanguage = 'en',
} = {}) {
  const forceAuto = isMeetingIntent(intent)
    && normalizeMeetingLanguageMode(aiEngineSettings.meetingLanguageMode) === MEETING_LANGUAGE_MODE_AUTO;
  const isSingleLanguage = !forceAuto
    && normalizeSttStreamingProfile(aiEngineSettings.sttStreamingProfile) === STT_STREAMING_PROFILE_MONOLINGUAL;
  const fallbackLanguage = normalizeNova3LanguageCode(defaultLanguage) || 'en';
  const cloudLanguage = isSingleLanguage
    ? (normalizeNova3LanguageCode(aiEngineSettings.sttNova3Language) || fallbackLanguage)
    : DEEPGRAM_BATCH_LANGUAGE_MULTILINGUAL;
  const vocabulary = normalizeSttKeyterms(aiEngineSettings.sttKeyterms, aiEngineSettings.sttFluxKeyterms);

  return {
    mode: isSingleLanguage ? 'single' : 'auto',
    cloudLanguage,
    languageHints: isSingleLanguage ? [] : normalizeSttLanguageHints(aiEngineSettings.sttLanguageHints),
    localLanguage: isSingleLanguage ? cloudLanguage.split('-')[0] : null,
    cloudKeyterms: canSendCloudKeyterms(cloudLanguage) ? vocabulary : [],
    vocabulary,
  };
}

function resolveKeytermsForStreaming(aiEngineSettings = {}) {
  const streamingLanguage = normalizeSttStreamingProfile(aiEngineSettings.sttStreamingProfile) === STT_STREAMING_PROFILE_MONOLINGUAL
    ? normalizeNova3LanguageCode(aiEngineSettings.sttNova3Language)
    : DEEPGRAM_BATCH_LANGUAGE_MULTILINGUAL;
  if (!canSendCloudKeyterms(streamingLanguage)) {
    return [];
  }
  return normalizeSttKeyterms([
    ...DEFAULT_STREAMING_KEYTERMS,
    ...(Array.isArray(aiEngineSettings.sttKeyterms) ? aiEngineSettings.sttKeyterms : []),
  ], [
    ...(Array.isArray(aiEngineSettings.sttFluxKeyterms) ? aiEngineSettings.sttFluxKeyterms : []),
  ]);
}

function normalizeSttLanguageHints(rawLanguageHints = []) {
  const source = Array.isArray(rawLanguageHints) ? rawLanguageHints : [];
  const normalized = [];
  const seen = new Set();
  source.forEach((entry) => {
    const raw = String(entry || '').trim().replace(/_/g, '-').toLowerCase();
    if (!raw) return;
    const code = NOVA3_MULTILINGUAL_LANGUAGE_CODE_LOOKUP.get(raw)
      || NOVA3_MULTILINGUAL_LANGUAGE_CODE_LOOKUP.get(raw.split('-')[0] || '');
    if (!code || seen.has(code)) return;
    seen.add(code);
    normalized.push(code);
  });
  return normalized.slice(0, MAX_STT_LANGUAGE_HINTS);
}

/**
 * Language hints only apply to Nova-3 multilingual (`language=multi`).
 */
function resolveLanguageHintsForSettings(aiEngineSettings = {}) {
  if (normalizeSttStreamingProfile(aiEngineSettings.sttStreamingProfile) !== STT_STREAMING_PROFILE_MULTILINGUAL) {
    return [];
  }
  return normalizeSttLanguageHints(aiEngineSettings.sttLanguageHints);
}

function normalizeLegacyFluxLanguageHints(rawLanguageHints = []) {
  const source = Array.isArray(rawLanguageHints) ? rawLanguageHints : [];
  const normalized = [];
  const seen = new Set();
  source.forEach((entry) => {
    const code = normalizeLegacyFluxLanguageCode(entry);
    if (!code || seen.has(code)) return;
    seen.add(code);
    normalized.push(code);
  });
  return normalized.slice(0, 10);
}

function normalizeLegacyFluxLanguageCode(code = '') {
  const normalized = String(code || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  if (!normalized) return '';
  const baseCode = normalized.split('-')[0] || '';
  if (!baseCode) return '';
  return ['en', 'es', 'fr', 'de', 'hi', 'ru', 'pt', 'ja', 'it', 'nl'].includes(baseCode) ? baseCode : '';
}

function normalizeSttStreamingProfile(value = '') {
  return value === STT_STREAMING_PROFILE_MONOLINGUAL
    ? STT_STREAMING_PROFILE_MONOLINGUAL
    : STT_STREAMING_PROFILE_MULTILINGUAL;
}

function normalizeNova3LanguageCode(code = '') {
  const normalized = String(code || '')
    .trim()
    .replace(/_/g, '-')
    .toLowerCase();
  if (!normalized) return '';

  const exact = NOVA3_MONOLINGUAL_LANGUAGE_CODE_LOOKUP.get(normalized);
  if (exact) {
    return exact;
  }

  const baseCode = normalized.split('-')[0] || '';
  return NOVA3_MONOLINGUAL_LANGUAGE_CODE_LOOKUP.get(baseCode) || '';
}

function resolveDefaultNova3Language(locale = '') {
  return normalizeNova3LanguageCode(locale) || 'en';
}

function resolveNova3StreamingConfigForSettings(aiEngineSettings = {}, defaultNova3Language = 'en') {
  const streamingProfile = normalizeSttStreamingProfile(aiEngineSettings.sttStreamingProfile);
  const fallbackLanguage = normalizeNova3LanguageCode(defaultNova3Language) || 'en';
  const language = streamingProfile === STT_STREAMING_PROFILE_MONOLINGUAL
    ? normalizeNova3LanguageCode(aiEngineSettings.sttNova3Language) || fallbackLanguage
    : 'multi';

  return {
    streamingProfile,
    languageHints: streamingProfile === STT_STREAMING_PROFILE_MULTILINGUAL
      ? normalizeSttLanguageHints(aiEngineSettings.sttLanguageHints)
      : [],
    model: typeof aiEngineSettings.sttModel === 'string' && aiEngineSettings.sttModel.trim()
      ? aiEngineSettings.sttModel.trim()
      : DEEPGRAM_NOVA3_STREAMING_MODEL,
    language,
    endpoint: DEEPGRAM_NOVA3_STREAMING_ENDPOINT,
  };
}

function normalizeLocalSttLanguageMode(value = '') {
  return value === 'fixed' ? 'fixed' : 'auto';
}

/**
 * Whisper language for on-device transcription: the shared "one language"
 * setting, or null (auto-detect).
 */
function resolveLocalWhisperLanguageForSettings(aiEngineSettings = {}, defaultNova3Language = 'en', { intent = 'transcription' } = {}) {
  return resolveSpeechPlanForSettings(aiEngineSettings, {
    intent,
    defaultLanguage: defaultNova3Language,
  }).localLanguage;
}

/**
 * One-time migration to the shared language setting. Older builds kept a
 * separate on-device language; if only that one was fixed, carry it over.
 */
function migrateSharedSpeechLanguage(aiEngineSettings = {}) {
  const profile = normalizeSttStreamingProfile(aiEngineSettings.sttStreamingProfile);
  if (profile === STT_STREAMING_PROFILE_MONOLINGUAL
    || normalizeLocalSttLanguageMode(aiEngineSettings.localSttLanguageMode) !== 'fixed') {
    return { ...aiEngineSettings };
  }
  const localLanguage = normalizeNova3LanguageCode(aiEngineSettings.localSttLanguage);
  if (!localLanguage) {
    return { ...aiEngineSettings };
  }
  return {
    ...aiEngineSettings,
    sttStreamingProfile: STT_STREAMING_PROFILE_MONOLINGUAL,
    sttNova3Language: localLanguage,
  };
}

function normalizeTempDeepgramResponse(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Temporary key response was empty');
  }

  const apiKey = payload.apiKey
    || payload.key
    || payload.token
    || payload.deepgramApiKey
    || payload.temporaryKey
    || null;
  if (!apiKey || typeof apiKey !== 'string') {
    throw new Error('Temporary key missing in response');
  }

  const expiresAt = payload.expiresAt || payload.expires_at || payload.exp || null;
  return {
    apiKey,
    expiresAt: expiresAt || null,
    provider: 'deepgram',
  };
}

function isCachedDeepgramCredentialValid(credential) {
  if (!credential || !credential.apiKey) return false;
  if (!credential.expiresAt) return true;

  let expires = NaN;
  if (typeof credential.expiresAt === 'number') {
    expires = credential.expiresAt > 1_000_000_000_000
      ? credential.expiresAt
      : credential.expiresAt * 1000;
  } else if (typeof credential.expiresAt === 'string') {
    expires = Date.parse(credential.expiresAt);
  }
  if (!Number.isFinite(expires)) return true;
  return Date.now() < (expires - 30_000);
}

module.exports = {
  DEEPGRAM_BATCH_LANGUAGE_MULTILINGUAL,
  DEEPGRAM_BATCH_MODEL_NOVA3,
  DEEPGRAM_NOVA3_STREAMING_ENDPOINT,
  DEEPGRAM_NOVA3_STREAMING_MODEL,
  DEEPGRAM_STREAMING_BYTES_PER_SAMPLE,
  DEEPGRAM_STREAMING_SAMPLE_RATE,
  DEEPGRAM_STREAMING_TARGET_CHUNK_BYTES,
  DEEPGRAM_STREAMING_TARGET_CHUNK_MS,
  DEFAULT_STREAMING_KEYTERMS,
  MAX_STT_LANGUAGE_HINTS,
  MAX_STT_VOCABULARY_TERMS,
  MEETING_LANGUAGE_MODE_AUTO,
  MEETING_LANGUAGE_MODE_SHARED,
  NOVA3_MONOLINGUAL_LANGUAGE_CODES,
  NOVA3_MULTILINGUAL_LANGUAGE_CODES,
  PRO_STT_LANGUAGE,
  PRO_STT_MODEL,
  STT_STREAMING_PROFILE_MONOLINGUAL,
  STT_STREAMING_PROFILE_MULTILINGUAL,
  normalizeLegacyFluxLanguageCode,
  normalizeLegacyFluxLanguageHints,
  normalizeLocalSttLanguageMode,
  normalizeNova3LanguageCode,
  canSendCloudKeyterms,
  migrateSharedSpeechLanguage,
  normalizeMeetingLanguageMode,
  normalizeSttKeyterms,
  normalizeSttLanguageHints,
  normalizeSttStreamingProfile,
  normalizeTempDeepgramResponse,
  isCachedDeepgramCredentialValid,
  resolveDeepgramBatchLanguage,
  resolveDefaultNova3Language,
  resolveKeytermsForStreaming,
  resolveLanguageHintsForSettings,
  resolveLocalWhisperLanguageForSettings,
  resolveSpeechPlanForSettings,
  resolveNova3StreamingConfigForSettings,
};
