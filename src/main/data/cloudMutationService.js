const crypto = require('crypto');

const CLOUD_METADATA_FIELDS = new Set([
  'cloudPolicy',
  'cloudRemoteId',
  'cloudState',
  'isCloudSynced',
  'localRevision',
  'syncedAt',
  'syncAccountId',
  'syncStatus',
]);

function requireAccountId(value) {
  const accountId = typeof value === 'string' ? value.trim() : '';
  return accountId;
}

function normalizeRevision(value) {
  const revision = Number.parseInt(value, 10);
  return Number.isFinite(revision) && revision > 0 ? revision : 1;
}

function createMutationId({ accountId, entityType, localId, localRevision, operation = 'upsert' } = {}) {
  const material = [
    requireAccountId(accountId),
    String(entityType || ''),
    String(localId || ''),
    String(normalizeRevision(localRevision)),
    String(operation || 'upsert'),
  ].join('\u001f');
  return `m_${crypto.createHash('sha256').update(material, 'utf8').digest('hex')}`;
}

function buildRemotePayload(item = {}, remoteId = '', { cloudSyncStore = null, accountId = '' } = {}) {
  const payload = {};
  for (const [key, value] of Object.entries(item && typeof item === 'object' ? item : {})) {
    if (CLOUD_METADATA_FIELDS.has(key)) continue;
    payload[key] = value;
  }
  const mapReference = (entityType, value) => {
    const localId = typeof value === 'string' ? value.trim() : '';
    if (!localId || !cloudSyncStore || !accountId || typeof cloudSyncStore.getBindingForLocal !== 'function') {
      return value;
    }
    const binding = cloudSyncStore.getBindingForLocal(entityType, localId);
    return binding && binding.accountId === accountId ? binding.remoteId : value;
  };
  if (Object.prototype.hasOwnProperty.call(payload, 'folderId')) {
    payload.folderId = mapReference('folders', payload.folderId);
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'parentId')) {
    payload.parentId = mapReference('folders', payload.parentId);
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'linkedNoteId')) {
    payload.linkedNoteId = mapReference('notes', payload.linkedNoteId);
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'recordingId')) {
    payload.recordingId = mapReference('recordings', payload.recordingId);
  }
  if (Array.isArray(payload.sourceRecordingIds)) {
    payload.sourceRecordingIds = payload.sourceRecordingIds.map((id) => mapReference('recordings', id));
  }
  payload.id = String(remoteId || item.cloudRemoteId || item.id || '');
  payload.version = Math.max(1, Number.parseInt(item.version, 10) || 1);
  return payload;
}

function isCloudMutationCandidate(item = {}, accountId = '') {
  const activeAccountId = requireAccountId(accountId);
  return !!(
    activeAccountId
    && item
    && typeof item === 'object'
    && typeof item.id === 'string'
    && item.id
    && item.isCloudSynced === true
    && String(item.syncAccountId || '') === activeAccountId
    && item.cloudPolicy !== 'paused'
    && item.cloudState !== 'paused'
    && item.cloudState !== 'deletion-pending'
    && item.cloudState !== 'conflict'
    && !item.deletedAt
  );
}

function queueCloudMutationForItem({
  cloudSyncStore,
  accountId,
  entityType,
  item,
} = {}) {
  if (!cloudSyncStore || !isCloudMutationCandidate(item, accountId)) return null;
  const localRevision = normalizeRevision(item.localRevision);
  const existingBinding = cloudSyncStore.getBindingForLocal(entityType, item.id);
  if (existingBinding && existingBinding.accountId !== accountId) {
    return null;
  }
  const alreadyAcknowledgedRevision = existingBinding
    && Number(existingBinding.dirtyRevision || 0) >= localRevision
    && existingBinding.syncState === 'synced'
    && item.syncStatus !== 'pending'
    && item.syncStatus !== 'failed'
    && item.cloudState !== 'pending'
    && item.cloudState !== 'failed';
  if (alreadyAcknowledgedRevision) return null;
  const remoteId = String(
    (existingBinding && existingBinding.remoteId)
      || item.cloudRemoteId
      || item.id,
  );
  const acknowledgedVersion = Number(existingBinding && existingBinding.acknowledgedVersion || 0);
  const observedVersion = Number(existingBinding && existingBinding.observedVersion || acknowledgedVersion);

  const binding = cloudSyncStore.upsertBinding({
    accountId,
    entityType,
    localId: item.id,
    remoteId,
    policy: 'enabled',
    syncState: 'pending',
    acknowledgedVersion,
    observedVersion,
    dirtyRevision: localRevision,
  });

  const mutationId = createMutationId({
    accountId,
    entityType,
    localId: item.id,
    localRevision,
    operation: 'upsert',
  });
  cloudSyncStore.queueMutation({
    mutationId,
    accountId,
    entityType,
    localId: item.id,
    localRevision,
    baseVersion: acknowledgedVersion,
    operation: 'upsert',
    payload: buildRemotePayload(item, remoteId, { cloudSyncStore, accountId }),
  });
  return {
    binding,
    mutationId,
  };
}

