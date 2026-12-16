const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');

const { registerChatStreamIpc } = require('./chatHandlers');

function createIpcMain() {
  const listeners = new Map();
  const handlers = new Map();
  return {
    listeners,
    handlers,
    on: (channel, listener) => listeners.set(channel, listener),
    handle: (channel, handler) => handlers.set(channel, handler),
    removeHandler: (channel) => handlers.delete(channel),
  };
}

function createStreamingHttp(lines, { waitForDestroy = false, statusCode = 200, body = null } = {}) {
  const requests = [];
  return {
    requests,
    request(_options, onResponse) {
      const request = new EventEmitter();
      request.write = () => {};
      request.end = () => {
        if (waitForDestroy) return;
        setImmediate(() => {
          const response = new EventEmitter();
          response.statusCode = statusCode;
          response.setEncoding = () => {};
          onResponse(response);
          response.emit('data', body !== null ? body : `${lines.join('\n')}\n`);
          response.emit('end');
        });
      };
      request.destroy = () => {
        request.destroyedByTest = true;
        request.emit('error', new Error('cancelled'));
      };
      requests.push(request);
      return request;
    },
  };
}

function registerWithHttp(httpModule, extra = {}) {
  const ipcMain = createIpcMain();
  registerChatStreamIpc({
    ipcMain,
    userSettingsStore: { store: { mode: 'local', aiEngine: {} } },
    getNotesData: () => ({ notes: [], folders: [] }),
    getRecordingsData: () => ({ recordings: [] }),
    getChatsData: () => ({ chats: [] }),
    getByokApiKey: () => '',
    readAuthJwtWithAutoRefresh: async () => '',
    getDeviceIdHash: () => '',
    llmRouter: {},
    ensureBackendReady: async () => {},
    getBackendPort: () => 8000,
    backendHost: '127.0.0.1',
    httpModule,
    ...extra,
  });
  return ipcMain;
}

test('chat v2 stream events retain request and chat correlation with monotonic sequence numbers', async () => {
  const httpModule = createStreamingHttp([
    'data: {"event":"chunk","text":"Hello"}',
    'data: {"event":"progress","step":"answer","message":"Writing"}',
    'data: {"event":"done"}',
  ]);
  const ipcMain = registerWithHttp(httpModule);
  const events = [];
  const sender = { send: (channel, payload) => events.push({ channel, payload }), isDestroyed: () => false };

  const result = ipcMain.handlers.get('chat:v2:start')({ sender }, {
    requestId: 'request-1',
    chatId: 'chat-1',
    assistantMessageId: 'assistant-1',
    prompt: 'Question',
    chatHistory: [],
    clientMessages: [],
  });
  assert.equal(result.accepted, true);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  const payloads = events.filter((entry) => entry.channel === 'chat:v2:event').map((entry) => entry.payload);
  assert.deepEqual(payloads.map((entry) => entry.type), ['progress', 'progress', 'delta', 'progress', 'completed']);
  assert.ok(payloads.every((entry) => entry.requestId === 'request-1'));
  assert.ok(payloads.every((entry) => entry.chatId === 'chat-1'));
  assert.deepEqual(payloads.map((entry) => entry.sequence), [1, 2, 3, 4, 5]);
});

test('chat v2 cancellation targets only the requested run and is rehydratable until acknowledged', async () => {
  const httpModule = createStreamingHttp([], { waitForDestroy: true });
  const ipcMain = registerWithHttp(httpModule);
  const events = [];
  const sender = { send: (_channel, payload) => events.push(payload), isDestroyed: () => false };

  ipcMain.handlers.get('chat:v2:start')({ sender }, {
    requestId: 'request-2',
    chatId: 'chat-2',
    assistantMessageId: 'assistant-2',
    prompt: 'Question',
    clientMessages: [],
  });
  await new Promise((resolve) => setImmediate(resolve));

  const cancelled = ipcMain.handlers.get('chat:v2:cancel')({}, { requestId: 'request-2' });
  assert.equal(cancelled.cancelled, true);
  assert.equal(httpModule.requests[0].destroyedByTest, true);
  assert.equal(events.at(-1).type, 'cancelled');

  const snapshots = ipcMain.handlers.get('chat:v2:active')({ sender });
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].status, 'cancelled');
  assert.equal(ipcMain.handlers.get('chat:v2:acknowledge')({}, { requestId: 'request-2' }).acknowledged, true);
  assert.deepEqual(ipcMain.handlers.get('chat:v2:active')({ sender }), []);
});

