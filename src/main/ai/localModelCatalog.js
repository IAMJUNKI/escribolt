/**
 * On-device models the user can download, choose and remove in Settings > On-device models.
 *
 * Ids are what settings store (`model` for the local AI model, `localSttModel` for the
 * speech model) and match backend/local_models.py, which only knows the repos.
 * Sizes come from the Hugging Face repos. Speeds were measured through Escribolt's
 * backend on an M4 Mac with 16 GB (10-70 s dictations; summaries of a 280-word
 * transcript). English error rates are from the Open ASR Leaderboard.
 */

// The 25 languages Parakeet TDT 0.6B v3 transcribes (NVIDIA model card).
const PARAKEET_LANGUAGES = [
  'bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it',
  'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk',
];

const LOCAL_STT_MODELS = [
  {
    id: 'parakeet-v3',
    kind: 'stt',
    label: 'Parakeet TDT 0.6B v3',
    shortLabel: 'Parakeet',
    path: 'mlx-community/parakeet-tdt-0.6b-v3',
    vendor: 'NVIDIA',
    downloadBytes: 2509044141,
    // One line under the name in Settings: what it is good at and its catch.
    summary: 'Fastest. Ignores your dictionary words, and may slip into English on mixed speech.',
    // Same labels, in the same order, for every speech model: they are the table's columns.
    stats: [
      { label: 'Speed', value: '≈50× real time' },
      { label: 'Languages', value: '25 European' },
      { label: 'English errors', value: '6.3%' },
    ],
    languages: PARAKEET_LANGUAGES,
    supportsLanguagePick: false,
    supportsVocabularyHints: false,
  },
  {
    id: 'whisper-turbo',
    kind: 'stt',
    label: 'Whisper Large v3 Turbo',
    shortLabel: 'Whisper',
    path: 'mlx-community/whisper-large-v3-turbo-4bit',
    vendor: 'OpenAI',
    downloadBytes: 464282421,
    summary: 'Most languages, smallest download. Uses your dictionary words to spell names right.',
    stats: [
      { label: 'Speed', value: '≈10× real time' },
      { label: 'Languages', value: '99' },
      { label: 'English errors', value: '7.8%' },
    ],
    languages: null,
    supportsLanguagePick: true,
    supportsVocabularyHints: true,
  },
];

const LOCAL_LLM_MODELS = [
  {
    id: 'qwen35',
    kind: 'llm',
    label: 'Qwen 3.5 4B',
    shortLabel: 'Qwen 3.5',
    path: 'mlx-community/Qwen3.5-4B-MLX-4bit',
    vendor: 'Alibaba',
    downloadBytes: 3061132920,
    recommended: true,
    summary: 'Newest, fastest and lightest. Reads a long meeting in one pass.',
    stats: [
      { label: 'Speed', value: '≈31 tokens/s' },
      { label: 'Languages', value: '201' },
      { label: 'Context', value: '262K tokens' },
    ],
  },
  {
    id: 'qwen',
    kind: 'llm',
    label: 'Qwen 2.5 7B',
    shortLabel: 'Qwen 2.5',
    path: 'mlx-community/Qwen2.5-7B-Instruct-4bit',
    vendor: 'Alibaba',
    downloadBytes: 4295889861,
    summary: 'The previous default. Long meetings are summarized in parts.',
    stats: [
      { label: 'Speed', value: '≈20 tokens/s' },
      { label: 'Languages', value: '29+' },
      { label: 'Context', value: '32K tokens' },
    ],
  },
];

const DEFAULT_LOCAL_LLM_MODEL_ID = 'qwen35';
// What existing installs used before the choice existed; never changed under them.
const LEGACY_LOCAL_LLM_MODEL_ID = 'qwen';
// Whisper for everyone: Parakeet slipped into English on Spanish speech in testing.
const DEFAULT_LOCAL_STT_MODEL_ID = 'whisper-turbo';
// Models offered before and since dropped (Gemma 3 12B: too slow and heavy). A saved
// choice moves to the default; a copy still on disk is listed only so it can be removed.
const RETIRED_LOCAL_MODELS = [
  { id: 'gemma', kind: 'llm', label: 'Gemma 3 12B', shortLabel: 'Gemma 3', path: 'mlx-community/gemma-3-12b-it-qat-4bit' },
];
const RETIRED_LOCAL_LLM_MODEL_IDS = RETIRED_LOCAL_MODELS.filter((model) => model.kind === 'llm').map((model) => model.id);

const LOCAL_LLM_MODEL_IDS = LOCAL_LLM_MODELS.map((model) => model.id);
const LOCAL_STT_MODEL_IDS = LOCAL_STT_MODELS.map((model) => model.id);
const ALL_LOCAL_MODELS = [...LOCAL_STT_MODELS, ...LOCAL_LLM_MODELS];

function findLocalModel(id) {
  return ALL_LOCAL_MODELS.find((model) => model.id === id) || null;
}

function findRetiredLocalModel(id) {
  return RETIRED_LOCAL_MODELS.find((model) => model.id === id) || null;
}

function getLocalLlmModel(id) {
  return LOCAL_LLM_MODELS.find((model) => model.id === id)
    || LOCAL_LLM_MODELS.find((model) => model.id === DEFAULT_LOCAL_LLM_MODEL_ID);
}

function getLocalSttModel(id) {
  return LOCAL_STT_MODELS.find((model) => model.id === id)
    || LOCAL_STT_MODELS.find((model) => model.id === DEFAULT_LOCAL_STT_MODEL_ID);
}

function languageBase(locale) {
  return String(locale || '').trim().replace('_', '-').split('-')[0].toLowerCase();
}

/** True when the language picked for local speech is one Parakeet cannot transcribe. */
function isLanguageUnsupportedBySttModel(modelId, language) {
  const model = getLocalSttModel(modelId);
  const base = languageBase(language);
  if (!model || !Array.isArray(model.languages) || !base || base === 'auto') return false;
  return !model.languages.includes(base);
}

module.exports = {
  ALL_LOCAL_MODELS,
  DEFAULT_LOCAL_LLM_MODEL_ID,
  DEFAULT_LOCAL_STT_MODEL_ID,
  LEGACY_LOCAL_LLM_MODEL_ID,
  LOCAL_LLM_MODELS,
  LOCAL_LLM_MODEL_IDS,
  LOCAL_STT_MODELS,
  LOCAL_STT_MODEL_IDS,
  PARAKEET_LANGUAGES,
  RETIRED_LOCAL_LLM_MODEL_IDS,
  RETIRED_LOCAL_MODELS,
  findLocalModel,
  findRetiredLocalModel,
  getLocalLlmModel,
  getLocalSttModel,
  isLanguageUnsupportedBySttModel,
};
