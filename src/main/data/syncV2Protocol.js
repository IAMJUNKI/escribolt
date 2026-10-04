const SYNC_V2_ENTITY_TYPES = new Set(['folders', 'recordings', 'transcripts', 'notes', 'chats']);

function normalizeSyncV2Capabilities(payload = {}) {
  const features = payload && typeof payload.features === 'object' ? payload.features : {};
  const protocolVersion = Number(payload.currentProtocolVersion || payload.protocolVersion || 0);
  const supported = protocolVersion >= 2
    && features.tenantScopedEntityIds === true
    && features.mutationEnvelopes === true
    && features.perMutationIdempotency === true
    && features.canonicalConflictResolution === true;
  return {
    supported,
    protocolVersion,
    reason: supported ? '' : 'Server does not advertise the required account-scoped sync-v2 capabilities.',
  };
}

async function discoverSyncV2Capabilities({ requestJson, backendBaseUrl, jwt = '' } = {}) {
  if (typeof requestJson !== 'function') throw new TypeError('requestJson is required');
  const result = await requestJson({
    targetUrl: `${String(backendBaseUrl || '').replace(/\/$/, '')}/api/v2/sync/capabilities`,
    method: 'GET',
    headers: jwt ? { Authorization: `Bearer ${jwt}` } : {},
  });
  if (!result || result.statusCode < 200 || result.statusCode >= 300) {
    return {
      supported: false,
      protocolVersion: 0,
      reason: `Sync v2 capability discovery failed (${result && result.statusCode || 0}).`,
    };
  }
  return normalizeSyncV2Capabilities(result.payload || {});
}

function buildSyncV2MutationEnvelope(outboxEntry = {}, binding = null) {
  if (!binding
    || binding.accountId !== outboxEntry.accountId
    || binding.policy !== 'enabled'
    || binding.syncState === 'conflict'
    || binding.syncState === 'paused'
    || !SYNC_V2_ENTITY_TYPES.has(outboxEntry.entityType)) {
    return null;
  }
  const mutationId = String(outboxEntry.mutationId || '');
  const entityId = String(binding.remoteId || '');
  const baseVersion = Number(outboxEntry.baseVersion || 0);
  if (!mutationId || !entityId || !Number.isSafeInteger(baseVersion) || baseVersion < 0) return null;
  const operation = outboxEntry.operation === 'delete' ? 'delete' : 'upsert';
  const rawPayload = outboxEntry.payload && typeof outboxEntry.payload === 'object'
    ? outboxEntry.payload
    : {};
  const envelope = {
    mutationId,
    entityType: outboxEntry.entityType,
    entityId,
    baseVersion,
    operation,
  };
  if (operation === 'delete') {
    envelope.tombstone = { ...rawPayload, id: entityId };
  } else {
    envelope.payload = { ...rawPayload, id: entityId };
  }
  return envelope;
}

function getJsonByteLength(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  } catch (_error) {
    return Number.POSITIVE_INFINITY;
  }
}

function buildSyncV2PushChunks({
  outboxEntries = [],
  getBindingForLocal,
  maxItems = 50,
  maxBytes = 1536 * 1024,
} = {}) {
  const candidates = [];
  for (const entry of Array.isArray(outboxEntries) ? outboxEntries : []) {
    const binding = typeof getBindingForLocal === 'function'
      ? getBindingForLocal(entry.entityType, entry.localId)
      : null;
    const mutation = buildSyncV2MutationEnvelope(entry, binding);
    if (mutation) candidates.push({ entry, mutation });
  }
  const chunks = [];
  let current = [];
  for (const candidate of candidates) {
    const next = [...current, candidate];
    const payload = { mutations: next.map((item) => item.mutation) };
    const overItems = current.length > 0 && next.length > Math.max(1, maxItems);
    const overBytes = current.length > 0 && getJsonByteLength(payload) > Math.max(1024, maxBytes);
    if (overItems || overBytes) {
      chunks.push(current);
      current = [];
    }
    current.push(candidate);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

function hasMoreSyncV2PullPages(payload = {}, limit = 200) {
  return ['folders', 'recordings', 'transcripts', 'notes', 'chats']
    .some((entityType) => Array.isArray(payload[entityType]) && payload[entityType].length >= limit);
}

module.exports = {
  SYNC_V2_ENTITY_TYPES,
  buildSyncV2MutationEnvelope,
  buildSyncV2PushChunks,
  discoverSyncV2Capabilities,
  getJsonByteLength,
  hasMoreSyncV2PullPages,
  normalizeSyncV2Capabilities,
};
