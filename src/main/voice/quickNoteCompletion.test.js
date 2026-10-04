const assert = require('node:assert/strict');
const test = require('node:test');

const { normalizeNoteEntry } = require('../data/domainStores');
const { handleQuickNoteCompletion } = require('./quickNoteCompletion');

test('appending to an active cloud note advances sync and local revision metadata', () => {
  const notesData = { notes: [normalizeNoteEntry({
    id: 'note-1',
    text: 'Existing',
    isCloudSynced: true,
    cloudPolicy: 'enabled',
    cloudState: 'synced',
    syncAccountId: 'account-1',
    cloudRemoteId: 'remote-1',
    version: 3,
    localRevision: 5,
  })] };
  let persistCount = 0;

  handleQuickNoteCompletion('addition', {
    getActiveNoteId: () => 'note-1',
    getNotesData: () => notesData,
    persistNotesData: () => { persistCount += 1; },
    normalizeNoteEntry,
  });

  assert.equal(notesData.notes[0].text, 'Existing addition');
  assert.equal(notesData.notes[0].version, 4);
  assert.equal(notesData.notes[0].localRevision, 6);
  assert.equal(notesData.notes[0].syncStatus, 'pending');
  assert.equal(notesData.notes[0].cloudRemoteId, 'remote-1');
  assert.equal(persistCount, 1);
});

test('new quick notes receive complete account-scoped metadata', () => {
  const notesData = { notes: [] };

  const created = handleQuickNoteCompletion('new note', {
    getNotesData: () => notesData,
    persistNotesData: () => {},
    normalizeNoteEntry,
    getActiveAccountId: () => 'account-1',
    crypto: { randomUUID: () => 'note-1' },
  });

  assert.equal(created, true);
  assert.equal(notesData.notes[0].id, 'note-1');
  assert.equal(notesData.notes[0].updatedAt, notesData.notes[0].lastModified);
  assert.equal(notesData.notes[0].version, 1);
  assert.equal(notesData.notes[0].localRevision, 1);
  assert.equal(notesData.notes[0].cloudPolicy, 'enabled');
  assert.equal(notesData.notes[0].cloudState, 'pending');
  assert.equal(notesData.notes[0].syncAccountId, 'account-1');
});

