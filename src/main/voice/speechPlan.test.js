const test = require('node:test');
const assert = require('node:assert/strict');

const { transcribeAudioPathWithRouting } = require('./voiceActionPipeline');
const {
  resolveDeepgramBatchLanguage,
  resolveKeytermsForStreaming,
  resolveLocalWhisperLanguageForSettings,
  resolveSpeechPlanForSettings,
} = require('./sttConfig');

const quietLogger = { log() {}, warn() {}, error() {} };

function buildDeps({ mode, aiEngine, calls }) {
  const route = mode === 'local'
    ? { mode: 'local', provider: 'local', transport: 'local' }
    : { mode: 'pro', provider: 'deepgram', transport: 'https' };
  return {
    getSttRoutingPreview: () => ({ route, adapter: { id: `${mode}-adapter` } }),
    resolveDeepgramBatchLanguage,
    resolveLocalWhisperLanguageForSettings,
    getSettings: () => ({ aiEngine }),
    resolveDefaultNova3Language: () => 'en',
    sttRouter: {
      getAdapterForRoute: () => ({
        transcribeBatch: async (audioPath, options) => {
          calls.cloud.push({ audioPath, options });
          return { text: 'cloud text', utterances: [] };
        },
      }),
    },
    shouldAllowLocalSttFallback: () => false,
    isRoutePlanLocal: (plan) => plan.route.mode === 'local',
    postToBackendAsync: async (endpoint, payload) => {
      calls.local.push({ endpoint, payload });
      return { status: 'success', text: 'local text' };
    },
    readAuthJwtWithAutoRefresh: async () => 'jwt',
    getDeviceIdHash: () => 'device',
    backendBaseUrl: 'https://api.example.test',
    isTrialExhaustedResponseError: () => false,
    handleCloudTrialExhausted: () => {},
    refreshAuthToken: async () => null,
    getByokApiKey: () => '',
    logger: quietLogger,
  };
}

test('speech plan: one language uses Nova-3 monolingual and a fixed Whisper language', () => {
  const plan = resolveSpeechPlanForSettings({
    sttStreamingProfile: 'nova3-monolingual',
    sttNova3Language: 'pt-BR',
    sttLanguageHints: ['es'],
    sttKeyterms: ['Acme'],
  });
  assert.deepEqual(plan, {
    mode: 'single',
    cloudLanguage: 'pt-BR',
    languageHints: [],
    localLanguage: 'pt',
    cloudKeyterms: ['Acme'],
    vocabulary: ['Acme'],
  });
});

test('speech plan: meetings can force automatic detection', () => {
  const aiEngine = {
    sttStreamingProfile: 'nova3-monolingual',
    sttNova3Language: 'es',
    meetingLanguageMode: 'auto',
    sttLanguageHints: ['es', 'en'],
  };
  assert.equal(resolveSpeechPlanForSettings(aiEngine, { intent: 'transcription' }).cloudLanguage, 'es');
  const meeting = resolveSpeechPlanForSettings(aiEngine, { intent: 'record' });
  assert.equal(meeting.cloudLanguage, 'multi');
  assert.equal(meeting.localLanguage, null);
  assert.deepEqual(meeting.languageHints, ['es', 'en']);
});

test('speech plan: Korean single language drops cloud key terms but keeps local vocabulary', () => {
  const aiEngine = { sttStreamingProfile: 'nova3-monolingual', sttNova3Language: 'ko', sttKeyterms: ['Acme'] };
  const plan = resolveSpeechPlanForSettings(aiEngine);
  assert.deepEqual(plan.cloudKeyterms, []);
  assert.deepEqual(plan.vocabulary, ['Acme']);
  assert.deepEqual(resolveKeytermsForStreaming(aiEngine), []);
  assert.deepEqual(resolveKeytermsForStreaming({ ...aiEngine, sttNova3Language: 'es' }), ['Acme']);
});

test('cloud meeting transcription sends the shared single language and vocabulary', async () => {
  const calls = { cloud: [], local: [] };
  const aiEngine = { sttStreamingProfile: 'nova3-monolingual', sttNova3Language: 'de', sttKeyterms: ['Okonkwo'] };
  await transcribeAudioPathWithRouting('/tmp/meeting.wav', {
    proModel: 'nova-3',
    intent: 'record',
    diarize: true,
  }, buildDeps({ mode: 'pro', aiEngine, calls }));

  assert.equal(calls.cloud.length, 1);
  assert.equal(calls.cloud[0].options.language, 'de');
  assert.deepEqual(calls.cloud[0].options.keyterms, ['Okonkwo']);
  assert.deepEqual(calls.cloud[0].options.languageHints, []);
  assert.equal(calls.cloud[0].options.diarize, true);
});

test('on-device transcription sends the shared language and vocabulary to Whisper', async () => {
  const calls = { cloud: [], local: [] };
  const aiEngine = { sttStreamingProfile: 'nova3-monolingual', sttNova3Language: 'es-419', sttKeyterms: ['Escribolt'] };
  const text = await transcribeAudioPathWithRouting('/tmp/clip.wav', { intent: 'transcription' }, buildDeps({ mode: 'local', aiEngine, calls }));

  assert.equal(text, 'local text');
  assert.deepEqual(calls.local, [{
    endpoint: '/transcribe_file',
    payload: { audio_path: '/tmp/clip.wav', language: 'es', vocabulary: ['Escribolt'] },
  }]);
});

test('on-device meetings auto-detect when the meeting override is on', async () => {
  const calls = { cloud: [], local: [] };
  const aiEngine = {
    sttStreamingProfile: 'nova3-monolingual',
    sttNova3Language: 'es',
    meetingLanguageMode: 'auto',
  };
  await transcribeAudioPathWithRouting('/tmp/meeting.wav', { intent: 'record' }, buildDeps({ mode: 'local', aiEngine, calls }));
  assert.deepEqual(calls.local[0].payload, { audio_path: '/tmp/meeting.wav' });
});

test('on-device meetings with speaker labels ask Whisper for timestamps and get sentence utterances back', async () => {
  const calls = { cloud: [], local: [] };
  const deps = buildDeps({ mode: 'local', aiEngine: {}, calls });
  deps.postToBackendAsync = async (endpoint, payload) => {
    calls.local.push({ endpoint, payload });
    return {
      status: 'success',
      text: 'Hi all. Welcome back.',
      segments: [{ start: 0, end: 3, text: 'Hi all. Welcome back.', words: [
        { word: ' Hi', start: 0, end: 0.3 }, { word: ' all.', start: 0.3, end: 0.8 },
        { word: ' Welcome', start: 1.5, end: 2 }, { word: ' back.', start: 2, end: 2.6 },
      ] }],
    };
  };
  const result = await transcribeAudioPathWithRouting('/tmp/meeting.wav', { intent: 'record', diarize: true, includeRoute: true }, deps);
  assert.equal(calls.local[0].payload.timestamps, true);
  assert.deepEqual(result.utterances, [
    { start: 0, end: 0.8, transcript: 'Hi all.' },
    { start: 1.5, end: 2.6, transcript: 'Welcome back.' },
  ]);
});
