const crypto = require('crypto');
const { queueCloudDeleteMutation } = require('../data/cloudMutationService');

const CLOUD_ENTITY_TYPES = new Set(['folders', 'recordings', 'notes', 'chats']);

function getEntityAccess(entityType, dependencies = {}) {
  if (entityType === 'folders') {
    return { collection: dependencies.notesData?.folders, normalize: dependencies.normalizeFolderEntry, persist: dependencies.persistNotesData };
  }
  if (entityType === 'notes') {
    return { collection: dependencies.notesData?.notes, normalize: dependencies.normalizeNoteEntry, persist: dependencies.persistNotesData };
  }
  if (entityType === 'recordings') {
    return { collection: dependencies.recordingsData?.recordings, normalize: dependencies.normalizeRecordingEntry, persist: dependencies.persistRecordingsData };
  }
  if (entityType === 'chats') {
    return { collection: dependencies.chatsData?.chats, normalize: dependencies.normalizeChatEntry, persist: dependencies.persistChatsData };
  }
  return null;
}

function setCloudPolicyHandler(payload = {}, dependencies = {}) {
  const entityType = String(payload.entityType || '');
  const localId = String(payload.localId || '');
  const policy = payload.policy === 'paused' ? 'paused' : 'enabled';
  if (!CLOUD_ENTITY_TYPES.has(entityType) || !localId) {
    return { status: 'failed', message: 'A valid entityType and localId are required.' };
  }
  const access = getEntityAccess(entityType, dependencies);
  const index = access && Array.isArray(access.collection)
    ? access.collection.findIndex((entry) => entry.id === localId)
    : -1;
  if (!access || index < 0 || typeof access.normalize !== 'function') {
    return { status: 'failed', message: 'Local item not found.' };
  }
  const current = access.normalize(access.collection[index]);
  const expected = Number.parseInt(payload.expectedLocalRevision, 10);
  if (Number.isFinite(expected) && expected > 0 && expected !== Number(current.localRevision || 1)) {
    return { status: 'conflict', message: 'The item changed while this action was open.', item: current };
  }
  const activeAccountId = String(dependencies.getActiveAccountId?.() || '').trim();
  if (policy === 'enabled' && !activeAccountId) {
    return { status: 'auth_required', message: 'Sign in before enabling cloud sync.' };
  }
  if (policy === 'enabled' && current.syncAccountId && current.syncAccountId !== activeAccountId) {
    return {
      status: 'conflict',
      code: 'ACCOUNT_MISMATCH',
      message: 'This item belongs to another account. Duplicate it to sync with the active account.',
      item: current,
    };
  }
  const currentBinding = dependencies.cloudSyncStore
    && dependencies.cloudSyncStore.getBindingForLocal(entityType, current.id);
  if (policy === 'enabled'
    && currentBinding
    && currentBinding.accountId === activeAccountId
    && Number(currentBinding.observedVersion || 0) > Number(currentBinding.acknowledgedVersion || 0)) {
    const conflictId = `paused:${activeAccountId}:${entityType}:${currentBinding.remoteId}:${currentBinding.observedVersion}`;
    const conflictItem = access.normalize({
      ...current,
      cloudPolicy: 'enabled',
      cloudState: 'conflict',
      isCloudSynced: true,
      syncStatus: 'failed',
    });
    const conflict = {
      conflictId,
      entityType,
      entityId: currentBinding.remoteId || current.id,
      clientPayload: current,
      serverPayload: {
        ...(currentBinding.observedPayload && typeof currentBinding.observedPayload === 'object'
          ? currentBinding.observedPayload
          : {}),
        id: currentBinding.remoteId || current.id,
        version: currentBinding.observedVersion,
      },
      clientVersion: Number(currentBinding.acknowledgedVersion || current.version || 1),
      serverVersion: Number(currentBinding.observedVersion || 0),
      reason: 'remote_changed_while_paused',
      createdAt: Date.now(),
    };
    const commitConflict = () => {
      dependencies.cloudSyncStore.upsertBinding({
        ...currentBinding,
        accountId: activeAccountId,
        entityType,
        localId: current.id,
        remoteId: currentBinding.remoteId || current.id,
        policy: 'enabled',
        syncState: 'conflict',
      });
      access.collection[index] = conflictItem;
      if (typeof access.persist === 'function') access.persist({ triggerSync: false });
      if (typeof dependencies.upsertPendingSyncConflict === 'function') {
        dependencies.upsertPendingSyncConflict(conflict);
      }
    };
    try {
      if (typeof dependencies.runLocalStateTransaction === 'function') {
        dependencies.runLocalStateTransaction(commitConflict);
      } else {
        commitConflict();
      }
    } catch (error) {
      access.collection[index] = current;
      return { status: 'failed', message: error.message || 'Unable to record the sync conflict.' };
    }
    return {
      status: 'conflict',
      code: 'REMOTE_CHANGED_WHILE_PAUSED',
      message: 'The cloud copy changed while sync was paused. Resolve the conflict before syncing again.',
      item: conflictItem,
      conflict,
    };
  }
  const timestamp = Date.now();
  const next = access.normalize({
    ...current,
    isCloudSynced: policy === 'enabled',
    cloudPolicy: policy,
    cloudState: policy === 'enabled' ? 'pending' : (current.syncAccountId ? 'paused' : 'local-only'),
    syncStatus: policy === 'enabled' ? 'pending' : 'synced',
    syncAccountId: policy === 'enabled' ? (current.syncAccountId || activeAccountId) : current.syncAccountId,
    updatedAt: timestamp,
    ...(entityType === 'notes' ? { lastModified: timestamp } : {}),
    localRevision: Number(current.localRevision || 1) + 1,
    version: policy === 'enabled' ? Number(current.version || 1) + 1 : Number(current.version || 1),
  });
  const commit = () => {
    if (policy === 'paused' && next.syncAccountId && dependencies.cloudSyncStore) {
      const binding = dependencies.cloudSyncStore.getBindingForLocal(entityType, next.id);
      if (binding) {
        dependencies.cloudSyncStore.setPolicy(entityType, next.id, 'paused');
      } else {
        dependencies.cloudSyncStore.upsertBinding({
          accountId: next.syncAccountId,
          entityType,
          localId: next.id,
          remoteId: next.cloudRemoteId || next.id,
          policy: 'paused',
          syncState: 'paused',
          acknowledgedVersion: Number(current.version || 0),
          observedVersion: Number(current.version || 0),
          dirtyRevision: Number(current.localRevision || 1),
        });
      }
    }
    access.collection[index] = next;
    if (typeof access.persist === 'function') access.persist();
  };
  try {
    if (typeof dependencies.runLocalStateTransaction === 'function') {
      dependencies.runLocalStateTransaction(commit);
    } else {
      commit();
    }
  } catch (error) {
    access.collection[index] = current;
    return { status: 'failed', message: error.message || 'Unable to persist cloud policy.' };
  }
  return {
    status: 'success',
    item: next,
    remoteDisposition: policy === 'enabled' ? 'upload_queued' : 'sync_paused',
    message: policy === 'paused'
      ? 'Cloud sync is paused. An existing remote copy has not been deleted.'
      : 'Cloud sync is enabled.',
  };
}

