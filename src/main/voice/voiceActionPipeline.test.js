const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getFinalStreamingTranscript,
} = require('./voiceActionPipeline');

test('streaming transcript keeps fallback finals when indexed turns are also present', () => {
  const turnTranscripts = new Map([
    [2, 'this is the later minute'],
  ]);
  const fallbackTranscripts = [
    'this is the first minute',
    'this is the later minute',
  ];

  assert.equal(
    getFinalStreamingTranscript(turnTranscripts, fallbackTranscripts),
    'this is the first minute this is the later minute',
  );
});

test('streaming transcript appends missing indexed turns without duplicating fallback finals', () => {
  const turnTranscripts = new Map([
    [0, 'first indexed turn'],
    [1, 'second indexed turn'],
  ]);
  const fallbackTranscripts = [
    'first indexed turn',
  ];

  assert.equal(
    getFinalStreamingTranscript(turnTranscripts, fallbackTranscripts),
    'first indexed turn second indexed turn',
  );
});

test('streaming transcript still falls back to provisional text when no finals exist', () => {
  assert.equal(
    getFinalStreamingTranscript(new Map(), [], 'partial live text'),
    'partial live text',
  );
});

const {
  createDictationPasteController,
  createExpectedDictationCancelError,
  runVoiceActionPipeline,
} = require('./voiceActionPipeline');

const LIFECYCLE = {
  IDLE: 'idle', ARMING: 'arming', RECORDING: 'recording', STOPPING: 'stopping', PROCESSING: 'processing',
};

function batchPipelineDeps(overrides = {}) {
  let isRecording = true;
  let lifecycle = LIFECYCLE.RECORDING;
  const outcomes = [];
  const deps = {
    getActiveSessionId: () => 's1',
    getIsRecording: () => isRecording,
    setIsRecording: (value) => { isRecording = value; },
    getDictationLifecycleState: () => lifecycle,
    setDictationLifecycleState: (value) => { lifecycle = value; },
    dictationLifecycleStates: LIFECYCLE,
    getSttRoutingPreview: () => ({ route: { prefersBatch: true } }),
    getMainWindow: () => ({ webContents: { send: () => {} } }),
    postToBackendAsync: async () => ({ status: 'success', audio_file: '/tmp/dictation.wav' }),
    transcribeAudioPathWithRouting: async () => ({
      text: 'so um the deploy failed',
      route: { provider: 'local', mode: 'local', language: 'auto' },
    }),
    pasteDictationTranscript: async () => ({ status: 'success' }),
    onDictationOutcome: (outcome) => outcomes.push(outcome),
    logger: { log: () => {}, warn: () => {}, error: () => {} },
    ...overrides,
  };
  return { deps, outcomes };
}

test('batch dictation reports the raw transcript, route and paste result to history', async () => {
  const { deps, outcomes } = batchPipelineDeps();
  await runVoiceActionPipeline({ sessionId: 's1', actionMode: 'transcription' }, deps);
  assert.equal(outcomes.length, 1);
  assert.deepEqual(outcomes[0], {
    sessionId: 's1',
    actionMode: 'transcription',
    status: 'completed',
    rawText: 'so um the deploy failed',
    route: { provider: 'local', mode: 'local', language: 'auto' },
    deliveryResult: { status: 'success' },
  });
});

test('a local dictation asks the backend to reload an unloaded speech model while recording', async () => {
  const { isRoutePlanLocal } = require('../ai/routing');
  const recordingRequests = async (route) => {
    const requests = [];
    const { deps } = batchPipelineDeps({
      getSttRoutingPreview: () => ({ route }),
      isRoutePlanLocal,
      postToBackendAsync: async (path, payload) => {
        requests.push({ path, payload });
        return { status: 'success', audio_file: '/tmp/dictation.wav' };
      },
    });
    await runVoiceActionPipeline({ sessionId: 's1', actionMode: 'transcription' }, deps);
    return requests.filter((request) => request.path === '/start_recording');
  };

  const local = await recordingRequests({ prefersBatch: true, mode: 'local', provider: 'local' });
  assert.equal(local.length, 1);
  assert.equal(local[0].payload.preload_local_stt, true);

  const cloud = await recordingRequests({ prefersBatch: true, mode: 'pro', provider: 'deepgram' });
  assert.equal(cloud[0].payload.preload_local_stt, false);
});