test('BYOK chat stays in Electron and never opens the Python chat endpoint', async () => {
  const ipcMain = createIpcMain();
  const byokCalls = [];
  registerChatStreamIpc({
    ipcMain,
    userSettingsStore: {
      store: {
        mode: 'byok',
        aiEngine: {
          llmProvider: 'grok',
          llmModel: 'custom-grok-model',
          apiKeys: { xai: { present: true } },
        },
      },
    },
    getNotesData: () => ({ notes: [], folders: [] }),
    getRecordingsData: () => ({ recordings: [] }),
    getChatsData: () => ({ chats: [] }),
    getByokApiKey: () => 'secret',
    readAuthJwtWithAutoRefresh: async () => '',
    getDeviceIdHash: () => '',
    llmRouter: {},
    byokController: {
      stream: async (options, onEvent) => {
        byokCalls.push(options);
        onEvent({ type: 'text_delta', text: 'private answer' });
        return { text: 'private answer', usage: {}, toolCalls: [] };
      },
    },
    ensureBackendReady: async () => { throw new Error('Python backend must not be called for BYOK'); },
    getBackendPort: () => 8000,
    backendHost: '127.0.0.1',
    httpModule: { request: () => { throw new Error('Python chat endpoint must not be called'); } },
  });
  const events = [];
  const sender = { send: (_channel, payload) => events.push(payload), isDestroyed: () => false };
  const result = ipcMain.handlers.get('chat:v2:start')({ sender }, {
    requestId: 'byok-request', chatId: 'byok-chat', assistantMessageId: 'byok-assistant', prompt: 'Question', clientMessages: [],
  });
  assert.equal(result.accepted, true);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(byokCalls[0].provider, 'grok');
  assert.equal(byokCalls[0].model, 'custom-grok-model');
  assert.equal(events.some((event) => event.type === 'delta' && event.text === 'private answer'), true);
  assert.equal(events.at(-1).type, 'completed');
});

async function runChat(ipcMain, requestId = 'r') {
  const events = [];
  const sender = { send: (_channel, payload) => events.push(payload), isDestroyed: () => false };
  ipcMain.handlers.get('chat:v2:start')({ sender }, {
    requestId, chatId: 'c', assistantMessageId: 'a', prompt: 'Question', clientMessages: [],
  });
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
  return events;
}

test('an HTTP error from the backend fails the chat instead of saving an empty answer', async () => {
  const ipcMain = registerWithHttp(createStreamingHttp([], { statusCode: 500, body: '{"detail":"model crashed"}' }));
  const events = await runChat(ipcMain);
  assert.equal(events.at(-1).type, 'failed');
  assert.match(events.at(-1).message, /model crashed/);
});

test('a backend that rejects the app token asks for a restart', async () => {
  const ipcMain = registerWithHttp(createStreamingHttp([], { statusCode: 401, body: '{"detail":"bad token"}' }));
  const events = await runChat(ipcMain);
  assert.equal(events.at(-1).type, 'failed');
  assert.match(events.at(-1).message, /Restart Escribolt/);
});

test('a stream that ends with no text and no done event is a failure', async () => {
  const ipcMain = registerWithHttp(createStreamingHttp(['data: {"event":"progress","step":"llm","message":"Thinking"}']));
  const events = await runChat(ipcMain);
  assert.equal(events.at(-1).type, 'failed');
  assert.match(events.at(-1).message, /without an answer/);
});

