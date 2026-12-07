const test = require('node:test');
const assert = require('node:assert/strict');

const { applySyncV2PushResult, runSyncCycle } = require('./syncEngine');

const capabilities = {
  currentProtocolVersion: 2,
  features: {
    tenantScopedEntityIds: true,
    mutationEnvelopes: true,
    perMutationIdempotency: true,
    canonicalConflictResolution: true,
  },
};

function createCycle(overrides = {}) {
  const calls = [];
  const applied = [];
  const statuses = [];
  const state = {
    lastPullSince: 0,
    pullCursors: {},
    v2InitialPullComplete: false,
  };
  let inFlight = false;
  const dependencies = {
    shouldRunSync: () => true,
    getSyncBackoffUntil: () => 0,
    getSyncInFlight: () => inFlight,
    setSyncInFlight: (value) => { inFlight = value; },
    getSyncRerunRequested: () => false,
    setSyncRerunRequested: () => {},
    hasStoredAuthJwt: () => true,
    readAuthJwtWithAutoRefresh: async () => 'jwt',
    emitSyncStatus: (value) => statuses.push(value),
    buildSyncV2PushChunks: () => [[{
      entry: {
        mutationId: 'mutation-1',
        accountId: 'account-a',
        entityType: 'notes',
        localId: 'local-note',
      },
      mutation: {
        mutationId: 'mutation-1',
        entityType: 'notes',
        entityId: 'remote-note',
        baseVersion: 0,
        operation: 'upsert',
        payload: { id: 'remote-note' },
      },
    }]],
    applySyncV2PushResult: (payload, chunk) => applied.push({ payload, chunk }),
    reconcileSyncV2Outbox: () => {},
    requestJson: async (request) => {
      calls.push(request);
      if (request.targetUrl.endsWith('/api/v2/sync/capabilities')) {
        return { statusCode: 200, payload: capabilities };
      }
      if (request.targetUrl.includes('/api/v2/sync/pull?')) {
        return {
          statusCode: 200,
          payload: {
            protocolVersion: 2,
            folders: [],
            recordings: [],
            notes: [],
            chats: [],
            conflicts: [],
            cursors: {},
            nextSince: 0,
          },
        };
      }
      return {
        statusCode: 200,
        payload: {
          protocolVersion: 2,
          results: [{ mutationId: 'mutation-1', status: 'applied', canonicalVersion: 1 }],
        },
      };
    },
    backendBaseUrl: 'https://api.test',
    getSyncState: () => state,
    persistSyncState: () => {},
    syncPullLimit: 200,
    mergeRemoteFolders: () => ({}),
    mergeRemoteRecordings: () => false,
    mergeRemoteNotes: () => false,
    mergeRemoteChats: () => false,
    replacePendingSyncConflicts: () => {},
    markAllCloudSyncItemsFailed: () => {},
    getSyncEpoch: () => 4,
    getActiveAccountId: () => 'account-a',
    ...overrides,
  };
  return { applied, calls, dependencies, state, statuses };
}

test('sync v2 discovers capability and completes a full pull before the first push', async () => {
  const harness = createCycle();
  await runSyncCycle(harness.dependencies);
  assert.deepEqual(harness.calls.map((call) => (
    call.targetUrl.replace('https://api.test', '').split('?')[0]
  )), [
    '/api/v2/sync/capabilities',
    '/api/v2/sync/pull',
    '/api/v2/sync/push',
  ]);
  assert.equal(harness.state.v2InitialPullComplete, true);
  assert.equal(harness.applied.length, 1);
});

test('sync fails closed without advertised v2 tenancy and mutation idempotency', async () => {
  const harness = createCycle({
    requestJson: async (request) => {
      harness.calls.push(request);
      return {
        statusCode: 200,
        payload: {
          currentProtocolVersion: 2,
          features: { tenantScopedEntityIds: true },
        },
      };
    },
  });
  await runSyncCycle(harness.dependencies);
  assert.equal(harness.calls.length, 1);
  assert.equal(harness.state.v2CapabilitySupported, false);
  assert.equal(harness.statuses.at(-1).code, 'SYNC_V2_REQUIRED');
});

function deletionPushHarness(resultStatus = 'applied') {
  const note = {
    id: 'local-note',
    title: 'Keep me local',
    text: 'local text',
    isCloudSynced: true,
    cloudPolicy: 'enabled',
    cloudState: 'deletion-pending',
    syncStatus: 'deletion-pending',
    syncAccountId: 'account-a',
    cloudRemoteId: 'remote-note',
    localRevision: 3,
    version: 3,
    createdAt: 1,
    lastModified: 1,
  };
  const binding = {
    accountId: 'account-a',
    entityType: 'notes',
    localId: 'local-note',
    remoteId: 'remote-note',
    policy: 'enabled',
    syncState: 'pending',
    acknowledgedVersion: 3,
    observedVersion: 3,
    dirtyRevision: 4,
  };
  const calls = [];
  const cloudSyncStore = {
    getBindingForLocal: () => binding,
    removeBinding: (...args) => calls.push(['removeBinding', ...args]),
    acknowledgeMutation: (...args) => calls.push(['acknowledge', ...args]),
    setBindingSyncState: (...args) => calls.push(['setState', ...args]),
    recordMutationFailure: (...args) => calls.push(['failure', ...args]),
  };
  const notesData = { notes: [note], folders: [] };
  const chunk = [{
    entry: {
      mutationId: 'delete-mutation',
      accountId: 'account-a',
      entityType: 'notes',
      localId: 'local-note',
      localRevision: 4,
      operation: 'delete',
    },
    mutation: {
      mutationId: 'delete-mutation',
      entityType: 'notes',
      entityId: 'remote-note',
      operation: 'delete',
    },
  }];
  applySyncV2PushResult({
    results: [{
      mutationId: 'delete-mutation',
      status: resultStatus,
      reason: resultStatus === 'rejected' ? 'server rejected deletion' : undefined,
    }],
  }, chunk, {
    cloudSyncStore,
    notesData,
    recordingsData: { recordings: [] },
    chatsData: { chats: [] },
    persistSyncEntityStores: () => {},
  });
  return { note: notesData.notes[0], calls };
}

test('successful remote deletion clears the binding but preserves the local item', () => {
  const harness = deletionPushHarness('applied');
  assert.equal(harness.note.id, 'local-note');
  assert.equal(harness.note.cloudState, 'local-only');
  assert.equal(harness.note.isCloudSynced, false);
  assert.equal(harness.note.cloudRemoteId, '');
  assert.deepEqual(harness.calls[0], ['removeBinding', 'notes', 'local-note']);
  assert.deepEqual(harness.calls[1], ['acknowledge', 'delete-mutation']);
});

test('rejected remote deletion keeps a failed remote-copy warning and retry binding', () => {
  const harness = deletionPushHarness('rejected');
  assert.equal(harness.note.cloudState, 'failed');
  assert.equal(harness.note.cloudRemoteId, 'remote-note');
  assert.deepEqual(harness.calls[0], ['failure', 'delete-mutation', 'server rejected deletion']);
  assert.deepEqual(harness.calls[1], ['setState', 'notes', 'local-note', 'failed']);
});
