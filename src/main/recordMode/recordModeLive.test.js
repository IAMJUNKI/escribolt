const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { stopRecordModeSession } = require('./recordModeSession');
const { buildMeThemTranscript } = require('./speakerLabels');

function buildDeps({ liveResult, uploads }) {
  const sessions = new Map();
  sessions.set('s1', {
    id: 's1',
    captureEngine: 'native-helper',
    rawSystemInputPath: '/tmp/system.m4a',
    rawMicInputPath: '/tmp/mic.m4a',
    captureMicRequested: true,
    startedAt: Date.now() - 60000,
    liveRouteMode: 'pro',
    liveTranscriber: liveResult ? { finish: async () => liveResult } : null,
  });
  const saved = [];
  return {
    saved,
    deps: {
      recordModeSessions: sessions,
      stopNativeHelperProcess: async () => {},
      getFileSizeIfExists: async () => 1000,
      path,
      tempDir: '/tmp',
      preprocessRecordModeAudio: async () => {},
      preprocessMeetingStereoAudio: async () => {},
      downmixWavToMono: async () => {},
      transcribeRecordModeProcessedAudio: async (_file, options) => {
        uploads.push(options);
        return { text: 'Uploaded transcript', route: { provider: 'deepgram', mode: 'pro' } };
      },
      closeRecordModeSessionStream: async () => {},
      addRecordingEntry: (entry) => { saved.push(entry); return { id: 'r1' }; },
      deleteFileIfExists: async () => {},
      getMeetingSpeakerLabels: () => 'me-them',
      logger: { log() {}, warn() {}, error() {} },
    },
  };
}

test('a complete live transcript is saved and the meeting is not uploaded again', async () => {
  const uploads = [];
  const { deps, saved } = buildDeps({
    uploads,
    liveResult: {
      complete: true,
      text: 'You: Ship it.\n\nThem: Great.',
      paragraphs: [{ label: 'You', text: 'Ship it.' }, { label: 'Them', text: 'Great.' }],
      diarized: false,
    },
  });
  const result = await stopRecordModeSession('s1', deps);
  assert.equal(uploads.length, 0, 'no second transcription is paid for');
  assert.equal(result.transcript, 'You: Ship it.\n\nThem: Great.');
  assert.equal(saved[0].route.channels.others, 'live-stream');
});

test('an incomplete live transcript falls back to uploading the recording', async () => {
  const uploads = [];
  const { deps } = buildDeps({
    uploads,
    liveResult: { complete: false, text: 'partial words', paragraphs: [] },
  });
  const result = await stopRecordModeSession('s1', deps);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].speakerLabelMode, 'me-them');
  assert.equal(result.transcript, 'Uploaded transcript');
});

test('a live transcript with too few words is uploaded with language detection', async () => {
  const uploads = [];
  const { deps } = buildDeps({
    uploads,
    liveResult: { complete: false, tooFewWords: true, text: 'Eric. Hello.', paragraphs: [] },
  });
  const result = await stopRecordModeSession('s1', deps);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].languageOverride, 'multi');
  assert.equal(result.transcript, 'Uploaded transcript');
});

test('uploaded meetings can be labelled You and Them from the mic channel', () => {
  const activity = { windowSeconds: 0.1, left: [...Array(10).fill(0.9), ...Array(20).fill(0.01)], right: [...Array(10).fill(0.01), ...Array(20).fill(0.9)] };
  const labelled = buildMeThemTranscript([
    { start: 0, end: 1, speaker: 0, transcript: 'Hi all.' },
    { start: 1, end: 2, speaker: 1, transcript: 'Hello.' },
    { start: 2, end: 3, speaker: 2, transcript: 'Hey.' },
  ], { activity });
  assert.equal(labelled.text, 'You: Hi all.\n\nThem: Hello. Hey.');
});

const domainStores = require('../data/domainStores');

function storeDeps() {
  const recordingsData = { recordings: [] };
  return {
    recordingsData,
    persistRecordingsData: () => {},
    settings: { syncSettings: { strictPrivacyMode: false } },
    hasStoredAuthJwt: () => true,
    getActiveAccountId: () => 'acct-1',
  };
}

