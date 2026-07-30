const {
  PRO_LLM_PROVIDER_ID,
} = require('../app/config');
const {
  BYOK_LLM_PROVIDERS,
  createEmptyByokKeyMeta,
  hasByokKeyPresent,
  normalizeByokLlmModel,
  normalizeByokLlmProvider,
  normalizeByokMetaMap,
} = require('../data/byokStore');
const {
  buildUiSettingsSnapshot,
  isStrictPrivacyModeEnabled,
  normalizeProLlmModelAlias,
  normalizeProcessingModes,
  PROCESSING_MODE_DEFAULTS,
} = require('../data/settingsStore');

function isSummaryIntent(intent = 'ask') {
  return intent === 'summary' || intent === 'memory_summary';
}

function resolveByokLlmSelection({ aiEngine = {}, intent = 'ask' } = {}) {
  const keyMeta = aiEngine.apiKeys && typeof aiEngine.apiKeys === 'object'
    ? aiEngine.apiKeys
    : createEmptyByokKeyMeta();
  const useSummaryModel = isSummaryIntent(intent);
  const preferredProvider = useSummaryModel ? aiEngine.summaryProvider : aiEngine.llmProvider;
  const preferredModel = useSummaryModel ? aiEngine.summaryModel : aiEngine.llmModel;

  const provider = normalizeByokLlmProvider(preferredProvider, keyMeta);
  return {
    provider,
    model: normalizeByokLlmModel(provider, preferredModel),
  };
}

function resolveProLlmModelAlias({ aiEngine = {}, intent = 'ask' } = {}) {
  const preferredModelAlias = isSummaryIntent(intent) ? aiEngine.summaryModel : aiEngine.llmModel;
  return normalizeProLlmModelAlias(preferredModelAlias);
}

function getProcessingLocation({ feature = '', processingModes = PROCESSING_MODE_DEFAULTS } = {}) {
  const normalized = normalizeProcessingModes(processingModes, 'local');
  return normalized[feature] === 'cloud' ? 'cloud' : 'local';
}

function getByokProviderForProcessingFeature({ feature = '', aiEngine = {} } = {}) {
  if (feature === 'dictation' || feature === 'meetingTranscription') {
    return aiEngine.sttProvider === 'openai' || aiEngine.sttProvider === 'groq'
      ? aiEngine.sttProvider
      : 'deepgram';
  }
  if (feature === 'summaries') {
    return typeof aiEngine.summaryProvider === 'string' ? aiEngine.summaryProvider : '';
  }
  if (feature === 'aiActions') {
    return typeof aiEngine.llmProvider === 'string' ? aiEngine.llmProvider : '';
  }
  return '';
}

function getEffectiveProcessingMode({
  feature = '',
  processingModes = PROCESSING_MODE_DEFAULTS,
  aiEngine = {},
} = {}) {
  const location = getProcessingLocation({ feature, processingModes });
  if (location === 'local') {
    return 'local';
  }
  const provider = getByokProviderForProcessingFeature({ feature, aiEngine });
  const keyMeta = normalizeByokMetaMap(
    aiEngine && aiEngine.apiKeys ? aiEngine.apiKeys : createEmptyByokKeyMeta()
  );
  return provider && hasByokKeyPresent(keyMeta, provider) ? 'byok' : 'pro';
}

function isRoutePlanLocal(plan = {}) {
  return !!(plan && plan.route && (plan.route.mode === 'local' || plan.route.provider === 'local'));
}

