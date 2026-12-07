const assert = require('node:assert/strict');
const test = require('node:test');

const {
  LOCAL_STT_PREPARING_MESSAGE,
  createRuntimeStatusController,
  getLocalSpeechRuntimePayload,
  getLocalSttUnavailableMessage,
  normalizeLocalSttRuntimeStatus,
  prewarmLocalSttForStartup,
  updateLocalSttRuntimeStatus,
} = require('./runtimeStatus');

function createLocalSttPlan() {
  return {
    route: {
      mode: 'local',
      provider: 'local',
    },
  };
}

test('local STT fallback copy describes session warmup', () => {
  const message = getLocalSttUnavailableMessage({ status: 'unknown' });

  assert.equal(message, LOCAL_STT_PREPARING_MESSAGE);
  assert.match(message, /10-40 seconds/);
  assert.doesNotMatch(message, /several minutes/i);
});

test('local STT download progress reaches the renderer payload and speeds up polling', () => {
  const status = normalizeLocalSttRuntimeStatus({
    status: 'warming',
    stage: 'downloading-model',
    progress: { downloadedBytes: 1200, totalBytes: 4800 },
  });
  assert.deepEqual(status.progress, { downloadedBytes: 1200, totalBytes: 4800 });
  assert.deepEqual(
    getLocalSpeechRuntimePayload(status, { isLocalRoute: true }).progress,
    { downloadedBytes: 1200, totalBytes: 4800 },
  );

  const delays = [];
  updateLocalSttRuntimeStatus(
    { status: 'warming', stage: 'downloading-model', progress: { downloadedBytes: 1, totalBytes: null } },
    { scheduleLocalSttStatusPoll: (delay) => delays.push(delay), pollMs: 5000 },
  );
  updateLocalSttRuntimeStatus(
    { status: 'warming', stage: 'loading-model' },
    { scheduleLocalSttStatusPoll: (delay) => delays.push(delay), pollMs: 5000 },
  );
  assert.deepEqual(delays, [1000, 5000]);
  assert.equal(normalizeLocalSttRuntimeStatus({ status: 'warming', progress: { downloadedBytes: 'x' } }).progress, null);
});

test('local STT warming copy preserves backend stage detail', () => {
  const backendMessage = 'Loading cached mlx-community/whisper-large-v3-turbo-4bit. This app session still needs a warm-up pass.';

  assert.equal(
    getLocalSttUnavailableMessage({
      status: 'warming',
      warming: true,
      stage: 'loading-model',
      message: backendMessage,
    }),
    backendMessage,
  );
});

test('local STT block immediately shows optimistic warmup copy', async () => {
  let bannerMessage = '';
  let warmRequestStarted = false;

  const controller = createRuntimeStatusController({
    postToBackendAsync: async () => {
      warmRequestStarted = true;
      return {
        localStt: {
          status: 'warming',
          available: false,
          warming: true,
          stage: 'loading-model',
          message: 'Loading cached mlx-community/whisper-large-v3-turbo-4bit. This app session still needs a warm-up pass.',
        },
      };
    },
    waitMs: async () => undefined,
    isCurrentSttRouteLocal: () => true,
    getSttRoutingPreview: () => createLocalSttPlan(),
    showMainWidgetErrorBanner: (message) => {
      bannerMessage = message;
    },
    getRuntimeWindows: () => [],
  });

  const blocked = controller.checkLocalSttBlockForVoiceAction('transcription', {
    sttSessionPlan: createLocalSttPlan(),
  });

  assert.equal(blocked, true);
  assert.equal(bannerMessage, LOCAL_STT_PREPARING_MESSAGE);

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(warmRequestStarted, true);
});

test('startup prewarms Whisper without preloading the local LLM', async () => {
  const calls = [];

  await prewarmLocalSttForStartup('startup', {
    syncSettingsToBackend: async () => {
      calls.push('sync-settings');
    },
    warmLocalSttRuntimeIfNeeded: async (reason, options) => {
      calls.push({ reason, options });
    },
    warmLocalLlmRuntimeIfNeeded: async () => {
      calls.push('warm-local-llm');
    },
  });

  assert.deepEqual(calls, [
    'sync-settings',
    { reason: 'startup', options: { force: true } },
  ]);
});
