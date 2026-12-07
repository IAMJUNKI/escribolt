const test = require('node:test');
const assert = require('node:assert/strict');

const {
  assignSpeakerLabels,
  buildSpeakerTranscript,
} = require('./speakerLabels');
const { transcribeRecordModeProcessedAudio } = require('./recordModeSession');

// 0.1s windows: mic (left) active for 0-4s, system (right) active for 4-8s.
function buildActivity() {
  const left = [];
  const right = [];
  for (let i = 0; i < 80; i += 1) {
    left.push(i < 40 ? 0.2 : 0.01);
    right.push(i < 40 ? 0 : 0.3);
  }
  return { windowSeconds: 0.1, left, right };
}

const utterances = [
  { start: 0, end: 2, speaker: 1, transcript: 'Hi, thanks for joining.' },
  { start: 2.1, end: 3.9, speaker: 1, transcript: 'Shall we start?' },
  { start: 4, end: 6, speaker: 0, transcript: 'Sure, sounds good.' },
  { start: 6.2, end: 8, speaker: 2, transcript: 'I have one update.' },
];

test('the mic-dominant diarized speaker is labelled You', () => {
  const labels = assignSpeakerLabels(utterances, { activity: buildActivity() });
  assert.equal(labels.get(1), 'You');
  assert.equal(labels.get(0), 'Speaker 1');
  assert.equal(labels.get(2), 'Speaker 2');
});

test('without channel activity speakers are numbered by first appearance', () => {
  const labels = assignSpeakerLabels(utterances);
  assert.equal(labels.get(1), 'Speaker 1');
  assert.equal(labels.get(0), 'Speaker 2');
  assert.equal(labels.get(2), 'Speaker 3');
});

test('mic bleed from speakers does not get a remote voice labelled You', () => {
  // Remote speaker heard on both channels (laptop speakers), nobody mostly on mic.
  const activity = {
    windowSeconds: 0.1,
    left: Array(80).fill(0.1),
    right: Array(80).fill(0.12),
  };
  const labels = assignSpeakerLabels(utterances, { activity });
  assert.ok(!Array.from(labels.values()).includes('You'));
});

test('consecutive turns by one speaker merge into one paragraph', () => {
  const result = buildSpeakerTranscript(utterances, { activity: buildActivity() });
  assert.equal(result.text, [
    'You: Hi, thanks for joining. Shall we start?',
    'Speaker 1: Sure, sounds good.',
    'Speaker 2: I have one update.',
  ].join('\n\n'));
  assert.deepEqual(result.speakers, ['You', 'Speaker 1', 'Speaker 2']);
  assert.equal(result.hasSelfLabel, true);
});

test('single-speaker recordings keep the plain transcript', () => {
  assert.equal(buildSpeakerTranscript([
    { start: 0, end: 1, speaker: 0, transcript: 'Voice memo.' },
    { start: 1, end: 2, speaker: 0, transcript: 'Still me.' },
  ]), null);
  assert.equal(buildSpeakerTranscript([]), null);
});

test('meeting transcription requests diarization and applies speaker labels', async () => {
  const calls = [];
  const result = await transcribeRecordModeProcessedAudio('/tmp/mixed.wav', {
    transcribeAudioPathWithRouting: async (audioPath, options) => {
      calls.push({ audioPath, options });
      return {
        text: 'Hi, thanks for joining. Shall we start? Sure, sounds good. I have one update.',
        route: { provider: 'deepgram', mode: 'pro' },
        utterances,
      };
    },
    computeStereoChannelActivity: async (referencePath) => {
      assert.equal(referencePath, '/tmp/stereo.wav');
      return buildActivity();
    },
    logger: { warn() {} },
  }, { channelReferencePath: '/tmp/stereo.wav' });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.diarize, true);
  assert.equal(calls[0].options.intent, 'record');
  assert.match(result.text, /^You: Hi, thanks for joining\./);
  assert.deepEqual(result.route.speakerLabels, ['You', 'Speaker 1', 'Speaker 2']);
  assert.equal(result.route.selfIdentified, true);
});

test('meeting transcription falls back to plain text when no utterances come back', async () => {
  const result = await transcribeRecordModeProcessedAudio('/tmp/mixed.wav', {
    transcribeAudioPathWithRouting: async () => ({
      text: 'Local whisper transcript.',
      route: { provider: 'local' },
    }),
  });
  assert.equal(result.text, 'Local whisper transcript.');
  assert.deepEqual(result.route, { provider: 'local' });
});

test('meeting replacements apply inside speaker turns, never to the labels', async () => {
  const { applyDictionaryReplacements } = require('../voice/speechDictionary');
  const entries = [
    { term: 'Escribolt', heardAs: 'escrow bolt' },
    { term: 'Speaker', heardAs: 'you' },
  ];
  const result = await transcribeRecordModeProcessedAudio('/tmp/mixed.wav', {
    transcribeAudioPathWithRouting: async () => ({
      text: 'raw',
      route: {},
      utterances: [
        { start: 0, end: 3, speaker: 0, transcript: 'The escrow bolt launch is ready.' },
        { start: 4, end: 7, speaker: 1, transcript: 'Thanks.' },
      ],
    }),
    computeStereoChannelActivity: async () => ({
      windowSeconds: 0.1,
      left: [...Array(35).fill(0.3), ...Array(40).fill(0)],
      right: [...Array(35).fill(0), ...Array(40).fill(0.3)],
    }),
    applySpeechDictionary: (text) => applyDictionaryReplacements(text, entries),
    logger: { warn() {} },
  }, { channelReferencePath: '/tmp/stereo.wav' });
  assert.equal(result.text, 'You: The Escribolt launch is ready.\n\nSpeaker 1: Thanks.');
});

test('an upload can override the meeting language (e.g. detect it after a failed live stream)', async () => {
  const calls = [];
  await transcribeRecordModeProcessedAudio('/tmp/mixed.wav', {
    transcribeAudioPathWithRouting: async (_path, options) => {
      calls.push(options);
      return { text: 'Hello.', route: {} };
    },
  }, { languageOverride: 'multi', speakerLabelMode: 'off' });
  assert.equal(calls[0].proLanguage, 'multi');
  assert.equal(calls[0].byokDeepgramLanguage, 'multi');
});

test('local meetings (no Deepgram speakers) are labelled You and Them from the mic', async () => {
  const result = await transcribeRecordModeProcessedAudio('/tmp/mixed.wav', {
    transcribeAudioPathWithRouting: async () => ({
      text: 'Hi all. Welcome back.',
      route: { provider: 'local' },
      utterances: [
        { start: 0, end: 1, transcript: 'Hi all.' },
        { start: 1.5, end: 2.5, transcript: 'Welcome back.' },
      ],
    }),
    computeStereoChannelActivity: async () => ({
      windowSeconds: 0.1,
      left: [...Array(12).fill(0.3), ...Array(15).fill(0)],
      right: [...Array(12).fill(0), ...Array(15).fill(0.3)],
    }),
    logger: { warn() {} },
  }, { channelReferencePath: '/tmp/stereo.wav', speakerLabelMode: 'speakers' });
  assert.equal(result.text, 'You: Hi all.\n\nThem: Welcome back.');
});