function resolveGlobalAskRoute({
  modelSelection = { mode: 'auto' },
  processingMode = 'local',
  settingsModel = 'qwen',
  aiEngine = {},
} = {}) {
  if (processingMode === 'local') {
    return {
      mode: 'local',
      provider: 'local',
      model: settingsModel || 'qwen',
    };
  }

  if (processingMode === 'pro') {
    const selectedAlias = modelSelection && modelSelection.mode === 'pro'
      ? normalizeProLlmModelAlias(modelSelection.modelAlias)
      : resolveProLlmModelAlias({ aiEngine, intent: 'ask' });
    return {
      mode: 'pro',
      provider: PRO_LLM_PROVIDER_ID,
      modelAlias: selectedAlias,
    };
  }

  const defaultByok = resolveByokLlmSelection({ aiEngine, intent: 'ask' });
  const keyMeta = normalizeByokMetaMap(
    aiEngine && aiEngine.apiKeys ? aiEngine.apiKeys : createEmptyByokKeyMeta()
  );

  let provider = defaultByok.provider;
  let model = defaultByok.model;
  if (modelSelection && modelSelection.mode === 'byok') {
    const requestedProvider = String(modelSelection.provider || '').trim().toLowerCase();
    if (BYOK_LLM_PROVIDERS.includes(requestedProvider) && hasByokKeyPresent(keyMeta, requestedProvider)) {
      provider = requestedProvider;
      model = normalizeByokLlmModel(provider, String(modelSelection.model || '').trim());
    }
  }

  return {
    mode: 'byok',
    provider,
    model,
  };
}

function createAiRoutingController({
  getSettings = () => ({}),
  getEffectiveProcessingMode = () => 'local',
} = {}) {
  function getAiEngine() {
    const settings = getSettings() || {};
    return settings && settings.aiEngine ? settings.aiEngine : {};
  }

  function controllerResolveByokLlmSelection(intent = 'ask') {
    return resolveByokLlmSelection({
      aiEngine: getAiEngine(),
      intent,
    });
  }

  function controllerResolveProLlmModelAlias(intent = 'ask') {
    return resolveProLlmModelAlias({
      aiEngine: getAiEngine(),
      intent,
    });
  }

  function controllerResolveGlobalAskRoute(modelSelection = { mode: 'auto' }) {
    const settings = getSettings() || {};
    return resolveGlobalAskRoute({
      modelSelection,
      processingMode: getEffectiveProcessingMode('aiActions'),
      settingsModel: settings && settings.model ? settings.model : 'qwen',
      aiEngine: getAiEngine(),
    });
  }

  return {
    resolveByokLlmSelection: controllerResolveByokLlmSelection,
    resolveGlobalAskRoute: controllerResolveGlobalAskRoute,
    resolveProLlmModelAlias: controllerResolveProLlmModelAlias,
  };
}

