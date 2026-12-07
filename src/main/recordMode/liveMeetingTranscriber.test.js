const test = require('node:test');
const assert = require('node:assert/strict');
const {
  WINDOW_BYTES,
  WINDOW_SAMPLES,
  createLiveAudioMixer,
  createLiveMeetingTranscriber,
  buildLiveParagraphs,
  createEchoEstimator,
  createPcmFrameParser,
  createSilenceGate,
  createStreamTimeline,
  smoothSpeakerTurns,
  isLiveTranscriptTooThin,
  labelLiveSegments,
  splitResultIntoRuns,
} = require('./liveMeetingTranscriber');

const quietLogger = { warn() {}, log() {} };

function tone(windows, amplitude) {
  const buffer = Buffer.alloc(WINDOW_BYTES * windows);
  for (let i = 0; i < WINDOW_SAMPLES * windows; i += 1) {
    buffer.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, i * 2);
  }
  return buffer;
}

function frame(sourceByte, samples) {
  const header = Buffer.alloc(5);
  header[0] = sourceByte;
  header.writeUInt32LE(samples.length, 1);
  return Buffer.concat([header, samples]);
}

function finalResult(words, { start = 0 } = {}) {
  return {
    type: 'Results',
    is_final: true,
    start,
    channel: { alternatives: [{ transcript: words.map((w) => w.word).join(' '), words }] },
  };
}

