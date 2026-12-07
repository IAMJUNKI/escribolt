const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createDictationHistoryRecorder,
  createDictationHistoryStore,
  createFrontmostAppReader,
  normalizeHistoryRetention,
  parseLsappinfoOutput,
  pruneHistoryEntries,
  resolveHistoryKind,
} = require('./dictationHistory');

const DAY = 24 * 60 * 60 * 1000;

function createMemoryStore(initial = {}) {
  let data = { ...initial };
  return {
    get: (name) => data[name],
    set: (payload) => { data = { ...data, ...payload }; return true; },
    get data() { return data; },
  };
}

function createClock(start = 1_000_000) {
  let current = start;
  return {
    now: () => current,
    advance: (ms) => { current += ms; },
  };
}

test('history kinds follow the activation source', () => {
  assert.equal(resolveHistoryKind({ actionMode: 'quick-note', activationSource: 'quick-note-shortcut' }), 'quick-note');
  assert.equal(resolveHistoryKind({ actionMode: 'transcription', activationSource: 'fn-hold' }), 'hold');
  assert.equal(resolveHistoryKind({ actionMode: 'transcription', activationSource: 'hands-free-toggle' }), 'hands-free');
  assert.equal(resolveHistoryKind({ actionMode: 'transcription', activationSource: 'shortcut' }), 'shortcut');
});

test('retention defaults to 30 days and prunes old entries', () => {
  assert.equal(normalizeHistoryRetention('bogus'), '30d');
  const now = 100 * DAY;
  const entries = [
    { id: 'new', createdAt: now - DAY / 2 },
    { id: 'week', createdAt: now - 5 * DAY },
    { id: 'old', createdAt: now - 40 * DAY },
  ];
  assert.deepEqual(pruneHistoryEntries(entries, '1d', now).map((e) => e.id), ['new']);
  assert.deepEqual(pruneHistoryEntries(entries, '7d', now).map((e) => e.id), ['new', 'week']);
  assert.deepEqual(pruneHistoryEntries(entries, '30d', now).map((e) => e.id), ['new', 'week']);
  assert.deepEqual(pruneHistoryEntries(entries, 'forever', now).map((e) => e.id), ['new', 'week', 'old']);
  assert.deepEqual(pruneHistoryEntries(entries, 'off', now), []);
});

test('store adds, deletes, clears and persists entries newest first', () => {
  const backing = createMemoryStore();
  const clock = createClock(10 * DAY);
  let changes = 0;
  const store = createDictationHistoryStore({ store: backing, now: clock.now, onChange: () => { changes += 1; } });

  store.add({ id: 'a', createdAt: clock.now() - 1000, text: 'first', rawText: 'um first' });
  store.add({ id: 'b', createdAt: clock.now(), text: 'second', rawText: 'second' });
  assert.deepEqual(store.list().map((e) => e.id), ['b', 'a']);
  assert.equal(backing.data.entries.length, 2);

  assert.equal(store.remove('a'), true);
  assert.equal(store.remove('missing'), false);
  assert.deepEqual(store.list().map((e) => e.id), ['b']);

  store.clear();
  assert.deepEqual(store.list(), []);
  assert.ok(changes >= 4);

  const reopened = createDictationHistoryStore({ store: backing, now: clock.now });
  assert.deepEqual(reopened.list(), []);
});

test('turning history off deletes saved entries and stops saving', () => {
  const backing = createMemoryStore();
  const store = createDictationHistoryStore({ store: backing, now: () => 5 * DAY });
  store.add({ id: 'a', createdAt: 5 * DAY, text: 'hi' });
  assert.equal(store.setRetention('off'), 'off');
  assert.deepEqual(store.list(), []);
  assert.equal(store.add({ id: 'b', createdAt: 5 * DAY, text: 'later' }), null);
  assert.deepEqual(backing.data.entries, []);
  assert.equal(backing.data.retention, 'off');
});

test('the latest delivered dictation skips failures and quick notes', () => {
  const store = createDictationHistoryStore({ store: createMemoryStore(), now: () => 5 * DAY });
  store.add({ id: 'ok', createdAt: 5 * DAY - 3000, status: 'completed', delivered: true, kind: 'hold', text: 'pasted text' });
  store.add({ id: 'note', createdAt: 5 * DAY - 2000, status: 'completed', delivered: true, kind: 'quick-note', text: 'note' });
  store.add({ id: 'fail', createdAt: 5 * DAY - 1000, status: 'failed', kind: 'hold', error: 'offline' });
  assert.equal(store.getLatestDeliveredDictation().id, 'ok');
});

