/**
 * The single source of truth for Electron BYOK providers.
 *
 * This module is deliberately free of Electron/React imports so it can be
 * shared by the main-process adapters, settings normalization, and tests.
 * Endpoints are fixed here; model IDs are user data and are never interpolated
 * into an endpoint except for Gemini's fixed-path model segment.
 */

const PROVIDER_DEFINITIONS = Object.freeze({
  openai: Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    aliases: Object.freeze([]),
    protocol: 'openai-compatible',
    endpoint: 'https://api.openai.com/v1',
    defaultModel: 'gpt-5-nano',
    capabilities: Object.freeze({ streaming: true, tools: true }),
  }),
  groq: Object.freeze({
    id: 'groq',
    label: 'Groq',
    aliases: Object.freeze([]),
    protocol: 'openai-compatible',
    endpoint: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    capabilities: Object.freeze({ streaming: true, tools: true }),
  }),
  xai: Object.freeze({
    id: 'xai',
    label: 'Grok (xAI)',
    aliases: Object.freeze(['grok', 'x-ai']),
    protocol: 'openai-compatible',
    endpoint: 'https://api.x.ai/v1',
    defaultModel: 'grok-3-mini',
    capabilities: Object.freeze({ streaming: true, tools: true }),
  }),
  anthropic: Object.freeze({
    id: 'anthropic',
    label: 'Anthropic',
    aliases: Object.freeze([]),
    protocol: 'anthropic',
    endpoint: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-20250514',
    capabilities: Object.freeze({ streaming: true, tools: true }),
  }),
  gemini: Object.freeze({
    id: 'gemini',
    label: 'Gemini',
    aliases: Object.freeze([]),
    protocol: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.0-flash',
    capabilities: Object.freeze({ streaming: true, tools: true }),
  }),
});

const DEFAULT_MODEL_CATALOG = Object.freeze({
  openai: Object.freeze([
    Object.freeze({ id: 'gpt-5-nano', label: 'GPT-5 Nano' }),
    Object.freeze({ id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' }),
    Object.freeze({ id: 'gpt-4o-mini', label: 'GPT-4o Mini' }),
  ]),
  groq: Object.freeze([
    Object.freeze({ id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' }),
    Object.freeze({ id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant' }),
    Object.freeze({ id: 'deepseek-r1-distill-llama-70b', label: 'DeepSeek R1 Distill Llama 70B' }),
  ]),
  xai: Object.freeze([
    Object.freeze({ id: 'grok-3-mini', label: 'Grok 3 Mini' }),
    Object.freeze({ id: 'grok-3', label: 'Grok 3' }),
  ]),
  anthropic: Object.freeze([
    Object.freeze({ id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' }),
    Object.freeze({ id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' }),
    Object.freeze({ id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' }),
  ]),
  gemini: Object.freeze([
    Object.freeze({ id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' }),
    Object.freeze({ id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' }),
  ]),
});

const PROVIDER_ALIASES = Object.freeze(Object.keys(PROVIDER_DEFINITIONS).reduce((aliases, providerId) => {
  aliases[providerId] = providerId;
  for (const alias of PROVIDER_DEFINITIONS[providerId].aliases) aliases[alias] = providerId;
  return aliases;
}, {}));

const BYOK_LLM_PROVIDERS = Object.freeze(Object.keys(PROVIDER_DEFINITIONS));

function normalizeProviderId(provider = '') {
  const normalized = String(provider || '').trim().toLowerCase();
  return PROVIDER_ALIASES[normalized] || '';
}

function assertProvider(provider = '') {
  const normalized = normalizeProviderId(provider);
  if (!normalized) {
    throw new Error(`Unknown BYOK provider: ${String(provider || '').trim() || '(empty)'}`);
  }
  return normalized;
}

function getProviderDefinition(provider = '') {
  const normalized = assertProvider(provider);
  return PROVIDER_DEFINITIONS[normalized];
}

function normalizeModelId(provider = 'openai', model = '') {
  const definition = getProviderDefinition(provider);
  const normalized = String(model || '').trim();
  return normalized || definition.defaultModel;
}

function getDefaultModelCatalog(provider = '') {
  const normalized = assertProvider(provider);
  return (DEFAULT_MODEL_CATALOG[normalized] || []).map((entry) => ({ ...entry }));
}

function mergeModelCatalog(provider = '', discoveredModels = []) {
  const normalized = assertProvider(provider);
  const result = [];
  const seen = new Set();
  const add = (entry) => {
    const id = typeof entry === 'string' ? entry.trim() : String(entry && entry.id || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    result.push({
      id,
      label: typeof entry === 'string' ? id : String(entry.label || id),
      ...(typeof entry === 'object' && entry && entry.ownedBy ? { ownedBy: String(entry.ownedBy) } : {}),
    });
  };
  getDefaultModelCatalog(normalized).forEach(add);
  (Array.isArray(discoveredModels) ? discoveredModels : []).forEach(add);
  return result;
}

function getProviderCatalog(discovered = {}) {
  return BYOK_LLM_PROVIDERS.map((providerId) => {
    const definition = PROVIDER_DEFINITIONS[providerId];
    return {
      id: definition.id,
      label: definition.label,
      protocol: definition.protocol,
      capabilities: { ...definition.capabilities },
      models: mergeModelCatalog(providerId, discovered[providerId]),
    };
  });
}

function getTokenLimitParam(provider = '', model = '', maxTokens = 2048) {
  const normalizedProvider = assertProvider(provider);
  const safeMaxTokens = Math.max(1, Math.floor(Number(maxTokens) || 2048));
  const normalizedModel = String(model || '').trim().toLowerCase();
  const usesCompletionTokens = normalizedProvider === 'openai'
    && (/^(gpt-5|o1|o3|o4)/.test(normalizedModel));
  return usesCompletionTokens
    ? { max_completion_tokens: safeMaxTokens }
    : { max_tokens: safeMaxTokens };
}

function normalizeProviderError({ provider, model, status = 0, retryable = false, message = '', code = 'BYOK_PROVIDER_ERROR' } = {}) {
  const safeProvider = normalizeProviderId(provider) || 'unknown';
  const safeModel = String(model || '').trim() || 'unknown';
  const safeStatus = Number.isFinite(Number(status)) ? Number(status) : 0;
  const raw = String(message || '').replace(/[\r\n]+/g, ' ').trim();
  const safeText = raw
    .replace(/bearer\s+[a-z0-9._-]+/ig, 'Bearer [redacted]')
    .replace(/(api[_ -]?key|x-api-key|authorization)\s*[:=]\s*[^ ,;]+/ig, '$1: [redacted]')
    .slice(0, 500);
  const error = new Error(safeText || `${safeProvider} request failed`);
  error.code = code;
  error.provider = safeProvider;
  error.model = safeModel;
  error.status = safeStatus;
  error.retryable = retryable === true || safeStatus === 408 || safeStatus === 429 || safeStatus >= 500;
  error.userMessage = safeText || `The ${safeProvider} request failed. Check the provider settings and try again.`;
  return error;
}

module.exports = {
  BYOK_LLM_PROVIDERS,
  DEFAULT_MODEL_CATALOG,
  PROVIDER_DEFINITIONS,
  PROVIDER_ALIASES,
  assertProvider,
  getDefaultModelCatalog,
  getProviderCatalog,
  getProviderDefinition,
  getTokenLimitParam,
  mergeModelCatalog,
  normalizeModelId,
  normalizeProviderError,
  normalizeProviderId,
};
