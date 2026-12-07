const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDictationRetryAudioStore, MAX_KEPT_FILES } = require('./dictationRetryAudio');
const { createDictationHistoryRecorder, createDictationHistoryStore } = require('./dictationHistory');
const { retryFailedDictation } = require('../ipc/dictationHistoryIpc');

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'escribolt-dictation-retry-'));
}

function memoryHistory() {
  let state = {};
  return createDictationHistoryStore({
    store: { get: (key) => state[key], set: (next) => { state = { ...state, ...next }; } },
  });
}

function writeCapture(dir, name = 'capture.wav') {
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.alloc(2000, 1));
  return file;
}

test('a failed dictation keeps a copy of its recording and is marked retryable', async () => {
  const dir = tempRoot();
  const retryAudio = createDictationRetryAudioStore({ fs, path, getRoot: () => path.join(dir, 'kept') });
  const history = memoryHistory();
  const recorder = createDictationHistoryRecorder({
    historyStore: history,
    createId: () => 'entry-1',
    keepFailedAudio: (id, audioPath) => retryAudio.keep(id, audioPath),
  });
  const capture = writeCapture(dir);
  recorder.begin({ sessionId: 's1', actionMode: 'transcription', dashboardWasFocused: true });
  // The next dictation overwrites the capture file right after.
  const recorded = recorder.record({ sessionId: 's1', status: 'failed', error: 'Network down', audioPath: capture });
  fs.writeFileSync(capture, 'next dictation');
  const entry = await recorded;
  assert.equal(entry.retryAudio, true);
  const kept = await retryAudio.find('entry-1');
  assert.equal(fs.readFileSync(kept).length, 2000, 'the failed recording, not the next one');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('trying again fills in the entry and removes the kept recording', async () => {
  const dir = tempRoot();
  const retryAudio = createDictationRetryAudioStore({ fs, path, getRoot: () => path.join(dir, 'kept') });
  const history = memoryHistory();
  history.add({ id: 'entry-1', createdAt: Date.now(), status: 'failed', error: 'Network down', retryAudio: true });
  await retryAudio.keep('entry-1', writeCapture(dir));

  const result = await retryFailedDictation('entry-1', {
    historyStore: history,
    retryAudioStore: retryAudio,
    transcribeAudioPath: async () => ({ text: 'send the report today', route: { provider: 'deepgram', mode: 'pro' } }),
  });
  assert.equal(result.status, 'success');
  assert.equal(result.entry.status, 'completed');
  assert.equal(result.entry.text, 'send the report today');
  assert.equal(result.entry.retryAudio, false);
  assert.equal(await retryAudio.find('entry-1'), '');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a retry that fails again keeps the recording for another try', async () => {
  const dir = tempRoot();
  const retryAudio = createDictationRetryAudioStore({ fs, path, getRoot: () => path.join(dir, 'kept') });
  const history = memoryHistory();
  history.add({ id: 'entry-1', createdAt: Date.now(), status: 'failed', retryAudio: true });
  await retryAudio.keep('entry-1', writeCapture(dir));
  const result = await retryFailedDictation('entry-1', {
    historyStore: history,
    retryAudioStore: retryAudio,
    transcribeAudioPath: async () => { throw new Error('Request failed with status 401'); },
  });
  assert.equal(result.status, 'error');
  assert.match(result.message, /401/);
  assert.notEqual(await retryAudio.find('entry-1'), '');
  assert.equal(history.get('entry-1').retryAudio, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('kept recordings are pruned: deleted entries, and past the cap', async () => {
  const dir = tempRoot();
  const root = path.join(dir, 'kept');
  const retryAudio = createDictationRetryAudioStore({ fs, path, getRoot: () => root });
  const capture = writeCapture(dir);
  await retryAudio.keep('keep-me', capture);
  await retryAudio.keep('deleted', capture);
  await retryAudio.prune(new Set(['keep-me']));
  assert.deepEqual(fs.readdirSync(root), ['keep-me.wav']);
  for (let i = 0; i < MAX_KEPT_FILES + 3; i += 1) await retryAudio.keep(`e${i}`, capture);
  assert.ok(fs.readdirSync(root).length <= MAX_KEPT_FILES);
  fs.rmSync(dir, { recursive: true, force: true });
});
