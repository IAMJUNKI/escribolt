const {
  PRO_BRANDED_LLM_MODEL_LOOKUP,
  PRO_DEFAULT_LLM_MODEL_ALIAS,
  PRO_LLM_PROVIDER_ID,
} = require('../app/config');
const {
  createEmptyByokKeyMeta,
  normalizeByokLlmModel,
  normalizeByokLlmProvider,
  normalizeByokMetaMap,
  normalizeLlmProviderId,
} = require('./byokStore');
const {
  isCustomProviderId,
  normalizeCustomProviderDefinition,
} = require('../../../public/llm/providerRegistry');
const {
  STT_STREAMING_PROFILE_MONOLINGUAL,
  STT_STREAMING_PROFILE_MULTILINGUAL,
  normalizeLegacyFluxLanguageHints,
  normalizeLocalSttLanguageMode,
  normalizeNova3LanguageCode,
  normalizeSttKeyterms,
  normalizeSttStreamingProfile,
  resolveDefaultNova3Language,
  DEEPGRAM_BATCH_MODEL_NOVA3,
} = require('../voice/sttConfig');
const { toSlug } = require('../utils/format');

const DEFAULT_RECORDING_SUMMARY_LANGUAGE = 'en';
const SHORTCUT_DEFAULTS = {
  dictationHoldPreset: 'fn_hold',
  dictationHandsFreePreset: 'fn_space_toggle',
  quickNotePreset: 'ctrl_n',
  recordModePreset: 'ctrl_r',
};

const PROCESSING_MODE_DEFAULTS = {
  dictation: 'local',
  meetingTranscription: 'local',
  aiActions: 'local',
  summaries: 'local',
};
const PROCESSING_MODE_KEYS = ['dictation', 'meetingTranscription', 'aiActions', 'summaries'];

const DICTATION_HOLD_SHORTCUT_PRESETS = [
  { id: 'fn_hold', label: 'Fn/Globe hold', description: 'Hold Fn/Globe to talk, release to stop.' },
  { id: 'disabled', label: 'Disabled', description: 'Turn off hold-to-talk trigger.' },
];

const DICTATION_HANDS_FREE_SHORTCUT_PRESETS = [
  { id: 'fn_space_toggle', label: 'Fn+Space toggle', description: 'Press Fn+Space to start and press Fn to stop.' },
  { id: 'ctrl_space_toggle', label: 'Control+Space toggle', description: 'Press Control+Space to start and press again to stop.' },
  { id: 'cmd_ctrl_e_toggle', label: 'Command+Control+E toggle', description: 'Press Command+Control+E to start and press again to stop.' },
];

const QUICK_NOTE_SHORTCUT_PRESETS = [
  { id: 'ctrl_n', label: 'Control+N', description: 'Capture quick-note dictation.' },
  { id: 'fn_n_toggle', label: 'Fn/Globe + N', description: 'Press Fn/Globe + N to start a quick note, and press Fn to stop.' },
  { id: 'cmd_ctrl_n', label: 'Command+Control+N', description: 'Capture quick-note dictation.' },
  { id: 'cmd_shift_n', label: 'Command+Shift+N', description: 'Capture quick-note dictation.' },
  { id: 'opt_cmd_n', label: 'Option+Command+N', description: 'Capture quick-note dictation.' },
];

const RECORD_MODE_SHORTCUT_PRESETS = [
  { id: 'ctrl_r', label: 'Control+R', description: 'Toggle record mode capture.' },
  { id: 'fn_r_toggle', label: 'Fn/Globe + R', description: 'Press Fn/Globe + R to start record mode, and press Fn to stop.' },
  { id: 'cmd_ctrl_r', label: 'Command+Control+R', description: 'Toggle record mode capture.' },
  { id: 'cmd_shift_r', label: 'Command+Shift+R', description: 'Toggle record mode capture.' },
  { id: 'opt_cmd_r', label: 'Option+Command+R', description: 'Toggle record mode capture.' },
];

const DICTATION_HANDS_FREE_PRESET_TO_ACCELERATOR = {
  ctrl_space_toggle: 'Control+Space',
  cmd_ctrl_e_toggle: 'Command+Control+E',
};

const QUICK_NOTE_PRESET_TO_ACCELERATOR = {
  ctrl_n: 'Control+N',
  cmd_ctrl_n: 'Command+Control+N',
  cmd_shift_n: 'Command+Shift+N',
  opt_cmd_n: 'Option+Command+N',
};

const RECORD_MODE_PRESET_TO_ACCELERATOR = {
  ctrl_r: 'Control+R',
  cmd_ctrl_r: 'Command+Control+R',
  cmd_shift_r: 'Command+Shift+R',
  opt_cmd_r: 'Option+Command+R',
};
const PASTE_LAST_TRANSCRIPTION_ACCELERATOR = process.platform === 'darwin'
  ? 'Command+Control+V'
  : 'Control+Alt+V';

const RECORDING_SUMMARY_LANGUAGE_OPTIONS = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'ca', label: 'Catalan' },
  { code: 'eu', label: 'Basque' },
  { code: 'gl', label: 'Galician' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'it', label: 'Italian' },
  { code: 'nl', label: 'Dutch' },
  { code: 'sv', label: 'Swedish' },
  { code: 'da', label: 'Danish' },
  { code: 'no', label: 'Norwegian' },
  { code: 'fi', label: 'Finnish' },
  { code: 'pl', label: 'Polish' },
  { code: 'cs', label: 'Czech' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'ru', label: 'Russian' },
  { code: 'ar', label: 'Arabic' },
  { code: 'he', label: 'Hebrew' },
  { code: 'hi', label: 'Hindi' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'tr', label: 'Turkish' },
  { code: 'vi', label: 'Vietnamese' },
  { code: 'id', label: 'Indonesian' },
];
const RECORDING_SUMMARY_LANGUAGE_BY_CODE = new Map(
  RECORDING_SUMMARY_LANGUAGE_OPTIONS.map((entry) => [entry.code.toLowerCase(), entry])
);