test('a backend that stops responding times out', async () => {
  const httpModule = createStreamingHttp([], { waitForDestroy: true });
  const original = httpModule.request.bind(httpModule);
  httpModule.request = (options, onResponse) => {
    const request = original(options, onResponse);
    request.setTimeout = (ms, onTimeout) => { request.timeoutMs = ms; setImmediate(onTimeout); };
    request.destroy = (error) => { request.emit('error', error || new Error('destroyed')); };
    return request;
  };
  const ipcMain = registerWithHttp(httpModule, { chatStreamIdleTimeoutMs: 5 });
  const events = await runChat(ipcMain);
  assert.equal(httpModule.requests[0].timeoutMs, 5);
  assert.equal(events.at(-1).type, 'failed');
  assert.match(events.at(-1).message, /stopped responding/);
});

test('stopping a BYOK chat aborts the provider request', async () => {
  const ipcMain = createIpcMain();
  let receivedSignal = null;
  registerChatStreamIpc({
    ipcMain,
    userSettingsStore: { store: { mode: 'byok', aiEngine: { llmProvider: 'openai', llmModel: 'gpt-4o-mini' } } },
    getNotesData: () => ({ notes: [], folders: [] }),
    getRecordingsData: () => ({ recordings: [] }),
    getChatsData: () => ({ chats: [] }),
    getByokApiKey: () => 'secret',
    readAuthJwtWithAutoRefresh: async () => '',
    getDeviceIdHash: () => '',
    llmRouter: {},
    byokController: {
      stream: (options) => new Promise((_resolve, reject) => {
        receivedSignal = options.signal;
        options.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
    },
    ensureBackendReady: async () => {},
    getBackendPort: () => 8000,
    backendHost: '127.0.0.1',
  });
  const events = [];
  const sender = { send: (_channel, payload) => events.push(payload), isDestroyed: () => false };
  ipcMain.handlers.get('chat:v2:start')({ sender }, {
    requestId: 'byok-stop', chatId: 'c', assistantMessageId: 'a', prompt: 'Question', clientMessages: [],
  });
  for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(receivedSignal, 'the provider call got an abort signal');
  ipcMain.handlers.get('chat:v2:cancel')({}, { requestId: 'byok-stop' });
  assert.equal(receivedSignal.aborted, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.at(-1).type, 'cancelled');
});

test('a local model loading after an idle unload reaches the chat with its estimate and start time', async () => {
  const httpModule = createStreamingHttp([
    'data: {"event":"progress","step":"model-setup","stage":"loading-model","message":"Loading cached Qwen 3.5 model.","estimatedMs":4000}',
    'data: {"event":"progress","step":"model-setup","stage":"model-loaded","message":"Local AI model is ready."}',
    'data: {"event":"chunk","text":"Hi"}',
    'data: {"event":"done"}',
  ]);
  const ipcMain = registerWithHttp(httpModule);
  const events = [];
  const sender = { send: (channel, payload) => events.push({ channel, payload }), isDestroyed: () => false };
  const before = Date.now();
  ipcMain.handlers.get('chat:v2:start')({ sender }, {
    requestId: 'request-load', chatId: 'chat-load', assistantMessageId: 'assistant-load',
    prompt: 'Question', chatHistory: [], clientMessages: [],
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  const modelSetup = events
    .filter((entry) => entry.channel === 'chat:v2:event' && entry.payload.step === 'model-setup')
    .map((entry) => entry.payload);
  assert.equal(modelSetup.length, 2);
  assert.equal(modelSetup[0].estimatedMs, 4000);
  assert.ok(modelSetup[0].startedAt >= before && modelSetup[0].startedAt <= Date.now());
  // Once loaded, the step carries no estimate, so the countdown goes away.
  assert.equal(modelSetup[1].estimatedMs, undefined);
  assert.equal(modelSetup[1].message, 'Local AI model is ready.');
});
