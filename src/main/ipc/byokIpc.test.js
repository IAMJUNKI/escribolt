const assert = require('node:assert/strict');
const test = require('node:test');
const { addCustomProviderModel, removeCustomProvider, saveCustomProvider } = require('./byokIpc');

function createCustomProviderHarness() {
  const settings = {
    mode: 'byok',
    aiEngine: { customProviders: [], apiKeys: { custom: {} } },
  };
  const keys = {};
  const persistSettings = () => {};
  const listByokKeyStatus = () => ({ custom: Object.fromEntries(Object.entries(keys).map(([id, value]) => [id, { present: !!value, last4: value.slice(-4) }])) });
  const normalizeAiEngineRoutingSettings = (aiEngine) => aiEngine;
  const syncByokKeyMetadataIntoSettings = (target) => { target.aiEngine.apiKeys = listByokKeyStatus(); };
  return {
    settings,
    keys,
    getSettings: () => settings,
    getByokApiKey: (provider) => keys[provider] || '',
    setByokApiKey: (provider, apiKey) => { keys[provider] = apiKey; },
    clearByokApiKey: (provider) => { delete keys[provider]; },
    listByokKeyStatus,
    persistSettings,
    normalizeAiEngineRoutingSettings,
    syncByokKeyMetadataIntoSettings,
  };
}

test('custom provider can be saved, extended with model IDs, and removed', () => {
  const harness = createCustomProviderHarness();
  const saved = saveCustomProvider({
    ...harness,
    payload: {
      label: 'Team Gateway',
      endpoint: 'https://gateway.example.com/v1',
      apiKey: 'secret-key-1234',
      models: ['team-model'],
    },
  });
  assert.equal(saved.status, 'success');
  const providerId = saved.provider.id;
  assert.match(providerId, /^custom:/);
  assert.equal(harness.keys[providerId], 'secret-key-1234');

  const added = addCustomProviderModel({
    ...harness,
    payload: { providerId, modelId: 'team-model-2' },
  });
  assert.equal(added.status, 'success');
  assert.deepEqual(harness.settings.aiEngine.customProviders[0].models.map((model) => model.id), ['team-model', 'team-model-2']);

  const removed = removeCustomProvider({ ...harness, payload: { providerId } });
  assert.equal(removed.status, 'success');
  assert.deepEqual(harness.settings.aiEngine.customProviders, []);
  assert.equal(harness.keys[providerId], undefined);
});

test('custom provider rejects non-HTTPS public endpoints', () => {
  const harness = createCustomProviderHarness();
  const result = saveCustomProvider({
    ...harness,
    payload: {
      label: 'Unsafe Gateway',
      endpoint: 'http://gateway.example.com/v1',
      apiKey: 'secret',
      models: ['model'],
    },
  });
  assert.equal(result.status, 'error');
  assert.match(result.message, /HTTPS/i);
});