function createDefaultSettings({
  openAiAgentModel,
  defaultSyncIntervalMs,
} = {}) {
  return {
    mode: 'local',
    model: 'qwen',
    theme: 'system',
    onboardingCompleted: false,
    productTourVersionSeen: 0,
    launchAtLogin: false,
    quickNotePopupEnabled: true,
    meetingPromptEnabled: false,
    meetingPromptConsentGranted: false,
    stickyNoteDefaultPlacement: 'top-right',
    stickyNoteDefaultColorId: 'yellow',
    aiEngine: {
      sttProvider: 'deepgram',
      sttModel: DEEPGRAM_BATCH_MODEL_NOVA3,
      llmProvider: 'openai',
      summaryProvider: 'openai',
      llmModel: openAiAgentModel,
      summaryModel: openAiAgentModel,
      sttTranscriptionMode: 'streaming',
      sttStreamingProfile: 'nova3-multilingual',
      sttNova3Language: 'en',
      localSttLanguageMode: 'auto',
      localSttLanguage: 'en',
      sttKeyterms: [],
      sttFluxKeyterms: [],
      sttFluxLanguageHints: [],
      customProviders: [],
      apiKeys: createEmptyByokKeyMeta(),
    },
    recordingCaptureMode: 'system-only',
    recordingSummaryLanguage: DEFAULT_RECORDING_SUMMARY_LANGUAGE,
    processingModes: { ...PROCESSING_MODE_DEFAULTS },
    layout: {
      sidebarCollapsed: false,
      sidebarWidth: 288,
      pinnedExpanded: true,
      notesExpanded: true,
      recordingsExpanded: true,
      recentExpanded: true,
      chatsExpanded: true,
      spacesExpanded: true,
      pinnedSidebarItems: [],
    },
    syncSettings: {
      autoSyncEnabled: true,
      intervalMs: defaultSyncIntervalMs,
      strictPrivacyMode: false,
    },
    shortcuts: { ...SHORTCUT_DEFAULTS },
  };
}

