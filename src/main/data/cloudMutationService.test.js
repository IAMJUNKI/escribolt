const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildRemotePayload,
  createMutationId,
  persistDomainMutation,
  queueCloudDeleteMutation,
  queueCloudMutationForItem,
} = require('./cloudMutationService');

function createStore() {
  const bindings = new Map();
  const mutations = new Map();
  return {
    bindings,
    mutations,
    getBindingForLocal(entityType, localId) {
      return bindings.get(`${entityType}:${localId}`) || null;
    },
    upsertBinding(input) {
      const value = {
        ...input,
        acknowledgedVersion: Number(input.acknowledgedVersion || 0),
        observedVersion: Number(input.observedVersion || 0),
      };
      bindings.set(`${input.entityType}:${input.localId}`, value);
      return value;
    },
    queueMutation(input) {
      if (!mutations.has(input.mutationId)) mutations.set(input.mutationId, input);
      return input.mutationId;
    },
  };
}

test('mutation IDs are stable per account, entity, and local revision', () => {
  const base = {
    accountId: 'account-a',
    entityType: 'notes',
    localId: 'note-1',
    localRevision: 3,
  };
  assert.equal(createMutationId(base), createMutationId(base));
  assert.notEqual(createMutationId(base), createMutationId({ ...base, localRevision: 4 }));
  assert.notEqual(createMutationId(base), createMutationId({ ...base, accountId: 'account-b' }));
});

test('remote payload omits local cloud metadata and uses the bound remote id', () => {
  assert.deepEqual(buildRemotePayload({
    id: 'local-id',
    title: 'Hello',
    localRevision: 9,
    syncAccountId: 'secret-account-context',
    cloudState: 'pending',
    version: 2,
  }, 'remote-id'), {
    id: 'remote-id',
    title: 'Hello',
    version: 2,
  });
});

test('cross-account and paused items cannot enter another account outbox', () => {
  const cloudSyncStore = createStore();
  const base = {
    id: 'note-1',
    isCloudSynced: true,
    syncAccountId: 'account-a',
    cloudPolicy: 'enabled',
    localRevision: 1,
  };
  assert.equal(queueCloudMutationForItem({
    cloudSyncStore,
    accountId: 'account-b',
    entityType: 'notes',
    item: base,
  }), null);
  assert.equal(queueCloudMutationForItem({
    cloudSyncStore,
    accountId: 'account-a',
    entityType: 'notes',
    item: { ...base, cloudPolicy: 'paused' },
  }), null);
  assert.equal(cloudSyncStore.mutations.size, 0);
});

test('delete mutations retain the remote binding and use a tombstone', () => {
  const cloudSyncStore = createStore();
  cloudSyncStore.upsertBinding({
    accountId: 'account-a',
    entityType: 'notes',
    localId: 'local-note',
    remoteId: 'remote-note',
    acknowledgedVersion: 4,
    observedVersion: 4,
    dirtyRevision: 3,
    syncState: 'synced',
  });
  const result = queueCloudDeleteMutation({
    cloudSyncStore,
    accountId: 'account-a',
    entityType: 'notes',
    item: {
      id: 'local-note',
      isCloudSynced: true,
      syncAccountId: 'account-a',
      cloudPolicy: 'enabled',
      localRevision: 3,
      version: 4,
    },
    deletedAt: 1234,
  });
  const mutation = cloudSyncStore.mutations.get(result.mutationId);
  assert.equal(mutation.operation, 'delete');
  assert.equal(mutation.baseVersion, 4);
  assert.deepEqual(mutation.payload, {
    id: 'remote-note',
    deletedAt: 1234,
    updatedAt: 1234,
    version: 5,
  });
});

test('deleting an inactive-owner item queues for its owner, not the active account', () => {
  const cloudSyncStore = createStore();
  const result = queueCloudDeleteMutation({
    cloudSyncStore,
    accountId: 'account-b',
    entityType: 'notes',
    item: {
      id: 'account-a-note',
      isCloudSynced: true,
      syncAccountId: 'account-a',
      cloudPolicy: 'enabled',
      localRevision: 2,
      version: 2,
    },
  });
  const mutation = cloudSyncStore.mutations.get(result.mutationId);
  assert.equal(mutation.accountId, 'account-a');
  assert.equal(cloudSyncStore.bindings.get('notes:account-a-note').accountId, 'account-a');
});

test('domain state and binding/outbox work share one transaction callback', () => {
  const events = [];
  const cloudSyncStore = createStore();
  const stateValue = {
    notes: [{
      id: 'note-1',
      title: 'Atomic',
      isCloudSynced: true,
      syncAccountId: 'account-a',
      cloudPolicy: 'enabled',
      localRevision: 2,
    }],
  };
  persistDomainMutation({
    runTransaction(callback) {
      events.push('begin');
      const result = callback();
      events.push('commit');
      return result;
    },
    writeState(key, value) {
      events.push(`write:${key}:${value.notes.length}`);
    },
    stateKey: 'notes-data',
    stateValue,
    cloudSyncStore,
    accountId: 'account-a',
    collections: { notes: stateValue.notes },
  });
  assert.deepEqual(events, ['begin', 'write:notes-data:1', 'commit']);
  assert.equal(cloudSyncStore.bindings.size, 1);
  assert.equal(cloudSyncStore.mutations.size, 1);
});