function createMainRoutingController({
  getSettings = () => ({}),
  getAuthState = () => ({ isLoggedIn: false }),
  listByokKeyStatus = () => createEmptyByokKeyMeta(),
  getSttRouter = () => null,
  getLlmRouter = () => null,
  resolveByokLlmSelection: resolveCurrentByokLlmSelection = () => ({ provider: null }),
  resolveEffectiveTheme = (_theme, _nativeTheme) => 'system',
  nativeTheme = null,
  getDefaultSettings = () => ({}),
  stickyPlacementSet,
  stickyColorSet,
  processingModeDefaults = PROCESSING_MODE_DEFAULTS,
} = {}) {
  function getCurrentSettings() {
    return getSettings() || {};
  }

  function getCurrentAiEngine() {
    const settings = getCurrentSettings();
    return settings && settings.aiEngine ? settings.aiEngine : {};
  }

  function getCurrentProcessingModes() {
    const settings = getCurrentSettings();
    return settings && settings.processingModes ? settings.processingModes : processingModeDefaults;
  }

  function getProcessingLocationForCurrentSettings(feature = '') {
    return getProcessingLocation({
      feature,
      processingModes: getCurrentProcessingModes(),
    });
  }

  function getEffectiveProcessingModeForCurrentSettings(feature = '') {
    return getEffectiveProcessingMode({
      feature,
      processingModes: getCurrentProcessingModes(),
      aiEngine: getCurrentAiEngine(),
    });
  }

  function getByokProviderForProcessingFeatureForCurrentSettings(feature = '') {
    return getByokProviderForProcessingFeature({
      feature,
      aiEngine: getCurrentAiEngine(),
    });
  }

  function hasCloudProcessingCredential(feature = '') {
    const authState = getAuthState() || {};
    if (authState.isLoggedIn) return true;
    const provider = getByokProviderForProcessingFeatureForCurrentSettings(feature);
    if (!provider) return false;
    const aiEngine = getCurrentAiEngine();
    const keyMeta = normalizeByokMetaMap(
      aiEngine && aiEngine.apiKeys ? aiEngine.apiKeys : createEmptyByokKeyMeta()
    );
    return hasByokKeyPresent(keyMeta, provider);
  }

  function getSttRoutingPreview(options = {}) {
    const router = getSttRouter();
    return router.createSessionPlan(options);
  }

  function getLlmRoutingPreview(options = {}) {
    const router = getLlmRouter();
    return router.createSessionPlan(options);
  }

  function isCurrentSttRouteLocal() {
    try {
      const plan = getSttRoutingPreview({
        intent: 'transcription',
        preferBatch: true,
      });
      return isRoutePlanLocal(plan);
    } catch (_error) {
      const settings = getCurrentSettings();
      return settings && settings.mode === 'local';
    }
  }

  function isCurrentSummaryRouteLocal() {
    try {
      const byokSelection = resolveCurrentByokLlmSelection('summary');
      const plan = getLlmRoutingPreview({
        intent: 'recording-summary',
        providerOverride: byokSelection.provider,
      });
      return isRoutePlanLocal(plan);
    } catch (_error) {
      const settings = getCurrentSettings();
      return settings && settings.mode === 'local';
    }
  }

  function isCurrentAiActionRouteLocal() {
    try {
      const byokSelection = resolveCurrentByokLlmSelection('ask');
      const plan = getLlmRoutingPreview({
        intent: 'ask',
        providerOverride: byokSelection.provider,
      });
      return isRoutePlanLocal(plan);
    } catch (_error) {
      const settings = getCurrentSettings();
      return settings && settings.mode === 'local';
    }
  }

  function shouldWarmLocalLlmRuntime() {
    return isCurrentSummaryRouteLocal() || isCurrentAiActionRouteLocal();
  }

  function getUiSettings() {
    const settings = getCurrentSettings();
    return buildUiSettingsSnapshot({
      settings,
      byokMeta: listByokKeyStatus(),
      effectiveTheme: resolveEffectiveTheme(settings.theme, nativeTheme),
      defaultSettings: getDefaultSettings(),
      stickyPlacementSet,
      stickyColorSet,
    });
  }

  function isStrictPrivacyModeEnabledForCurrentSettings() {
    return isStrictPrivacyModeEnabled(getCurrentSettings());
  }

  return {
    getByokProviderForProcessingFeature: getByokProviderForProcessingFeatureForCurrentSettings,
    getEffectiveProcessingMode: getEffectiveProcessingModeForCurrentSettings,
    getLlmRoutingPreview,
    getProcessingLocation: getProcessingLocationForCurrentSettings,
    getSttRoutingPreview,
    getUiSettings,
    hasCloudProcessingCredential,
    isCurrentAiActionRouteLocal,
    isCurrentSttRouteLocal,
    isCurrentSummaryRouteLocal,
    isStrictPrivacyModeEnabled: isStrictPrivacyModeEnabledForCurrentSettings,
    shouldWarmLocalLlmRuntime,
  };
}

module.exports = {
  createAiRoutingController,
  createMainRoutingController,
  getByokProviderForProcessingFeature,
  getEffectiveProcessingMode,
  getProcessingLocation,
  isSummaryIntent,
  isRoutePlanLocal,
  resolveByokLlmSelection,
  resolveGlobalAskRoute,
  resolveProLlmModelAlias,
};