test('recorder saves final text, raw transcript, target app, route and durations', async () => {
  const clock = createClock(50 * DAY);
  const store = createDictationHistoryStore({ store: createMemoryStore(), now: clock.now });
  const added = [];
  const recorder = createDictationHistoryRecorder({
    historyStore: store,
    now: clock.now,
    createId: () => 'entry-1',
    readTargetApp: async () => ({ name: 'Slack', bundleId: 'com.tinyspeck.slackmacgap' }),
    finalizeTranscript: (text) => ({ text: text.replace(/^so um /, 'So ').replace(/ the the /, ' the ') + '.' }),
    onEntryAdded: (entry) => added.push(entry),
  });

  recorder.begin({ sessionId: 's1', actionMode: 'transcription', activationSource: 'fn-hold', activationStartedAtMs: clock.now() });
  clock.advance(4200);
  recorder.markProcessing('s1');
  clock.advance(640);
  const entry = await recorder.record({
    sessionId: 's1',
    status: 'completed',
    rawText: 'so um the deploy failed because the the cache key changed',
    route: { provider: 'deepgram', mode: 'pro', model: 'nova-3', language: 'multi', adapterId: 'x' },
    streaming: true,
    deliveryResult: { status: 'success' },
  });

  assert.equal(entry.id, 'entry-1');
  assert.equal(entry.kind, 'hold');
  assert.equal(entry.status, 'completed');
  assert.equal(entry.delivered, true);
  assert.equal(entry.text, 'So the deploy failed because the cache key changed.');
  assert.equal(entry.rawText, 'so um the deploy failed because the the cache key changed');
  assert.deepEqual(entry.targetApp, { name: 'Slack', bundleId: 'com.tinyspeck.slackmacgap' });
  assert.deepEqual(entry.route, { provider: 'deepgram', mode: 'pro', model: 'nova-3', language: 'multi', detectedLanguage: '', streaming: true });
  assert.deepEqual(entry.durations, { recordingMs: 4200, processingMs: 640, totalMs: 4840 });
  assert.equal(added.length, 1);
  assert.equal(recorder.hasAttempt('s1'), false);

  // A second outcome for the same session is ignored.
  assert.equal(await recorder.record({ sessionId: 's1', status: 'failed', error: 'late' }), null);
  assert.equal(store.list().length, 1);
});

test('recorder keeps failures and paste failures, and skips attempts with no outcome', async () => {
  const clock = createClock(50 * DAY);
  const store = createDictationHistoryStore({ store: createMemoryStore(), now: clock.now });
  let id = 0;
  const recorder = createDictationHistoryRecorder({
    historyStore: store,
    now: clock.now,
    createId: () => `e${(id += 1)}`,
    finalizeTranscript: (text) => (text === 'repeat repeat'
      ? { text: '', message: 'Transcription looked like repeated speech, so nothing was pasted.' }
      : { text }),
  });

  recorder.begin({ sessionId: 'failed', actionMode: 'transcription', activationSource: 'hands-free-toggle' });
  await recorder.record({ sessionId: 'failed', status: 'failed', error: 'Network is offline.' });

  recorder.begin({ sessionId: 'blocked', actionMode: 'transcription', activationSource: 'fn-hold' });
  await recorder.record({ sessionId: 'blocked', status: 'completed', rawText: 'repeat repeat' });

  recorder.begin({ sessionId: 'paste', actionMode: 'transcription', activationSource: 'fn-hold' });
  await recorder.record({ sessionId: 'paste', status: 'completed', rawText: 'hello', deliveryResult: { status: 'error', message: 'Paste failed' } });

  recorder.begin({ sessionId: 'note', actionMode: 'quick-note', activationSource: 'quick-note-shortcut' });
  await recorder.record({ sessionId: 'note', status: 'completed', rawText: 'buy milk' });

  recorder.begin({ sessionId: 'too-short', actionMode: 'transcription', activationSource: 'fn-hold' });
  recorder.discard('too-short');
  assert.equal(await recorder.record({ sessionId: 'too-short', status: 'completed', rawText: 'x' }), null);

  const byId = Object.fromEntries(store.list().map((entry) => [entry.id, entry]));
  assert.equal(store.list().length, 4);
  assert.equal(byId.e1.status, 'failed');
  assert.equal(byId.e1.kind, 'hands-free');
  assert.equal(byId.e1.error, 'Network is offline.');
  assert.equal(byId.e2.status, 'failed');
  assert.equal(byId.e2.rawText, 'repeat repeat');
  assert.match(byId.e2.error, /repeated speech/);
  assert.equal(byId.e3.status, 'completed');
  assert.equal(byId.e3.delivered, false);
  assert.equal(byId.e3.error, 'Paste failed');
  assert.equal(byId.e4.kind, 'quick-note');
  assert.equal(byId.e4.targetApp, null);
});

test('recorder labels dictations made in the dashboard as Escribolt', async () => {
  const store = createDictationHistoryStore({ store: createMemoryStore(), now: () => DAY });
  const recorder = createDictationHistoryRecorder({
    historyStore: store,
    now: () => DAY,
    readTargetApp: async () => { throw new Error('should not be called'); },
  });
  recorder.begin({ sessionId: 's', actionMode: 'transcription', activationSource: 'fn-hold', dashboardWasFocused: true });
  const entry = await recorder.record({ sessionId: 's', status: 'completed', rawText: 'hi' });
  assert.equal(entry.targetApp.name, 'Escribolt');
});

test('parses lsappinfo output', () => {
  assert.deepEqual(
    parseLsappinfoOutput('"LSDisplayName"="Google Chrome"\n"CFBundleIdentifier"="com.google.Chrome"\n'),
    { name: 'Google Chrome', bundleId: 'com.google.Chrome' },
  );
  assert.equal(parseLsappinfoOutput(''), null);
});

test('frontmost app reader only runs on macOS', async () => {
  const calls = [];
  const execFile = (cmd, args, options, callback) => {
    calls.push(args);
    callback(null, args[0] === 'front' ? 'ASN:0x0-0x1:\n' : '"LSDisplayName"="WezTerm"\n"CFBundleIdentifier"="com.github.wez.wezterm"');
  };
  const read = createFrontmostAppReader({ platform: 'darwin', execFile });
  assert.deepEqual(await read(), { name: 'WezTerm', bundleId: 'com.github.wez.wezterm' });
  assert.deepEqual(calls[1].slice(-1), ['ASN:0x0-0x1:']);
  assert.equal(await createFrontmostAppReader({ platform: 'win32', execFile })(), null);
});