function createUserSettingsSchema({
  defaultSettings,
  stickyNoteDefaultPlacements = [],
  stickyNoteColorIds = [],
  llmProviderEnum = [],
} = {}) {
  return {
    mode: {
      type: 'string',
      enum: ['local', 'byok', 'pro'],
      default: defaultSettings.mode,
    },
    model: {
      type: 'string',
      enum: ['qwen', 'gemma'],
      default: defaultSettings.model,
    },
    theme: {
      type: 'string',
      enum: ['system', 'black', 'white'],
      default: defaultSettings.theme,
    },
    onboardingCompleted: {
      type: 'boolean',
      default: defaultSettings.onboardingCompleted,
    },
    productTourVersionSeen: {
      type: 'number',
      default: defaultSettings.productTourVersionSeen,
    },
    launchAtLogin: {
      type: 'boolean',
      default: defaultSettings.launchAtLogin,
    },
    quickNotePopupEnabled: {
      type: 'boolean',
      default: defaultSettings.quickNotePopupEnabled,
    },
    meetingPromptEnabled: {
      type: 'boolean',
      default: defaultSettings.meetingPromptEnabled,
    },
    meetingPromptConsentGranted: {
      type: 'boolean',
      default: defaultSettings.meetingPromptConsentGranted,
    },
    stickyNoteDefaultPlacement: {
      type: 'string',
      enum: stickyNoteDefaultPlacements,
      default: defaultSettings.stickyNoteDefaultPlacement,
    },
    stickyNoteDefaultColorId: {
      type: 'string',
      enum: stickyNoteColorIds,
      default: defaultSettings.stickyNoteDefaultColorId,
    },
    aiEngine: {
      type: 'object',
      default: defaultSettings.aiEngine,
      properties: {
        sttProvider: {
          type: 'string',
          enum: ['deepgram', 'openai', 'groq'],
          default: defaultSettings.aiEngine.sttProvider,
        },
        sttModel: {
          type: 'string',
          default: defaultSettings.aiEngine.sttModel,
        },
        llmProvider: {
          type: 'string',
          default: defaultSettings.aiEngine.llmProvider,
        },
        summaryProvider: {
          type: 'string',
          default: defaultSettings.aiEngine.summaryProvider,
        },
        llmModel: {
          type: 'string',
          default: defaultSettings.aiEngine.llmModel,
        },
        summaryModel: {
          type: 'string',
          default: defaultSettings.aiEngine.summaryModel,
        },
        sttTranscriptionMode: {
          type: 'string',
          enum: ['streaming', 'prerecorded'],
          default: defaultSettings.aiEngine.sttTranscriptionMode,
        },
        sttStreamingProfile: {
          type: 'string',
          enum: [STT_STREAMING_PROFILE_MULTILINGUAL, STT_STREAMING_PROFILE_MONOLINGUAL],
          default: defaultSettings.aiEngine.sttStreamingProfile,
        },
        sttNova3Language: {
          type: 'string',
          default: defaultSettings.aiEngine.sttNova3Language,
        },
        localSttLanguageMode: {
          type: 'string',
          enum: ['auto', 'fixed'],
          default: defaultSettings.aiEngine.localSttLanguageMode,
        },
        localSttLanguage: {
          type: 'string',
          default: defaultSettings.aiEngine.localSttLanguage,
        },
        sttKeyterms: {
          type: 'array',
          default: defaultSettings.aiEngine.sttKeyterms,
        },
        sttFluxKeyterms: {
          type: 'array',
          default: defaultSettings.aiEngine.sttFluxKeyterms,
        },
        sttFluxLanguageHints: {
          type: 'array',
          default: defaultSettings.aiEngine.sttFluxLanguageHints,
        },
        customProviders: {
          type: 'array',
          default: defaultSettings.aiEngine.customProviders,
        },
        apiKeys: {
          type: 'object',
          default: defaultSettings.aiEngine.apiKeys,
          properties: {
            deepgram: { type: 'object', default: defaultSettings.aiEngine.apiKeys.deepgram },
            openai: { type: 'object', default: defaultSettings.aiEngine.apiKeys.openai },
            groq: { type: 'object', default: defaultSettings.aiEngine.apiKeys.groq },
            xai: { type: 'object', default: defaultSettings.aiEngine.apiKeys.xai },
            anthropic: { type: 'object', default: defaultSettings.aiEngine.apiKeys.anthropic },
            gemini: { type: 'object', default: defaultSettings.aiEngine.apiKeys.gemini },
            custom: { type: 'object', default: defaultSettings.aiEngine.apiKeys.custom },
          },
        },
      },
    },
    recordingCaptureMode: {
      type: 'string',
      enum: ['system-only', 'all-audio'],
      default: defaultSettings.recordingCaptureMode,
    },
    recordingSummaryLanguage: {
      type: 'string',
      enum: RECORDING_SUMMARY_LANGUAGE_OPTIONS.map((entry) => entry.code),
      default: defaultSettings.recordingSummaryLanguage,
    },
    processingModes: {
      type: 'object',
      default: defaultSettings.processingModes,
      properties: {
        dictation: {
          type: 'string',
          enum: ['local', 'cloud'],
          default: defaultSettings.processingModes.dictation,
        },
        meetingTranscription: {
          type: 'string',
          enum: ['local', 'cloud'],
          default: defaultSettings.processingModes.meetingTranscription,
        },
        aiActions: {
          type: 'string',
          enum: ['local', 'cloud'],
          default: defaultSettings.processingModes.aiActions,
        },
        summaries: {
          type: 'string',
          enum: ['local', 'cloud'],
          default: defaultSettings.processingModes.summaries,
        },
      },
    },
    layout: {
      type: 'object',
      default: defaultSettings.layout,
      properties: {
        sidebarCollapsed: {
          type: 'boolean',
          default: defaultSettings.layout.sidebarCollapsed,
        },
        sidebarWidth: {
          type: 'number',
          default: defaultSettings.layout.sidebarWidth,
        },
        pinnedExpanded: {
          type: 'boolean',
          default: defaultSettings.layout.pinnedExpanded,
        },
        notesExpanded: {
          type: 'boolean',
          default: defaultSettings.layout.notesExpanded,
        },
        recordingsExpanded: {
          type: 'boolean',
          default: defaultSettings.layout.recordingsExpanded,
        },
        recentExpanded: {
          type: 'boolean',
          default: defaultSettings.layout.recentExpanded,
        },
        chatsExpanded: {
          type: 'boolean',
          default: defaultSettings.layout.chatsExpanded,
        },
        spacesExpanded: {
          type: 'boolean',
          default: defaultSettings.layout.spacesExpanded,
        },
        pinnedSidebarItems: {
          type: 'array',
          default: defaultSettings.layout.pinnedSidebarItems,
        },
      },
    },
    syncSettings: {
      type: 'object',
      default: defaultSettings.syncSettings,
      properties: {
        autoSyncEnabled: {
          type: 'boolean',
          default: defaultSettings.syncSettings.autoSyncEnabled,
        },
        intervalMs: {
          type: 'number',
          default: defaultSettings.syncSettings.intervalMs,
        },
        strictPrivacyMode: {
          type: 'boolean',
          default: defaultSettings.syncSettings.strictPrivacyMode,
        },
      },
    },
    shortcuts: {
      type: 'object',
      default: defaultSettings.shortcuts,
      properties: {
        dictationHoldPreset: {
          type: 'string',
          enum: ['fn_hold', 'disabled'],
          default: defaultSettings.shortcuts.dictationHoldPreset,
        },
        dictationHandsFreePreset: {
          type: 'string',
          enum: ['fn_space_toggle', 'ctrl_space_toggle', 'cmd_ctrl_e_toggle'],
          default: defaultSettings.shortcuts.dictationHandsFreePreset,
        },
        quickNotePreset: {
          type: 'string',
          enum: ['ctrl_n', 'fn_n_toggle', 'cmd_ctrl_n', 'cmd_shift_n', 'opt_cmd_n'],
          default: defaultSettings.shortcuts.quickNotePreset,
        },
        recordModePreset: {
          type: 'string',
          enum: ['ctrl_r', 'fn_r_toggle', 'cmd_ctrl_r', 'cmd_shift_r', 'opt_cmd_r'],
          default: defaultSettings.shortcuts.recordModePreset,
        },
      },
    },
  };
}

function normalizeRecordingSummaryLanguageCode(rawCode) {
  const normalized = String(rawCode || '')
    .trim()
    .replace(/_/g, '-')
    .toLowerCase();
  if (!normalized) return DEFAULT_RECORDING_SUMMARY_LANGUAGE;
  if (RECORDING_SUMMARY_LANGUAGE_BY_CODE.has(normalized)) {
    return normalized;
  }
  const baseCode = normalized.split('-')[0] || '';
  return RECORDING_SUMMARY_LANGUAGE_BY_CODE.has(baseCode)
    ? baseCode
    : DEFAULT_RECORDING_SUMMARY_LANGUAGE;
}