function fakeConnectionFactory() {
  const connections = [];
  const open = async (handlers) => {
    const sent = [];
    let resolveClose;
    const closed = new Promise((resolve) => { resolveClose = resolve; });
    const connection = {
      sent,
      handlers,
      send: (chunk) => sent.push(chunk),
      close: () => { resolveClose({ code: 1000 }); return closed; },
      waitForReady: async () => {},
      waitForClose: () => closed,
    };
    connections.push(connection);
    return { connection, diarized: open.diarized === true };
  };
  open.connections = connections;
  return open;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** Feed both sources one window at a time, like the helper does. */
function pushPairs(target, windows, { mic, system }) {
  for (let i = 0; i < windows; i += 1) {
    target.pushSamples('mic', tone(1, mic));
    target.pushSamples('system', tone(1, system));
  }
}

test('frame parser reassembles frames split across reads', () => {
  const frames = [];
  const parse = createPcmFrameParser((source, samples) => frames.push([source, samples.length]));
  const bytes = Buffer.concat([frame(0, tone(1, 1000)), frame(1, tone(2, 500))]);
  parse(bytes.subarray(0, 7));
  parse(bytes.subarray(7, 4000));
  parse(bytes.subarray(4000));
  assert.deepEqual(frames, [['system', WINDOW_BYTES], ['mic', WINDOW_BYTES * 2]]);
});

test('mixer waits for the mic, then fills it with silence after 300 ms', () => {
  const windows = [];
  const mixer = createLiveAudioMixer({ onWindow: (w) => windows.push(w), expectMicrophone: true });
  mixer.push('system', tone(1, 1000));
  assert.equal(windows.length, 0, 'the mic has not started yet');
  mixer.push('mic', tone(1, 2000));
  assert.equal(windows.length, 1);
  assert.ok(windows[0].micEnergy > windows[0].systemEnergy);
  assert.equal(windows[0].mixed.readInt16LE(0), 3000);

  mixer.push('system', tone(2, 1000));
  assert.equal(windows.length, 1, 'mic has not caught up yet');
  mixer.push('system', tone(1, 1000));
  assert.equal(windows.length, 2, 'after 300 ms of lag one window goes out with a silent mic');
  assert.equal(windows[1].micEnergy, 0);
});

test('mixer works with call audio only (no mic)', () => {
  const windows = [];
  const mixer = createLiveAudioMixer({ onWindow: (w) => windows.push(w) });
  mixer.push('system', tone(5, 1000));
  assert.equal(windows.length, 5);
  assert.equal(mixer.hasMicrophone(), false);
});

test('results split into runs per Deepgram speaker, offset across reconnects', () => {
  const runs = splitResultIntoRuns(finalResult([
    { word: 'hi', punctuated_word: 'Hi,', start: 0.1, end: 0.3, speaker: 0 },
    { word: 'there', punctuated_word: 'there.', start: 0.3, end: 0.6, speaker: 0 },
    { word: 'hello', punctuated_word: 'Hello.', start: 1.0, end: 1.4, speaker: 1 },
  ]), { offsetSeconds: 10, connectionIndex: 2 });
  assert.deepEqual(runs.map((r) => [r.text, r.speakerKey, r.start]), [
    ['Hi, there.', '2:0', 10.1],
    ['Hello.', '2:1', 11],
  ]);
});

test('labels: mic-heavy speech is You, call audio is Them or Speaker N', () => {
  // 0-1 s mostly mic, 1-2 s mostly system.
  const activity = {
    windowSeconds: 0.1,
    left: [...Array(10).fill(0.9), ...Array(10).fill(0.05)],
    right: [...Array(10).fill(0.05), ...Array(10).fill(0.9)],
  };
  const segments = [
    { start: 0, end: 1, text: 'Ship it Friday.', speakerKey: '0:1' },
    { start: 1, end: 2, text: 'Sounds good.', speakerKey: '0:0' },
  ];
  assert.deepEqual(labelLiveSegments(segments, { activity, mode: 'me-them', hasMicrophone: true }), ['You', 'Them']);
  assert.deepEqual(labelLiveSegments(segments, { activity, mode: 'speakers', hasMicrophone: true, diarized: true }), ['You', 'Speaker 1']);
  assert.deepEqual(labelLiveSegments(segments, { activity, mode: 'speakers', hasMicrophone: true, diarized: false }), ['You', 'Them'], 'no live diarization falls back to Me/Them');
  assert.deepEqual(labelLiveSegments(segments, { activity, mode: 'off', hasMicrophone: true }), [null, null]);
  assert.deepEqual(labelLiveSegments(segments, { activity, mode: 'me-them', hasMicrophone: false }), [null, null], 'no mic, no You');
});

test('live transcript streams mixed audio and builds labelled paragraphs', async () => {
  const open = fakeConnectionFactory();
  const updates = [];
  const live = createLiveMeetingTranscriber({
    openConnection: open,
    labelMode: 'me-them',
    expectMicrophone: true,
    onUpdate: (u) => updates.push(u),
    applySpeechDictionary: (text) => text.replace('escrow bolt', 'Escribolt'),
    logger: quietLogger,
  });
  live.start();
  await flush();
  pushPairs(live, 10, { mic: 8000, system: 200 });
  pushPairs(live, 10, { mic: 200, system: 8000 });
  assert.equal(open.connections[0].sent.length, 20);

  const { onResult } = open.connections[0].handlers;
  onResult(finalResult([
    { word: 'try', punctuated_word: 'Try', start: 0.1, end: 0.4 },
    { word: 'escrow', punctuated_word: 'escrow', start: 0.4, end: 0.7 },
    { word: 'bolt', punctuated_word: 'bolt.', start: 0.7, end: 0.9 },
  ]));
  onResult(finalResult([{ word: 'nice', punctuated_word: 'Nice.', start: 1.2, end: 1.8 }]));

  const result = await live.finish();
  assert.equal(result.complete, true);
  assert.equal(result.text, 'You: Try Escribolt.\n\nThem: Nice.');
  assert.equal(updates[updates.length - 1].state, 'finished');
});

test('live transcript removes filler words and drops filler-only turns', async () => {
  const { removeFillerWords } = require('../voice/fillerWords');
  const open = fakeConnectionFactory();
  const live = createLiveMeetingTranscriber({
    openConnection: open,
    labelMode: 'off',
    applySpeechDictionary: (text) => removeFillerWords(text, { languages: ['en'] }),
    logger: quietLogger,
  });
  live.start();
  await flush();
  pushPairs(live, 10, { mic: 200, system: 8000 });
  const { onResult } = open.connections[0].handlers;
  onResult(finalResult([
    { word: 'so', punctuated_word: 'So,', start: 0.1, end: 0.3 },
    { word: 'um', punctuated_word: 'um,', start: 0.3, end: 0.5 },
    { word: 'ship', punctuated_word: 'ship', start: 0.5, end: 0.7 },
    { word: 'it', punctuated_word: 'it.', start: 0.7, end: 0.9 },
  ]));
  onResult(finalResult([{ word: 'uh', punctuated_word: 'Uh.', start: 1.2, end: 1.4 }]));

  const result = await live.finish();
  assert.equal(result.text, 'So, ship it.');
});

test('audio sent during a reconnect is kept; a dropped connection marks the transcript incomplete', async () => {
  const open = fakeConnectionFactory();
  const live = createLiveMeetingTranscriber({
    openConnection: open,
    labelMode: 'off',
    logger: quietLogger,
    reconnectDelaysMs: [0],
  });
  live.start();
  await flush();
  live.pushSamples('system', tone(5, 1000));
  open.connections[0].handlers.onUnexpectedClose(new Error('dropped'));
  live.pushSamples('system', tone(3, 1000));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(open.connections.length, 2);
  assert.equal(open.connections[1].sent.length, 3, 'buffered audio is sent on the new connection');

  // Second connection timestamps start where the first left off (0.8 s).
  open.connections[1].handlers.onResult(finalResult([{ word: 'later', start: 0.1, end: 0.3 }]));
  const result = await live.finish();
  assert.equal(result.complete, false, 'the dropped stream may have lost words, so upload instead');
  assert.equal(result.text, 'later');
});

test('a quota error stops live transcription instead of retrying', async () => {
  const live = createLiveMeetingTranscriber({
    openConnection: async () => { throw new Error('PRO STT WebSocket token error 429: QUOTA_EXCEEDED'); },
    logger: quietLogger,
    reconnectDelaysMs: [0],
  });
  live.start();
  await flush();
  assert.equal(live.getSnapshot().state, 'unavailable');
  const result = await live.finish();
  assert.equal(result.complete, false);
});

test('speakers mode uses live diarization when the plan allows it', async () => {
  const open = fakeConnectionFactory();
  open.diarized = true;
  const live = createLiveMeetingTranscriber({ openConnection: open, labelMode: 'speakers', expectMicrophone: true, logger: quietLogger });
  live.start();
  await flush();
  pushPairs(live, 20, { mic: 100, system: 8000 });
  open.connections[0].handlers.onResult(finalResult([
    { word: 'one', punctuated_word: 'One.', start: 0.1, end: 0.5, speaker: 0 },
    { word: 'two', punctuated_word: 'Two.', start: 1.0, end: 1.5, speaker: 1 },
    { word: 'three', punctuated_word: 'Three.', start: 1.6, end: 1.9, speaker: 0 },
  ]));
  const result = await live.finish();
  assert.equal(result.diarized, true);
  assert.equal(result.text, 'Speaker 1: One.\n\nSpeaker 2: Two.\n\nSpeaker 1: Three.');
});

test('live mix turns the mic down when it only hears the call (speaker bleed)', () => {
  const { micGainFor } = require('./liveMeetingTranscriber');
  assert.equal(micGainFor(0.01, 0.2), 0.15, 'quiet mic under loud call: bleed');
  assert.equal(micGainFor(0.3, 0.01), 1, 'you talking: full mic');
  assert.equal(micGainFor(0.2, 0.3), 1, 'both talking at similar levels: keep the mic');
  assert.equal(micGainFor(0.2, 0), 1, 'silent call: full mic');
});

test('too few words for the call speech counts as a failed live transcript', () => {
  assert.equal(isLiveTranscriptTooThin({ voicedSeconds: 33, words: 10 }), true);
  assert.equal(isLiveTranscriptTooThin({ voicedSeconds: 33, words: 60 }), false);
  // Short or quiet meetings are never second-guessed.
  assert.equal(isLiveTranscriptTooThin({ voicedSeconds: 10, words: 0 }), false);
});

test('a live stream that heard the call but returned almost nothing asks for an upload', async () => {
  const open = fakeConnectionFactory();
  const warnings = [];
  const live = createLiveMeetingTranscriber({
    openConnection: open,
    labelMode: 'off',
    logger: { log() {}, warn: (message) => warnings.push(message) },
  });
  live.start();
  await flush();
  // 20 s of loud call audio...
  for (let i = 0; i < 200; i += 1) live.pushSamples('system', tone(1, 8000));
  // ...but only two words came back (e.g. the stream expected another language).
  open.connections[0].handlers.onResult(finalResult([
    { word: 'eric', punctuated_word: 'Eric.', start: 0.1, end: 0.4 },
    { word: 'hello', punctuated_word: 'Hello.', start: 1, end: 1.4 },
  ]));
  const result = await live.finish();
  assert.equal(result.complete, false);
  assert.equal(result.tooFewWords, true);
  assert.match(warnings.join('\n'), /Only 2 words for 20s of speech/);
});

test('an in-person meeting (mic only) that returned almost nothing also asks for an upload', async () => {
  const open = fakeConnectionFactory();
  const live = createLiveMeetingTranscriber({
    openConnection: open,
    labelMode: 'off',
    logger: { log() {}, warn() {} },
  });
  live.start();
  await flush();
  // 20 s of people talking in the room, no call audio at all.
  for (let i = 0; i < 200; i += 1) live.pushSamples('mic', tone(1, 8000));
  open.connections[0].handlers.onResult(finalResult([
    { word: 'hola', punctuated_word: 'Hola.', start: 0.1, end: 0.4 },
  ]));
  const result = await live.finish();
  assert.equal(result.tooFewWords, true);
  assert.equal(result.complete, false);
});

test('quiet room noise on the mic does not count as speech', async () => {
  const open = fakeConnectionFactory();
  const live = createLiveMeetingTranscriber({
    openConnection: open,
    labelMode: 'off',
    logger: { log() {}, warn() {} },
  });
  live.start();
  await flush();
  // About -40 dBFS of fan noise for 20 s: below the mic speech threshold.
  for (let i = 0; i < 200; i += 1) live.pushSamples('mic', tone(1, 330));
  const result = await live.finish();
  assert.notEqual(result.tooFewWords, true);
});

test('your lines stay "You" when Deepgram merges you with someone on the call', () => {
  // 0-2 s you (mic), 2-6 s the call; Deepgram calls both speaker 0.
  const activity = {
    windowSeconds: 0.1,
    left: [...Array(20).fill(0.9), ...Array(40).fill(0.02)],
    right: [...Array(20).fill(0.02), ...Array(40).fill(0.9)],
  };
  const segments = [
    { start: 0, end: 2, text: 'Hi everyone.', speakerKey: '0:0' },
    { start: 2, end: 6, text: 'Welcome back, Eric.', speakerKey: '0:0' },
    { start: 6, end: 6, text: 'Thanks.', speakerKey: '0:1' },
  ];
  assert.deepEqual(
    labelLiveSegments(segments, { activity, mode: 'speakers', hasMicrophone: true, diarized: true }),
    ['You', 'Speaker 1', 'Speaker 2'],
  );
});

test('the echo of the call on the mic is learned, turned down and not taken for you', () => {
  const echo = createEchoEstimator();
  // The call on speakers reaches the mic at 60% of its energy (loud speakers).
  for (let i = 0; i < 40; i += 1) echo.observe(0.006, 0.01);
  assert.ok(echo.bleedRatio() > 0.6, 'echo louder than the fixed 25% is still ducked');
  assert.ok(echo.ownMicEnergy(0.006, 0.01) === 0, 'pure echo is not your voice');
  assert.ok(echo.ownMicEnergy(0.2, 0.01) > 0.15, 'you talking over the call still counts');
});

test('a pause starts a new paragraph for the same speaker', () => {
  const segments = [
    { start: 0, end: 1, text: 'First point.' },
    { start: 1.3, end: 2, text: 'Same thought.' },
    { start: 5, end: 6, text: 'After a pause.' },
  ];
  const paragraphs = buildLiveParagraphs(segments, ['You', 'You', 'You']);
  assert.deepEqual(paragraphs.map((p) => p.text), ['First point. Same thought.', 'After a pause.']);
});

test('a speaker renamed during the meeting keeps the name in the transcript', async () => {
  const { renameSpeakerInTranscript } = require('./speakerLabels');
  assert.equal(
    renameSpeakerInTranscript('Speaker 1: Hi.\n\nYou: Hello.\n\nSpeaker 1: Speaker 1: twice.', 'Speaker 1', 'Eric'),
    'Eric: Hi.\n\nYou: Hello.\n\nEric: Speaker 1: twice.',
  );
  const open = fakeConnectionFactory();
  const live = createLiveMeetingTranscriber({ openConnection: open, labelMode: 'me-them', expectMicrophone: true, logger: quietLogger });
  live.start();
  await flush();
  pushPairs(live, 10, { mic: 200, system: 8000 });
  open.connections[0].handlers.onResult(finalResult([{ word: 'hi', punctuated_word: 'Hi.', start: 0.1, end: 0.5 }]));
  assert.equal(live.renameSpeaker('Them', 'Eric'), true);
  assert.equal(live.getSnapshot().text, 'Eric: Hi.');
  assert.equal(live.renameSpeaker('Eric', 'Eric R.'), true, 'a given name can be renamed again');
  assert.equal(live.renameSpeaker('Nobody', 'X'), false);
  const result = await live.finish();
  assert.equal(result.text, 'Eric R.: Hi.');
});

test('turn edges: trailing words go to the next speaker, a short piece mid-sentence stays', () => {
  const segments = [
    { start: 0, end: 3, text: 'Anybody else in the same condition? I I' },
    { start: 3, end: 6, text: "don't recall, but is there a way? Well," },
    { start: 6, end: 8, text: "it's personal. So I'll ask Jessica to" },
    { start: 8, end: 9, text: 'send this to' },
    { start: 9, end: 10, text: 'Fabian and Karina.' },
  ];
  const labels = ['Speaker 1', 'Speaker 3', 'Speaker 1', 'Speaker 2', 'Speaker 1'];
  const smoothed = smoothSpeakerTurns(segments, labels);
  const paragraphs = buildLiveParagraphs(smoothed.segments, smoothed.labels);
  assert.deepEqual(paragraphs.map((p) => `${p.label}: ${p.text}`), [
    'Speaker 1: Anybody else in the same condition?',
    "Speaker 3: I I don't recall, but is there a way?",
    "Speaker 1: Well, it's personal. So I'll ask Jessica to send this to Fabian and Karina.",
  ]);
  // "You" is from the mic and is never reassigned.
  const self = smoothSpeakerTurns(
    [{ start: 0, end: 1, text: 'So the plan' }, { start: 1, end: 2, text: 'yes' }, { start: 2, end: 3, text: 'is fine.' }],
    ['Speaker 1', 'You', 'Speaker 1'],
  );
  assert.deepEqual(self.labels, ['Speaker 1', 'You', 'Speaker 1']);
});

test('the silence gate sends speech with 300 ms before and 1.5 s after, and skips the rest', () => {
  const gate = createSilenceGate();
  const quiet = 1e-6;
  const loud = 1e-2;
  const decisions = [
    ...Array(20).fill(quiet),
    ...Array(5).fill(loud),
    ...Array(40).fill(quiet),
  ].map((energy) => gate.next(energy));
  assert.equal(decisions.slice(0, 20).every((d) => d === 'skip'), true);
  assert.equal(decisions[20], 'open');
  const sentAfter = decisions.slice(25).filter((d) => d === 'send').length;
  assert.equal(sentAfter, 14);
  assert.equal(decisions[39], 'close');
  assert.equal(decisions.slice(40).every((d) => d === 'skip'), true);
});

test('Deepgram times (sent audio only) map back to meeting time across skipped silence', () => {
  const timeline = createStreamTimeline();
  for (let i = 0; i < 10; i += 1) timeline.add(i, i); // 0-1 s sent
  for (let i = 0; i < 10; i += 1) timeline.add(10 + i, 50 + i); // 4 s of silence skipped
  assert.equal(timeline.toMeetingSeconds(0.5), 0.5);
  assert.ok(Math.abs(timeline.toMeetingSeconds(1.5) - 5.5) < 1e-9);
});

test('a quiet meeting is not streamed; KeepAlive holds the connection and words land at the right time', async () => {
  const open = fakeConnectionFactory();
  const live = createLiveMeetingTranscriber({ openConnection: open, labelMode: 'me-them', expectMicrophone: true, logger: quietLogger });
  live.start();
  await flush();
  const connection = open.connections[0];
  let keepAlives = 0;
  let finalizes = 0;
  connection.keepAlive = () => { keepAlives += 1; };
  connection.finalize = () => { finalizes += 1; };
  pushPairs(live, 100, { mic: 0, system: 0 }); // 10 s of silence
  assert.equal(connection.sent.length, 0, 'silence is not sent');
  assert.equal(keepAlives, 2);
  pushPairs(live, 10, { mic: 8000, system: 0 }); // 1 s of you talking
  pushPairs(live, 30, { mic: 0, system: 0 });
  // 3 pre-roll + 10 speech + 14 hangover + the closing window.
  assert.equal(connection.sent.length, 28);
  assert.equal(finalizes, 1);
  // Deepgram heard "Hello" 0.4 s into the audio it got, i.e. 10.1 s into the meeting:
  // only there is the mic loud, so the word is "You" only if the time maps back right.
  connection.handlers.onResult(finalResult([{ word: 'hello', punctuated_word: 'Hello.', start: 0.4, end: 0.8 }]));
  const result = await live.finish();
  assert.equal(result.text, 'You: Hello.');
});

test('a long silence is reported once, and again only after sound returns or a reset', async () => {
  const open = fakeConnectionFactory();
  const events = [];
  const live = createLiveMeetingTranscriber({
    openConnection: open,
    labelMode: 'off',
    longSilenceWindows: 30,
    onLongSilence: ({ silentSeconds }) => events.push(`silent ${silentSeconds}s`),
    onSoundResumed: () => events.push('sound'),
    logger: quietLogger,
  });
  live.start();
  await flush();
  for (let i = 0; i < 60; i += 1) live.pushSamples('system', tone(1, 0));
  assert.deepEqual(events, ['silent 3s']);
  live.pushSamples('system', tone(1, 8000));
  assert.deepEqual(events, ['silent 3s', 'sound']);
  for (let i = 0; i < 60; i += 1) live.pushSamples('system', tone(1, 0));
  assert.deepEqual(events, ['silent 3s', 'sound', 'silent 3s'], 'the hangover after speech does not count as silence');
  live.resetSilence();
  for (let i = 0; i < 30; i += 1) live.pushSamples('system', tone(1, 0));
  assert.equal(events.length, 4, '"Keep recording" waits another full silence');
});

test('when the server refuses the stream for credits, the snapshot says why', async () => {
  const { resolveUnavailableReason } = require('./liveMeetingTranscriber');
  assert.equal(resolveUnavailableReason('PRO STT WebSocket token error 403: {"code":"TRIAL_EXHAUSTED"}'), 'trial-exhausted');
  assert.equal(resolveUnavailableReason('token error 429: {"code":"QUOTA_EXCEEDED"}'), 'quota');
  assert.equal(resolveUnavailableReason('token error 401: unauthorized'), 'auth');
  const updates = [];
  const live = createLiveMeetingTranscriber({
    openConnection: async () => { throw new Error('PRO STT WebSocket token error 429: {"code":"QUOTA_EXCEEDED"}'); },
    labelMode: 'off',
    onUpdate: (update) => updates.push(update),
    logger: quietLogger,
  });
  live.start();
  await flush();
  const last = live.getSnapshot();
  assert.equal(last.state, 'unavailable');
  assert.equal(last.unavailableReason, 'quota');
});