test('a live meeting entry exists from the start, stays local, then syncs once finished', () => {
  const deps = storeDeps();
  const live = domainStores.addLiveRecordingEntry({ captureMode: 'all-audio', startedAt: 1000 }, deps);
  assert.equal(live.liveStatus, 'live');
  assert.equal(live.transcript, '');
  assert.equal(live.isCloudSynced, false, 'a half-done meeting is never synced');

  const finished = domainStores.finishLiveRecordingEntry(live.id, {
    transcript: 'You: Done.',
    route: { transport: 'live-stream' },
    stats: { durationMs: 5000 },
  }, deps);
  assert.equal(finished.liveStatus, '');
  assert.equal(finished.transcript, 'You: Done.');
  assert.equal(finished.isCloudSynced, true);
  assert.equal(finished.syncStatus, 'pending');
  assert.equal(finished.stats.startedAt, 1000);
  assert.equal(deps.recordingsData.recordings.length, 1);
});

test('a meeting still live when the app starts again is marked interrupted', () => {
  const stored = { recordings: [{ id: 'r1', title: 'Meeting', transcript: 'You: hi', liveStatus: 'live', createdAt: 1 }] };
  const loaded = domainStores.loadRecordingsData({
    readLocalStateValue: () => stored,
    writeLocalStateValue: () => {},
    recordingsStateKey: 'recordings',
  });
  assert.equal(loaded.recordings[0].liveStatus, 'interrupted');
  assert.equal(loaded.recordings[0].transcript, 'You: hi');
});

test('stopping a live meeting fills in its existing entry instead of adding one', async () => {
  const uploads = [];
  const { deps, saved } = buildDeps({
    uploads,
    liveResult: { complete: true, text: 'You: Hi.', paragraphs: [{ label: 'You', text: 'Hi.' }] },
  });
  deps.recordModeSessions.get('s1').liveRecordingId = 'live-1';
  const finished = [];
  deps.finishLiveRecordingEntry = (id, updates) => { finished.push([id, updates]); return { id }; };
  const result = await stopRecordModeSession('s1', deps);
  assert.equal(saved.length, 0, 'no second meeting is created');
  assert.equal(finished[0][0], 'live-1');
  assert.equal(finished[0][1].transcript, 'You: Hi.');
  assert.equal(result.recording.id, 'live-1');
});

test('if stopping fails, the live words are kept and the meeting is marked interrupted', async () => {
  const uploads = [];
  const { deps } = buildDeps({ uploads, liveResult: { complete: false, text: '', paragraphs: [] } });
  const session = deps.recordModeSessions.get('s1');
  session.liveRecordingId = 'live-1';
  session.liveTranscriber.getSnapshot = () => ({ text: 'You: Half a sentence' });
  deps.transcribeRecordModeProcessedAudio = async () => { throw new Error('upload failed'); };
  const finished = [];
  deps.finishLiveRecordingEntry = (id, updates) => { finished.push([id, updates]); return { id }; };
  await assert.rejects(() => stopRecordModeSession('s1', deps));
  assert.equal(finished.length, 1);
  assert.equal(finished[0][1].liveStatus, 'interrupted');
  assert.equal(finished[0][1].transcript, 'You: Half a sentence');
});

test('a live meeting saves its transcript as it grows, without syncing yet', () => {
  const deps = storeDeps();
  const live = domainStores.addLiveRecordingEntry({ startedAt: 1 }, deps);
  domainStores.updateLiveRecordingTranscript(live.id, 'You: Hello so far.', deps);
  const saved = deps.recordingsData.recordings[0];
  assert.equal(saved.transcript, 'You: Hello so far.');
  assert.equal(saved.version, 1, 'no sync version bump while live');
  const finished = domainStores.finishLiveRecordingEntry(live.id, { transcript: 'You: Done.' }, deps);
  assert.equal(domainStores.updateLiveRecordingTranscript(finished.id, 'late words', deps), null, 'ignored once finished');
});