function duplicateToCurrentAccountHandler(payload = {}, dependencies = {}) {
  const entityType = String(payload.entityType || '');
  const localId = String(payload.localId || '');
  if (!['recordings', 'notes', 'chats'].includes(entityType) || !localId) {
    return { status: 'failed', message: 'This item type cannot be duplicated for cloud sync.' };
  }
  const accountId = String(dependencies.getActiveAccountId?.() || '').trim();
  if (!accountId) return { status: 'auth_required', message: 'Sign in before duplicating this item.' };
  const access = getEntityAccess(entityType, dependencies);
  const source = access && Array.isArray(access.collection)
    ? access.collection.find((entry) => entry.id === localId)
    : null;
  if (!source || typeof access.normalize !== 'function') return { status: 'failed', message: 'Local item not found.' };
  const timestamp = Date.now();
  const duplicate = access.normalize({
    ...source,
    id: crypto.randomUUID(),
    title: `${String(source.title || 'Untitled').trim()} (Copy)`,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...(entityType === 'notes' ? { lastModified: timestamp } : {}),
    version: 1,
    localRevision: 1,
    syncedAt: null,
    deletedAt: null,
    syncAccountId: accountId,
    cloudRemoteId: '',
    cloudPolicy: 'enabled',
    cloudState: 'pending',
    isCloudSynced: true,
    syncStatus: 'pending',
  });
  const commit = () => {
    access.collection.push(duplicate);
    if (typeof access.persist === 'function') access.persist();
  };
  try {
    if (typeof dependencies.runLocalStateTransaction === 'function') {
      dependencies.runLocalStateTransaction(commit);
    } else {
      commit();
    }
  } catch (error) {
    const insertedIndex = access.collection.findIndex((entry) => entry.id === duplicate.id);
    if (insertedIndex >= 0) access.collection.splice(insertedIndex, 1);
    return { status: 'failed', message: error.message || 'Unable to duplicate item.' };
  }
  return { status: 'success', item: duplicate, remoteDisposition: 'upload_queued' };
}

