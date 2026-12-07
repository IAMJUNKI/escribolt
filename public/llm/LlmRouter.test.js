const assert = require('node:assert/strict');
const test = require('node:test');

const { LlmRouter } = require('./LlmRouter');

function createRouter(settings, authState = {}) {
  return new LlmRouter({
    getSettings: () => settings,
    getAuthState: () => authState,
  });
}

function createSettings(processingModes, mode = 'local') {
  return {
    mode,
    model: 'qwen',
    processingModes,
    aiEngine: {
      llmProvider: 'openai',
      summaryProvider: 'openai',
      llmModel: 'gpt-5-nano',
      summaryModel: 'gpt-5-nano',
      apiKeys: {
        openai: { present: false, last4: '' },
        groq: { present: false, last4: '' },
        xai: { present: false, last4: '' },
        anthropic: { present: false, last4: '' },
        gemini: { present: false, last4: '' },
      },
    },
  };
}

test('chat route uses aiActions processing setting', () => {
  const router = createRouter(createSettings({
    aiActions: 'local',
    summaries: 'cloud',
  }, 'local'));

  const plan = router.createSessionPlan({ intent: 'global-ask' });

  assert.equal(plan.route.mode, 'local');
  assert.equal(plan.route.provider, 'local');
});

test('summary route uses summaries processing setting independently', () => {
  const router = createRouter(createSettings({
    aiActions: 'local',
    summaries: 'cloud',
  }, 'pro'));

  const plan = router.createSessionPlan({ intent: 'recording-summary' });

  assert.equal(plan.route.mode, 'pro');
  assert.equal(plan.route.provider, 'escribolt');
});

test('summary route can be local while chat route is cloud', () => {
  const router = createRouter(createSettings({
    aiActions: 'cloud',
    summaries: 'local',
  }, 'pro'));

  const summaryPlan = router.createSessionPlan({ intent: 'recording-summary' });
  const chatPlan = router.createSessionPlan({ intent: 'global-ask' });

  assert.equal(summaryPlan.route.mode, 'local');
  assert.equal(chatPlan.route.mode, 'pro');
});

test('without a cloud provider (local mode) a workflow set to Cloud still runs on this Mac', () => {
  const router = createRouter(createSettings({
    aiActions: 'cloud',
    summaries: 'cloud',
  }, 'local'), { isLoggedIn: true, plan: 'pro' });

  assert.equal(router.createSessionPlan({ intent: 'recording-summary' }).route.mode, 'local');
  assert.equal(router.createSessionPlan({ intent: 'global-ask' }).route.mode, 'local');
});

test('PRO mode stays on managed routing when a BYOK key is also present', () => {
  const settings = createSettings({
    aiActions: 'cloud',
    summaries: 'cloud',
    }, 'pro');
  settings.aiEngine.apiKeys.openai.present = true;

  const router = createRouter(settings, { isLoggedIn: true, plan: 'pro' });
  const summaryPlan = router.createSessionPlan({ intent: 'recording-summary' });
  const chatPlan = router.createSessionPlan({ intent: 'global-ask' });

    assert.equal(summaryPlan.route.mode, 'pro');
    assert.equal(chatPlan.route.mode, 'pro');
    assert.equal(summaryPlan.route.provider, 'escribolt');
    assert.equal(chatPlan.route.provider, 'escribolt');
});

test('Community PRO route is limited to Hercules', () => {
    const settings = createSettings({ aiActions: 'cloud', summaries: 'cloud' }, 'pro');
    settings.aiEngine.llmModel = 'zeus';
    const plan = createRouter(settings, { isLoggedIn: true, plan: 'free' }).createSessionPlan({ intent: 'global-ask' });
    assert.equal(plan.route.mode, 'pro');
    assert.equal(plan.route.modelAlias, 'hercules');
});

test('BYOK mode uses the selected provider when its key is present', () => {
    const settings = createSettings({
        aiActions: 'cloud',
        summaries: 'cloud',
    }, 'byok');
    settings.aiEngine.apiKeys.openai.present = true;

    const router = createRouter(settings);
    const summaryPlan = router.createSessionPlan({ intent: 'recording-summary' });
    const chatPlan = router.createSessionPlan({ intent: 'global-ask' });

    assert.equal(summaryPlan.route.mode, 'byok');
    assert.equal(chatPlan.route.mode, 'byok');
    assert.equal(summaryPlan.route.provider, 'openai');
    assert.equal(chatPlan.route.provider, 'openai');
});

test('explicit BYOK mode never falls back to PRO when the selected key is missing', () => {
  const settings = createSettings({ aiActions: 'cloud', summaries: 'cloud' }, 'byok');
  settings.aiEngine.llmProvider = 'grok';
  settings.aiEngine.llmModel = 'my-custom-grok-model';
  const plan = createRouter(settings).createSessionPlan({ intent: 'global-ask' });
  assert.equal(plan.route.mode, 'byok');
  assert.equal(plan.route.provider, 'xai');
  assert.equal(plan.route.model, 'my-custom-grok-model');
  assert.equal(plan.route.available, false);
  assert.match(plan.route.unavailableReason, /xai API key/i);
});

test('configured custom provider routes to its local OpenAI-compatible adapter', () => {
  const settings = createSettings({ aiActions: 'cloud', summaries: 'cloud' }, 'byok');
  settings.aiEngine.llmProvider = 'custom:my-gateway';
  settings.aiEngine.llmModel = 'vendor/private-model';
  settings.aiEngine.customProviders = [{
    id: 'custom:my-gateway',
    label: 'My Gateway',
    endpoint: 'https://gateway.example.com/v1',
    models: [{ id: 'vendor/private-model', label: 'Private model' }],
  }];
  settings.aiEngine.apiKeys.custom = { 'custom:my-gateway': { present: true, last4: '7890' } };
  const plan = createRouter(settings).createSessionPlan({ intent: 'global-ask' });
  assert.equal(plan.route.mode, 'byok');
  assert.equal(plan.route.provider, 'custom:my-gateway');
  assert.equal(plan.route.model, 'vendor/private-model');
  assert.equal(plan.route.adapterId, 'http-llm-custom:my-gateway');
  assert.equal(plan.adapter.label, 'My Gateway (BYOK)');
});
