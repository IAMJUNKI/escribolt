const test = require('node:test');
const assert = require('node:assert/strict');

const { registerDictationHistoryIpc } = require('./dictationHistoryIpc');
const { createDictationHistoryStore } = require('../voice/dictationHistory');

function setup() {
  const handlers = new Map();
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) };
  let data = {};
  const historyStore = createDictationHistoryStore({
    store: { get: (key) => data[key], set: (payload) => { data = { ...data, ...payload }; } },
    now: () => 10_000,
  });
  historyStore.add({ id: 'a', createdAt: 9_000, text: 'first', status: 'completed', delivered: true });
  historyStore.add({ id: 'b', createdAt: 9_500, text: 'second', status: 'completed', delivered: true });
  const removed = [];
  let cleared = 0;
  registerDictationHistoryIpc({
    ipcMain,
    historyStore,
    onEntryRemoved: (entry) => removed.push(entry.id),
    onCleared: () => { cleared += 1; },
  });
  const call = (channel, ...args) => handlers.get(channel)({}, ...args);
  return { call, removed, getCleared: () => cleared };
}

test('history IPC lists, deletes, clears and sets retention', () => {
  const { call, removed, getCleared } = setup();
  const initial = call('dictation-history:get');
  assert.deepEqual(initial.entries.map((entry) => entry.id), ['b', 'a']);
  assert.equal(initial.retention, '30d');

  assert.deepEqual(call('dictation-history:delete', 'a').entries.map((entry) => entry.id), ['b']);
  assert.deepEqual(removed, ['a']);
  assert.equal(call('dictation-history:delete', 'a').status, 'error');
  assert.equal(call('dictation-history:delete', { not: 'a string' }).status, 'error');

  assert.equal(call('dictation-history:set-retention', '7d').retention, '7d');
  assert.equal(call('dictation-history:set-retention', 'nonsense').retention, '30d');

  assert.deepEqual(call('dictation-history:clear').entries, []);
  assert.equal(getCleared(), 1);
  assert.equal(call('dictation-history:set-retention', 'off').retention, 'off');
  assert.equal(getCleared(), 2);
});