test('resuming appends to the same meeting and keeps its sync choices', async () => {
  const uploads = [];
  const { deps, saved } = buildDeps({ uploads, liveResult: { complete: true, text: 'You: Second part.', paragraphs: [] } });
  const session = deps.recordModeSessions.get('s1');
  session.resumeRecordingId = 'm1';
  session.resumePrefix = 'You: First part.';
  session.liveRecordingId = 'm1';
  const finishedResumed = [];
  deps.finishResumedRecordingEntry = (id, updates) => { finishedResumed.push([id, updates]); return { id }; };
  deps.finishLiveRecordingEntry = () => { throw new Error('not for resumed meetings'); };
  const result = await stopRecordModeSession('s1', deps);
  assert.equal(saved.length, 0);
  assert.equal(finishedResumed[0][0], 'm1');
  assert.equal(finishedResumed[0][1].transcript, 'You: First part.\n\nYou: Second part.');
  assert.ok(finishedResumed[0][1].addedDurationMs > 0);
  assert.equal(result.recording.id, 'm1');

  // A meeting that syncs is queued to sync again; one kept on this Mac stays local.
  const storeState = storeDeps();
  storeState.recordingsData.recordings.push(
    { id: 'm1', title: 'M', transcript: 'You: First part.', isCloudSynced: true, syncStatus: 'synced', cloudPolicy: 'enabled', cloudState: 'synced', syncAccountId: 'acct-1', version: 3, stats: { durationMs: 60000 }, createdAt: 1 },
    { id: 'm2', title: 'Local', transcript: 'Old.', isCloudSynced: false, syncStatus: 'synced', cloudPolicy: 'paused', cloudState: 'local-only', version: 1, createdAt: 1 },
  );
  domainStores.resumeRecordingEntry('m1', { live: true }, storeState);
  assert.equal(storeState.recordingsData.recordings[0].liveStatus, 'live');
  const done = domainStores.finishResumedRecordingEntry('m1', { transcript: 'You: First part.\n\nYou: Second part.', addedDurationMs: 30000 }, storeState);
  assert.equal(done.liveStatus, '');
  assert.equal(done.stats.durationMs, 90000);
  assert.equal(done.version, 4);
  assert.equal(done.syncStatus, 'pending');
  const local = domainStores.finishResumedRecordingEntry('m2', { transcript: 'Old.\n\nNew.' }, storeState);
  assert.equal(local.isCloudSynced, false, "a local-only meeting stays local");
  assert.equal(local.cloudPolicy, 'paused');
});

test('discarding a resumed recording restores the meeting instead of deleting it', async () => {
  const { abortRecordModeSession } = require('./recordModeSession');
  const sessions = new Map([['s1', {
    id: 's1',
    captureEngine: 'native-helper',
    resumeRecordingId: 'm1',
    resumePrefix: 'You: First part.',
    liveRecordingId: 'm1',
    liveTranscriber: { finish: async () => ({}) },
  }]]);
  const deleted = [];
  const restored = [];
  await abortRecordModeSession('s1', {
    recordModeSessions: sessions,
    stopNativeHelperProcess: async () => {},
    closeRecordModeSessionStream: async () => {},
    deleteFileIfExists: async () => {},
    deleteRecording: (id) => deleted.push(id),
    finishResumedRecordingEntry: (id, updates) => restored.push([id, updates]),
    logger: { warn() {}, error() {} },
  });
  assert.deepEqual(deleted, []);
  assert.deepEqual(restored, [['m1', { transcript: 'You: First part.', liveStatus: '' }]]);
});