function resolveRecordingSummaryLanguage(rawCode) {
  const code = normalizeRecordingSummaryLanguageCode(rawCode);
  const entry = RECORDING_SUMMARY_LANGUAGE_BY_CODE.get(code);
  return {
    code,
    label: entry ? entry.label : 'English',
  };
}

function normalizeProLlmModelAlias(modelAlias = '') {
  const normalized = toSlug(modelAlias, '');
  if (normalized && PRO_BRANDED_LLM_MODEL_LOOKUP.has(normalized)) {
    return normalized;
  }
  return PRO_DEFAULT_LLM_MODEL_ALIAS;
}

function getProBrandedLlmModel(modelAlias = '') {
  const normalized = normalizeProLlmModelAlias(modelAlias);
  return PRO_BRANDED_LLM_MODEL_LOOKUP.get(normalized) || null;
}

function normalizeThemePreference(theme) {
  return ['system', 'black', 'white'].includes(theme) ? theme : 'system';
}

function resolveEffectiveTheme(themePreference, nativeTheme = null) {
  const normalizedTheme = normalizeThemePreference(themePreference);
  if (normalizedTheme === 'black' || normalizedTheme === 'white') {
    return normalizedTheme;
  }
  return nativeTheme && nativeTheme.shouldUseDarkColors ? 'black' : 'white';
}

function normalizeProcessingModes(rawModes = {}, fallbackLocation = 'local') {
  const source = rawModes && typeof rawModes === 'object' ? rawModes : {};
  const fallback = fallbackLocation === 'cloud' ? 'cloud' : 'local';
  const normalize = (value) => (value === 'cloud' || value === 'local' ? value : fallback);
  return {
    dictation: normalize(source.dictation),
    meetingTranscription: normalize(source.meetingTranscription),
    aiActions: normalize(source.aiActions),
    summaries: normalize(source.summaries ?? source.aiActions),
  };
}

function buildProcessingModePatch(rawModes = {}, previousModes = PROCESSING_MODE_DEFAULTS) {
  const source = rawModes && typeof rawModes === 'object' ? rawModes : {};
  const next = normalizeProcessingModes(previousModes, 'local');
  PROCESSING_MODE_KEYS.forEach((key) => {
    if (source[key] === 'cloud' || source[key] === 'local') {
      next[key] = source[key];
    }
  });
  return next;
}

function normalizeAiEngineRoutingSettings(aiEngine = {}, mode = 'local', keyMeta = {}, defaultNova3Language = 'en') {
  const customProviders = normalizeCustomProviders(aiEngine.customProviders);
  const normalizedKeyMeta = normalizeByokMetaMap(keyMeta);
  const normalizedMode = mode === 'pro' ? 'pro' : mode === 'byok' ? 'byok' : 'local';
  const sttKeyterms = normalizeSttKeyterms(aiEngine.sttKeyterms, aiEngine.sttFluxKeyterms);
  const sttFluxKeyterms = normalizeSttKeyterms(aiEngine.sttFluxKeyterms);
  const sttFluxLanguageHints = normalizeLegacyFluxLanguageHints(aiEngine.sttFluxLanguageHints);
  const sttStreamingProfile = normalizeSttStreamingProfile(aiEngine.sttStreamingProfile);
  const fallbackNova3Language = resolveDefaultNova3Language(defaultNova3Language);
  const sttNova3Language = normalizeNova3LanguageCode(aiEngine.sttNova3Language) || fallbackNova3Language;
  const localSttLanguageMode = normalizeLocalSttLanguageMode(aiEngine.localSttLanguageMode);
  const localSttLanguage = normalizeNova3LanguageCode(aiEngine.localSttLanguage) || sttNova3Language;
  const sttModel = typeof aiEngine.sttModel === 'string' && aiEngine.sttModel.trim()
    ? aiEngine.sttModel.trim()
    : DEEPGRAM_BATCH_MODEL_NOVA3;

  if (normalizedMode === 'pro') {
    return {
      ...aiEngine,
      sttKeyterms,
      sttFluxKeyterms,
      sttFluxLanguageHints,
      sttStreamingProfile,
      sttNova3Language,
      sttModel,
      customProviders,
      apiKeys: normalizedKeyMeta,
      localSttLanguageMode,
      localSttLanguage,
      llmProvider: PRO_LLM_PROVIDER_ID,
      summaryProvider: PRO_LLM_PROVIDER_ID,
      llmModel: normalizeProLlmModelAlias(aiEngine.llmModel),
      summaryModel: normalizeProLlmModelAlias(aiEngine.summaryModel),
    };
  }

  const llmProvider = normalizeByokLlmProvider(aiEngine.llmProvider, normalizedKeyMeta);
  const summaryProvider = normalizeByokLlmProvider(aiEngine.summaryProvider, normalizedKeyMeta);

  return {
    ...aiEngine,
    sttKeyterms,
    sttFluxKeyterms,
    sttFluxLanguageHints,
    sttStreamingProfile,
    sttNova3Language,
    sttModel,
    customProviders,
    apiKeys: normalizedKeyMeta,
    localSttLanguageMode,
    localSttLanguage,
    llmProvider,
    summaryProvider,
    llmModel: normalizeByokLlmModel(llmProvider, aiEngine.llmModel),
    summaryModel: normalizeByokLlmModel(summaryProvider, aiEngine.summaryModel),
  };
}