test('quick-note captures are reported to history too', async () => {
  const notes = [];
  const { deps, outcomes } = batchPipelineDeps({ handleQuickNoteCompletion: (text) => notes.push(text) });
  await runVoiceActionPipeline({ sessionId: 's1', actionMode: 'quick-note' }, deps);
  assert.deepEqual(notes, ['so um the deploy failed']);
  assert.equal(outcomes[0].status, 'completed');
  assert.equal(outcomes[0].actionMode, 'quick-note');
});

test('failed dictations are reported with the banner message; intentional cancels are not failures', async () => {
  const failing = batchPipelineDeps({
    transcribeAudioPathWithRouting: async () => { throw new Error('socket hang up'); },
    getDictationFailureBannerMessage: () => 'Transcription failed. Check your connection.',
  });
  await runVoiceActionPipeline({ sessionId: 's1', actionMode: 'transcription' }, failing.deps);
  assert.deepEqual(failing.outcomes, [{
    sessionId: 's1',
    actionMode: 'transcription',
    status: 'failed',
    error: 'Transcription failed. Check your connection.',
    // The recording goes with the failure so it can be transcribed again.
    audioPath: '/tmp/dictation.wav',
  }]);

  const cancelled = batchPipelineDeps({
    postToBackendAsync: async () => { throw createExpectedDictationCancelError('released', 'DICTATION_NO_AUDIO'); },
  });
  await runVoiceActionPipeline({ sessionId: 's1', actionMode: 'transcription' }, cancelled.deps);
  assert.deepEqual(cancelled.outcomes, [{ sessionId: 's1', actionMode: 'transcription', status: 'cancelled' }]);
});

test('paste-last can be seeded and cleared', async () => {
  const pasted = [];
  const controller = createDictationPasteController({
    postToBackendAsync: async (_path, body) => { pasted.push(body.text); return { status: 'success' }; },
  });
  controller.setLastDictationTranscript('from history');
  assert.equal(controller.getLastDictationTranscript(), 'from history');
  controller.pasteLastDictationTranscript();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(pasted, ['from history']);
  controller.setLastDictationTranscript('');
  assert.equal(controller.getLastDictationTranscript(), '');
});

test('paste reports missing Accessibility access instead of a silent success', async () => {
  const pasted = [];
  const controller = createDictationPasteController({
    postToBackendAsync: async (_path, body) => { pasted.push(body.text); return { status: 'success' }; },
    isAccessibilityTrusted: () => false,
  });
  const result = await controller.pasteDictationTranscript('hello there');
  assert.equal(result.status, 'error');
  assert.equal(result.code, 'ACCESSIBILITY_DENIED');
  assert.deepEqual(pasted, []);
  assert.equal(controller.getLastDictationTranscript(), 'hello there');
});

const { transcribeAudioPathWithRouting } = require('./voiceActionPipeline');

test('local transcription reports the language Whisper detected', async () => {
  const result = await transcribeAudioPathWithRouting('/tmp/dictation.wav', { includeRoute: true }, {
    getSttRoutingPreview: () => ({ adapter: { id: 'local' }, route: { provider: 'local', mode: 'local', transport: 'local' } }),
    resolveDeepgramBatchLanguage: () => null,
    resolveLocalWhisperLanguageForSettings: () => null,
    resolveDefaultNova3Language: () => 'en',
    sttRouter: { getAdapterForRoute: () => ({}) },
    shouldAllowLocalSttFallback: () => false,
    isRoutePlanLocal: () => true,
    postToBackendAsync: async () => ({ status: 'success', text: 'Hola a todos', language: 'es' }),
    logger: { log: () => {}, warn: () => {} },
  });
  assert.equal(result.text, 'Hola a todos');
  assert.equal(result.route.language, 'auto');
  assert.equal(result.route.detectedLanguage, 'es');
});

test('a failed dictation with no widget window still reports the real error', async () => {
  const failing = batchPipelineDeps({
    transcribeAudioPathWithRouting: async () => { throw new Error('socket hang up'); },
    getDictationFailureBannerMessage: () => 'Transcription failed. Check your connection.',
  });
  const banners = [];
  failing.deps.getMainWindow = () => null;
  failing.deps.showMainWidgetErrorBanner = (message) => banners.push(message);
  await runVoiceActionPipeline({ sessionId: 's1', actionMode: 'transcription' }, failing.deps);
  assert.equal(failing.outcomes[0].status, 'failed');
  assert.deepEqual(banners, ['Transcription failed. Check your connection.']);
});
