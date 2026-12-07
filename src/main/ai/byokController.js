const {
  assertProvider,
  getProviderCatalog,
  normalizeCustomProviderDefinition,
  normalizeProviderError,
  normalizeProviderId,
} = require('../../../public/llm/providerRegistry');

const DISCOVERY_TTL_MS = 10 * 60 * 1000;
const MAX_TOOL_ITERATIONS = 5;
const MAX_TOOL_CALLS = 12;

function isToolRejection(error) {
  const status = Number(error && error.status);
  return status === 400 || status === 404 || status === 405 || status === 422;
}

function appendToolFallbackContext(messages, tools) {
  const names = (Array.isArray(tools) ? tools : [])
    .map((tool) => tool?.function?.name || tool?.name)
    .filter(Boolean)
    .join(', ');
  if (!names) return messages;
  return [
    ...(Array.isArray(messages) ? messages : []),
    {
      role: 'system',
      content: `The selected local context is already included above. Do not call tools; answer from that context. Previously available local tools: ${names}.`,
    },
  ];
}

function createByokController({ llmRouter, getByokApiKey, getSettings = () => ({}), logger = console } = {}) {
  const discoveryCache = new Map();

  function getAdapter(provider) {
    const normalizedProvider = assertProvider(provider);
    const route = { provider: normalizedProvider, adapterId: `http-llm-${normalizedProvider}` };
    const adapter = llmRouter && typeof llmRouter.getAdapterForRoute === 'function'
      ? llmRouter.getAdapterForRoute(route)
      : null;
    if (!adapter) throw new Error(`BYOK adapter is unavailable for ${normalizedProvider}`);
    return { provider: normalizedProvider, adapter };
  }

  function requireApiKey(provider) {
    const normalizedProvider = assertProvider(provider);
    const apiKey = typeof getByokApiKey === 'function' ? getByokApiKey(normalizedProvider) : '';
    if (!apiKey) {
      throw normalizeProviderError({
        provider: normalizedProvider,
        code: 'BYOK_KEY_MISSING',
        message: `Add a ${normalizedProvider} API key to use BYOK mode.`,
      });
    }
    return { provider: normalizedProvider, apiKey };
  }

  async function complete({ provider, model, messages, prompt, selectedText, tools = [], maxTokens = 2048, executeTool } = {}) {
    const { provider: normalizedProvider, apiKey } = requireApiKey(provider);
    const { adapter } = getAdapter(normalizedProvider);
    const selectedModel = String(model || '').trim();
    const normalizedTools = Array.isArray(tools) ? tools : [];
    let currentMessages = messages;
    let toolsEnabled = normalizedTools.length > 0;
    let toolCallsUsed = 0;
    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
      let result;
      try {
        result = await adapter.complete({ provider: normalizedProvider, model: selectedModel, messages: currentMessages, prompt, selectedText, apiKey, tools: toolsEnabled ? normalizedTools : [], maxTokens });
      } catch (error) {
        if (toolsEnabled && isToolRejection(error)) {
          toolsEnabled = false;
          currentMessages = appendToolFallbackContext(currentMessages, normalizedTools);
          continue;
        }
        throw error;
      }
      if (!toolsEnabled || !Array.isArray(result.toolCalls) || result.toolCalls.length === 0) return result;
      if (toolCallsUsed + result.toolCalls.length > MAX_TOOL_CALLS) {
        throw normalizeProviderError({ provider: normalizedProvider, model: selectedModel, message: 'The local tool-call limit was reached. Try a narrower question.' });
      }
      toolCallsUsed += result.toolCalls.length;
      if (typeof executeTool !== 'function') return result;
      currentMessages = [
        ...(Array.isArray(currentMessages) ? currentMessages : []),
        { role: 'assistant', content: result.text || '', tool_calls: result.toolCalls },
      ];
      for (const toolCall of result.toolCalls) {
        const output = await executeTool(toolCall);
        currentMessages.push({ role: 'tool', tool_call_id: toolCall.id, name: toolCall.name, content: JSON.stringify(output) });
      }
    }
    throw normalizeProviderError({ provider: normalizeProviderId(provider), model, message: 'The local tool-call iteration limit was reached.' });
  }

  async function stream(options = {}, onEvent = () => {}) {
    const { provider, model, messages, prompt, selectedText, tools = [], maxTokens = 2048, executeTool, signal } = options;
    // Stop means stop: no further provider calls or tool rounds on the user's key.
    const throwIfAborted = () => {
      if (signal && signal.aborted) {
        const abortError = new Error('The chat was stopped.');
        abortError.name = 'AbortError';
        throw abortError;
      }
    };
    const { provider: normalizedProvider, apiKey } = requireApiKey(provider);
    const { adapter } = getAdapter(normalizedProvider);
    const normalizedTools = Array.isArray(tools) ? tools : [];
    let currentMessages = messages;
    let toolsEnabled = normalizedTools.length > 0;
    let toolCallsUsed = 0;
    let lastResult = { text: '', usage: {}, toolCalls: [] };
    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
      throwIfAborted();
      const events = [];
      let result;
      try {
        result = await adapter.stream({ provider: normalizedProvider, model, messages: currentMessages, prompt, selectedText, apiKey, tools: toolsEnabled ? normalizedTools : [], maxTokens, signal }, (event) => {
          events.push(event);
          if (event.type !== 'tool_call') onEvent(event);
        });
      } catch (error) {
        throwIfAborted();
        if (toolsEnabled && isToolRejection(error)) {
          toolsEnabled = false;
          currentMessages = appendToolFallbackContext(currentMessages, normalizedTools);
          continue;
        }
        throw error;
      }
      lastResult = result;
      if (!toolsEnabled || !result.toolCalls?.length || typeof executeTool !== 'function') return result;
      if (toolCallsUsed + result.toolCalls.length > MAX_TOOL_CALLS) {
        throw normalizeProviderError({ provider: normalizedProvider, model, message: 'The local tool-call limit was reached. Try a narrower question.' });
      }
      toolCallsUsed += result.toolCalls.length;
      onEvent({ type: 'tool_call', toolCalls: result.toolCalls, iteration: iteration + 1 });
      currentMessages = [
        ...(Array.isArray(currentMessages) ? currentMessages : []),
        { role: 'assistant', content: result.text || '', tool_calls: result.toolCalls },
      ];
      for (const toolCall of result.toolCalls) {
        throwIfAborted();
        const output = await executeTool(toolCall);
        currentMessages.push({ role: 'tool', tool_call_id: toolCall.id, name: toolCall.name, content: JSON.stringify(output) });
      }
    }
    return lastResult;
  }

  async function discoverModels(provider, { refresh = false } = {}) {
    const normalizedProvider = assertProvider(provider);
    const cached = discoveryCache.get(normalizedProvider);
    // refresh skips the cache so a just-saved key is actually checked against the provider.
    if (!refresh && cached && cached.expiresAt > Date.now()) return { provider: normalizedProvider, models: cached.models, cached: true };
    const { apiKey } = requireApiKey(normalizedProvider);
    const { adapter } = getAdapter(normalizedProvider);
    try {
      const models = await adapter.listModels({ apiKey });
      discoveryCache.set(normalizedProvider, { models, expiresAt: Date.now() + DISCOVERY_TTL_MS });
      return { provider: normalizedProvider, models, cached: false };
    } catch (error) {
      logger.warn(`[byok] model discovery failed for ${normalizedProvider}: ${error.userMessage || error.message}`);
      return { provider: normalizedProvider, models: [], cached: false, failed: true, error: error.userMessage || 'Model discovery failed; enter a model ID manually.' };
    }
  }

  function getProviderCatalogSnapshot() {
    const discovered = {};
    for (const [provider, entry] of discoveryCache.entries()) {
      if (entry.expiresAt > Date.now()) discovered[provider] = entry.models;
    }
    const catalog = getProviderCatalog(discovered);
    const settings = getSettings() || {};
    const customProviders = Array.isArray(settings.aiEngine?.customProviders)
      ? settings.aiEngine.customProviders.map((provider) => {
        try {
          const normalized = normalizeCustomProviderDefinition(provider);
          const discoveredModels = discovered[normalized.id] || [];
          return {
            ...normalized,
            models: [...normalized.models, ...discoveredModels]
              .filter((entry, index, all) => all.findIndex((candidate) => candidate.id === entry.id) === index),
          };
        } catch (_error) {
          return null;
        }
      }).filter(Boolean)
      : [];
    return [...catalog, ...customProviders];
  }

  return {
    complete,
    discoverModels,
    getProviderCatalog: getProviderCatalogSnapshot,
    requireApiKey,
    stream,
  };
}

module.exports = {
  DISCOVERY_TTL_MS,
  MAX_TOOL_CALLS,
  MAX_TOOL_ITERATIONS,
  appendToolFallbackContext,
  createByokController,
  isToolRejection,
};
