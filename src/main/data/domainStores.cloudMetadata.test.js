const assert = require('node:assert/strict');
const test = require('node:test');

const {
  normalizeChatEntry,
  normalizeFolderEntry,
  normalizeNoteEntry,
  normalizeRecordingEntry,
  addRecordingEntry,
  updateRecordingSummary,
} = require('./domainStores');

test('legacy unscoped entities default to paused local-only cloud policy', () => {
  const inputs = [
    normalizeFolderEntry({ id: 'folder-1', name: 'Folder', isCloudSynced: true, version: 3 }),
    normalizeNoteEntry({ id: 'note-1', text: 'Note', isCloudSynced: true, version: 3 }),
    normalizeRecordingEntry({ id: 'recording-1', transcript: 'Recording', isCloudSynced: true, version: 3 }),
    normalizeChatEntry({ id: 'chat-1', messages: [], isCloudSynced: true, version: 3 }),
  ];

  for (const entity of inputs) {
    assert.equal(entity.isCloudSynced, false);
    assert.equal(entity.cloudPolicy, 'paused');
    assert.equal(entity.cloudState, 'local-only');
    assert.equal(entity.syncAccountId, '');
    assert.equal(entity.cloudRemoteId, '');
    assert.equal(entity.localRevision, 3);
  }
});

test('account-scoped cloud metadata and a higher local revision are preserved', () => {
  const note = normalizeNoteEntry({
    id: 'note-1',
    isCloudSynced: true,
    cloudPolicy: 'enabled',
    cloudState: 'conflict',
    syncAccountId: 'account-1',
    cloudRemoteId: 'remote-1',
    version: 2,
    localRevision: 9,
  });

  assert.equal(note.isCloudSynced, true);
  assert.equal(note.cloudPolicy, 'enabled');
  assert.equal(note.cloudState, 'conflict');
  assert.equal(note.syncAccountId, 'account-1');
  assert.equal(note.cloudRemoteId, 'remote-1');
  assert.equal(note.localRevision, 9);
});

test('recording privacy metadata is persisted with the recording and summary route', () => {
  const recordingsData = { recordings: [] };
  const recording = addRecordingEntry({
    transcript: 'Captured transcript',
    route: { provider: 'local', mode: 'local', transport: 'local' },
    captureMode: 'all-audio',
    recordingConsentAt: 1234,
    stats: { durationMs: 1000 },
  }, {
    recordingsData,
    settings: { syncSettings: { strictPrivacyMode: true } },
    hasStoredAuthJwt: () => false,
    persistRecordingsData: () => {},
  });
  assert.equal(recording.captureMode, 'all-audio');
  assert.equal(recording.recordingConsentAt, 1234);

  const updated = updateRecordingSummary(recording.id, 'A summary', { mode: 'byok', provider: 'openai' }, {
    recordingsData,
    persistRecordingsData: () => {},
  });
  assert.deepEqual(updated.summaryRoute, { mode: 'byok', provider: 'openai' });
});

