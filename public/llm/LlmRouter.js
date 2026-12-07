const LocalLlmAdapter = require('./adapters/LocalLlmAdapter');
const HttpLlmAdapter = require('./adapters/HttpLlmAdapter');
const BackendProxyLlmAdapter = require('./adapters/BackendProxyLlmAdapter');
const {
  BYOK_LLM_PROVIDERS,
  isCustomProviderId,
  normalizeModelId,
  normalizeCustomProviderDefinition,
  normalizeProviderId,
} = require('./providerRegistry');

const PRO_LLM_PROVIDER_ID = process.env.ESCRIBOLT_PRO_LLM_PROVIDER_ID || 'escribolt';
const BYOK_PROVIDERS = BYOK_LLM_PROVIDERS;

function hasByokKey(aiEngine = {}, provider = '') {
  const keyMeta = aiEngine.apiKeys && typeof aiEngine.apiKeys === 'object' ? aiEngine.apiKeys : {};
  const normalizedProvider = normalizeProviderId(provider);
  const entry = isCustomProviderId(normalizedProvider)
    ? keyMeta.custom && typeof keyMeta.custom[normalizedProvider] === 'object' ? keyMeta.custom[normalizedProvider] : null
    : keyMeta && typeof keyMeta[normalizedProvider] === 'object' ? keyMeta[normalizedProvider] : null;
  return !!(entry && entry.present === true);
}

function getCustomProvider(aiEngine = {}, provider = '') {
  const normalized = normalizeProviderId(provider);
  const entry = Array.isArray(aiEngine.customProviders)
    ? aiEngine.customProviders.find((candidate) => String(candidate && candidate.id || '').trim().toLowerCase() === normalized)
    : null;
  return entry ? normalizeCustomProviderDefinition(entry) : null;
}

function normalizeByokProvider(aiEngine = {}, provider = '') {
  const normalized = normalizeProviderId(provider);
  return BYOK_PROVIDERS.includes(normalized) || getCustomProvider(aiEngine, normalized) ? normalized : 'openai';
}

function normalizeByokModel(provider = 'openai', model = '') {
  return normalizeModelId(provider, model);
}

function normalizeProModelAlias(modelAlias = '') {
  return String(modelAlias || '').trim().toLowerCase();
}

function normalizeProcessingLocation(value, fallback = 'local') {
  if (value === 'cloud' || value === 'local') {
    return value;
  }
  return fallback === 'cloud' ? 'cloud' : 'local';
}

function isSummaryIntent(intent = '') {
  return intent === 'recording-summary' || intent === 'recording-ask-summary';
}

function resolveLlmProcessingLocation(settings = {}, intent = 'agent') {
  const modes = settings.processingModes && typeof settings.processingModes === 'object'
    ? settings.processingModes
    : {};
  const feature = isSummaryIntent(intent) ? 'summaries' : 'aiActions';
  const location = normalizeProcessingLocation(
    modes[feature],
    'local'
  );

  return location;
}

class LlmRouter {
  constructor({ getSettings, getAuthState = () => ({}) }) {
    this.getSettings = getSettings;
    this.getAuthState = getAuthState;
    this.localAdapter = new LocalLlmAdapter();
    this.byokAdapters = {
      openai: new HttpLlmAdapter('openai'),
      groq: new HttpLlmAdapter('groq'),
      xai: new HttpLlmAdapter('xai'),
      anthropic: new HttpLlmAdapter('anthropic'),
      gemini: new HttpLlmAdapter('gemini'),
    };
    this.proAdapter = new BackendProxyLlmAdapter();
  }

  resolveRoute({ intent = 'agent', providerOverride = null } = {}) {
    const settings = this.getSettings ? this.getSettings() : {};
    const aiEngine = settings.aiEngine || {};
    const summaryIntent = isSummaryIntent(intent);
    const preferredProvider = providerOverride
      || (summaryIntent ? aiEngine.summaryProvider : aiEngine.llmProvider)
      || 'openai';
    // 'local' mode means no cloud provider is chosen, so even a workflow set to Cloud runs on this Mac.
    const cloudRequested = settings.mode !== 'local' && resolveLlmProcessingLocation(settings, intent) !== 'local';
    const preferredProviderId = normalizeByokProvider(aiEngine, preferredProvider);
    const mode = !cloudRequested
      ? 'local'
      : (settings.mode === 'byok'
        ? 'byok'
        : 'pro');

    if (mode === 'local') {
      return {
        intent,
        mode: 'local',
        provider: 'local',
        model: settings.model || 'qwen',
        adapterId: this.localAdapter.id,
        transport: this.localAdapter.transport,
        auth: { type: 'none' },
        reasoning: 'Local processing routes LLM calls to local model execution.',
      };
    }

    if (mode === 'pro') {
      const authState = this.getAuthState ? (this.getAuthState() || {}) : {};
      const modelAlias = authState.plan === 'pro'
        ? normalizeProModelAlias(summaryIntent ? aiEngine.summaryModel : aiEngine.llmModel)
        : 'hercules';
      return {
        intent,
        mode,
        provider: PRO_LLM_PROVIDER_ID,
        modelAlias,
        adapterId: this.proAdapter.id,
        transport: this.proAdapter.transport,
        auth: { type: 'jwt', source: 'api.escribolt.com' },
        reasoning: 'PRO mode sends LLM requests through authenticated backend proxy.',
      };
    }

    const provider = preferredProviderId;
    const model = normalizeByokModel(
      provider,
      summaryIntent ? aiEngine.summaryModel : aiEngine.llmModel
    );
    const adapter = this.byokAdapters[provider];
    const resolvedAdapter = adapter || this.getAdapterForRoute({ provider, adapterId: `http-llm-${provider}` });

    return {
      intent,
      mode: 'byok',
      provider,
      model,
      adapterId: resolvedAdapter.id,
      transport: resolvedAdapter.transport,
      auth: {
        type: 'byok',
        keyField: `aiEngine.apiKeys.${provider}`,
      },
      available: hasByokKey(aiEngine, provider),
      ...(hasByokKey(aiEngine, provider)
        ? {}
        : { unavailableReason: `Add a ${provider} API key to use BYOK mode.` }),
      reasoning: `BYOK mode sends LLM requests directly to ${provider}.`,
    };
  }

  getAdapterForRoute(route) {
    if (route.adapterId === this.localAdapter.id) {
      return this.localAdapter;
    }
    if (route.adapterId === this.proAdapter.id) {
      return this.proAdapter;
    }
    if (route.provider === 'groq') {
      return this.byokAdapters.groq;
    }
    if (route.provider === 'xai') {
      return this.byokAdapters.xai;
    }
    if (route.provider === 'anthropic') {
      return this.byokAdapters.anthropic;
    }
    if (route.provider === 'gemini') {
      return this.byokAdapters.gemini;
    }
    if (isCustomProviderId(route.provider)) {
      const customProvider = getCustomProvider(this.getSettings ? (this.getSettings().aiEngine || {}) : {}, route.provider);
      if (!customProvider) throw new Error(`Unknown custom BYOK provider: ${route.provider}`);
      return new HttpLlmAdapter(route.provider, customProvider);
    }
    return this.byokAdapters.openai;
  }

  createSessionPlan(options = {}) {
    const route = this.resolveRoute(options);
    const adapter = this.getAdapterForRoute(route);
    return {
      route,
      adapter: adapter.describe(),
    };
  }
}

module.exports = {
  LlmRouter,
};
