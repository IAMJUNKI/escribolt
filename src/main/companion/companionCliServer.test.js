const assert = require('node:assert/strict');
const test = require('node:test');

const {
  CAPABILITIES,
  boundedLimit,
  handleCompanionCommand,
} = require('./companionCliServer');

const data = {
  notesData: { notes: [{ id: 'n1', title: 'Note', text: 'body' }] },
  recordingsData: { recordings: [{ id: 'r1', title: 'Recording', transcript: 'words' }] },
  chatsData: { chats: [{ id: 'c1', title: 'Chat', messages: [{ role: 'user', content: 'hello' }] }] },
  compressChatHistory: () => 'compressed',
  localSearchSpace: () => ({ notes: [{ id: 'n1', title: 'Note', text: 'body' }], recordings: [] }),
};

test('companion status advertises protocol capabilities', () => {
  const result = handleCompanionCommand('status', {}, data);
  assert.equal(result.status, 'ok');
  assert.equal(result.protocolVersion, 2);
  assert.deepEqual(result.capabilities, CAPABILITIES);
  assert.deepEqual(result.counts, { notes: 1, recordings: 1, chats: 1 });
});

test('companion exposes recordings, transcript, chats full, and space search', () => {
  assert.equal(handleCompanionCommand('recordings.get', { id: 'r1' }, data).recording.id, 'r1');
  assert.equal(handleCompanionCommand('recordings.transcript', { id: 'r1' }, data).transcript, 'words');
  assert.equal(handleCompanionCommand('chats.get', { id: 'c1' }, data).compressedHistory, 'compressed');
  assert.equal(handleCompanionCommand('chats.get', { id: 'c1', full: true }, data).chat.id, 'c1');
  assert.equal(handleCompanionCommand('space.search', { folderId: 'f1', query: 'body' }, data).notes[0].id, 'n1');
});

test('companion list limits are bounded and invalid commands fail', () => {
  assert.equal(boundedLimit(-1), 100);
  assert.equal(boundedLimit(9999), 500);
  assert.equal(handleCompanionCommand('missing', {}, data).error, 'unknown_command');
});