test('the helper tells the dashboard about the permission wait and a missing microphone', () => {
  const { handleNativeHelperStdoutLine } = require('./recordModeSession');
  const notices = [];
  const deps = { onCaptureNotice: (notice) => notices.push(notice.kind), logger: { log() {} } };
  const session = { captureMicRequested: true };
  handleNativeHelperStdoutLine('{"status":"awaiting-permission","service":"system-audio"}', session, deps);
  handleNativeHelperStdoutLine('{"status":"started","output":"/tmp/s.m4a","microphone":false,"microphoneMode":"none","livePcm":true,"liveMicrophone":false}', session, deps);
  assert.deepEqual(notices, ['awaiting-system-audio', 'system-audio-ready', 'microphone-missing']);
  assert.equal(session.nativeStartup.liveMicrophone, false);

  const fine = [];
  handleNativeHelperStdoutLine('{"status":"started","microphone":true,"microphoneMode":"av-audio-recorder","livePcm":true,"liveMicrophone":true}', { captureMicRequested: true }, { onCaptureNotice: (n) => fine.push(n.kind), logger: { log() {} } });
  assert.deepEqual(fine, ['system-audio-ready'], 'mic captured: no warning');

  const callOnly = [];
  handleNativeHelperStdoutLine('{"status":"started","microphone":false}', { captureMicRequested: false }, { onCaptureNotice: (n) => callOnly.push(n.kind), logger: { log() {} } });
  assert.deepEqual(callOnly, ['system-audio-ready'], 'call audio only: no mic expected');
});

test('a live meeting that cannot be finished records why', async () => {
  const uploads = [];
  const { deps } = buildDeps({ uploads, liveResult: { complete: false, text: '', paragraphs: [] } });
  deps.recordModeSessions.get('s1').liveRecordingId = 'live-1';
  deps.transcribeRecordModeProcessedAudio = async () => { throw new Error('No speech detected'); };
  const finished = [];
  deps.finishLiveRecordingEntry = (id, updates) => { finished.push(updates); return { id }; };
  await assert.rejects(() => stopRecordModeSession('s1', deps));
  assert.match(finished[0].stats.endedBecause, /No speech|No speech content/);
});

function emptyTranscriptError() {
  const error = new Error('Record-mode STT response contained no transcript text');
  error.code = 'RECORD_MODE_EMPTY_TRANSCRIPT';
  return error;
}

test('an empty upload in the configured language is retried with language detection', async () => {
  const uploads = [];
  const { deps, saved } = buildDeps({ uploads, liveResult: null });
  deps.transcribeRecordModeProcessedAudio = async (_file, options) => {
    uploads.push(options);
    if (options.languageOverride !== 'multi') throw emptyTranscriptError();
    return { text: 'Lucas: How is the launch going?', route: { provider: 'deepgram', mode: 'pro' } };
  };
  const result = await stopRecordModeSession('s1', deps);
  assert.equal(uploads.length, 2);
  assert.equal(uploads[1].languageOverride, 'multi');
  assert.equal(result.transcript, 'Lucas: How is the launch going?');
  assert.equal(saved.length, 1);
});

test('a failed transcription is reported as such, not as missing speech', async () => {
  const { deps } = buildDeps({ uploads: [], liveResult: null });
  deps.transcribeRecordModeProcessedAudio = async () => { throw new Error('Request failed with status 401'); };
  await assert.rejects(() => stopRecordModeSession('s1', deps), /Transcription failed: Request failed with status 401/);
});

test('a recording that is empty in every language is reported as missing speech', async () => {
  const uploads = [];
  const { deps } = buildDeps({ uploads, liveResult: null });
  deps.transcribeRecordModeProcessedAudio = async (_file, options) => {
    uploads.push(options);
    throw emptyTranscriptError();
  };
  await assert.rejects(() => stopRecordModeSession('s1', deps), /No speech content was detected/);
  assert.equal(uploads.length, 2, 'tried the configured language, then detection');
});

test('a silent recording is not uploaded a second time for language detection', async () => {
  const uploads = [];
  const { deps } = buildDeps({ uploads, liveResult: null });
  deps.transcribeRecordModeProcessedAudio = async (_file, options) => {
    uploads.push(options);
    throw emptyTranscriptError();
  };
  deps.measureVoicedSeconds = async () => 0.3;
  await assert.rejects(() => stopRecordModeSession('s1', deps), /No speech content was detected/);
  assert.equal(uploads.length, 1, 'no second paid upload for silence');
});

const fs = require('fs');
const os = require('os');
const { retryRecordModeTranscription, pruneRetryAudio } = require('./recordModeSession');

