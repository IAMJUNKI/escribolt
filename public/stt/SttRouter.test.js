const assert = require('node:assert/strict');
const test = require('node:test');

const { SttRouter } = require('./SttRouter');

function createRouter(settings) {
  return new SttRouter({
    getSettings: () => settings,
  });
}

function createSettings(processingModes, mode = 'pro') {
  return {
    mode,
    processingModes,
    aiEngine: {
      sttProvider: 'deepgram',
      sttModel: 'nova-3',
      sttStreamingProfile: 'nova3-multilingual',
      sttNova3Language: 'en',
      apiKeys: {
        deepgram: { present: false, last4: '' },
        openai: { present: false, last4: '' },
        groq: { present: false, last4: '' },
      },
    },
  };
}

test('record transcription uses meeting transcription local setting', () => {
  const router = createRouter(createSettings({
    dictation: 'cloud',
    meetingTranscription: 'local',
    aiActions: 'cloud',
  }));

  const plan = router.createSessionPlan({
    intent: 'record',
    preferBatch: true,
  });

  assert.equal(plan.route.mode, 'local');
  assert.equal(plan.route.provider, 'local');
});

test('record transcription uses meeting transcription cloud setting', () => {
  const router = createRouter(createSettings({
    dictation: 'local',
    meetingTranscription: 'cloud',
    aiActions: 'local',
  }));

  const plan = router.createSessionPlan({
    intent: 'record',
    preferBatch: true,
  });

  assert.equal(plan.route.mode, 'pro');
  assert.equal(plan.route.provider, 'deepgram');
  assert.equal(plan.route.transport, 'https');
});

test('record transcription cloud setting uses BYOK when the selected STT provider has a key', () => {
  const settings = createSettings({
    dictation: 'local',
    meetingTranscription: 'cloud',
    aiActions: 'local',
  }, 'byok');
  settings.aiEngine.apiKeys.deepgram.present = true;

  const router = createRouter(settings);
  const plan = router.createSessionPlan({
    intent: 'record',
    preferBatch: true,
  });

  assert.equal(plan.route.mode, 'byok');
  assert.equal(plan.route.provider, 'deepgram');
});

test('BYOK transcription without its key runs on this Mac, never through PRO', () => {
  const settings = createSettings({
    dictation: 'cloud',
    meetingTranscription: 'cloud',
    aiActions: 'local',
  }, 'byok');

  const router = createRouter(settings);
  const meeting = router.createSessionPlan({ intent: 'record', preferBatch: true });
  assert.equal(meeting.route.mode, 'local');
  assert.equal(meeting.route.provider, 'local');
  assert.equal(router.createSessionPlan({ intent: 'transcription' }).route.mode, 'local');

  settings.aiEngine.apiKeys.deepgram.present = true;
  const withKey = router.createSessionPlan({ intent: 'record', preferBatch: true });
  assert.equal(withKey.route.mode, 'byok');
  assert.equal(withKey.route.provider, 'deepgram');
  assert.equal(withKey.route.model, 'nova-3');
});

test('BYOK transcription preserves a custom model ID for OpenAI and Groq', () => {
  const settings = createSettings({
    dictation: 'cloud',
    meetingTranscription: 'cloud',
    aiActions: 'local',
  }, 'byok');
  settings.aiEngine.sttProvider = 'openai';
  settings.aiEngine.sttModel = 'custom-whisper-model';
  settings.aiEngine.apiKeys.openai.present = true;

  const router = createRouter(settings);
  const plan = router.createSessionPlan({ intent: 'record', preferBatch: true });

  assert.equal(plan.route.mode, 'byok');
  assert.equal(plan.route.provider, 'openai');
  assert.equal(plan.route.model, 'custom-whisper-model');
});

test('without a cloud provider (local mode) cloud transcription stays on this Mac, even with a saved key', () => {
  const settings = createSettings({
    dictation: 'cloud',
    meetingTranscription: 'cloud',
    aiActions: 'local',
  }, 'local');
  settings.aiEngine.apiKeys.deepgram.present = true;
  const router = createRouter(settings);

  assert.equal(router.createSessionPlan({ intent: 'record', preferBatch: true }).route.mode, 'local');
  assert.equal(router.createSessionPlan({ intent: 'transcription' }).route.mode, 'local');
});

test('record transcription uses Escribolt PRO when PRO is the cloud provider', () => {
  const router = createRouter(createSettings({
    dictation: 'local',
    meetingTranscription: 'cloud',
    aiActions: 'local',
  }, 'pro'));

  const plan = router.createSessionPlan({
    intent: 'record',
    preferBatch: true,
  });

  assert.equal(plan.route.mode, 'pro');
  assert.equal(plan.route.provider, 'deepgram');
  assert.equal(plan.route.transport, 'https');
});
