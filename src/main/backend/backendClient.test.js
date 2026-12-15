const assert = require('node:assert/strict');
const test = require('node:test');

const { postToBackendRawWithRecovery, syncSettingsToBackend } = require('./backendClient');

const quietLogger = { warn() {}, error() {}, log() {} };

test('after the backend restarts, the saved models are sent again before the request is retried', async () => {
  const calls = [];
  let attempts = 0;
  const result = await postToBackendRawWithRecovery('/transcribe', { a: 1 }, {}, {
    requestBackendPostRaw: async (urlPath) => {
      calls.push(urlPath);
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
      return 'ok';
    },
    ensureBackendReady: async () => {},
    isPackaged: true,
    afterRestart: () => syncSettingsToBackend({
      models: [{ id: 'qwen', path: 'mlx-community/Qwen2.5-7B-Instruct-4bit' }],
      selectedModel: 'qwen',
      sttModelPath: 'mlx-community/parakeet-tdt-0.6b-v3',
      postToBackendAsync: async (urlPath, body) => { calls.push(`${urlPath} ${body.model_path}`); return {}; },
      logger: quietLogger,
    }),
    logger: quietLogger,
  });
  assert.equal(result, 'ok');
  assert.deepEqual(calls, [
    '/transcribe',
    '/set_model mlx-community/Qwen2.5-7B-Instruct-4bit',
    '/set_stt_model mlx-community/parakeet-tdt-0.6b-v3',
    '/transcribe',
  ]);
});

test('a failed resync does not stop the retry', async () => {
  let attempts = 0;
  const result = await postToBackendRawWithRecovery('/transcribe', {}, {}, {
    requestBackendPostRaw: async () => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
      return 'ok';
    },
    ensureBackendReady: async () => {},
    afterRestart: async () => { throw new Error('still starting'); },
    logger: quietLogger,
  });
  assert.equal(result, 'ok');
});
