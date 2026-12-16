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

test('the local summary stream reports the model loading to onProgress, separately from the text', async () => {
  const { EventEmitter } = require('node:events');
  const { runLocalStreamingPromptCompletion } = require('./backendClient');
  const lines = [
    'data: {"event":"progress","step":"model-setup","stage":"loading-model","message":"Loading","estimatedMs":3500}',
    'data: {"event":"progress","step":"model-setup","stage":"model-loaded","message":"Local AI model is ready."}',
    'data: {"event":"chunk","text":"Summary"}',
    'data: {"event":"done"}',
  ];
  const httpModule = {
    request(_options, onResponse) {
      const request = new EventEmitter();
      request.write = () => {};
      request.end = () => setImmediate(() => {
        const response = new EventEmitter();
        onResponse(response);
        response.emit('data', `${lines.join('\n')}\n`);
        response.emit('end');
      });
      return request;
    },
  };
  const progress = [];
  const chunks = [];
  const text = await runLocalStreamingPromptCompletion({
    prompt: 'Summarize', onChunk: (chunk) => chunks.push(chunk), onProgress: (event) => progress.push(event),
    httpModule, logger: quietLogger,
  });
  assert.equal(text, 'Summary');
  assert.deepEqual(chunks, ['Summary']);
  assert.deepEqual(progress, [
    { step: 'model-setup', stage: 'loading-model', message: 'Loading', estimatedMs: 3500 },
    { step: 'model-setup', stage: 'model-loaded', message: 'Local AI model is ready.' },
  ]);
});
