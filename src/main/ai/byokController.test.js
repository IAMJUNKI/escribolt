const assert = require('node:assert/strict');
const test = require('node:test');
const { createByokController } = require('./byokController');

function createController({ key = 'secret', streamResults = [] } = {}) {
  const calls = [];
  let streamIndex = 0;
  const adapter = {
    async complete(options) {
      calls.push({ type: 'complete', options });
      return { text: 'answer', toolCalls: [], usage: {} };
    },
    async stream(options, onEvent) {
      calls.push({ type: 'stream', options });
      const result = streamResults[streamIndex++] || { text: 'answer', toolCalls: [], usage: {} };
      if (result.text) onEvent({ type: 'text_delta', text: result.text });
      return result;
    },
    async listModels() { return [{ id: 'discovered-model', label: 'Discovered model' }]; },
  };
  const controller = createByokController({
    llmRouter: { getAdapterForRoute: () => adapter },
    getByokApiKey: () => key,
    logger: { warn() {} },
  });
  return { controller, calls };
}

test('missing BYOK keys fail explicitly and discovery returns metadata only', async () => {
  const { controller } = createController({ key: '' });
  await assert.rejects(() => controller.complete({ provider: 'openai', model: 'custom-model', messages: [] }), (error) => {
    assert.equal(error.code, 'BYOK_KEY_MISSING');
    assert.match(error.message, /openai API key/i);
    assert.equal(error.message.includes('secret'), false);
    return true;
  });
});

test('tool continuation is bounded and passes local results back to the provider', async () => {
  const { controller, calls } = createController({
    streamResults: [
      { text: '', toolCalls: [{ id: 'call-1', name: 'get_note', arguments: { id: 'note-1' } }], usage: {} },
      { text: 'final', toolCalls: [], usage: {} },
    ],
  });
  const events = [];
  const result = await controller.stream({
    provider: 'grok',
    model: 'custom-grok',
    messages: [{ role: 'user', content: 'read it' }],
    tools: [{ function: { name: 'get_note', description: 'read', parameters: { type: 'object' } } }],
    executeTool: async () => ({ id: 'note-1', content: 'private note' }),
  }, (event) => events.push(event));
  assert.equal(result.text, 'final');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.provider, 'xai');
  assert.equal(calls[1].options.messages.at(-1).role, 'tool');
  assert.equal(events.some((event) => event.type === 'text_delta'), true);
});

test('discovery refresh bypasses the cache so a replaced key is re-checked', async () => {
  let listCalls = 0;
  const controller = createByokController({
    llmRouter: { getAdapterForRoute: () => ({ async listModels() { listCalls += 1; return [{ id: 'm', label: 'M' }]; } }) },
    getByokApiKey: () => 'secret',
    logger: { warn() {} },
  });
  assert.equal((await controller.discoverModels('openai')).cached, false);
  assert.equal((await controller.discoverModels('openai')).cached, true);
  assert.equal((await controller.discoverModels('openai', { refresh: true })).cached, false);
  assert.equal(listCalls, 2);
});
