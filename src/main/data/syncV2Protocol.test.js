const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildSyncV2MutationEnvelope,
  buildSyncV2PushChunks,
  discoverSyncV2Capabilities,
  normalizeSyncV2Capabilities,
} = require('./syncV2Protocol');

const requiredFeatures = {
  tenantScopedEntityIds: true,
  mutationEnvelopes: true,
  perMutationIdempotency: true,
  canonicalConflictResolution: true,
};

test('capability gate fails closed unless every required v2 feature is advertised', () => {
  assert.equal(normalizeSyncV2Capabilities({
    currentProtocolVersion: 2,
    features: requiredFeatures,
  }).supported, true);
  assert.equal(normalizeSyncV2Capabilities({
    currentProtocolVersion: 2,
    features: { ...requiredFeatures, perMutationIdempotency: false },
  }).supported, false);
});

test('capability discovery uses only the canonical v2 endpoint', async () => {
  let request;
  const result = await discoverSyncV2Capabilities({
    backendBaseUrl: 'https://api.test/',
    jwt: 'token',
    requestJson: async (input) => {
      request = input;
      return { statusCode: 200, payload: { currentProtocolVersion: 2, features: requiredFeatures } };
    },
  });
  assert.equal(result.supported, true);
  assert.equal(request.targetUrl, 'https://api.test/api/v2/sync/capabilities');
});

test('mutation envelopes retain the base version captured when the mutation was created', () => {
  const envelope = buildSyncV2MutationEnvelope({
    mutationId: 'mutation-123',
    accountId: 'account-a',
    entityType: 'notes',
    localId: 'local-note',
    baseVersion: 2,
    operation: 'upsert',
    payload: { id: 'local-note', title: 'Changed' },
  }, {
    accountId: 'account-a',
    remoteId: 'remote-note',
    policy: 'enabled',
    acknowledgedVersion: 9,
  });
  assert.deepEqual(envelope, {
    mutationId: 'mutation-123',
    entityType: 'notes',
    entityId: 'remote-note',
    baseVersion: 2,
    operation: 'upsert',
    payload: { id: 'remote-note', title: 'Changed' },
  });
});

test('push chunks exclude paused and cross-account bindings', () => {
  const entries = [
    { mutationId: 'mutation-a1', accountId: 'a', entityType: 'notes', localId: 'one', baseVersion: 0, payload: {} },
    { mutationId: 'mutation-a2', accountId: 'a', entityType: 'notes', localId: 'two', baseVersion: 0, payload: {} },
  ];
  const chunks = buildSyncV2PushChunks({
    outboxEntries: entries,
    getBindingForLocal: (_type, id) => id === 'one'
      ? { accountId: 'a', remoteId: 'remote-one', policy: 'enabled' }
      : { accountId: 'a', remoteId: 'remote-two', policy: 'paused' },
  });
  assert.equal(chunks.length, 1);
  assert.deepEqual(chunks[0].map((item) => item.entry.localId), ['one']);
});
