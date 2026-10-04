const assert = require('node:assert/strict');
const test = require('node:test');

const { resolveFeatureRoute } = require('./routing');

function settings(mode, location = 'cloud') {
  return {
    mode,
    model: 'qwen',
    processingModes: {
      dictation: location,
      meetingTranscription: location,
      aiActions: location,
      summaries: location,
    },
    aiEngine: {
      sttProvider: 'deepgram',
      llmProvider: 'openai',
      summaryProvider: 'openai',
      llmModel: 'gpt-5-nano',
      summaryModel: 'gpt-5-nano',
      apiKeys: { openai: { present: true }, deepgram: { present: true } },
    },
  };
}

test('local workflow wins over account mode', () => {
  const route = resolveFeatureRoute({
    feature: 'chat',
    settings: settings('pro', 'local'),
    authState: { isLoggedIn: true },
  });
  assert.equal(route.mode, 'local');
  assert.equal(route.available, true);
});

test('PRO mode is not changed by leftover BYOK keys', () => {
  const route = resolveFeatureRoute({
    feature: 'chat',
    settings: settings('pro'),
    authState: { isLoggedIn: true },
    keyStatus: { openai: { present: true } },
  });
  assert.equal(route.mode, 'pro');
  assert.equal(route.provider, 'escribolt');
  assert.equal(route.available, true);
});

test('BYOK is available only for a configured provider key', () => {
  const configured = resolveFeatureRoute({
    feature: 'summary',
    settings: settings('byok'),
    keyStatus: { openai: { present: true } },
  });
  const missing = resolveFeatureRoute({
    feature: 'summary',
    settings: settings('byok'),
    keyStatus: { openai: { present: false } },
  });
  assert.equal(configured.mode, 'byok');
  assert.equal(configured.available, true);
  assert.equal(missing.available, false);
  assert.ok(missing.unavailableReason);
});

test('PRO route reports authentication unavailability', () => {
  const route = resolveFeatureRoute({
    feature: 'chat-title',
    settings: settings('pro'),
    authState: { isLoggedIn: false },
  });
  assert.equal(route.mode, 'pro');
  assert.equal(route.available, false);
});
