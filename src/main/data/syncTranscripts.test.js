const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getSyncEntityItems,
  mergeRemoteTranscripts,
  restoreTranscriptsErasedBySync,
} = require('./syncEngine');

const meeting = {
  id: 'm1',
  title: 'Weekly sync',
  transcript: 'Speaker 1: Hello.\n\nYou: Hi.',
  version: 1,
  localRevision: 2,
  updatedAt: 100,
  isCloudSynced: true,
  syncStatus: 'synced',
  cloudState: 'synced',
  cloudPolicy: 'enabled',
  syncAccountId: 'acct',
  cloudRemoteId: 'm1',
};

test('a meeting\'s transcript record is uploaded with its words in `text` (the field the server stores)', () => {
  const [item] = getSyncEntityItems('transcripts', { recordingsData: { recordings: [meeting] } });
  assert.equal(item.text, 'Speaker 1: Hello.\n\nYou: Hi.');
  assert.equal(item.recordingId, 'm1');
});

test('an empty transcript record from the server does not erase the meeting', () => {
  const recordingsData = { recordings: [{ ...meeting }] };
  const changed = mergeRemoteTranscripts([{ id: 'm1', recordingId: 'm1', text: '', version: 1, updatedAt: 200 }], {
    recordingsData,
    accountId: 'acct',
  });
  assert.equal(changed, false);
  assert.equal(recordingsData.recordings[0].transcript, 'Speaker 1: Hello.\n\nYou: Hi.');
  // Real edits from another device still arrive.
  mergeRemoteTranscripts([{ id: 'm1', recordingId: 'm1', text: 'Eric: Hello.', version: 2, updatedAt: 300 }], {
    recordingsData,
    accountId: 'acct',
  });
  assert.equal(recordingsData.recordings[0].transcript, 'Eric: Hello.');
});

test('meetings already erased get their words back from the synced recording and sync again', () => {
  const recordingsData = { recordings: [{ ...meeting, transcript: '' }, { ...meeting, id: 'm2', transcript: '' }] };
  const cloudSyncStore = {
    getBindingForLocal: (type, id) => (type === 'recordings' && id === 'm1'
      ? { observedPayload: { id: 'm1', transcript: 'Speaker 1: Hello.' } }
      : null),
  };
  assert.equal(restoreTranscriptsErasedBySync({ recordingsData, cloudSyncStore }), true);
  const [restored, untouched] = recordingsData.recordings;
  assert.equal(restored.transcript, 'Speaker 1: Hello.');
  assert.equal(restored.syncStatus, 'pending');
  assert.equal(restored.version, 2, 'newer than the server copy, so the server takes it');
  assert.equal(untouched.transcript, '');
  assert.equal(restoreTranscriptsErasedBySync({ recordingsData, cloudSyncStore }), false, 'runs once');
});
