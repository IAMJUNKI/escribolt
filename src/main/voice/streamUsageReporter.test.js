const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createStreamUsageReporter,
  shouldReportStreamUsage,
} = require('./streamUsageReporter');
const {
  NOVA3_MULTILINGUAL_LANGUAGE_CODES,
  resolveKeytermsForStreaming,
  resolveLanguageHintsForSettings,
  resolveNova3StreamingConfigForSettings,
} = require('./sttConfig');

const quietLogger = { warn() {}, log() {} };

test('only sessions with a Deepgram request id and audio are reported', () => {
  assert.equal(shouldReportStreamUsage({ requestId: 'req-123', durationSeconds: 4.2 }), true);
  assert.equal(shouldReportStreamUsage({ requestId: '', durationSeconds: 4.2 }), false);
  assert.equal(shouldReportStreamUsage({ requestId: 'req-123', durationSeconds: 0 }), false);
  assert.equal(shouldReportStreamUsage(null), false);
});

test('stream usage is reported to the PRO adapter with auth and device hash', async () => {
  const reports = [];
  const report = createStreamUsageReporter({
    sttRouter: { proAdapter: { reportStreamUsage: async (payload) => { reports.push(payload); } } },
    readAuthJwtWithAutoRefresh: async () => 'jwt-1',
    getDeviceIdHash: () => 'device-1',
    backendBaseUrl: 'https://api.example.test',
    logger: quietLogger,
  });

  assert.equal(await report({ requestId: ' req-123 ', durationSeconds: 12.5 }), true);
  assert.deepEqual(reports, [{
    jwt: 'jwt-1',
    serverUrl: 'https://api.example.test',
    deviceIdHash: 'device-1',
    requestId: 'req-123',
    durationSeconds: 12.5,
  }]);
});

test('stream usage reporting retries once and never throws', async () => {
  let attempts = 0;
  const report = createStreamUsageReporter({
    sttRouter: {
      proAdapter: {
        reportStreamUsage: async () => {
          attempts += 1;
          throw new Error('network down');
        },
      },
    },
    readAuthJwtWithAutoRefresh: async () => 'jwt-1',
    retryDelayMs: 1,
    logger: quietLogger,
  });

  assert.equal(await report({ requestId: 'req-123', durationSeconds: 3 }), false);
  assert.equal(attempts, 2);
});

test('no built-in keyterm is sent (Deepgram bills keyterms per minute)', () => {
  assert.deepEqual(resolveKeytermsForStreaming({}), []);
  assert.deepEqual(resolveKeytermsForStreaming({ sttKeyterms: ['Acme'] }), ['Acme']);
});

test('language hints cover Nova-3 multilingual and only apply to that profile', () => {
  assert.equal(NOVA3_MULTILINGUAL_LANGUAGE_CODES.length, 55);
  assert.deepEqual(
    resolveLanguageHintsForSettings({ sttLanguageHints: ['es-MX', 'en', 'xx', 'ko'] }),
    ['es', 'en', 'ko']
  );
  assert.deepEqual(
    resolveLanguageHintsForSettings({ sttStreamingProfile: 'nova3-monolingual', sttLanguageHints: ['es'] }),
    []
  );
  assert.deepEqual(
    resolveNova3StreamingConfigForSettings({ sttLanguageHints: ['fr', 'de'] }).languageHints,
    ['fr', 'de']
  );
});