function deleteRemoteCopyHandler(payload = {}, dependencies = {}) {
  const entityType = String(payload.entityType || '');
  const localId = String(payload.localId || '');
  if (!CLOUD_ENTITY_TYPES.has(entityType) || !localId) {
    return { status: 'failed', message: 'A valid entityType and localId are required.' };
  }
  const access = getEntityAccess(entityType, dependencies);
  const index = access && Array.isArray(access.collection)
    ? access.collection.findIndex((entry) => entry.id === localId)
    : -1;
  if (!access || index < 0 || typeof access.normalize !== 'function') {
    return { status: 'failed', message: 'Local item not found.' };
  }
  const current = access.normalize(access.collection[index]);
  const expected = Number.parseInt(payload.expectedLocalRevision, 10);
  if (Number.isFinite(expected) && expected > 0 && expected !== Number(current.localRevision || 1)) {
    return { status: 'conflict', message: 'The item changed while this action was open.', item: current };
  }
  const activeAccountId = String(dependencies.getActiveAccountId?.() || '').trim();
  if (!activeAccountId) return { status: 'auth_required', message: 'Sign in before deleting a remote copy.' };
  const currentBinding = dependencies.cloudSyncStore
    && dependencies.cloudSyncStore.getBindingForLocal(entityType, current.id);
  if (currentBinding && currentBinding.accountId !== activeAccountId) {
    return { status: 'failed', code: 'ACCOUNT_MISMATCH', message: 'This item is not owned by the active account.' };
  }
  // The binding is the authoritative ownership record once an item has entered
  // the sync layer. Fall back to the item's denormalized account metadata for
  // older/local records that have not been rebound yet.
  const owningAccountId = String(current.syncAccountId || currentBinding?.accountId || '').trim();
  if (!owningAccountId || owningAccountId !== activeAccountId) {
    return { status: 'failed', code: 'ACCOUNT_MISMATCH', message: 'This item is not owned by the active account.' };
  }
  if (!currentBinding && !current.cloudRemoteId) {
    return { status: 'failed', code: 'REMOTE_COPY_NOT_FOUND', message: 'No remote copy exists for this item.' };
  }
  const timestamp = Date.now();
  const next = access.normalize({
    ...current,
    isCloudSynced: true,
    cloudPolicy: 'enabled',
    cloudState: 'deletion-pending',
    syncStatus: 'deletion-pending',
    updatedAt: timestamp,
    ...(entityType === 'notes' ? { lastModified: timestamp } : {}),
    localRevision: Number(current.localRevision || 1) + 1,
    version: Number(current.version || 1) + 1,
  });
  let queued = null;
  const commit = () => {
    queued = queueCloudDeleteMutation({
      cloudSyncStore: dependencies.cloudSyncStore,
      accountId: activeAccountId,
      entityType,
      item: {
        ...current,
        syncAccountId: owningAccountId,
        cloudRemoteId: current.cloudRemoteId || currentBinding?.remoteId || '',
      },
      deletedAt: timestamp,
      allowPaused: true,
    });
    if (!queued) throw new Error('No remote copy was found for this item.');
    access.collection[index] = next;
    if (typeof access.persist === 'function') access.persist({ triggerSync: false });
  };
  try {
    if (typeof dependencies.runLocalStateTransaction === 'function') {
      dependencies.runLocalStateTransaction(commit);
    } else {
      commit();
    }
  } catch (error) {
    access.collection[index] = current;
    return { status: 'failed', message: error.message || 'Unable to queue remote deletion.' };
  }
  if (typeof dependencies.scheduleSyncRun === 'function') dependencies.scheduleSyncRun(0);
  return {
    status: 'success',
    item: next,
    remoteDisposition: 'delete_queued',
    message: 'Remote deletion queued. The local copy remains available until you delete it separately.',
  };
}

