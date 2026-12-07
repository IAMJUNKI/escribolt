const test = require('node:test');
const assert = require('node:assert/strict');
const { createLiveMeetingConnectionFactory, resolveLiveMeetingPlan } = require('./liveMeetingConnection');

const quietLogger = { warn() {}, log() {} };

test('live transcripts only run for cloud Deepgram meetings with the setting on', () => {
  const pro = { route: { mode: 'pro', provider: 'deepgram' } };
  assert.equal(resolveLiveMeetingPlan({ settings: { meetingLiveTranscript: false }, routePreview: pro }), null);
  assert.deepEqual(
    resolveLiveMeetingPlan({ settings: { meetingLiveTranscript: true, meetingSpeakerLabels: 'me-them' }, routePreview: pro }),
    { labelMode: 'me-them', routeMode: 'pro' },
  );
  assert.equal(resolveLiveMeetingPlan({ settings: { meetingLiveTranscript: true }, routePreview: { route: { mode: 'local' } } }), null);
  assert.equal(resolveLiveMeetingPlan({ settings: { meetingLiveTranscript: true }, routePreview: { route: { mode: 'byok', provider: 'openai' } } }), null);
  assert.equal(resolveLiveMeetingPlan({ settings: { meetingLiveTranscript: true, meetingSpeakerLabels: 'nope' }, routePreview: pro }).labelMode, 'speakers');
});

function harness({ liveSpeakerLabels }) {
  const calls = { token: null, connect: null, usage: [] };
  const sttRouter = {
    proAdapter: {
      getWsToken: async (options) => {
        calls.token = options;
        return { key: 'temp', authType: 'bearer', model: 'nova-3', language: 'multi', endpoint: 'wss://dg', liveSpeakerLabels };
      },
    },
    deepgramAdapter: {
      connectRealtime: (options) => {
        calls.connect = options;
        return { send() {}, close: async () => ({}), waitForReady: async () => {} };
      },
    },
  };
  const factory = createLiveMeetingConnectionFactory({
    getSettings: () => ({ aiEngine: { sttStreamingProfile: 'nova3-multilingual' } }),
    sttRouter,
    readAuthJwtWithAutoRefresh: async () => 'jwt',
    reportStreamUsage: async (usage) => { calls.usage.push(usage); },
    logger: quietLogger,
  });
  return { factory, calls };
}

test('PRO meetings ask for a meeting key and only diarize when the plan allows it', async () => {
  const allowed = harness({ liveSpeakerLabels: true });
  const opened = await allowed.factory({ labelMode: 'speakers', routeMode: 'pro' })({});
  assert.equal(allowed.calls.token.purpose, 'meeting');
  assert.equal(allowed.calls.connect.diarize, true);
  assert.equal(opened.diarized, true);
  assert.equal(allowed.calls.connect.endpointing, 300);

  const notAllowed = harness({ liveSpeakerLabels: false });
  const fallback = await notAllowed.factory({ labelMode: 'speakers', routeMode: 'pro' })({});
  assert.equal(notAllowed.calls.connect.diarize, false, 'Pioneer gets You/Them live, not Speaker 1, 2, 3');
  assert.equal(fallback.diarized, false);

  const meThem = harness({ liveSpeakerLabels: true });
  await meThem.factory({ labelMode: 'me-them', routeMode: 'pro' })({});
  assert.equal(meThem.calls.connect.diarize, false, 'You/Them never pays for diarization');
});

test('meeting stream usage is reported as a meeting, with the diarization flag', async () => {
  const { factory, calls } = harness({ liveSpeakerLabels: true });
  await factory({ labelMode: 'speakers', routeMode: 'pro' })({});
  calls.connect.onUsage({ requestId: 'req-12345678', durationSeconds: 61 });
  assert.deepEqual(calls.usage, [{ requestId: 'req-12345678', durationSeconds: 61, purpose: 'meeting', diarized: true }]);
});

test('an unexpected close is passed on, a requested close is not', async () => {
  const { factory, calls } = harness({ liveSpeakerLabels: false });
  const errors = [];
  await factory({ labelMode: 'off', routeMode: 'pro' })({ onUnexpectedClose: (error) => errors.push(error.message) });
  calls.connect.onClose(1000, '', { expectedClose: true });
  calls.connect.onClose(1006, 'gone', { expectedClose: false });
  assert.deepEqual(errors, ['Live transcript stream closed (code 1006: gone)']);
});

test('BYOK meetings use the user key and are not metered by Escribolt', async () => {
  let connectOptions = null;
  const factory = createLiveMeetingConnectionFactory({
    getSettings: () => ({ aiEngine: {} }),
    sttRouter: { deepgramAdapter: { connectRealtime: (options) => { connectOptions = options; return {}; } } },
    getByokApiKey: () => 'dg-user-key',
    logger: quietLogger,
  });
  const opened = await factory({ labelMode: 'speakers', routeMode: 'byok' })({});
  assert.equal(connectOptions.apiKey, 'dg-user-key');
  assert.equal(connectOptions.onUsage, undefined);
  assert.equal(opened.diarized, true);
});
