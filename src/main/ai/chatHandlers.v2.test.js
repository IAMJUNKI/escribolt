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

function createStreamingHttp(lines, { waitForDestroy = false } = {}) {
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
          response.setEncoding = () => {};
          onResponse(response);
          response.emit('data', `${lines.join('\n')}\n`);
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

function registerWithHttp(httpModule) {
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
