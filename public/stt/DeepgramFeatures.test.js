const test = require('node:test');
const assert = require('node:assert/strict');

const DeepgramWebSocketSttAdapter = require('./adapters/DeepgramWebSocketSttAdapter');
const BackendProxySttAdapter = require('./adapters/BackendProxySttAdapter');

function withMockFetch(handler, run) {
  const original = global.fetch;
  global.fetch = handler;
  return Promise.resolve()
    .then(run)
    .finally(() => {
      global.fetch = original;
    });
}

test('realtime URL sends language hints only with language=multi', () => {
  const adapter = new DeepgramWebSocketSttAdapter();
  const multi = new URL(adapter.buildRealtimeUrl({ languageHints: ['es', 'en'], keyterms: [] }));
  assert.deepEqual(multi.searchParams.getAll('language_hint'), ['es', 'en']);
  assert.deepEqual(multi.searchParams.getAll('keyterm'), []);

  const mono = new URL(adapter.buildRealtimeUrl({ language: 'es', languageHints: ['en'] }));
  assert.deepEqual(mono.searchParams.getAll('language_hint'), []);
});

test('BYOK pre-recorded requests diarization, keyterms and hints and returns utterances', async () => {
  const adapter = new DeepgramWebSocketSttAdapter();
  let requestedUrl = '';
  let contentType = '';
  await withMockFetch(async (url, init) => {
    requestedUrl = url;
    contentType = init.headers['Content-Type'];
    return {
      ok: true,
      json: async () => ({
        metadata: { duration: 9 },
        results: {
          channels: [{ alternatives: [{ transcript: 'Hello. Hi.', confidence: 0.9 }] }],
          utterances: [
            { start: 0, end: 1, speaker: 0, transcript: 'Hello.', confidence: 0.9 },
            { start: 1, end: 2, speaker: 1, transcript: 'Hi.', confidence: 0.8 },
          ],
        },
      }),
    };
  }, async () => {
    const result = await adapter.transcribeBuffer(Buffer.from('audio'), {
      apiKey: 'dg-key',
      mimetype: 'audio/ogg',
      diarize: true,
      keyterms: ['Acme'],
      languageHints: ['es'],
    });
    assert.equal(result.utterances.length, 2);
    assert.equal(result.utterances[1].speaker, 1);
  });

  const url = new URL(requestedUrl);
  assert.equal(url.searchParams.get('language'), 'multi');
  assert.equal(url.searchParams.get('diarize'), 'true');
  assert.equal(url.searchParams.get('utterances'), 'true');
  assert.deepEqual(url.searchParams.getAll('keyterm'), ['Acme']);
  assert.deepEqual(url.searchParams.getAll('language_hint'), ['es']);
  assert.equal(contentType, 'audio/ogg');
});

test('PRO proxy picks the upload content type from the file extension', () => {
  assert.equal(BackendProxySttAdapter.resolveAudioMimetype('/tmp/meeting.ogg'), 'audio/ogg');
  assert.equal(BackendProxySttAdapter.resolveAudioMimetype('/tmp/meeting.wav'), 'audio/wav');
});

test('PRO proxy reports stream usage to the server', async () => {
  const adapter = new BackendProxySttAdapter();
  let request = null;
  await withMockFetch(async (url, init) => {
    request = { url, init };
    return { ok: true, json: async () => ({ status: 'ok', meteredSeconds: 13 }) };
  }, async () => {
    const result = await adapter.reportStreamUsage({
      jwt: 'jwt-1',
      serverUrl: 'https://api.example.test',
      deviceIdHash: 'device-1',
      requestId: 'req-123',
      durationSeconds: 12.4,
    });
    assert.equal(result.meteredSeconds, 13);
  });

  assert.equal(request.url, 'https://api.example.test/api/stt/stream-usage');
  assert.equal(request.init.method, 'POST');
  assert.equal(request.init.headers.Authorization, 'Bearer jwt-1');
  assert.equal(request.init.headers['X-Device-Id-Hash'], 'device-1');
  assert.deepEqual(JSON.parse(request.init.body), { requestId: 'req-123', durationSeconds: 12.4 });
});

test('realtime stream reports Deepgram request id and duration once on close', async () => {
  const { WebSocketServer } = require('ws');
  const server = new WebSocketServer({ port: 0 });
  server.on('headers', (headers) => {
    headers.push('dg-request-id: req-from-header');
  });
  server.on('connection', (socket) => {
    socket.on('message', (data) => {
      const text = data.toString();
      if (text.includes('CloseStream')) {
        socket.send(JSON.stringify({ type: 'Metadata', request_id: 'req-from-metadata', duration: 7.25 }));
        socket.close(1000);
      }
    });
  });
  await new Promise((resolve) => server.on('listening', resolve));

  try {
    const adapter = new DeepgramWebSocketSttAdapter();
    const usageEvents = [];
    const connection = adapter.connectRealtime({
      apiKey: 'dg-key',
      endpoint: `ws://127.0.0.1:${server.address().port}/v1/listen`,
      onUsage: (usage) => usageEvents.push(usage),
      onError: () => {},
    });
    await connection.waitForReady();
    connection.send(Buffer.alloc(32000));
    await connection.close();

    assert.equal(usageEvents.length, 1);
    assert.deepEqual(usageEvents[0], {
      requestId: 'req-from-metadata',
      durationSeconds: 7.25,
      reportedByDeepgram: true,
    });
    assert.deepEqual(connection.getUsage(), usageEvents[0]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
