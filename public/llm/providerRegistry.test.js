const assert = require('node:assert/strict');
const test = require('node:test');

const {
  BYOK_LLM_PROVIDERS,
  getProviderCatalog,
  getTokenLimitParam,
  normalizeModelId,
  normalizeProviderId,
} = require('./providerRegistry');

test('provider registry normalizes xAI aliases and preserves known providers', () => {
  assert.equal(normalizeProviderId('grok'), 'xai');
  assert.equal(normalizeProviderId('x-ai'), 'xai');
  assert.deepEqual(BYOK_LLM_PROVIDERS, ['openai', 'groq', 'xai', 'anthropic', 'gemini']);
});

test('custom model IDs are preserved while empty IDs use provider defaults', () => {
  assert.equal(normalizeModelId('openai', 'my-fine-tuned-model'), 'my-fine-tuned-model');
  assert.equal(normalizeModelId('xai', '  grok-custom  '), 'grok-custom');
  assert.equal(normalizeModelId('gemini', ''), 'gemini-2.0-flash');
});

test('unknown providers are rejected and token policy is centralized', () => {
  assert.throws(() => require('./providerRegistry').getProviderDefinition('not-a-provider'));
  assert.deepEqual(getTokenLimitParam('openai', 'gpt-5-nano', 123), { max_completion_tokens: 123 });
  assert.deepEqual(getTokenLimitParam('xai', 'grok-custom', 123), { max_tokens: 123 });
});

test('catalog exposes capability metadata without secrets', () => {
  const catalog = getProviderCatalog();
  const xai = catalog.find((provider) => provider.id === 'xai');
  assert.equal(xai.label, 'Grok (xAI)');
  assert.equal(xai.capabilities.tools, true);
  assert.equal(Object.prototype.hasOwnProperty.call(xai, 'apiKey'), false);
});