function queueCloudDeleteMutation({
  cloudSyncStore,
  accountId,
  entityType,
  item,
  deletedAt = Date.now(),
  allowPaused = false,
} = {}) {
  const activeAccountId = requireAccountId(accountId);
  const owningAccountId = requireAccountId(item && item.syncAccountId) || activeAccountId;
  const existingBinding = cloudSyncStore && item && typeof item.id === 'string'
    ? cloudSyncStore.getBindingForLocal(entityType, item.id)
    : null;
  const hasRemoteCopy = item && (
    item.isCloudSynced === true
    || Boolean(item.cloudRemoteId)
    || Boolean(item.syncAccountId)
    || Boolean(existingBinding)
  );
  if (!cloudSyncStore
    || !owningAccountId
    || !item
    || typeof item.id !== 'string'
    || !item.id
    || !hasRemoteCopy
    || String(item.syncAccountId || '') !== owningAccountId
    || (!allowPaused && item.cloudPolicy === 'paused')
    || (!allowPaused && item.cloudState === 'paused')) {
    return null;
  }
  if (existingBinding && existingBinding.accountId !== owningAccountId) return null;
  const remoteId = String(
    (existingBinding && existingBinding.remoteId)
      || item.cloudRemoteId
      || item.id,
  );
  const localRevision = normalizeRevision(item.localRevision) + 1;
  const acknowledgedVersion = Number(existingBinding && existingBinding.acknowledgedVersion || 0);
  const observedVersion = Number(existingBinding && existingBinding.observedVersion || acknowledgedVersion);
  const binding = cloudSyncStore.upsertBinding({
    accountId: owningAccountId,
    entityType,
    localId: item.id,
    remoteId,
    policy: 'enabled',
    syncState: 'pending',
    acknowledgedVersion,
    observedVersion,
    dirtyRevision: localRevision,
  });
  const mutationId = createMutationId({
    accountId: owningAccountId,
    entityType,
    localId: item.id,
    localRevision,
    operation: 'delete',
  });
  cloudSyncStore.queueMutation({
    mutationId,
    accountId: owningAccountId,
    entityType,
    localId: item.id,
    localRevision,
    baseVersion: acknowledgedVersion,
    operation: 'delete',
    payload: {
      id: remoteId,
      deletedAt: Number(deletedAt) || Date.now(),
      updatedAt: Number(deletedAt) || Date.now(),
      version: Math.max(1, Number.parseInt(item.version, 10) || 1) + 1,
    },
  });
  return { binding, mutationId };
}

function queueCloudMutationsForCollections({
  cloudSyncStore,
  accountId,
  collections = {},
} = {}) {
  const activeAccountId = requireAccountId(accountId);
  if (!activeAccountId || !cloudSyncStore) return [];
  const queued = [];
  for (const [entityType, values] of Object.entries(collections || {})) {
    for (const item of Array.isArray(values) ? values : []) {
      const outcome = queueCloudMutationForItem({
        cloudSyncStore,
        accountId: activeAccountId,
        entityType,
        item,
      });
      if (outcome) queued.push(outcome);
    }
  }
  return queued;
}

function persistDomainMutation({
  runTransaction,
  writeState,
  stateKey,
  stateValue,
  cloudSyncStore,
  accountId,
  collections = {},
  deletions = [],
  queueCloud = true,
} = {}) {
  if (typeof writeState !== 'function') {
    throw new TypeError('writeState is required');
  }
  const persist = () => {
    writeState(stateKey, stateValue);
    if (!queueCloud) return [];
    const queued = queueCloudMutationsForCollections({
      cloudSyncStore,
      accountId,
      collections,
    });
    for (const deletion of Array.isArray(deletions) ? deletions : []) {
      const outcome = queueCloudDeleteMutation({
        cloudSyncStore,
        accountId,
        entityType: deletion && deletion.entityType,
        item: deletion && deletion.item,
        deletedAt: deletion && deletion.deletedAt,
        allowPaused: true,
      });
      if (outcome) queued.push(outcome);
    }
    return queued;
  };
  return typeof runTransaction === 'function' ? runTransaction(persist) : persist();
}

function persistDomainMutationBatch({
  runTransaction,
  writeState,
  states = [],
  cloudSyncStore,
  accountId,
  collections = {},
  deletions = [],
  queueCloud = true,
} = {}) {
  if (typeof writeState !== 'function') throw new TypeError('writeState is required');
  const persist = () => {
    for (const state of Array.isArray(states) ? states : []) {
      if (!state || typeof state.key !== 'string') continue;
      writeState(state.key, state.value);
    }
    if (!queueCloud) return [];
    const queued = queueCloudMutationsForCollections({ cloudSyncStore, accountId, collections });
    for (const deletion of Array.isArray(deletions) ? deletions : []) {
      const outcome = queueCloudDeleteMutation({
        cloudSyncStore,
        accountId,
        entityType: deletion && deletion.entityType,
        item: deletion && deletion.item,
        deletedAt: deletion && deletion.deletedAt,
        allowPaused: true,
      });
      if (outcome) queued.push(outcome);
    }
    return queued;
  };
  return typeof runTransaction === 'function' ? runTransaction(persist) : persist();
}

module.exports = {
  CLOUD_METADATA_FIELDS,
  buildRemotePayload,
  createMutationId,
  isCloudMutationCandidate,
  normalizeRevision,
  persistDomainMutation,
  persistDomainMutationBatch,
  queueCloudDeleteMutation,
  queueCloudMutationForItem,
  queueCloudMutationsForCollections,
  requireAccountId,
};