function withRecordedTracks(deps) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escribolt-retry-test-'));
  const session = deps.recordModeSessions.get('s1');
  session.rawSystemInputPath = path.join(dir, 'escribolt-record-s1-native-system.m4a');
  session.rawMicInputPath = path.join(dir, 'escribolt-record-s1-native-mic.m4a');
  fs.writeFileSync(session.rawSystemInputPath, 'call audio');
  fs.writeFileSync(session.rawMicInputPath, 'mic audio');
  deps.fs = fs;
  deps.retryAudioRoot = path.join(dir, 'retry');
  deps.deleteFileIfExists = async (file) => { if (file) fs.rmSync(file, { force: true }); };
  return dir;
}

test('a meeting whose transcription fails keeps its audio and can be transcribed again', async () => {
  const { deps, saved } = buildDeps({ uploads: [], liveResult: null });
  const dir = withRecordedTracks(deps);
  deps.addRecordingEntry = (entry) => { saved.push(entry); return { id: 'rec-1' }; };
  deps.transcribeRecordModeProcessedAudio = async () => { throw new Error('getaddrinfo ENOTFOUND api.deepgram.com'); };

  await assert.rejects(() => stopRecordModeSession('s1', deps), (error) => {
    assert.match(error.message, /Transcription failed: getaddrinfo ENOTFOUND/);
    assert.match(error.message, /recording was kept/);
    assert.equal(error.retryRecordingId, 'rec-1');
    return true;
  });
  assert.equal(saved[0].liveStatus, 'interrupted', 'the failed meeting is listed');
  const keptDir = path.join(deps.retryAudioRoot, 'rec-1');
  assert.deepEqual(fs.readdirSync(keptDir).sort(), ['meeting.json', 'mic.m4a', 'system.m4a']);

  const completed = [];
  const recording = await retryRecordModeTranscription('rec-1', {
    ...deps,
    completeRecordingRetry: (id, updates) => { completed.push([id, updates]); return { id, ...updates }; },
    transcribeRecordModeProcessedAudio: async () => ({ text: 'Them: Back online.', route: { provider: 'deepgram', mode: 'pro' } }),
  });
  assert.equal(recording.transcript, 'Them: Back online.');
  assert.equal(completed[0][0], 'rec-1');
  assert.equal(fs.existsSync(keptDir), false, 'kept audio is removed once transcribed');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a failed retry keeps the audio for another try', async () => {
  const { deps } = buildDeps({ uploads: [], liveResult: null });
  const dir = withRecordedTracks(deps);
  deps.recordModeSessions.get('s1').liveRecordingId = 'live-1';
  deps.finishLiveRecordingEntry = (id) => ({ id });
  deps.transcribeRecordModeProcessedAudio = async () => { throw new Error('Request failed with status 503'); };
  await assert.rejects(() => stopRecordModeSession('s1', deps));
  await assert.rejects(
    () => retryRecordModeTranscription('live-1', { ...deps, completeRecordingRetry: () => null }),
    /Transcription failed: Request failed with status 503/,
  );
  assert.equal(fs.existsSync(path.join(deps.retryAudioRoot, 'live-1', 'meeting.json')), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a meeting with no speech does not keep its audio', async () => {
  const { deps, saved } = buildDeps({ uploads: [], liveResult: null });
  const dir = withRecordedTracks(deps);
  deps.transcribeRecordModeProcessedAudio = async () => { throw emptyTranscriptError(); };
  deps.measureVoicedSeconds = async () => 0;
  await assert.rejects(() => stopRecordModeSession('s1', deps), /No speech content was detected/);
  assert.equal(saved.length, 0);
  assert.equal(fs.existsSync(deps.retryAudioRoot), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('kept audio of deleted meetings is pruned', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escribolt-prune-test-'));
  fs.mkdirSync(path.join(dir, 'kept'));
  fs.mkdirSync(path.join(dir, 'gone'));
  const removed = await pruneRetryAudio({ retryAudioRoot: dir, fs, path, existingRecordingIds: new Set(['kept']), logger: { log() {} } });
  assert.equal(removed, 1);
  assert.deepEqual(fs.readdirSync(dir), ['kept']);
  fs.rmSync(dir, { recursive: true, force: true });
});
