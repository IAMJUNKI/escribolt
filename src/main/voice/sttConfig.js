const DEEPGRAM_BATCH_MODEL_NOVA3 = 'nova-3';
const DEEPGRAM_BATCH_LANGUAGE_MULTILINGUAL = 'multi';
const PRO_STT_MODEL = DEEPGRAM_BATCH_MODEL_NOVA3;
const PRO_STT_LANGUAGE = DEEPGRAM_BATCH_LANGUAGE_MULTILINGUAL;
const DEEPGRAM_NOVA3_STREAMING_MODEL = 'nova-3';
const DEEPGRAM_NOVA3_STREAMING_ENDPOINT = 'wss://api.deepgram.com/v1/listen';
const STT_STREAMING_PROFILE_MULTILINGUAL = 'nova3-multilingual';
const STT_STREAMING_PROFILE_MONOLINGUAL = 'nova3-monolingual';
const DEFAULT_STREAMING_KEYTERMS = ['Escribolt'];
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
  return normalized.slice(0, 100);
}

function resolveKeytermsForStreaming(aiEngineSettings = {}) {
  return normalizeSttKeyterms([
    ...DEFAULT_STREAMING_KEYTERMS,
    ...(Array.isArray(aiEngineSettings.sttKeyterms) ? aiEngineSettings.sttKeyterms : []),
  ], [
    ...(Array.isArray(aiEngineSettings.sttFluxKeyterms) ? aiEngineSettings.sttFluxKeyterms : []),
  ]);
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

function resolveLocalWhisperLanguageForSettings(aiEngineSettings = {}, defaultNova3Language = 'en') {
  if (normalizeLocalSttLanguageMode(aiEngineSettings.localSttLanguageMode) !== 'fixed') {
    return null;
  }
  const fallbackLanguage = normalizeNova3LanguageCode(defaultNova3Language) || 'en';
  const language = normalizeNova3LanguageCode(aiEngineSettings.localSttLanguage) || fallbackLanguage;
  return language ? language.split('-')[0] : null;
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
  NOVA3_MONOLINGUAL_LANGUAGE_CODES,
  PRO_STT_LANGUAGE,
  PRO_STT_MODEL,
  STT_STREAMING_PROFILE_MONOLINGUAL,
  STT_STREAMING_PROFILE_MULTILINGUAL,
  normalizeLegacyFluxLanguageCode,
  normalizeLegacyFluxLanguageHints,
  normalizeLocalSttLanguageMode,
  normalizeNova3LanguageCode,
  normalizeSttKeyterms,
  normalizeSttStreamingProfile,
  normalizeTempDeepgramResponse,
  isCachedDeepgramCredentialValid,
  resolveDeepgramBatchLanguage,
  resolveDefaultNova3Language,
  resolveKeytermsForStreaming,
  resolveLocalWhisperLanguageForSettings,
  resolveNova3StreamingConfigForSettings,
};