function normalizeCustomProviders(rawProviders = []) {
  const seen = new Set();
  return (Array.isArray(rawProviders) ? rawProviders : []).map((entry) => {
    try {
      const normalized = normalizeCustomProviderDefinition(entry || {});
      if (seen.has(normalized.id)) return null;
      seen.add(normalized.id);
      return normalized;
    } catch (_error) {
      return null;
    }
  }).filter(Boolean).slice(0, 50);
}

function normalizeShortcutSettings(rawShortcuts = {}) {
  const normalized = { ...SHORTCUT_DEFAULTS };
  const dictationHoldPreset = typeof rawShortcuts.dictationHoldPreset === 'string'
    ? rawShortcuts.dictationHoldPreset.trim()
    : '';
  if (dictationHoldPreset === 'fn_hold'
    || dictationHoldPreset === 'disabled') {
    normalized.dictationHoldPreset = dictationHoldPreset;
  }

  const dictationHandsFreePreset = typeof rawShortcuts.dictationHandsFreePreset === 'string'
    ? rawShortcuts.dictationHandsFreePreset.trim()
    : '';
  if (dictationHandsFreePreset === 'fn_space_toggle'
    || dictationHandsFreePreset === 'ctrl_space_toggle'
    || dictationHandsFreePreset === 'cmd_ctrl_e_toggle') {
    normalized.dictationHandsFreePreset = dictationHandsFreePreset;
  }

  const legacyDictationPreset = typeof rawShortcuts.dictationPreset === 'string'
    ? rawShortcuts.dictationPreset.trim()
    : '';
  if (legacyDictationPreset === 'fn_hold_plus_fn_space') {
    normalized.dictationHoldPreset = 'fn_hold';
    normalized.dictationHandsFreePreset = 'fn_space_toggle';
  } else if (legacyDictationPreset === 'ctrl_space_toggle') {
    normalized.dictationHoldPreset = 'disabled';
    normalized.dictationHandsFreePreset = 'ctrl_space_toggle';
  } else if (legacyDictationPreset === 'cmd_ctrl_e_toggle') {
    normalized.dictationHoldPreset = 'disabled';
    normalized.dictationHandsFreePreset = 'cmd_ctrl_e_toggle';
  }

  const quickNotePreset = typeof rawShortcuts.quickNotePreset === 'string'
    ? rawShortcuts.quickNotePreset.trim()
    : '';
  if (quickNotePreset === 'ctrl_n'
    || quickNotePreset === 'fn_n_toggle'
    || quickNotePreset === 'cmd_ctrl_n'
    || quickNotePreset === 'cmd_shift_n'
    || quickNotePreset === 'opt_cmd_n') {
    normalized.quickNotePreset = quickNotePreset;
  }

  const recordModePreset = typeof rawShortcuts.recordModePreset === 'string'
    ? rawShortcuts.recordModePreset.trim()
    : '';
  if (recordModePreset === 'ctrl_r'
    || recordModePreset === 'fn_r_toggle'
    || recordModePreset === 'cmd_ctrl_r'
    || recordModePreset === 'cmd_shift_r'
    || recordModePreset === 'opt_cmd_r') {
    normalized.recordModePreset = recordModePreset;
  }
  return normalized;
}

function normalizePinnedSidebarItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set();
  const normalized = [];
  rawItems.forEach((entry) => {
    const type = String(entry && entry.type ? entry.type : '').trim();
    const id = String(entry && entry.id ? entry.id : '').trim();
    if (!['note', 'recording', 'folder', 'chat'].includes(type) || !id) return;
    const key = `${type}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    normalized.push({ type, id });
  });
  return normalized;
}

function buildUiSettingsSnapshot({
  settings = {},
  byokMeta = {},
  effectiveTheme = 'white',
  defaultSettings = {},
  stickyPlacementSet = new Set(),
  stickyColorSet = new Set(),
} = {}) {
  return {
    mode: settings.mode,
    theme: settings.theme,
    effectiveTheme,
    onboardingCompleted: settings.onboardingCompleted,
    productTourVersionSeen: Number.isFinite(Number(settings.productTourVersionSeen))
      ? Math.max(0, Math.floor(Number(settings.productTourVersionSeen)))
      : defaultSettings.productTourVersionSeen,
    launchAtLogin: settings.launchAtLogin,
    quickNotePopupEnabled: settings.quickNotePopupEnabled !== false,
    meetingPromptEnabled: settings.meetingPromptEnabled === true && settings.meetingPromptConsentGranted === true,
    stickyNoteDefaultPlacement: stickyPlacementSet.has(settings.stickyNoteDefaultPlacement)
      ? settings.stickyNoteDefaultPlacement
      : defaultSettings.stickyNoteDefaultPlacement,
    stickyNoteDefaultColorId: stickyColorSet.has(settings.stickyNoteDefaultColorId)
      ? settings.stickyNoteDefaultColorId
      : defaultSettings.stickyNoteDefaultColorId,
    model: settings.model,
    aiEngine: {
      ...(settings.aiEngine || {}),
      apiKeys: byokMeta,
    },
    recordingCaptureMode: settings.recordingCaptureMode,
    recordingSummaryLanguage: normalizeRecordingSummaryLanguageCode(settings.recordingSummaryLanguage),
    processingModes: normalizeProcessingModes(settings.processingModes, 'local'),
    layout: settings.layout || defaultSettings.layout,
    syncSettings: settings.syncSettings,
    shortcuts: normalizeShortcutSettings(settings.shortcuts),
  };
}

function mergeSettings(existing, {
  defaultSettings,
  currentProductTourVersion = 1,
  legacySyncIntervalMs = 30000,
  syncIntervalMinMs = 10000,
  syncIntervalMaxMs = 300000,
  sidebarWidthMin = 220,
  sidebarWidthMax = 420,
  stickyNoteDefaultPlacementSet = new Set(),
  stickyNoteColorIdSet = new Set(),
  llmProviderEnum = [],
  proLlmProviderId = PRO_LLM_PROVIDER_ID,
  resolveDefaultNova3Language = () => 'en',
  normalizeAiEngineRoutingSettings,
  getStoredSidebarPinnedItems = () => [],
  getSidebarPinsUpdatedAt = () => 0,
} = {}) {
  const existingByokMeta = normalizeByokMetaMap(((((existing || {}).aiEngine || {}).apiKeys) || {}));
  const hasStoredProductTourVersionSeen = !!(
    existing
    && Object.prototype.hasOwnProperty.call(existing, 'productTourVersionSeen')
  );
  const merged = {
    ...defaultSettings,
    ...(existing || {}),
    aiEngine: {
      ...defaultSettings.aiEngine,
      ...((existing || {}).aiEngine || {}),
      apiKeys: existingByokMeta,
    },
    syncSettings: {
      ...defaultSettings.syncSettings,
      ...((existing || {}).syncSettings || {}),
    },
    layout: {
      ...defaultSettings.layout,
      ...((existing || {}).layout || {}),
    },
    shortcuts: normalizeShortcutSettings((existing || {}).shortcuts || {}),
  };

  merged.aiEngine.customProviders = normalizeCustomProviders(merged.aiEngine.customProviders);

  if (!['system-only', 'all-audio'].includes(merged.recordingCaptureMode)) {
    merged.recordingCaptureMode = defaultSettings.recordingCaptureMode;
  }
  merged.recordingSummaryLanguage = normalizeRecordingSummaryLanguageCode(merged.recordingSummaryLanguage);
  if (!['local', 'byok', 'pro'].includes(merged.mode)) {
    merged.mode = 'local';
  }
  const hasStoredProcessingModes = !!(existing && existing.processingModes && typeof existing.processingModes === 'object');
  merged.processingModes = normalizeProcessingModes(
    hasStoredProcessingModes ? existing.processingModes : {},
    'local',
  );
  if (!['qwen', 'gemma'].includes(merged.model)) {
    merged.model = defaultSettings.model;
  }
  merged.theme = normalizeThemePreference(merged.theme);
  if (typeof merged.onboardingCompleted !== 'boolean') {
    merged.onboardingCompleted = defaultSettings.onboardingCompleted;
  }
  if (!hasStoredProductTourVersionSeen || typeof merged.productTourVersionSeen !== 'number' || !Number.isFinite(merged.productTourVersionSeen)) {
    merged.productTourVersionSeen = merged.onboardingCompleted === true ? currentProductTourVersion : defaultSettings.productTourVersionSeen;
  } else {
    merged.productTourVersionSeen = Math.max(0, Math.floor(merged.productTourVersionSeen));
  }
  if (typeof merged.quickNotePopupEnabled !== 'boolean') {
    merged.quickNotePopupEnabled = defaultSettings.quickNotePopupEnabled;
  }
  if (typeof merged.meetingPromptEnabled !== 'boolean') {
    merged.meetingPromptEnabled = defaultSettings.meetingPromptEnabled;
  }
  if (typeof merged.meetingPromptConsentGranted !== 'boolean') {
    merged.meetingPromptConsentGranted = defaultSettings.meetingPromptConsentGranted;
  }
  if (!stickyNoteDefaultPlacementSet.has(merged.stickyNoteDefaultPlacement)) {
    merged.stickyNoteDefaultPlacement = defaultSettings.stickyNoteDefaultPlacement;
  }
  if (!stickyNoteColorIdSet.has(merged.stickyNoteDefaultColorId)) {
    merged.stickyNoteDefaultColorId = defaultSettings.stickyNoteDefaultColorId;
  }
  if (!merged.layout || typeof merged.layout !== 'object') {
    merged.layout = { ...defaultSettings.layout };
  }
  if (typeof merged.layout.sidebarCollapsed !== 'boolean') {
    merged.layout.sidebarCollapsed = defaultSettings.layout.sidebarCollapsed;
  }
  const sidebarWidth = Number(merged.layout.sidebarWidth);
  merged.layout.sidebarWidth = Number.isFinite(sidebarWidth)
    ? Math.max(sidebarWidthMin, Math.min(sidebarWidthMax, Math.floor(sidebarWidth)))
    : defaultSettings.layout.sidebarWidth;
  if (typeof merged.layout.notesExpanded !== 'boolean') {
    merged.layout.notesExpanded = defaultSettings.layout.notesExpanded;
  }
  if (typeof merged.layout.pinnedExpanded !== 'boolean') {
    merged.layout.pinnedExpanded = defaultSettings.layout.pinnedExpanded;
  }
  if (typeof merged.layout.recordingsExpanded !== 'boolean') {
    merged.layout.recordingsExpanded = defaultSettings.layout.recordingsExpanded;
  }
  merged.layout.pinnedSidebarItems = normalizePinnedSidebarItems(merged.layout.pinnedSidebarItems);
  const sidebarPinsUpdatedAt = Number(getSidebarPinsUpdatedAt() || 0);
  if (!merged.layout.pinnedSidebarItems.length && Number.isFinite(sidebarPinsUpdatedAt) && sidebarPinsUpdatedAt > 0) {
    merged.layout.pinnedSidebarItems = getStoredSidebarPinnedItems();
  }
  if (!['deepgram', 'openai', 'groq'].includes(merged.aiEngine.sttProvider)) {
    merged.aiEngine.sttProvider = defaultSettings.aiEngine.sttProvider;
  }
  merged.aiEngine.sttModel = typeof merged.aiEngine.sttModel === 'string' && merged.aiEngine.sttModel.trim()
    ? merged.aiEngine.sttModel.trim()
    : defaultSettings.aiEngine.sttModel;
  merged.aiEngine.llmProvider = normalizeLlmProviderId(merged.aiEngine.llmProvider);
  merged.aiEngine.summaryProvider = normalizeLlmProviderId(merged.aiEngine.summaryProvider);
  const configuredProviderIds = new Set([
    ...llmProviderEnum,
    ...merged.aiEngine.customProviders.map((provider) => provider.id),
  ]);
  if (!configuredProviderIds.has(merged.aiEngine.llmProvider)) {
    merged.aiEngine.llmProvider = defaultSettings.aiEngine.llmProvider;
  }
  if (!configuredProviderIds.has(merged.aiEngine.summaryProvider)) {
    merged.aiEngine.summaryProvider = defaultSettings.aiEngine.summaryProvider;
  }
  if (!['streaming', 'prerecorded'].includes(merged.aiEngine.sttTranscriptionMode)) {
    merged.aiEngine.sttTranscriptionMode = defaultSettings.aiEngine.sttTranscriptionMode;
  }
  merged.aiEngine.sttStreamingProfile = normalizeSttStreamingProfile(merged.aiEngine.sttStreamingProfile);
  merged.aiEngine.sttNova3Language = normalizeNova3LanguageCode(merged.aiEngine.sttNova3Language) || resolveDefaultNova3Language();
  merged.aiEngine.localSttLanguageMode = normalizeLocalSttLanguageMode(merged.aiEngine.localSttLanguageMode);
  merged.aiEngine.localSttLanguage = normalizeNova3LanguageCode(merged.aiEngine.localSttLanguage) || merged.aiEngine.sttNova3Language;
  merged.aiEngine.sttKeyterms = normalizeSttKeyterms(merged.aiEngine.sttKeyterms, merged.aiEngine.sttFluxKeyterms);
  merged.aiEngine.sttFluxKeyterms = normalizeSttKeyterms(merged.aiEngine.sttFluxKeyterms);
  merged.aiEngine.sttFluxLanguageHints = normalizeLegacyFluxLanguageHints(merged.aiEngine.sttFluxLanguageHints);

  merged.aiEngine.apiKeys = normalizeByokMetaMap(merged.aiEngine.apiKeys);
  merged.aiEngine = normalizeAiEngineRoutingSettings(
    merged.aiEngine,
    merged.mode,
    merged.aiEngine.apiKeys
  );
  if (merged.mode === 'pro') {
    merged.aiEngine.sttProvider = 'deepgram';
    merged.aiEngine.llmProvider = proLlmProviderId;
    merged.aiEngine.summaryProvider = proLlmProviderId;
  }
  merged.syncSettings.autoSyncEnabled = true;
  const intervalMs = Number(merged.syncSettings.intervalMs);
  if (!Number.isFinite(intervalMs) || intervalMs === legacySyncIntervalMs) {
    merged.syncSettings.intervalMs = defaultSettings.syncSettings.intervalMs;
  } else {
    merged.syncSettings.intervalMs = Math.max(
      syncIntervalMinMs,
      Math.min(syncIntervalMaxMs, Math.floor(intervalMs)),
    );
  }
  if (typeof merged.syncSettings.strictPrivacyMode !== 'boolean') {
    merged.syncSettings.strictPrivacyMode = defaultSettings.syncSettings.strictPrivacyMode;
  }
  merged.shortcuts = normalizeShortcutSettings(merged.shortcuts);
  return merged;
}

function loadUserSettings({
  userSettingsStore,
  migrateLegacyByokPlaintextKeys = () => {},
  mergeSettings: mergeSettingsFn = mergeSettings,
  syncByokKeyMetadataIntoSettings = () => {},
  persistSidebarPinnedItems = () => {},
} = {}) {
  const rawSettings = userSettingsStore.store || {};
  migrateLegacyByokPlaintextKeys(rawSettings);
  const merged = mergeSettingsFn(rawSettings);
  syncByokKeyMetadataIntoSettings(merged);
  persistSidebarPinnedItems(merged.layout && merged.layout.pinnedSidebarItems ? merged.layout.pinnedSidebarItems : []);
  userSettingsStore.set(merged);
  return merged;
}

function syncSettingsState(currentSettings, {
  userSettingsStore,
  mergeSettings: mergeSettingsFn = mergeSettings,
  syncByokKeyMetadataIntoSettings = () => {},
  persistSidebarPinnedItems = () => {},
  resolveEffectiveTheme = (theme) => theme,
  nativeTheme = null,
} = {}) {
  const merged = mergeSettingsFn(currentSettings);
  syncByokKeyMetadataIntoSettings(merged);
  persistSidebarPinnedItems(merged.layout && merged.layout.pinnedSidebarItems ? merged.layout.pinnedSidebarItems : []);
  userSettingsStore.set(merged);
  return {
    settings: merged,
    selectedModel: merged.model,
    selectedTheme: resolveEffectiveTheme(merged.theme, nativeTheme),
  };
}

function createSettingsStateController({
  appLocale = () => '',
  resolveDefaultNova3LanguageFromConfig = resolveDefaultNova3Language,
  normalizeAiEngineRoutingSettingsFromStore = normalizeAiEngineRoutingSettings,
  userSettingsStore,
  sidebarPinsStore,
  defaultSettings,
  currentProductTourVersion = 1,
  legacySyncIntervalMs = 30000,
  syncIntervalMinMs = 10000,
  syncIntervalMaxMs = 300000,
  sidebarWidthMin = 220,
  sidebarWidthMax = 420,
  stickyNoteDefaultPlacementSet = new Set(),
  stickyNoteColorIdSet = new Set(),
  llmProviderEnum = [],
  proLlmProviderId = PRO_LLM_PROVIDER_ID,
  migrateLegacyByokPlaintextKeys = () => {},
  syncByokKeyMetadataIntoSettings = () => {},
  resolveEffectiveTheme = (theme) => theme,
  nativeTheme = null,
  getCurrentSettings = () => ({}),
  setCurrentSettings = () => {},
  setSelectedModel = () => {},
  setSelectedTheme = () => {},
} = {}) {
  function resolveDefaultNova3LanguageForApp() {
    return resolveDefaultNova3LanguageFromConfig(appLocale());
  }

  function normalizeAiEngineRoutingSettingsForApp(aiEngine = {}, mode = 'local', keyMeta = {}) {
    return normalizeAiEngineRoutingSettingsFromStore(
      aiEngine,
      mode,
      keyMeta,
      resolveDefaultNova3LanguageForApp(),
    );
  }

  function getStoredSidebarPinnedItems() {
    return normalizePinnedSidebarItems(sidebarPinsStore.get('items'));
  }

  function persistSidebarPinnedItems(items = []) {
    sidebarPinsStore.set({
      items: normalizePinnedSidebarItems(items),
      updatedAt: Date.now(),
    });
  }

  function mergeCurrentSettings(existing) {
    return mergeSettings(existing, {
      defaultSettings,
      currentProductTourVersion,
      legacySyncIntervalMs,
      syncIntervalMinMs,
      syncIntervalMaxMs,
      sidebarWidthMin,
      sidebarWidthMax,
      stickyNoteDefaultPlacementSet,
      stickyNoteColorIdSet,
      llmProviderEnum,
      proLlmProviderId,
      resolveDefaultNova3Language: resolveDefaultNova3LanguageForApp,
      normalizeAiEngineRoutingSettings: normalizeAiEngineRoutingSettingsForApp,
      getStoredSidebarPinnedItems,
      getSidebarPinsUpdatedAt: () => sidebarPinsStore.get('updatedAt'),
    });
  }

  function loadUserSettingsForApp() {
    return loadUserSettings({
      userSettingsStore,
      migrateLegacyByokPlaintextKeys,
      mergeSettings: mergeCurrentSettings,
      syncByokKeyMetadataIntoSettings,
      persistSidebarPinnedItems,
    });
  }

  function syncSettingsStateForApp() {
    const nextState = syncSettingsState(getCurrentSettings(), {
      userSettingsStore,
      mergeSettings: mergeCurrentSettings,
      syncByokKeyMetadataIntoSettings,
      persistSidebarPinnedItems,
      resolveEffectiveTheme,
      nativeTheme,
    });
    setCurrentSettings(nextState.settings);
    setSelectedModel(nextState.selectedModel);
    setSelectedTheme(nextState.selectedTheme);
    return nextState;
  }

  return {
    getStoredSidebarPinnedItems,
    loadUserSettings: loadUserSettingsForApp,
    mergeSettings: mergeCurrentSettings,
    normalizeAiEngineRoutingSettings: normalizeAiEngineRoutingSettingsForApp,
    persistSidebarPinnedItems,
    resolveDefaultNova3Language: resolveDefaultNova3LanguageForApp,
    syncSettingsState: syncSettingsStateForApp,
  };
}

function createSettingsPersistenceController({
  syncSettingsState = () => {},
  configureSyncInterval = () => {},
  buildTrayMenu = () => {},
  updateTrayTooltip = () => {},
  getDashboardWindow = () => null,
  getUiSettings = () => ({}),
} = {}) {
  function persistSettings() {
    syncSettingsState();
    configureSyncInterval();
    buildTrayMenu();
    updateTrayTooltip();
    const dashboardWindow = getDashboardWindow();
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('ui-settings-updated', getUiSettings());
    }
  }

  return {
    persistSettings,
  };
}

function isStrictPrivacyModeEnabled(settings = {}) {
  return !!(settings && settings.syncSettings && settings.syncSettings.strictPrivacyMode);
}

module.exports = {
  DICTATION_HANDS_FREE_PRESET_TO_ACCELERATOR,
  DICTATION_HANDS_FREE_SHORTCUT_PRESETS,
  DICTATION_HOLD_SHORTCUT_PRESETS,
  DEFAULT_RECORDING_SUMMARY_LANGUAGE,
  PASTE_LAST_TRANSCRIPTION_ACCELERATOR,
  PROCESSING_MODE_DEFAULTS,
  PROCESSING_MODE_KEYS,
  QUICK_NOTE_PRESET_TO_ACCELERATOR,
  QUICK_NOTE_SHORTCUT_PRESETS,
  RECORD_MODE_PRESET_TO_ACCELERATOR,
  RECORD_MODE_SHORTCUT_PRESETS,
  RECORDING_SUMMARY_LANGUAGE_OPTIONS,
  SHORTCUT_DEFAULTS,
  buildProcessingModePatch,
  buildUiSettingsSnapshot,
  createDefaultSettings,
  createSettingsPersistenceController,
  createSettingsStateController,
  createUserSettingsSchema,
  getProBrandedLlmModel,
  isStrictPrivacyModeEnabled,
  loadUserSettings,
  mergeSettings,
  normalizeAiEngineRoutingSettings,
  normalizePinnedSidebarItems,
  normalizeProcessingModes,
  normalizeProLlmModelAlias,
  normalizeRecordingSummaryLanguageCode,
  normalizeShortcutSettings,
  normalizeThemePreference,
  resolveEffectiveTheme,
  resolveRecordingSummaryLanguage,
  syncSettingsState,
};
