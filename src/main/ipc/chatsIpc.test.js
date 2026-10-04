const assert = require('node:assert/strict');
const test = require('node:test');

const {
  normalizeChatEntry,
  normalizeNoteFolderId,
} = require('../data/domainStores');
const {
  saveChatSession,
  updateChatMetadata,
} = require('./chatsIpc');

function createDependencies() {
  const folders = [{ id: 'folder-1' }];
  const chatsData = {
    chats: [normalizeChatEntry({
      id: 'chat-1',
      title: 'Original title',
      folderId: 'folder-1',
      messages: [{ id: 'u-1', role: 'user', content: 'Hello', createdAt: 1 }],
      contextOptionIds: ['ctx:note:1'],
      isCloudSynced: true,
      cloudPolicy: 'enabled',
      cloudState: 'synced',
      syncAccountId: 'account-1',
      cloudRemoteId: 'remote-1',
      version: 4,
      localRevision: 7,
    }, { availableFolderIds: new Set(['folder-1']) })],
  };
  let persistCount = 0;
  return {
    chatsData,
    notesData: { folders },
    normalizeChatEntry: (entry) => normalizeChatEntry(entry, { availableFolderIds: new Set(['folder-1']) }),
    normalizeNoteFolderId,
    hasStoredAuthJwt: () => true,
    getActiveAccountId: () => 'account-1',
    persistChatsData: () => { persistCount += 1; },
    getPersistCount: () => persistCount,
  };
}

test('partial message saves preserve current chat title, folder, context, and cloud binding', () => {
  const dependencies = createDependencies();
  const nextMessages = [{ id: 'a-1', role: 'assistant', content: 'Answer', createdAt: 2 }];

  const saved = saveChatSession({ id: 'chat-1', messages: nextMessages }, dependencies);

  assert.equal(saved.title, 'Original title');
  assert.equal(saved.folderId, 'folder-1');
  assert.deepEqual(saved.contextOptionIds, ['ctx:note:1']);
  assert.equal(saved.syncAccountId, 'account-1');
  assert.equal(saved.cloudRemoteId, 'remote-1');
  assert.deepEqual(saved.messages, nextMessages);
  assert.equal(saved.localRevision, 8);
});

test('generated-title metadata update refuses to overwrite a concurrent rename', () => {
  const dependencies = createDependencies();
  dependencies.chatsData.chats[0].title = 'User rename';

  const result = updateChatMetadata({
    id: 'chat-1',
    title: 'Generated title',
    expectedTitle: 'Original title',
  }, dependencies);

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'conflict');
  assert.equal(dependencies.chatsData.chats[0].title, 'User rename');
  assert.equal(dependencies.getPersistCount(), 0);
});
