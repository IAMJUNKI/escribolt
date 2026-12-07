const assert = require('node:assert/strict');
const test = require('node:test');

const {
  deleteRemoteCopyHandler,
  duplicateToCurrentAccountHandler,
  reviewLegacySyncHandler,
  setCloudPolicyHandler,
} = require('./syncIpc');

function dependencies(accountId = 'account-a') {
  let persistCount = 0;
  const notesData = {
    folders: [],
    notes: [{
      id: 'note-1',
      title: 'Private note',
      syncAccountId: 'account-a',
      cloudRemoteId: 'remote-1',
      cloudPolicy: 'enabled',
      cloudState: 'synced',
      isCloudSynced: true,
      localRevision: 2,
      version: 2,
    }],
  };
  return {
    notesData,
    recordingsData: { recordings: [] },
    chatsData: { chats: [] },
    normalizeNoteEntry: (entry) => ({ ...entry }),
    normalizeFolderEntry: (entry) => ({ ...entry }),
    normalizeRecordingEntry: (entry) => ({ ...entry }),
    normalizeChatEntry: (entry) => ({ ...entry }),
    getActiveAccountId: () => accountId,
    persistNotesData: () => { persistCount += 1; },
    persistRecordingsData: () => {},
    persistChatsData: () => {},
    get persistCount() { return persistCount; },
  };
}

test('pausing sync retains binding and discloses that remote data remains', () => {
  const deps = dependencies();
  const result = setCloudPolicyHandler({
    entityType: 'notes',
    localId: 'note-1',
    policy: 'paused',
    expectedLocalRevision: 2,
  }, deps);
  assert.equal(result.status, 'success');
  assert.equal(result.item.syncAccountId, 'account-a');
  assert.equal(result.item.cloudRemoteId, 'remote-1');
  assert.equal(result.item.cloudState, 'paused');
  assert.match(result.message, /not been deleted/i);
  assert.equal(deps.persistCount, 1);
});

test('an item cannot silently transfer cloud ownership', () => {
  const deps = dependencies('account-b');
  const result = setCloudPolicyHandler({
    entityType: 'notes',
    localId: 'note-1',
    policy: 'enabled',
  }, deps);
  assert.equal(result.status, 'conflict');
  assert.equal(result.code, 'ACCOUNT_MISMATCH');
  assert.equal(deps.notesData.notes[0].syncAccountId, 'account-a');
});

test('duplicate-to-current-account creates a new independently bound item', () => {
  const deps = dependencies('account-b');
  const result = duplicateToCurrentAccountHandler({ entityType: 'notes', localId: 'note-1' }, deps);
  assert.equal(result.status, 'success');
  assert.notEqual(result.item.id, 'note-1');
  assert.equal(result.item.syncAccountId, 'account-b');
  assert.equal(result.item.cloudRemoteId, '');
  assert.equal(deps.notesData.notes.length, 2);
});

test('legacy sync review can be acknowledged without uploading quarantined state', () => {
  let called = 0;
  const result = reviewLegacySyncHandler({ action: 'acknowledge' }, {
    cloudSyncStore: {
      markLegacySyncReviewReviewed: () => {
        called += 1;
        return { status: 'reviewed', reviewStatus: 'reviewed' };
      },
    },
  });
  assert.equal(result.status, 'success');
  assert.deepEqual(result.review, { status: 'reviewed', reviewStatus: 'reviewed' });
  assert.equal(called, 1);
});

test('legacy sync review rejects unknown actions', () => {
  const result = reviewLegacySyncHandler({ action: 'upload' }, {
    cloudSyncStore: {
      markLegacySyncReviewReviewed: () => ({ status: 'reviewed' }),
    },
  });
  assert.equal(result.status, 'failed');
});

function remoteDeletionDependencies({ paused = false, queueFailure = false } = {}) {
  const deps = dependencies();
  const mutations = [];
  let binding = {
    accountId: 'account-a',
    entityType: 'notes',
    localId: 'note-1',
    remoteId: 'remote-1',
    policy: paused ? 'paused' : 'enabled',
    syncState: 'synced',
    acknowledgedVersion: 2,
    observedVersion: 2,
    dirtyRevision: 2,
  };
  deps.cloudSyncStore = {
    getBindingForLocal: () => binding,
    upsertBinding: (next) => {
      binding = { ...binding, ...next };
      return binding;
    },
    queueMutation: (mutation) => {
      if (queueFailure) throw new Error('offline');
      mutations.push(mutation);
      return mutation.mutationId;
    },
  };
  deps.notesData.notes[0] = {
    ...deps.notesData.notes[0],
    cloudPolicy: paused ? 'paused' : 'enabled',
    cloudState: paused ? 'paused' : 'synced',
    isCloudSynced: !paused,
  };
  deps.mutations = mutations;
  return deps;
}

test('remote-copy deletion keeps local content and queues a delete tombstone', () => {
  const deps = remoteDeletionDependencies();
  const result = deleteRemoteCopyHandler({
    entityType: 'notes',
    localId: 'note-1',
    expectedLocalRevision: 2,
  }, deps);
  assert.equal(result.status, 'success');
  assert.equal(result.item.cloudState, 'deletion-pending');
  assert.equal(deps.notesData.notes[0].id, 'note-1');
  assert.equal(deps.mutations.length, 1);
  assert.equal(deps.mutations[0].operation, 'delete');
  assert.equal(deps.mutations[0].payload.id, 'remote-1');
});

test('paused items can still explicitly delete their existing remote copy', () => {
  const deps = remoteDeletionDependencies({ paused: true });
  const result = deleteRemoteCopyHandler({
    entityType: 'notes',
    localId: 'note-1',
  }, deps);
  assert.equal(result.status, 'success');
  assert.equal(result.item.cloudState, 'deletion-pending');
  assert.equal(deps.mutations[0].operation, 'delete');
});

test('remote deletion can use the sync binding when denormalized ownership metadata is stale', () => {
  const deps = remoteDeletionDependencies();
  deps.notesData.notes[0] = {
    ...deps.notesData.notes[0],
    syncAccountId: '',
    cloudRemoteId: '',
    isCloudSynced: false,
  };
  const result = deleteRemoteCopyHandler({
    entityType: 'notes',
    localId: 'note-1',
  }, deps);
  assert.equal(result.status, 'success');
  assert.equal(deps.mutations[0].payload.id, 'remote-1');
  assert.equal(deps.notesData.notes[0].id, 'note-1');
});

test('failed remote deletion leaves the local remote-copy warning and retryable state', () => {
  const deps = remoteDeletionDependencies({ queueFailure: true });
  const result = deleteRemoteCopyHandler({
    entityType: 'notes',
    localId: 'note-1',
  }, deps);
  assert.equal(result.status, 'failed');
  assert.equal(deps.notesData.notes[0].cloudState, 'synced');
  assert.equal(deps.notesData.notes[0].cloudRemoteId, 'remote-1');
});
