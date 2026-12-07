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
  normalizeLlmProviderId,
} = require('../data/byokStore');
const {
  buildUiSettingsSnapshot,
  isStrictPrivacyModeEnabled,
  normalizeProLlmModelAlias,
  normalizeProcessingModes,
  PROCESSING_MODE_DEFAULTS,
} = require('../data/settingsStore');
const { isCustomProviderId } = require('../../../public/llm/providerRegistry');

const LIMITED_PRO_MODEL_ALIAS = 'hercules';

function isSummaryIntent(intent = 'ask') {
  return intent === 'summary' || intent === 'memory_summary';
}

function getConfiguredByokProviderIds(aiEngine = {}) {
  const customIds = Array.isArray(aiEngine.customProviders)
    ? aiEngine.customProviders
      .map((provider) => String(provider && provider.id || '').trim().toLowerCase())
      .filter(isCustomProviderId)
    : [];
  return new Set([...BYOK_LLM_PROVIDERS, ...customIds]);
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

/** Where a workflow runs is only its Cloud / On this Mac choice; device-only storage does not affect it. */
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
    return typeof aiEngine.summaryProvider === 'string' ? normalizeLlmProviderId(aiEngine.summaryProvider) : '';
  }
  if (feature === 'aiActions') {
    return typeof aiEngine.llmProvider === 'string' ? normalizeLlmProviderId(aiEngine.llmProvider) : '';
  }
  return '';
}

function getEffectiveProcessingMode({
  feature = '',
  processingModes = PROCESSING_MODE_DEFAULTS,
  aiEngine = {},
  mode = 'local',
  syncSettings = {},
} = {}) {
  const location = getProcessingLocation({ feature, processingModes, syncSettings });
  // 'local' means no cloud provider is chosen, so a workflow set to Cloud still runs on this Mac.
  if (location === 'local' || mode === 'local') {
    return 'local';
  }
  if (mode === 'pro') return 'pro';
  const provider = getByokProviderForProcessingFeature({ feature, aiEngine });
  if (mode !== 'byok') return 'pro';
  const keyMeta = normalizeByokMetaMap(
    aiEngine && aiEngine.apiKeys ? aiEngine.apiKeys : createEmptyByokKeyMeta()
  );
  // Without this workflow's key it runs on this Mac (never through PRO), as Settings shows.
  return provider && hasByokKeyPresent(keyMeta, provider) ? 'byok' : 'local';
}

