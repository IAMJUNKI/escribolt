const test = require('node:test');
const assert = require('node:assert/strict');

const { buildDefaultMeetingTitle } = require('./domainStores');

test('uses the meeting start time as "Meeting DD-MM-YYYY HH:MM"', () => {
  const startedAt = new Date(2026, 10, 9, 9, 5).getTime();
  assert.equal(buildDefaultMeetingTitle({ startedAt }, startedAt + 3_600_000), 'Meeting 09-11-2026 09:05');
});

test('falls back to save time minus duration when the start time is unknown', () => {
  const savedAt = new Date(2026, 0, 2, 15, 30).getTime();
  assert.equal(buildDefaultMeetingTitle({ durationMs: 45 * 60_000 }, savedAt), 'Meeting 02-01-2026 14:45');
});

test('falls back to the save time when nothing else is known', () => {
  const savedAt = new Date(2026, 11, 31, 23, 59).getTime();
  assert.equal(buildDefaultMeetingTitle({}, savedAt), 'Meeting 31-12-2026 23:59');
});

const { deleteChatsForRecording } = require('./domainStores');

test('deleting a meeting deletes the chats about it and queues their cloud deletion', () => {
  const chatsData = {
    chats: [
      { id: 'c1', contextOptionIds: ['ctx:recording:m1'] },
      { id: 'c2', contextOptionIds: ['ctx:note:n1', 'ctx:recording:m1'] },
      { id: 'c3', contextOptionIds: ['ctx:recording:m2'] },
      { id: 'c4' },
    ],
  };
  const persisted = [];
  const count = deleteChatsForRecording('m1', { chatsData, persistChatsData: (options) => persisted.push(options) });
  assert.equal(count, 2);
  assert.deepEqual(chatsData.chats.map((chat) => chat.id), ['c3', 'c4']);
  assert.equal(persisted.length, 1);
  assert.deepEqual(persisted[0].cloudDeletions.map((entry) => [entry.entityType, entry.item.id]), [['chats', 'c1'], ['chats', 'c2']]);
});

test('deleting a meeting without chats changes nothing', () => {
  const chatsData = { chats: [{ id: 'c3', contextOptionIds: ['ctx:recording:m2'] }] };
  let persistCalls = 0;
  assert.equal(deleteChatsForRecording('m1', { chatsData, persistChatsData: () => { persistCalls += 1; } }), 0);
  assert.equal(persistCalls, 0);
  assert.equal(chatsData.chats.length, 1);
});
