const assert = require('node:assert/strict');
const test = require('node:test');

const { getModelMemory, unloadModels } = require('./runtimeIpc');

const memory = {
  speech: { loaded: true, model: 'mlx-community/parakeet', bytes: 1, idleUnloadSeconds: 300, inUse: false, unloadsInSeconds: 120 },
  llm: { loaded: false, model: 'mlx-community/qwen', bytes: 0, idleUnloadSeconds: 300, inUse: false, unloadsInSeconds: null },
  totalBytes: 1,
};

test('model memory comes from the backend', async () => {
  const calls = [];
  const result = await getModelMemory({
    postToBackendAsync: async (path, body) => { calls.push([path, body]); return { status: 'ok', memory }; },
  });
  assert.deepEqual(calls, [['/runtime/models/memory', {}]]);
  assert.deepEqual(result, { status: 'success', memory });
});

test('model memory reports an error when the backend is not reachable', async () => {
  const result = await getModelMemory({ postToBackendAsync: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(result.status, 'error');
  assert.equal(result.memory, null);
});

test('unloading sends only known model names and returns the new memory', async () => {
  const calls = [];
  const result = await unloadModels(['llm', 'everything'], {
    postToBackendAsync: async (path, body) => {
      calls.push([path, body]);
      return { status: 'ok', released: { transcriber: false, enhancer: true }, memory };
    },
  });
  assert.deepEqual(calls, [['/runtime/release_models', { models: ['llm'] }]]);
  assert.equal(result.status, 'success');
  assert.deepEqual(result.released, { transcriber: false, enhancer: true });
  assert.deepEqual(result.memory, memory);
});

test('unloading passes on that a model is in use', async () => {
  const result = await unloadModels(['speech'], {
    postToBackendAsync: async () => ({ status: 'busy', message: 'A model is in use. Try again when it finishes.' }),
  });
  assert.deepEqual(result, { status: 'busy', message: 'A model is in use. Try again when it finishes.', memory: null });
});