function resolveFeatureRoute({
  feature = 'chat',
  settings = {},
  authState = {},
  keyStatus = {},
  explicitSelection = null,
} = {}) {
  const processingFeature = feature === 'dictation'
    ? 'dictation'
    : (feature === 'summary' ? 'summaries' : 'aiActions');
  const location = getProcessingLocation({
    feature: processingFeature,
    processingModes: settings.processingModes,
    syncSettings: settings.syncSettings,
  });
  const aiEngine = settings.aiEngine || {};
  if (location === 'local' || settings.mode === 'local') {
    const modelId = feature === 'dictation' ? 'local-stt' : String(settings.model || 'qwen');
    return {
      mode: 'local',
      provider: 'local',
      modelId,
      displayLabel: feature === 'dictation' ? 'Local speech model' : `Local · ${modelId}`,
      selectionSource: 'workflow-default',
      available: true,
    };
  }

  if (settings.mode === 'pro') {
    const requestedModelAlias = explicitSelection && explicitSelection.mode === 'pro'
      ? explicitSelection.modelAlias
      : (feature === 'summary' ? aiEngine.summaryModel : aiEngine.llmModel);
    const modelAlias = authState.plan === 'pro'
      ? normalizeProLlmModelAlias(requestedModelAlias)
      : LIMITED_PRO_MODEL_ALIAS;
    const modelId = feature === 'dictation'
      ? 'deepgram'
      : modelAlias;
    return {
      mode: 'pro',
      provider: PRO_LLM_PROVIDER_ID,
      modelId,
      displayLabel: feature === 'dictation' ? 'Escribolt PRO Speech' : `Escribolt PRO · ${modelId}`,
      selectionSource: explicitSelection ? 'explicit' : 'workflow-default',
      available: authState.isLoggedIn === true,
      ...(authState.isLoggedIn === true ? {} : { unavailableReason: 'Sign in to use Escribolt PRO.' }),
    };
  }

  const meta = normalizeByokMetaMap(keyStatus && Object.keys(keyStatus).length ? keyStatus : aiEngine.apiKeys);
  if (feature === 'dictation') {
    const provider = ['deepgram', 'openai', 'groq'].includes(aiEngine.sttProvider)
      ? aiEngine.sttProvider
      : 'deepgram';
    const available = settings.mode === 'byok' && hasByokKeyPresent(meta, provider);
    return {
      mode: 'byok',
      provider,
      modelId: provider,
      displayLabel: `${provider} speech`,
      selectionSource: 'workflow-default',
      available,
      ...(available ? {} : { unavailableReason: `Add a ${provider} API key.` }),
    };
  }
  const intent = feature === 'summary' ? 'summary' : 'ask';
  const fallback = resolveByokLlmSelection({ aiEngine: { ...aiEngine, apiKeys: meta }, intent });
  const requestedProvider = explicitSelection && explicitSelection.mode === 'byok'
    ? normalizeLlmProviderId(explicitSelection.provider)
    : fallback.provider;
  const provider = getConfiguredByokProviderIds(aiEngine).has(requestedProvider) ? requestedProvider : fallback.provider;
  const requestedModel = explicitSelection && explicitSelection.mode === 'byok'
    ? explicitSelection.model
    : fallback.model;
  const modelId = feature === 'dictation'
    ? provider
    : normalizeByokLlmModel(provider, requestedModel);
  const available = settings.mode === 'byok' && !!provider && hasByokKeyPresent(meta, provider);
  return {
    mode: 'byok',
    provider,
    modelId,
    displayLabel: provider ? `${provider} · ${modelId}` : 'BYOK unavailable',
    selectionSource: explicitSelection ? 'explicit' : 'workflow-default',
    available,
    ...(available ? {} : { unavailableReason: 'Select a provider and add its API key.' }),
  };
}

function isRoutePlanLocal(plan = {}) {
  return !!(plan && plan.route && (plan.route.mode === 'local' || plan.route.provider === 'local'));
}

function resolveGlobalAskRoute({
  modelSelection = { mode: 'auto' },
  processingMode = 'local',
  settingsModel = 'qwen',
  aiEngine = {},
  authState = {},
} = {}) {
  if (processingMode === 'local') {
    return {
      mode: 'local',
      provider: 'local',
      model: settingsModel || 'qwen',
    };
  }

  if (processingMode === 'pro') {
    const selectedAlias = authState.plan === 'pro'
      ? modelSelection && modelSelection.mode === 'pro'
          ? normalizeProLlmModelAlias(modelSelection.modelAlias)
          : resolveProLlmModelAlias({ aiEngine, intent: 'ask' })
      : LIMITED_PRO_MODEL_ALIAS;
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
    if (getConfiguredByokProviderIds(aiEngine).has(requestedProvider)) {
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
  getAuthState = () => ({}),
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
      authState: getAuthState() || {},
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
      syncSettings: getCurrentSettings().syncSettings,
    });
  }

  function getEffectiveProcessingModeForCurrentSettings(feature = '') {
    return getEffectiveProcessingMode({
      feature,
      processingModes: getCurrentProcessingModes(),
      syncSettings: getCurrentSettings().syncSettings,
      aiEngine: getCurrentAiEngine(),
      mode: getCurrentSettings().mode,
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
  resolveFeatureRoute,
  resolveProLlmModelAlias,
  getConfiguredByokProviderIds,
};