function reviewLegacySyncHandler(payload = {}, dependencies = {}) {
  const action = String(payload.action || '').trim();
  if (action !== 'acknowledge') {
    return { status: 'failed', message: 'Acknowledge is the only supported legacy sync review action.' };
  }
  const markReviewed = dependencies.cloudSyncStore?.markLegacySyncReviewReviewed;
  if (typeof markReviewed !== 'function') {
    return { status: 'failed', message: 'Legacy sync review is unavailable.' };
  }
  try {
    return {
      status: 'success',
      review: markReviewed(),
    };
  } catch (error) {
    return {
      status: 'failed',
      message: error?.message || 'Unable to acknowledge legacy sync review.',
    };
  }
}

async function resolveSyncConflictHandler(payload = {}, {
  getPendingSyncConflicts = () => [],
  resolveSyncConflict = async () => {},
  removePendingSyncConflict = () => {},
  emitSyncStatus = () => {},
  scheduleSyncRun = () => {},
} = {}) {
  const entityType = typeof payload.entityType === 'string' ? payload.entityType : '';
  const entityId = typeof payload.entityId === 'string' ? payload.entityId : '';
  const resolution = payload.resolution === 'client_wins' ? 'client_wins' : 'server_wins';

  if (!entityType || !entityId) {
    return { status: 'error', message: 'entityType and entityId are required' };
  }

  const conflict = getPendingSyncConflicts().find((item) => (
    item.entityType === entityType && item.entityId === entityId
  ));
  if (!conflict) {
    return { status: 'error', message: 'Conflict not found' };
  }

  try {
    await resolveSyncConflict(conflict, resolution);
    removePendingSyncConflict(entityType, entityId);
    emitSyncStatus({
      level: 'warning',
      code: 'SYNC_CONFLICT',
      message: `Conflict resolved (${resolution.replace('_', ' ')}) for ${entityType}.`,
    });
    scheduleSyncRun(300);
    return {
      status: 'success',
      entityType,
      entityId,
      resolution,
    };
  } catch (error) {
    return {
      status: 'error',
      message: error && error.message ? error.message : 'Failed to resolve conflict',
    };
  }
}

function registerSyncIpc({
  ipcMain,
  resetSyncBackoff = () => {},
  scheduleSyncRun = () => {},
  getPendingSyncConflicts = () => [],
  resolveSyncConflict = async () => {},
  removePendingSyncConflict = () => {},
  emitSyncStatus = () => {},
  ...cloudDependencies
} = {}) {
  ipcMain.handle('sync:run-now', async () => {
    resetSyncBackoff();
    scheduleSyncRun(0);
    return { status: 'success' };
  });
  ipcMain.handle('sync:get-conflicts', () => {
    return {
      status: 'success',
      conflicts: getPendingSyncConflicts(),
    };
  });
  ipcMain.handle('sync:get-review', () => ({
    status: 'success',
    review: typeof cloudDependencies.cloudSyncStore?.getLegacySyncReviewStatus === 'function'
      ? cloudDependencies.cloudSyncStore.getLegacySyncReviewStatus()
      : { status: 'clear', reviewStatus: 'none', quarantinedAt: 0, payloadBytes: 0 },
  }));
  ipcMain.handle('sync:review-legacy', (_event, payload = {}) => (
    reviewLegacySyncHandler(payload, cloudDependencies)
  ));
  ipcMain.handle('sync:resolve-conflict', async (_event, payload = {}) => {
    return resolveSyncConflictHandler(payload, {
      getPendingSyncConflicts,
      resolveSyncConflict,
      removePendingSyncConflict,
      emitSyncStatus,
      scheduleSyncRun,
    });
  });
  ipcMain.handle('sync:v2:set-cloud-policy', (_event, payload = {}) => (
    setCloudPolicyHandler(payload, cloudDependencies)
  ));
  ipcMain.handle('sync:v2:duplicate-to-current-account', (_event, payload = {}) => (
    duplicateToCurrentAccountHandler(payload, cloudDependencies)
  ));
  ipcMain.handle('sync:delete-remote-copy', (_event, payload = {}) => (
    deleteRemoteCopyHandler(payload, { ...cloudDependencies, scheduleSyncRun })
  ));
}

module.exports = {
  registerSyncIpc,
  reviewLegacySyncHandler,
  resolveSyncConflictHandler,
  setCloudPolicyHandler,
  deleteRemoteCopyHandler,
  duplicateToCurrentAccountHandler,
};
