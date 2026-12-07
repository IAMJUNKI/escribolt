const {
  normalizeChatEntry,
  normalizeFolderEntry,
  normalizeFolderList,
  normalizeNoteEntry,
  normalizeRecordingEntry,
} = require('./domainStores');
const crypto = require('crypto');
const { buildRemotePayload, createMutationId, queueCloudMutationsForCollections } = require('./cloudMutationService');
const {
  buildSyncV2PushChunks: buildNormalizedSyncV2PushChunks,
  discoverSyncV2Capabilities,
  hasMoreSyncV2PullPages,
} = require('./syncV2Protocol');

const SYNC_ENTITY_TYPES = ['folders', 'recordings', 'transcripts', 'notes', 'chats'];

function normalizePendingDeleteList(source = []) {
  const seen = new Set();
  const normalized = [];
  const input = Array.isArray(source) ? source : [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.id !== 'string' || !item.id) continue;
    if (seen.has(item.id)) continue;
    const updatedAt = Number(item.updatedAt || Date.now());
    const version = Number.parseInt(item.version, 10);
    normalized.push({
      id: item.id,
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
      version: Number.isFinite(version) && version > 0 ? version : 1,
    });
    seen.add(item.id);
  }
  return normalized;
}

function normalizeSyncCursor(raw = {}) {
  const updatedAt = Number(raw && raw.updatedAt);
  const id = typeof raw?.id === 'string' ? raw.id : '';
  return {
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? Math.floor(updatedAt) : 0,
    id,
  };
}

function normalizeSyncCursorMap(source = {}, entityTypes = SYNC_ENTITY_TYPES) {
  return entityTypes.reduce((acc, entityType) => {
    acc[entityType] = normalizeSyncCursor(source && source[entityType]);
    return acc;
  }, {});
}

function normalizeSyncOutbox(source = {}, entityTypes = SYNC_ENTITY_TYPES) {
  return entityTypes.reduce((acc, entityType) => {
    acc[entityType] = normalizePendingDeleteList(source && source[entityType]);
    return acc;
  }, {});
}

function loadSyncState({
  syncStore,
  defaultSyncState = {},
} = {}) {
  const raw = syncStore && syncStore.store ? syncStore.store : {};
  return {
    ...defaultSyncState,
    ...raw,
    pendingDeletes: {
      folders: normalizePendingDeleteList(raw.pendingDeletes && raw.pendingDeletes.folders),
      recordings: normalizePendingDeleteList(raw.pendingDeletes && raw.pendingDeletes.recordings),
      transcripts: normalizePendingDeleteList(raw.pendingDeletes && raw.pendingDeletes.transcripts),
      notes: normalizePendingDeleteList(raw.pendingDeletes && raw.pendingDeletes.notes),
      chats: normalizePendingDeleteList(raw.pendingDeletes && raw.pendingDeletes.chats),
    },
    outbox: normalizeSyncOutbox(raw.outbox),
    pullCursors: normalizeSyncCursorMap(raw.pullCursors),
  };
}

function persistSyncState({
  syncStore,
  getSyncState,
} = {}) {
  if (!syncStore || typeof syncStore.set !== 'function' || typeof getSyncState !== 'function') {
    return;
  }
  syncStore.set(getSyncState());
}

function addSyncOutboxItem(entityType, entry = {}, options = {}, {
  getSyncState,
  setSyncState,
  persistSyncState: saveSyncState,
} = {}) {
  if (!SYNC_ENTITY_TYPES.includes(entityType)) return;
  if (!entry || typeof entry.id !== 'string' || !entry.id) return;
  if (typeof getSyncState !== 'function') return;

  const syncState = getSyncState();
  const list = Array.isArray(syncState.outbox && syncState.outbox[entityType])
    ? syncState.outbox[entityType]
    : [];
  const next = normalizePendingDeleteList([entry, ...list]);
  syncState.outbox = {
    ...normalizeSyncOutbox(syncState.outbox),
    [entityType]: next,
  };

  if (typeof setSyncState === 'function') {
    setSyncState(syncState);
  }
  if (options.persist !== false && typeof saveSyncState === 'function') {
    saveSyncState();
  }
}

function removeSyncOutboxByIds(entityType, idList = [], options = {}, {
  getSyncState,
  setSyncState,
  persistSyncState: saveSyncState,
} = {}) {
  if (!SYNC_ENTITY_TYPES.includes(entityType)) return;
  if (!Array.isArray(idList) || !idList.length) return;
  if (typeof getSyncState !== 'function') return;

  const ids = new Set(idList.filter((id) => typeof id === 'string' && id));
  if (!ids.size) return;

  const syncState = getSyncState();
  const current = Array.isArray(syncState.outbox && syncState.outbox[entityType])
    ? syncState.outbox[entityType]
    : [];
  syncState.outbox = {
    ...normalizeSyncOutbox(syncState.outbox),
    [entityType]: current.filter((item) => !ids.has(item.id)),
  };

  if (typeof setSyncState === 'function') {
    setSyncState(syncState);
  }
  if (options.persist !== false && typeof saveSyncState === 'function') {
    saveSyncState();
  }
}

function addPendingDelete(entityType, deleteEntry, {
  getSyncState,
  setSyncState,
  addSyncOutboxItem: queueSyncOutboxItem,
  persistSyncState: saveSyncState,
} = {}) {
  if (!SYNC_ENTITY_TYPES.includes(entityType)) return;
  if (typeof getSyncState !== 'function') return;

  const syncState = getSyncState();
  const list = Array.isArray(syncState.pendingDeletes && syncState.pendingDeletes[entityType])
    ? syncState.pendingDeletes[entityType]
    : [];
  const next = normalizePendingDeleteList([deleteEntry, ...list]);
  syncState.pendingDeletes[entityType] = next;

  if (typeof setSyncState === 'function') {
    setSyncState(syncState);
  }
  if (typeof queueSyncOutboxItem === 'function') {
    queueSyncOutboxItem(entityType, deleteEntry, { persist: false });
  }
  if (typeof saveSyncState === 'function') {
    saveSyncState();
  }
}

function removePendingDeleteByIds(entityType, idList = [], {
  getSyncState,
  setSyncState,
  persistSyncState: saveSyncState,
} = {}) {
  if (!SYNC_ENTITY_TYPES.includes(entityType)) return;
  if (!Array.isArray(idList) || !idList.length) return;
  if (typeof getSyncState !== 'function') return;

  const ids = new Set(idList.filter((id) => typeof id === 'string' && id));
  if (!ids.size) return;

  const syncState = getSyncState();
  const current = Array.isArray(syncState.pendingDeletes && syncState.pendingDeletes[entityType])
    ? syncState.pendingDeletes[entityType]
    : [];
  syncState.pendingDeletes[entityType] = current.filter((item) => !ids.has(item.id));

  if (typeof setSyncState === 'function') {
    setSyncState(syncState);
  }
  if (typeof saveSyncState === 'function') {
    saveSyncState();
  }
}

function buildDeletedItem(entry = {}) {
  const updatedAt = Number(entry.updatedAt || Date.now());
  const version = Number.parseInt(entry.version, 10);
  return {
    id: entry.id,
    isCloudSynced: true,
    deletedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    version: Number.isFinite(version) && version > 0 ? version : 1,
  };
}

function normalizeRemoteConflict(conflict = {}) {
  return {
    conflictId: typeof conflict.conflictId === 'string' ? conflict.conflictId : '',
    entityType: typeof conflict.entityType === 'string' ? conflict.entityType : '',
    entityId: typeof conflict.entityId === 'string' ? conflict.entityId : '',
    localId: typeof conflict.localId === 'string' ? conflict.localId : '',
    clientPayload: conflict.clientPayload && typeof conflict.clientPayload === 'object' ? conflict.clientPayload : {},
    serverPayload: conflict.serverPayload && typeof conflict.serverPayload === 'object' ? conflict.serverPayload : {},
    clientVersion: Number.parseInt(conflict.clientVersion, 10) || 0,
    serverVersion: Number.parseInt(conflict.serverVersion, 10) || 0,
    reason: typeof conflict.reason === 'string' ? conflict.reason : '',
    createdAt: Number(conflict.createdAt || Date.now()) || Date.now(),
  };
}

function buildSyncConflictKey(conflict = {}) {
  const entityType = typeof conflict.entityType === 'string' ? conflict.entityType : '';
  const entityId = typeof conflict.entityId === 'string' ? conflict.entityId : '';
  return `${entityType}:${entityId}`;
}

function getPendingSyncConflicts(conflicts = []) {
  return (Array.isArray(conflicts) ? conflicts : [])
    .slice()
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function upsertPendingSyncConflict(conflict, {
  getPendingSyncConflicts: readPendingSyncConflicts,
  setPendingSyncConflicts,
  sendSyncConflict,
  emitSyncConflictsUpdated,
} = {}) {
  const normalized = normalizeRemoteConflict(conflict);
  const key = buildSyncConflictKey(normalized);
  if (!normalized.entityType || !normalized.entityId) {
    return;
  }
  if (typeof readPendingSyncConflicts !== 'function' || typeof setPendingSyncConflicts !== 'function') {
    return;
  }

  const pendingSyncConflicts = readPendingSyncConflicts();
  const existingIndex = pendingSyncConflicts.findIndex((item) => buildSyncConflictKey(item) === key);
  if (existingIndex >= 0) {
    pendingSyncConflicts[existingIndex] = normalized;
  } else {
    pendingSyncConflicts.push(normalized);
  }

  setPendingSyncConflicts(pendingSyncConflicts);
  if (typeof sendSyncConflict === 'function') {
    sendSyncConflict(normalized);
  }
  if (typeof emitSyncConflictsUpdated === 'function') {
    emitSyncConflictsUpdated();
  }
}

function removePendingSyncConflict(entityType, entityId, {
  getPendingSyncConflicts: readPendingSyncConflicts,
  setPendingSyncConflicts,
  emitSyncConflictsUpdated,
} = {}) {
  if (typeof readPendingSyncConflicts !== 'function' || typeof setPendingSyncConflicts !== 'function') {
    return;
  }
  const key = `${entityType}:${entityId}`;
  setPendingSyncConflicts(readPendingSyncConflicts().filter((item) => buildSyncConflictKey(item) !== key));
  if (typeof emitSyncConflictsUpdated === 'function') {
    emitSyncConflictsUpdated();
  }
}

function replacePendingSyncConflicts(conflicts = [], {
  setPendingSyncConflicts,
  emitSyncConflictsUpdated,
} = {}) {
  if (typeof setPendingSyncConflicts !== 'function') {
    return;
  }
  const source = Array.isArray(conflicts) ? conflicts : [];
  const deduped = [];
  const seen = new Set();
  source.forEach((entry) => {
    const normalized = normalizeRemoteConflict(entry);
    const key = buildSyncConflictKey(normalized);
    if (!normalized.entityType || !normalized.entityId || seen.has(key)) {
      return;
    }
    seen.add(key);
    deduped.push(normalized);
  });
  setPendingSyncConflicts(deduped);
  if (typeof emitSyncConflictsUpdated === 'function') {
    emitSyncConflictsUpdated();
  }
}

function normalizeSyncUpdatedAt(item = {}) {
  return Number(item.updatedAt || item.lastModified || item.createdAt || Date.now());
}

function shouldQueueLocalSyncItem(item = {}, { activeAccountId = '' } = {}) {
  if (!item || item.isCloudSynced !== true || item.deletedAt) return false;
  if (!activeAccountId || String(item.syncAccountId || '') !== String(activeAccountId)) return false;
  if (item.cloudPolicy === 'paused' || item.cloudState === 'paused' || item.cloudState === 'conflict') return false;
  const updatedAt = normalizeSyncUpdatedAt(item);
  const syncedAt = Number(item.syncedAt || 0);
  if (item.syncStatus === 'pending' || item.syncStatus === 'failed') return true;
  return Number.isFinite(updatedAt) && (!Number.isFinite(syncedAt) || syncedAt <= 0 || updatedAt > syncedAt);
}

function shouldRunSync({
  hasStoredAuthJwt,
  getActiveAccountId = () => '',
} = {}) {
  return typeof hasStoredAuthJwt === 'function'
    && hasStoredAuthJwt()
    && !!String(getActiveAccountId() || '').trim();
}

function markRecordingsSyncPending({
  recordingsData = {},
} = {}) {
  recordingsData.recordings = (recordingsData.recordings || []).map((entry) => {
    if (entry.isCloudSynced) {
      return normalizeRecordingEntry({
        ...entry,
        syncStatus: 'pending',
      });
    }
    return entry;
  });
}

function markChatsSyncPending({
  chatsData = {},
} = {}) {
  chatsData.chats = (chatsData.chats || []).map((entry) => {
    const normalized = normalizeChatEntry(entry);
    if (normalized.isCloudSynced) {
      return normalizeChatEntry({
        ...normalized,
        syncStatus: 'pending',
      });
    }
    return normalized;
  });
}

function markFoldersSyncPending({
  notesData = {},
} = {}) {
  notesData.folders = (notesData.folders || []).map((entry) => {
    const normalized = normalizeFolderEntry(entry);
    if (normalized && normalized.isCloudSynced) {
      return normalizeFolderEntry({
        ...normalized,
        syncStatus: 'pending',
      });
    }
    return normalized;
  }).filter(Boolean);
}

function resolveRemoteLocalIdentity(items = [], remoteId = '', accountId = '') {
  const existing = items.find((entry) => (
    String(entry.syncAccountId || '') === String(accountId || '')
    && String(entry.cloudRemoteId || entry.id || '') === String(remoteId || '')
  )) || null;
  if (existing) return { existing, localId: existing.id };
  // During the first verified full pull, an unbound local item with the exact
  // canonical id is a legitimate match.  Bind it in place instead of creating
  // a duplicate that strands the local vault copy.
  const exactUnbound = items.find((entry) => (
    String(entry.id || '') === String(remoteId || '')
    && !String(entry.syncAccountId || '')
    && !String(entry.cloudRemoteId || '')
  )) || null;
  if (exactUnbound) return { existing: exactUnbound, localId: exactUnbound.id };
  const idCollision = items.some((entry) => (
    String(entry.id || '') === String(remoteId || '')
    && String(entry.syncAccountId || '') !== String(accountId || '')
  ));
  return {
    existing: null,
    localId: idCollision ? crypto.randomUUID() : remoteId,
  };
}

function buildRemoteCloudMetadata(remoteRaw = {}, accountId = '') {
  return {
    cloudPolicy: 'enabled',
    cloudRemoteId: String(remoteRaw.id || ''),
    cloudState: 'synced',
    isCloudSynced: true,
    syncAccountId: String(accountId || ''),
    syncStatus: 'synced',
  };
}

function hasProtectedLocalCloudChange(item = {}) {
  return item.cloudPolicy === 'paused'
    || item.cloudState === 'paused'
    || item.cloudState === 'pending'
    || item.cloudState === 'conflict'
    || item.cloudState === 'failed'
    || item.syncStatus === 'pending'
    || item.syncStatus === 'failed';
}

function mergeRemoteRecordings(items = [], {
  recordingsData = {},
  accountId = '',
} = {}) {
  const incoming = Array.isArray(items) ? items : [];
  if (!incoming.length) return false;
  recordingsData.recordings = Array.isArray(recordingsData.recordings) ? recordingsData.recordings : [];
  let changed = false;

  incoming.forEach((remoteRaw) => {
    const remoteId = String(remoteRaw && remoteRaw.id || '');
    if (!remoteId) return;
    const { existing, localId } = resolveRemoteLocalIdentity(recordingsData.recordings, remoteId, accountId);
    const remote = normalizeRecordingEntry({
      ...remoteRaw,
      ...buildRemoteCloudMetadata(remoteRaw, accountId),
      id: localId,
    });

    if (remote.deletedAt) {
      if (existing) {
        if (hasProtectedLocalCloudChange(existing)) return;
        recordingsData.recordings = recordingsData.recordings.filter((entry) => entry.id !== existing.id);
        changed = true;
      }
      return;
    }

    if (!existing) {
      recordingsData.recordings.push(remote);
      changed = true;
      return;
    }

    const existingVersion = Number.parseInt(existing.version, 10) || 1;
    const remoteVersion = Number.parseInt(remote.version, 10) || 1;
    const shouldReplace = remoteVersion > existingVersion
      || (remoteVersion === existingVersion && Number(remote.updatedAt || 0) > Number(existing.updatedAt || 0));
    if (shouldReplace) {
      const next = normalizeRecordingEntry({
        ...remote,
        isCloudSynced: true,
        syncStatus: 'synced',
      });
      if (hasProtectedLocalCloudChange(existing)) return;
      const index = recordingsData.recordings.findIndex((entry) => entry.id === existing.id);
      if (index >= 0) {
        recordingsData.recordings[index] = next;
        changed = true;
      }
    }
  });

  return changed;
}

// Transcripts are a tenant-scoped child entity on the server, while the
// desktop vault stores the text on its recording row.  Keep a virtual local
// identity (recording id) so transcript mutations still get their own binding,
// cursor, conflict, and outbox lifecycle without duplicating local data.
/**
 * Meetings whose transcript was erased by an empty transcript record (see
 * mergeRemoteTranscripts) still have their words in the synced recording.
 * Put them back and sync again, which uploads the text properly.
 */
function restoreTranscriptsErasedBySync({ recordingsData = {}, cloudSyncStore = null } = {}) {
  if (!cloudSyncStore || typeof cloudSyncStore.getBindingForLocal !== 'function') return false;
  const recordings = Array.isArray(recordingsData.recordings) ? recordingsData.recordings : [];
  let changed = false;
  recordings.forEach((entry, index) => {
    if (!entry || entry.deletedAt || String(entry.transcript || '').trim() || entry.isCloudSynced !== true) return;
    let binding = null;
    try {
      binding = cloudSyncStore.getBindingForLocal('recordings', entry.id);
    } catch (_error) {
      return;
    }
    const saved = binding && binding.observedPayload && typeof binding.observedPayload.transcript === 'string'
      ? binding.observedPayload.transcript.trim()
      : '';
    if (!saved) return;
    recordings[index] = normalizeRecordingEntry({
      ...entry,
      transcript: saved,
      version: (Number.parseInt(entry.version, 10) || 1) + 1,
      localRevision: (Number.parseInt(entry.localRevision, 10) || 1) + 1,
      updatedAt: Date.now(),
      syncStatus: 'pending',
      cloudState: 'pending',
    });
    changed = true;
  });
  return changed;
}

function mergeRemoteTranscripts(items = [], {
  recordingsData = {},
  accountId = '',
} = {}) {
  const recordings = Array.isArray(recordingsData.recordings) ? recordingsData.recordings : [];
  let changed = false;
  for (const remote of Array.isArray(items) ? items : []) {
    const remoteId = String(remote && (remote.recordingId || remote.id) || '');
    if (!remoteId) continue;
    const index = recordings.findIndex((entry) => (
      String(entry.id || '') === remoteId
      || String(entry.transcriptId || '') === String(remote && remote.id || '')
      || (String(entry.cloudRemoteId || '') === remoteId && String(entry.syncAccountId || '') === String(accountId || ''))
    ));
    if (index < 0) continue;
    const existing = normalizeRecordingEntry(recordings[index]);
    if (hasProtectedLocalCloudChange(existing)) continue;
    const remoteVersion = Number.parseInt(remote.version, 10) || 1;
    const localVersion = Number.parseInt(existing.version, 10) || 1;
    if (remote.deletedAt) {
      if (existing.transcript) {
        recordings[index] = normalizeRecordingEntry({ ...existing, transcript: '', version: Math.max(localVersion, remoteVersion), updatedAt: remote.updatedAt || Date.now() });
        changed = true;
      }
      continue;
    }
    if (remoteVersion > localVersion || (remoteVersion === localVersion && Number(remote.updatedAt || 0) >= Number(existing.updatedAt || 0))) {
      const transcript = typeof remote.transcript === 'string'
        ? remote.transcript
        : (typeof remote.text === 'string' ? remote.text : existing.transcript || '');
      // Older app versions uploaded transcript records without their text, so an
      // empty one must not erase a meeting's words (deletions use deletedAt).
      if (!transcript.trim() && String(existing.transcript || '').trim()) continue;
      if (transcript !== String(existing.transcript || '')) {
        recordings[index] = normalizeRecordingEntry({
          ...existing,
          transcriptId: existing.transcriptId || String(remote.id || ''),
          transcript,
          version: remoteVersion,
          updatedAt: remote.updatedAt || Date.now(),
          cloudRemoteId: existing.cloudRemoteId || remoteId,
          syncAccountId: accountId,
          isCloudSynced: true,
          cloudState: 'synced',
          syncStatus: 'synced',
        });
        changed = true;
      }
    }
  }
  return changed;
}

function detachItemsFromFolder(folderId, {
  notesData = {},
  recordingsData = {},
  chatsData = {},
} = {}) {
  let notesChanged = false;
  let recordingsChanged = false;
  let chatsChanged = false;

  notesData.notes = (notesData.notes || []).map((entry) => {
    const normalized = normalizeNoteEntry(entry);
    if (String(normalized.folderId || '') !== folderId) return normalized;
    notesChanged = true;
    return normalizeNoteEntry({
      ...normalized,
      folderId: '',
    });
  });

  recordingsData.recordings = (recordingsData.recordings || []).map((entry) => {
    const normalized = normalizeRecordingEntry(entry);
    if (String(normalized.folderId || '') !== folderId) return normalized;
    recordingsChanged = true;
    return normalizeRecordingEntry({
      ...normalized,
      folderId: '',
    });
  });

  chatsData.chats = (chatsData.chats || []).map((entry) => {
    const rawFolderId = typeof entry.folderId === 'string' ? entry.folderId.trim() : '';
    const normalized = normalizeChatEntry(entry);
    if (rawFolderId !== folderId) return normalized;
    chatsChanged = true;
    return normalizeChatEntry({
      ...normalized,
      folderId: '',
    });
  });

  return {
    notesChanged,
    recordingsChanged,
    chatsChanged,
  };
}

function mergeRemoteFolders(items = [], {
  notesData = {},
  recordingsData = {},
  chatsData = {},
  accountId = '',
} = {}) {
  const incoming = Array.isArray(items) ? items : [];
  const result = {
    foldersChanged: false,
    notesChanged: false,
    recordingsChanged: false,
    chatsChanged: false,
  };
  if (!incoming.length) return result;
  notesData.folders = Array.isArray(notesData.folders) ? notesData.folders : [];

  incoming.forEach((remoteRaw) => {
    const remoteId = String(remoteRaw && remoteRaw.id || '');
    if (!remoteId) return;
    const { existing, localId } = resolveRemoteLocalIdentity(notesData.folders, remoteId, accountId);
    const remote = normalizeFolderEntry({
      ...remoteRaw,
      ...buildRemoteCloudMetadata(remoteRaw, accountId),
      id: localId,
    });
    if (!remote) return;

    if (remote.deletedAt) {
      if (existing) {
        if (hasProtectedLocalCloudChange(existing)) return;
        notesData.folders = notesData.folders.filter((entry) => entry.id !== existing.id);
        result.foldersChanged = true;
        const detached = detachItemsFromFolder(existing.id, {
          notesData,
          recordingsData,
          chatsData,
        });
        result.notesChanged = result.notesChanged || detached.notesChanged;
        result.recordingsChanged = result.recordingsChanged || detached.recordingsChanged;
        result.chatsChanged = result.chatsChanged || detached.chatsChanged;
      }
      return;
    }

    if (!existing) {
      notesData.folders.push(remote);
      result.foldersChanged = true;
      return;
    }

    const existingVersion = Number.parseInt(existing.version, 10) || 1;
    const remoteVersion = Number.parseInt(remote.version, 10) || 1;
    const shouldReplace = remoteVersion > existingVersion
      || (remoteVersion === existingVersion && Number(remote.updatedAt || 0) > Number(existing.updatedAt || 0));
    if (shouldReplace) {
      const next = normalizeFolderEntry({
        ...remote,
        isCloudSynced: true,
        syncStatus: 'synced',
      });
      if (hasProtectedLocalCloudChange(existing)) return;
      const index = notesData.folders.findIndex((entry) => entry.id === existing.id);
      if (index >= 0 && next) {
        notesData.folders[index] = next;
        result.foldersChanged = true;
      }
    }
  });

  if (result.foldersChanged) {
    notesData.folders = normalizeFolderList(notesData.folders);
  }

  return result;
}

function mergeRemoteNotes(items = [], {
  notesData = {},
  closeStickyNote,
  sendStickyNoteLoad,
  accountId = '',
} = {}) {
  const incoming = Array.isArray(items) ? items : [];
  if (!incoming.length) return false;
  notesData.notes = Array.isArray(notesData.notes) ? notesData.notes : [];
  let changed = false;
  incoming.forEach((remoteRaw) => {
    const remoteId = String(remoteRaw && remoteRaw.id || '');
    if (!remoteId) return;
    const { existing, localId } = resolveRemoteLocalIdentity(notesData.notes, remoteId, accountId);
    const remote = normalizeNoteEntry({
      ...remoteRaw,
      ...buildRemoteCloudMetadata(remoteRaw, accountId),
      id: localId,
      lastModified: remoteRaw.updatedAt,
    });

    if (remote.deletedAt) {
      if (existing) {
        if (hasProtectedLocalCloudChange(existing)) return;
        notesData.notes = notesData.notes.filter((entry) => entry.id !== existing.id);
        if (typeof closeStickyNote === 'function') {
          closeStickyNote(existing.id);
        }
        changed = true;
      }
      return;
    }

    if (!existing) {
      notesData.notes.push(remote);
      changed = true;
      return;
    }

    const existingVersion = Number.parseInt(existing.version, 10) || 1;
    const remoteVersion = Number.parseInt(remote.version, 10) || 1;
    const shouldReplace = remoteVersion > existingVersion
      || (remoteVersion === existingVersion && Number(remote.updatedAt || 0) > Number(existing.updatedAt || 0));
    if (shouldReplace) {
      const next = normalizeNoteEntry({
        ...remote,
        isCloudSynced: true,
      });
      if (hasProtectedLocalCloudChange(existing)) return;
      const index = notesData.notes.findIndex((entry) => entry.id === existing.id);
      if (index >= 0) {
        notesData.notes[index] = next;
        changed = true;
        if (typeof sendStickyNoteLoad === 'function') {
          sendStickyNoteLoad(existing.id, next);
        }
      }
    }
  });

  return changed;
}

function mergeRemoteChats(items = [], {
  chatsData = {},
  accountId = '',
} = {}) {
  const incoming = Array.isArray(items) ? items : [];
  if (!incoming.length) return false;
  chatsData.chats = Array.isArray(chatsData.chats) ? chatsData.chats : [];
  let changed = false;
  incoming.forEach((remoteRaw) => {
    const remoteId = String(remoteRaw && remoteRaw.id || '');
    if (!remoteId) return;
    const { existing, localId } = resolveRemoteLocalIdentity(chatsData.chats, remoteId, accountId);
    const remote = normalizeChatEntry({
      ...remoteRaw,
      ...buildRemoteCloudMetadata(remoteRaw, accountId),
      id: localId,
    });

    if (remote.deletedAt) {
      if (existing) {
        if (hasProtectedLocalCloudChange(existing)) return;
        chatsData.chats = chatsData.chats.filter((entry) => entry.id !== existing.id);
        changed = true;
      }
      return;
    }

    if (!existing) {
      chatsData.chats.push(remote);
      changed = true;
      return;
    }

    const existingVersion = Number.parseInt(existing.version, 10) || 1;
    const remoteVersion = Number.parseInt(remote.version, 10) || 1;
    const shouldReplace = remoteVersion > existingVersion
      || (remoteVersion === existingVersion && Number(remote.updatedAt || 0) > Number(existing.updatedAt || 0));
    if (shouldReplace) {
      const next = normalizeChatEntry({
        ...remote,
        isCloudSynced: true,
        syncStatus: 'synced',
      });
      if (hasProtectedLocalCloudChange(existing)) return;
      const index = chatsData.chats.findIndex((entry) => entry.id === existing.id);
      if (index >= 0) {
        chatsData.chats[index] = next;
        changed = true;
      }
    }
  });

  return changed;
}

function markSyncEntitiesSynced(entityType, ids = [], versionMap = new Map(), {
  notesData = {},
  recordingsData = {},
  chatsData = {},
} = {}) {
  if (!Array.isArray(ids) || !ids.length) return false;
  const idSet = new Set(ids);
  const syncedAt = Date.now();
  let changed = false;
  if (entityType === 'folders') {
    notesData.folders = (notesData.folders || []).map((entry) => {
      const normalized = normalizeFolderEntry(entry);
      if (!normalized || !idSet.has(normalized.id)) return normalized;
      changed = true;
      return normalizeFolderEntry({
        ...normalized,
        cloudState: 'synced',
        syncStatus: 'synced',
        syncedAt,
        version: versionMap.get(normalized.id) || normalized.version,
      });
    }).filter(Boolean);
  } else if (entityType === 'recordings') {
    recordingsData.recordings = (recordingsData.recordings || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeRecordingEntry({
        ...entry,
        cloudState: 'synced',
        syncStatus: 'synced',
        syncedAt,
        version: versionMap.get(entry.id) || entry.version,
      });
    });
  } else if (entityType === 'notes') {
    notesData.notes = (notesData.notes || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeNoteEntry({
        ...entry,
        cloudState: 'synced',
        syncStatus: 'synced',
        syncedAt,
        version: versionMap.get(entry.id) || entry.version,
      });
    });
  } else if (entityType === 'chats') {
    chatsData.chats = (chatsData.chats || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeChatEntry({
        ...entry,
        cloudState: 'synced',
        syncStatus: 'synced',
        syncedAt,
        version: versionMap.get(entry.id) || entry.version,
      });
    });
  }
  return changed;
}

function markSyncEntitiesFailed(entityType, ids = [], {
  notesData = {},
  recordingsData = {},
  chatsData = {},
} = {}) {
  if (!Array.isArray(ids) || !ids.length) return false;
  const idSet = new Set(ids);
  let changed = false;
  if (entityType === 'folders') {
    notesData.folders = (notesData.folders || []).map((entry) => {
      const normalized = normalizeFolderEntry(entry);
      if (!normalized || !idSet.has(normalized.id)) return normalized;
      changed = true;
      return normalizeFolderEntry({ ...normalized, cloudState: 'failed', syncStatus: 'failed' });
    }).filter(Boolean);
  } else if (entityType === 'recordings') {
    recordingsData.recordings = (recordingsData.recordings || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeRecordingEntry({ ...entry, cloudState: 'failed', syncStatus: 'failed' });
    });
  } else if (entityType === 'notes') {
    notesData.notes = (notesData.notes || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeNoteEntry({ ...entry, cloudState: 'failed', syncStatus: 'failed' });
    });
  } else if (entityType === 'chats') {
    chatsData.chats = (chatsData.chats || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeChatEntry({ ...entry, cloudState: 'failed', syncStatus: 'failed' });
    });
  }
  return changed;
}

function updateLocalSyncV2Entity(entityType, localId, updater, {
  notesData = {},
  recordingsData = {},
  chatsData = {},
} = {}) {
  const specs = {
    folders: { owner: notesData, key: 'folders', normalize: normalizeFolderEntry },
    recordings: { owner: recordingsData, key: 'recordings', normalize: normalizeRecordingEntry },
    transcripts: {
      owner: recordingsData,
      key: 'recordings',
      normalize: normalizeRecordingEntry,
      virtual: true,
    },
    notes: { owner: notesData, key: 'notes', normalize: normalizeNoteEntry },
    chats: { owner: chatsData, key: 'chats', normalize: normalizeChatEntry },
  };
  const spec = specs[entityType];
  if (!spec || typeof updater !== 'function') return false;
  const list = Array.isArray(spec.owner[spec.key]) ? spec.owner[spec.key] : [];
  const index = list.findIndex((item) => item && (spec.virtual
    ? String(item.transcriptId || item.id) === String(localId) || item.id === localId || item.cloudRemoteId === localId
    : item.id === localId));
  if (index < 0) return false;
  const currentRecording = spec.normalize(list[index]);
  const current = spec.virtual ? {
    id: currentRecording.id,
    transcriptId: currentRecording.transcriptId || currentRecording.id,
    recordingId: currentRecording.id,
    transcript: currentRecording.transcript || '',
    version: currentRecording.version,
    updatedAt: currentRecording.updatedAt,
    localRevision: currentRecording.localRevision,
    cloudPolicy: currentRecording.cloudPolicy,
    cloudState: currentRecording.cloudState,
    syncStatus: currentRecording.syncStatus,
    syncAccountId: currentRecording.syncAccountId,
    cloudRemoteId: currentRecording.cloudRemoteId,
    isCloudSynced: currentRecording.isCloudSynced,
  } : currentRecording;
  const nextInput = updater(current);
  if (!nextInput) return false;
  const next = spec.virtual
    ? spec.normalize({
      ...currentRecording,
      ...nextInput,
      id: currentRecording.id,
      transcriptId: nextInput.id || nextInput.transcriptId || currentRecording.transcriptId,
      transcript: nextInput.transcript || nextInput.text || '',
    })
    : spec.normalize(nextInput);
  if (!next) return false;
  list[index] = next;
  spec.owner[spec.key] = list;
  return true;
}

function applySyncV2PushResult(pushPayloadResult = {}, chunk = [], {
  cloudSyncStore,
  runLocalStateTransaction,
  notesData = {},
  recordingsData = {},
  chatsData = {},
  persistSyncEntityStores: saveEntityStores,
  upsertPendingSyncConflict,
  emitSyncStatus,
} = {}) {
  if (!cloudSyncStore) return;
  const entriesByMutationId = new Map((Array.isArray(chunk) ? chunk : [])
    .map((candidate) => [candidate.entry.mutationId, candidate.entry]));
  const results = Array.isArray(pushPayloadResult.results) ? pushPayloadResult.results : [];
  const changes = { folders: false, recordings: false, transcripts: false, notes: false, chats: false };

  const apply = () => {
    for (const result of results) {
      const entry = entriesByMutationId.get(result && result.mutationId);
      if (!entry) continue;
      const binding = cloudSyncStore.getBindingForLocal(entry.entityType, entry.localId);
      if (!binding || binding.accountId !== entry.accountId) continue;

      if (result.status === 'applied' || result.status === 'noop') {
        const canonicalVersion = Math.max(0, Number(result.canonicalVersion || result.canonicalItem?.version || 0));
        const localItem = getLocalEntityItem(entry.entityType, entry.localId, {
          notesData,
          recordingsData,
          chatsData,
        });
        const localMatchesAcknowledgedRevision = localItem
          && Number(localItem.localRevision || 1) === Number(entry.localRevision || 1);
        if (entry.operation === 'delete') {
          if (localItem) {
            changes[entry.entityType] = updateLocalSyncV2Entity(
              entry.entityType,
              entry.localId,
              (current) => ({
                ...current,
                isCloudSynced: false,
                cloudPolicy: 'paused',
                cloudState: 'local-only',
                syncStatus: 'synced',
                syncAccountId: '',
                cloudRemoteId: '',
                syncedAt: null,
                localRevision: Math.max(Number(current.localRevision || 1), Number(entry.localRevision || 1)),
              }),
              { notesData, recordingsData, chatsData },
            ) || changes[entry.entityType];
          }
          if (typeof cloudSyncStore.removeBinding === 'function') {
            cloudSyncStore.removeBinding(entry.entityType, entry.localId);
          }
          cloudSyncStore.acknowledgeMutation(entry.mutationId);
          continue;
        }
        if (entry.operation !== 'delete' && localMatchesAcknowledgedRevision) {
          changes[entry.entityType] = updateLocalSyncV2Entity(
            entry.entityType,
            entry.localId,
            (current) => ({
              ...current,
              ...(result.canonicalItem && typeof result.canonicalItem === 'object' ? result.canonicalItem : {}),
              id: entry.localId,
              cloudRemoteId: binding.remoteId,
              syncAccountId: binding.accountId,
              cloudPolicy: 'enabled',
              cloudState: 'synced',
              isCloudSynced: true,
              syncStatus: 'synced',
              syncedAt: Date.now(),
              localRevision: current.localRevision,
              version: canonicalVersion || current.version,
            }),
            { notesData, recordingsData, chatsData },
          ) || changes[entry.entityType];
        }
        const hasNewerLocalRevision = Number(binding.dirtyRevision || 0) > Number(entry.localRevision || 0)
          || (localItem && Number(localItem.localRevision || 1) > Number(entry.localRevision || 1));
        cloudSyncStore.upsertBinding({
          accountId: binding.accountId,
          entityType: entry.entityType,
          localId: entry.localId,
          remoteId: binding.remoteId,
          policy: binding.policy,
          syncState: hasNewerLocalRevision ? 'pending' : 'synced',
          acknowledgedVersion: canonicalVersion,
          observedVersion: canonicalVersion,
          dirtyRevision: Math.max(Number(binding.dirtyRevision || 0), Number(entry.localRevision || 0)),
        });
        cloudSyncStore.acknowledgeMutation(entry.mutationId);
        cloudSyncStore.rebasePendingMutations(
          binding.accountId,
          entry.entityType,
          entry.localId,
          canonicalVersion,
        );
        continue;
      }

      if (result.status === 'conflict') {
        cloudSyncStore.setBindingSyncState(entry.entityType, entry.localId, 'conflict');
        changes[entry.entityType] = updateLocalSyncV2Entity(
          entry.entityType,
          entry.localId,
          (current) => ({ ...current, cloudState: 'conflict', syncStatus: 'failed' }),
          { notesData, recordingsData, chatsData },
        ) || changes[entry.entityType];
        if (typeof upsertPendingSyncConflict === 'function') {
          upsertPendingSyncConflict({
            ...result,
            localId: entry.localId,
            entityId: String(result.entityId || binding.remoteId || entry.localId),
            clientVersion: Number(result.clientVersion || entry.baseVersion + 1),
            serverVersion: Number(result.serverVersion || result.serverPayload?.version || 0),
            createdAt: Date.now(),
          });
        }
        continue;
      }

      cloudSyncStore.recordMutationFailure(entry.mutationId, result.reason || result.code || 'rejected');
      cloudSyncStore.setBindingSyncState(entry.entityType, entry.localId, 'failed');
      changes[entry.entityType] = updateLocalSyncV2Entity(
        entry.entityType,
        entry.localId,
        (current) => ({ ...current, cloudState: 'failed', syncStatus: 'failed' }),
        { notesData, recordingsData, chatsData },
      ) || changes[entry.entityType];
    }

    if (typeof saveEntityStores === 'function') saveEntityStores(changes);
  };

  if (typeof runLocalStateTransaction === 'function') runLocalStateTransaction(apply);
  else apply();

  const rejected = results.filter((result) => result && result.status === 'rejected');
  if (rejected.length && typeof emitSyncStatus === 'function') {
    emitSyncStatus({
      level: 'error',
      code: 'SYNC_MUTATION_REJECTED',
      message: String(rejected[0].reason || rejected[0].code || 'A cloud mutation was rejected.'),
    });
  }
}

function persistSyncEntityStores(changeFlags = {}, {
  persistNotesData,
  persistRecordingsData,
  persistChatsData,
} = {}) {
  if ((changeFlags.recordings || changeFlags.transcripts) && typeof persistRecordingsData === 'function') {
    persistRecordingsData({ triggerSync: false });
  }
  if ((changeFlags.notes || changeFlags.folders) && typeof persistNotesData === 'function') {
    persistNotesData({ triggerSync: false });
  }
  if (changeFlags.chats && typeof persistChatsData === 'function') {
    persistChatsData({ triggerSync: false });
  }
}

function markAllCloudSyncItemsFailed({
  notesData = {},
  recordingsData = {},
  chatsData = {},
  persistNotesData,
  persistRecordingsData,
  persistChatsData,
  activeAccountId = '',
} = {}) {
  const belongsToActiveAccount = (entry) => !activeAccountId
    || String(entry && entry.syncAccountId || '') === String(activeAccountId);
  notesData.folders = (notesData.folders || []).map((entry) => {
    const normalized = normalizeFolderEntry(entry);
    if (normalized && normalized.isCloudSynced && belongsToActiveAccount(normalized)) {
      return normalizeFolderEntry({
        ...normalized,
        syncStatus: 'failed',
      });
    }
    return normalized;
  }).filter(Boolean);
  recordingsData.recordings = (recordingsData.recordings || []).map((entry) => {
    if (entry.isCloudSynced && belongsToActiveAccount(entry)) {
      return normalizeRecordingEntry({
        ...entry,
        syncStatus: 'failed',
      });
    }
    return entry;
  });
  notesData.notes = (notesData.notes || []).map((entry) => {
    const normalized = normalizeNoteEntry(entry);
    if (normalized.isCloudSynced && belongsToActiveAccount(normalized)) {
      return normalizeNoteEntry({
        ...normalized,
        syncStatus: 'failed',
      });
    }
    return normalized;
  });
  chatsData.chats = (chatsData.chats || []).map((entry) => {
    if (entry.isCloudSynced && belongsToActiveAccount(entry)) {
      return normalizeChatEntry({
        ...entry,
        syncStatus: 'failed',
      });
    }
    return entry;
  });
  if (typeof persistNotesData === 'function') {
    persistNotesData({ triggerSync: false });
  }
  if (typeof persistRecordingsData === 'function') {
    persistRecordingsData({ triggerSync: false });
  }
  if (typeof persistChatsData === 'function') {
    persistChatsData({ triggerSync: false });
  }
}

function getSyncIntervalMs({
  intervalMs,
  defaultIntervalMs,
  minMs,
  maxMs,
} = {}) {
  const fallback = Number(defaultIntervalMs);
  const raw = Number(intervalMs || fallback);
  const safeDefault = Number.isFinite(fallback) ? fallback : 0;
  if (!Number.isFinite(raw)) return safeDefault;
  return Math.max(minMs, Math.min(maxMs, Math.floor(raw)));
}

function getSyncEntityItems(entityType, {
  notesData = {},
  recordingsData = {},
  chatsData = {},
} = {}) {
  if (entityType === 'folders') return notesData.folders || [];
  if (entityType === 'recordings') return recordingsData.recordings || [];
  if (entityType === 'transcripts') {
    return (recordingsData.recordings || []).map((recording) => ({
      id: recording.transcriptId || recording.id,
      transcriptId: recording.transcriptId || recording.id,
      recordingId: recording.id,
      transcript: recording.transcript || '',
      // The server stores a transcript's words in `text`.
      text: recording.transcript || '',
      version: recording.version,
      updatedAt: recording.updatedAt,
      localRevision: recording.localRevision,
      cloudPolicy: recording.cloudPolicy,
      cloudState: recording.cloudState,
      syncStatus: recording.syncStatus,
      syncAccountId: recording.syncAccountId,
      cloudRemoteId: recording.cloudRemoteId,
      isCloudSynced: recording.isCloudSynced,
    }));
  }
  if (entityType === 'notes') return notesData.notes || [];
  if (entityType === 'chats') return chatsData.chats || [];
  return [];
}

function getLocalEntityItem(entityType, entityId, stores = {}) {
  if (!entityId) return null;
  return getSyncEntityItems(entityType, stores).find((entry) => entry.id === entityId) || null;
}

function getPendingDeleteMap(entityType, pendingDeletes = {}) {
  return new Map((pendingDeletes && pendingDeletes[entityType] || [])
    .filter((entry) => entry && typeof entry.id === 'string' && entry.id)
    .map((entry) => [entry.id, entry]));
}

function buildSyncItemForOutbox(entityType, outboxEntry = {}, {
  pendingDeletes = {},
  stores = {},
  activeAccountId = '',
} = {}) {
  const pendingDelete = getPendingDeleteMap(entityType, pendingDeletes).get(outboxEntry.id);
  if (pendingDelete) {
    return buildDeletedItem(pendingDelete);
  }
  const localItem = getLocalEntityItem(entityType, outboxEntry.id, stores);
  if (!localItem
    || localItem.isCloudSynced !== true
    || !activeAccountId
    || String(localItem.syncAccountId || '') !== String(activeAccountId)
    || localItem.cloudPolicy === 'paused'
    || localItem.cloudState === 'paused') {
    return null;
  }
  return {
    ...localItem,
    id: localItem.cloudRemoteId || localItem.id,
    updatedAt: normalizeSyncUpdatedAt(localItem),
  };
}

function refreshSyncOutboxFromLocalState({
  syncState = {},
  stores = {},
  addSyncOutboxItem: queueSyncOutboxItem,
  persistSyncState: saveSyncState,
  entityTypes = SYNC_ENTITY_TYPES,
  activeAccountId = '',
} = {}) {
  let changed = false;
  for (const entityType of entityTypes) {
    for (const item of getSyncEntityItems(entityType, stores)) {
      if (!shouldQueueLocalSyncItem(item, { activeAccountId })) continue;
      const beforeLength = (syncState.outbox && syncState.outbox[entityType] || []).length;
      if (typeof queueSyncOutboxItem === 'function') {
        queueSyncOutboxItem(entityType, {
          id: item.id,
          updatedAt: normalizeSyncUpdatedAt(item),
          version: Number.parseInt(item.version, 10) || 1,
        }, { persist: false });
      }
      const afterLength = (syncState.outbox && syncState.outbox[entityType] || []).length;
      changed = changed || afterLength !== beforeLength;
    }
  }
  if (changed && typeof saveSyncState === 'function') {
    saveSyncState();
  }
}

function buildSyncPushChunks({
  syncState = {},
  stores = {},
  refreshSyncOutboxFromLocalState: refreshOutbox,
  removeSyncOutboxByIds: removeOutboxItems,
  persistSyncState: saveSyncState,
  maxItems = 0,
  maxBytes = 0,
  entityTypes = SYNC_ENTITY_TYPES,
  activeAccountId = '',
} = {}) {
  if (typeof refreshOutbox === 'function') {
    refreshOutbox();
  }
  const candidates = [];
  syncState.outbox = normalizeSyncOutbox(syncState.outbox);
  for (const entityType of entityTypes) {
    const entries = normalizePendingDeleteList(syncState.outbox && syncState.outbox[entityType]);
    syncState.outbox[entityType] = entries;
    for (const entry of entries) {
      const item = buildSyncItemForOutbox(entityType, entry, {
        pendingDeletes: syncState.pendingDeletes,
        stores,
        activeAccountId,
      });
      if (item) {
        candidates.push({ entityType, item });
      } else if (typeof removeOutboxItems === 'function') {
        removeOutboxItems(entityType, [entry.id], { persist: false });
      }
    }
  }
  if (typeof saveSyncState === 'function') {
    saveSyncState();
  }

  const chunks = [];
  let current = emptySyncPushPayload();
  let currentCount = 0;

  for (const candidate of candidates) {
    const next = {
      ...current,
      [candidate.entityType]: [...current[candidate.entityType], candidate.item],
    };
    const nextCount = currentCount + 1;
    const tooManyItems = currentCount > 0 && maxItems > 0 && nextCount > maxItems;
    const tooManyBytes = currentCount > 0 && maxBytes > 0 && getPayloadByteLength(next) > maxBytes;
    if (tooManyItems || tooManyBytes) {
      chunks.push(current);
      current = emptySyncPushPayload();
      currentCount = 0;
    }
    current[candidate.entityType].push(candidate.item);
    currentCount += 1;
  }

  if (currentCount > 0) {
    chunks.push(current);
  }
  return chunks;
}

function emptySyncPushPayload() {
  return {
    folders: [],
    recordings: [],
    transcripts: [],
    notes: [],
    chats: [],
  };
}

function getPayloadByteLength(payload) {
  try {
    return Buffer.byteLength(JSON.stringify(payload), 'utf8');
  } catch (_error) {
    return Number.POSITIVE_INFINITY;
  }
}

function getResultIds(resultGroup = {}, entityType) {
  return Array.isArray(resultGroup && resultGroup[entityType])
    ? resultGroup[entityType].map((entry) => entry && entry.id).filter(Boolean)
    : [];
}

function getResultVersionMap(resultGroup = {}, entityType) {
  const versionMap = new Map();
  const entries = Array.isArray(resultGroup && resultGroup[entityType]) ? resultGroup[entityType] : [];
  for (const entry of entries) {
    if (entry && typeof entry.id === 'string' && entry.id) {
      const version = Number.parseInt(entry.version, 10);
      if (Number.isFinite(version) && version > 0) {
        versionMap.set(entry.id, version);
      }
    }
  }
  return versionMap;
}

function applyPushResultToLocalState(pushPayloadResult = {}, {
  entityTypes = SYNC_ENTITY_TYPES,
  markSyncEntitiesSynced: markSynced,
  removeSyncOutboxByIds: removeOutboxItems,
  removePendingDeleteByIds: removePendingDeletes,
  markSyncEntitiesFailed: markFailed,
  persistSyncState: saveSyncState,
  persistSyncEntityStores: saveEntityStores,
  emitSyncStatus,
} = {}) {
  const applied = pushPayloadResult.applied || {};
  const noop = pushPayloadResult.noop || {};
  const rejected = pushPayloadResult.rejected || {};
  const changes = { folders: false, recordings: false, notes: false, chats: false };
  const rejectedMessages = [];

  for (const entityType of entityTypes) {
    const acknowledgedIds = [
      ...getResultIds(applied, entityType),
      ...getResultIds(noop, entityType),
    ];
    const versionMap = new Map([
      ...getResultVersionMap(applied, entityType),
      ...getResultVersionMap(noop, entityType),
    ]);
    if (acknowledgedIds.length) {
      if (typeof markSynced === 'function') {
        changes[entityType] = markSynced(entityType, acknowledgedIds, versionMap) || changes[entityType];
      }
      if (typeof removeOutboxItems === 'function') {
        removeOutboxItems(entityType, acknowledgedIds, { persist: false });
      }
      if (typeof removePendingDeletes === 'function') {
        removePendingDeletes(entityType, acknowledgedIds);
      }
    }

    const rejectedEntries = Array.isArray(rejected && rejected[entityType]) ? rejected[entityType] : [];
    const rejectedIds = rejectedEntries.map((entry) => entry && entry.id).filter(Boolean);
    if (rejectedIds.length) {
      if (typeof markFailed === 'function') {
        changes[entityType] = markFailed(entityType, rejectedIds) || changes[entityType];
      }
      if (typeof removeOutboxItems === 'function') {
        removeOutboxItems(entityType, rejectedIds, { persist: false });
      }
      rejectedMessages.push(...rejectedEntries.map((entry) => entry.message || `${entityType} item was rejected by cloud sync.`));
    }
  }

  if (typeof saveSyncState === 'function') {
    saveSyncState();
  }
  if (typeof saveEntityStores === 'function') {
    saveEntityStores(changes);
  }

  if (rejectedMessages.length && typeof emitSyncStatus === 'function') {
    emitSyncStatus({
      level: 'error',
      code: 'SYNC_FAILED',
      message: rejectedMessages[0],
    });
  }
}

async function resolveSyncConflict(conflict = {}, resolution, {
  readAuthJwtWithAutoRefresh,
  getLocalEntityItem: findLocalEntityItem,
  requestJson,
  backendBaseUrl = '',
  cloudSyncStore = null,
  getActiveAccountId = () => '',
  runLocalStateTransaction,
  notesData = {},
  recordingsData = {},
  chatsData = {},
  persistSyncEntityStores,
} = {}) {
  const entityType = conflict.entityType;
  const entityId = conflict.entityId;
  if (!['folders', 'recordings', 'notes', 'transcripts', 'chats'].includes(entityType) || !entityId) {
    return;
  }

  if (typeof readAuthJwtWithAutoRefresh !== 'function') {
    throw new Error('Not authenticated');
  }
  const jwt = await readAuthJwtWithAutoRefresh();
  if (!jwt) {
    throw new Error('Not authenticated');
  }

  const accountId = String(getActiveAccountId() || '').trim();
  const binding = cloudSyncStore && accountId && typeof cloudSyncStore.getBindingForRemote === 'function'
    ? cloudSyncStore.getBindingForRemote(accountId, entityType, entityId)
    : null;
  const localId = conflict.localId || (binding && binding.localId) || entityId;
  const localItem = typeof findLocalEntityItem === 'function'
    ? findLocalEntityItem(entityType, localId)
    : null;

  // Paused divergence conflicts are intentionally local records: there is no
  // server conflict row to address until the user chooses a side.
  if (String(conflict.conflictId || '').startsWith('paused:')) {
    if (resolution === 'client_wins') {
      if (!localItem || !cloudSyncStore || !accountId) throw new Error('Local item not found for conflict resolution');
      const currentBinding = cloudSyncStore.getBindingForLocal(entityType, localId);
      const remoteId = currentBinding && currentBinding.remoteId ? currentBinding.remoteId : entityId;
      const revision = Math.max(1, Number(localItem.localRevision || 1));
      const mutationId = createMutationId({ accountId, entityType, localId, localRevision: revision, operation: 'upsert' });
      cloudSyncStore.queueMutation({
        mutationId,
        accountId,
        entityType,
        localId,
        localRevision: revision,
        baseVersion: Number(currentBinding && currentBinding.acknowledgedVersion || conflict.serverVersion || 0),
        operation: 'upsert',
        payload: buildRemotePayload(localItem, remoteId, { cloudSyncStore, accountId }),
      });
      cloudSyncStore.setBindingSyncState(entityType, localId, 'pending');
      return { status: 'queued', conflictId: conflict.conflictId, entityType, entityId };
    }
    const canonical = conflict.serverPayload && typeof conflict.serverPayload === 'object'
      ? conflict.serverPayload
      : null;
    if (!canonical || !localItem) throw new Error('Canonical paused content is unavailable');
    const applyLocal = () => {
      updateLocalSyncV2Entity(entityType, localId, (current) => ({
        ...current,
        ...canonical,
        id: localId,
        cloudRemoteId: (binding && binding.remoteId) || current.cloudRemoteId,
        syncAccountId: accountId,
        cloudPolicy: 'paused',
        cloudState: 'paused',
        syncStatus: 'synced',
        syncedAt: Date.now(),
        localRevision: current.localRevision,
      }), { notesData, recordingsData, chatsData });
      if (binding) {
        cloudSyncStore.upsertBinding({
          ...binding,
          policy: 'paused',
          syncState: 'paused',
          acknowledgedVersion: Number(conflict.serverVersion || canonical.version || 0),
          observedVersion: Number(conflict.serverVersion || canonical.version || 0),
          observedPayload: canonical,
          dirtyRevision: Number(localItem.localRevision || 1),
        });
        for (const outbox of cloudSyncStore.listOutbox(accountId)) {
          if (outbox.entityType === entityType && outbox.localId === localId) cloudSyncStore.acknowledgeMutation(outbox.mutationId);
        }
      }
      if (typeof persistSyncEntityStores === 'function') persistSyncEntityStores({ [entityType]: true });
    };
    if (typeof runLocalStateTransaction === 'function') runLocalStateTransaction(applyLocal); else applyLocal();
    return { status: 'resolved', conflictId: conflict.conflictId, entityType, entityId };
  }

  const payload = {
    resolution,
    expectedServerVersion: Number(conflict.serverVersion || 0),
  };

  if (resolution === 'client_wins') {
    if (!localItem) {
      throw new Error('Local item not found for conflict resolution');
    }
    payload.item = buildRemotePayload(localItem, entityId, { cloudSyncStore, accountId });
  }

  if (typeof requestJson !== 'function') {
    throw new Error('Sync conflict resolution is unavailable');
  }
  const result = await requestJson({
    targetUrl: `${backendBaseUrl}/api/v2/sync/conflicts/${encodeURIComponent(conflict.conflictId)}/resolve`,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
    body: payload,
  });

  if (result.statusCode < 200 || result.statusCode >= 300) {
    const message = result.payload && result.payload.error
      ? result.payload.error
      : `Conflict resolution failed (${result.statusCode})`;
    throw new Error(message);
  }
  const canonical = result.payload && result.payload.canonicalItem;
  const canonicalVersion = Number(result.payload && result.payload.canonicalVersion || (canonical && canonical.version) || conflict.serverVersion || 0);
  if (canonical && localItem) {
    const applyCanonical = () => {
      updateLocalSyncV2Entity(entityType, localId, (current) => ({
        ...current,
        ...canonical,
        id: localId,
        cloudRemoteId: (binding && binding.remoteId) || current.cloudRemoteId,
        syncAccountId: accountId || current.syncAccountId,
        cloudPolicy: current.cloudPolicy || 'enabled',
        cloudState: 'synced',
        syncStatus: 'synced',
        syncedAt: Date.now(),
        localRevision: current.localRevision,
        version: canonicalVersion || current.version,
      }), { notesData, recordingsData, chatsData });
      if (binding && cloudSyncStore) {
        cloudSyncStore.upsertBinding({
          ...binding,
          syncState: 'synced',
          acknowledgedVersion: canonicalVersion,
          observedVersion: canonicalVersion,
          observedPayload: canonical,
          dirtyRevision: Number(localItem.localRevision || 1),
        });
        for (const outbox of cloudSyncStore.listOutbox(accountId)) {
          if (outbox.entityType === entityType && outbox.localId === localId) cloudSyncStore.acknowledgeMutation(outbox.mutationId);
        }
      }
      if (typeof persistSyncEntityStores === 'function') persistSyncEntityStores({ [entityType]: true });
    };
    if (typeof runLocalStateTransaction === 'function') runLocalStateTransaction(applyCanonical); else applyCanonical();
  }
  return result.payload;
}

async function promptAndResolveConflict(conflict = {}, {
  dialog,
  emitSyncStatus,
  resolveSyncConflict: resolveConflict,
  removePendingSyncConflict: removeConflict,
} = {}) {
  const normalized = normalizeRemoteConflict(conflict);
  if (!normalized.entityType || !normalized.entityId) {
    return null;
  }

  if (typeof emitSyncStatus === 'function') {
    emitSyncStatus({
      level: 'warning',
      message: `Sync conflict detected for ${normalized.entityType}:${normalized.entityId}`,
    });
  }

  if (!dialog || typeof dialog.showMessageBox !== 'function') {
    return null;
  }
  const response = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Keep Local', 'Keep Cloud', 'Resolve Later'],
    defaultId: 2,
    cancelId: 2,
    title: 'Sync Conflict',
    message: `Conflict detected for ${normalized.entityType} (${normalized.entityId.slice(0, 8)}...).`,
    detail: 'Choose which version to keep. Keep Local overwrites cloud. Keep Cloud accepts server data.',
    noLink: true,
  });

  if (response.response === 2) {
    return null;
  }

  const resolution = response.response === 0 ? 'client_wins' : 'server_wins';
  if (typeof resolveConflict === 'function') {
    await resolveConflict(normalized, resolution);
  }
  if (typeof removeConflict === 'function') {
    removeConflict(normalized.entityType, normalized.entityId);
  }
  if (typeof emitSyncStatus === 'function') {
    emitSyncStatus({
      level: 'warning',
      message: `Conflict resolved (${resolution.replace('_', ' ')}) for ${normalized.entityType}.`,
    });
  }
  return resolution;
}

async function runSyncCycle({
  shouldRunSync: canRunSync,
  getSyncBackoffUntil,
  scheduleSyncRun,
  getSyncInFlight,
  setSyncInFlight,
  getSyncRerunRequested,
  setSyncRerunRequested,
  emitSyncStart,
  emitSyncEnd,
  hasStoredAuthJwt,
  readAuthJwtWithAutoRefresh,
  emitSyncStatus,
  buildSyncPushChunks: buildPushChunks,
  buildSyncV2PushChunks: buildV2PushChunks,
  applySyncV2PushResult: applyV2PushResult,
  reconcileSyncV2Outbox: reconcileV2Outbox,
  persistSyncV2Cursors: persistV2Cursors,
  discoverSyncV2: discoverV2 = discoverSyncV2Capabilities,
  requestJson,
  backendBaseUrl = '',
  scheduleSyncRateLimitRetry: scheduleRateLimitRetry,
  applyPushResultToLocalState: applyPushResult,
  getSyncState,
  persistSyncState: saveSyncState,
  runLocalStateTransaction,
  syncPullLimit,
  mergeRemoteFolders: mergeFolders,
  mergeRemoteRecordings: mergeRecordings,
  mergeRemoteTranscripts: mergeTranscripts,
  mergeRemoteNotes: mergeNotes,
  mergeRemoteChats: mergeChats,
  persistRecordingsData,
  persistNotesData,
  persistChatsData,
  replacePendingSyncConflicts: replaceConflicts,
  shouldPromptConflict,
  promptAndResolveConflict: promptResolveConflict,
  markAllCloudSyncItemsFailed: markAllFailed,
  classifySyncError: classifyError = classifySyncError,
  entityTypes = SYNC_ENTITY_TYPES,
  getSyncEpoch = () => 0,
  getActiveAccountId = () => '',
} = {}) {
  if (typeof canRunSync === 'function' && !canRunSync()) {
    return;
  }

  const syncBackoffUntil = typeof getSyncBackoffUntil === 'function' ? Number(getSyncBackoffUntil() || 0) : 0;
  if (Date.now() < syncBackoffUntil) {
    if (typeof scheduleSyncRun === 'function') {
      scheduleSyncRun(syncBackoffUntil - Date.now());
    }
    return;
  }

  if (typeof getSyncInFlight === 'function' && getSyncInFlight()) {
    if (typeof setSyncRerunRequested === 'function') {
      setSyncRerunRequested(true);
    }
    return;
  }
  if (typeof setSyncInFlight === 'function') {
    setSyncInFlight(true);
  }
  if (typeof emitSyncStart === 'function') {
    emitSyncStart();
  }

  const capturedSyncEpoch = Number(getSyncEpoch());
  const capturedAccountId = String(getActiveAccountId() || '');
  const isCurrentSyncContext = () => (
    Number(getSyncEpoch()) === capturedSyncEpoch
    && String(getActiveAccountId() || '') === capturedAccountId
  );

  try {
    const hadJwtBeforeRefresh = typeof hasStoredAuthJwt === 'function' && hasStoredAuthJwt();
    const jwt = typeof readAuthJwtWithAutoRefresh === 'function'
      ? await readAuthJwtWithAutoRefresh()
      : '';
    if (!isCurrentSyncContext()) return;
    if (!jwt) {
      if (typeof emitSyncStatus === 'function') {
        emitSyncStatus({
          level: 'warning',
          code: hadJwtBeforeRefresh ? 'AUTH_EXPIRED' : 'AUTH_REQUIRED',
          message: hadJwtBeforeRefresh
            ? 'You have been logged out. Sign in to resume cloud sync.'
            : 'Sign in to enable cloud sync.',
        });
      }
      return;
    }

    const capabilities = await discoverV2({ requestJson, backendBaseUrl, jwt });
    if (!isCurrentSyncContext()) return;
    const syncState = typeof getSyncState === 'function' ? getSyncState() : {};
    syncState.v2CapabilityCheckedAt = Date.now();
    syncState.v2CapabilitySupported = capabilities.supported === true;
    syncState.v2ProtocolVersion = Number(capabilities.protocolVersion || 0);
    if (typeof saveSyncState === 'function') saveSyncState();
    if (!capabilities.supported) {
      if (typeof emitSyncStatus === 'function') {
        emitSyncStatus({
          level: 'warning',
          code: 'SYNC_V2_REQUIRED',
          message: 'Cloud sync is paused because the server does not support safe account-scoped sync v2.',
        });
      }
      return;
    }

    const pullSince = Number(syncState.lastPullSince || 0);
    const pullCursors = normalizeSyncCursorMap(syncState.pullCursors);
    const pullQuery = `cursors=${encodeURIComponent(JSON.stringify(pullCursors))}&limit=${syncPullLimit}&since=${encodeURIComponent(String(pullSince))}`;
    const pullResult = await requestJson({
      targetUrl: `${backendBaseUrl}/api/v2/sync/pull?${pullQuery}`,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
    });

    if (!isCurrentSyncContext()) return;

    if (pullResult.statusCode === 429) {
      if (typeof scheduleRateLimitRetry === 'function') {
        scheduleRateLimitRetry(pullResult, 'pull');
      }
      return;
    }

    if (pullResult.statusCode < 200 || pullResult.statusCode >= 300) {
      throw new Error((pullResult.payload && pullResult.payload.error) || `Sync pull failed (${pullResult.statusCode})`);
    }

    const pulled = pullResult.payload || {};
    let folderMergeResult = {};
    let recordingsChanged = false;
    let transcriptsChanged = false;
    let notesChanged = false;
    let chatsChanged = false;
    const applyPullPage = () => {
      const pulledFolders = Array.isArray(pulled.folders)
        ? pulled.folders
        : (Array.isArray(pulled.spaces) ? pulled.spaces : []);
      folderMergeResult = typeof mergeFolders === 'function' ? mergeFolders(pulledFolders) : {};
      recordingsChanged = typeof mergeRecordings === 'function' && mergeRecordings(pulled.recordings || []);
      transcriptsChanged = typeof mergeTranscripts === 'function' && mergeTranscripts(pulled.transcripts || []);
      notesChanged = typeof mergeNotes === 'function' && mergeNotes(pulled.notes || []);
      chatsChanged = typeof mergeChats === 'function' && mergeChats(pulled.chats || []);

      if ((recordingsChanged || transcriptsChanged || folderMergeResult.recordingsChanged) && typeof persistRecordingsData === 'function') {
        persistRecordingsData({ triggerSync: false });
      }
      if ((notesChanged || folderMergeResult.foldersChanged || folderMergeResult.notesChanged)
        && typeof persistNotesData === 'function') {
        persistNotesData({ triggerSync: false });
      }
      if ((chatsChanged || folderMergeResult.chatsChanged) && typeof persistChatsData === 'function') {
        persistChatsData({ triggerSync: false });
      }

      syncState.lastPullSince = Number(pulled.nextSince || pullSince || 0);
      syncState.pullCursors = normalizeSyncCursorMap(pulled.cursors || pullCursors);
      if (typeof persistV2Cursors === 'function') persistV2Cursors(syncState.pullCursors);
      if (typeof saveSyncState === 'function') saveSyncState();
    };
    if (typeof runLocalStateTransaction === 'function') runLocalStateTransaction(applyPullPage);
    else applyPullPage();

    const conflicts = Array.isArray(pulled.conflicts) ? pulled.conflicts.map((entry) => normalizeRemoteConflict(entry)) : [];
    if (typeof replaceConflicts === 'function') {
      replaceConflicts(conflicts);
    }
    if (conflicts.length && typeof emitSyncStatus === 'function') {
      emitSyncStatus({
        level: 'warning',
        code: 'SYNC_CONFLICT',
        message: `${conflicts.length} sync conflict${conflicts.length === 1 ? '' : 's'} need attention.`,
      });
    }
    for (const conflict of conflicts) {
      if (typeof shouldPromptConflict === 'function' && shouldPromptConflict(conflict)) {
        if (typeof promptResolveConflict === 'function') {
          await promptResolveConflict(conflict);
        }
      }
    }

    const hasMorePullPages = hasMoreSyncV2PullPages(pulled, syncPullLimit);
    if (!syncState.v2InitialPullComplete) {
      syncState.v2InitialPullComplete = !hasMorePullPages;
      if (typeof saveSyncState === 'function') saveSyncState();
    }
    if (!syncState.v2InitialPullComplete) {
      if (typeof scheduleSyncRun === 'function') scheduleSyncRun(500);
      return;
    }

    if (typeof reconcileV2Outbox === 'function') reconcileV2Outbox();
    const pushChunks = typeof buildV2PushChunks === 'function'
      ? buildV2PushChunks()
      : (typeof buildPushChunks === 'function' ? buildPushChunks() : []);
    for (const pushChunk of pushChunks) {
      const mutations = Array.isArray(pushChunk)
        ? pushChunk.map((candidate) => candidate.mutation)
        : [];
      if (!mutations.length) continue;
      const pushResult = await requestJson({
        targetUrl: `${backendBaseUrl}/api/v2/sync/push`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${jwt}`,
          'X-Escribolt-Sync-Version': '2',
        },
        body: { mutations },
      });
      if (!isCurrentSyncContext()) return;
      if (pushResult.statusCode === 429) {
        if (typeof scheduleRateLimitRetry === 'function') scheduleRateLimitRetry(pushResult, 'push');
        return;
      }
      if (pushResult.statusCode < 200 || pushResult.statusCode >= 300) {
        const error = new Error((pushResult.payload && pushResult.payload.error) || `Sync v2 push failed (${pushResult.statusCode})`);
        error.statusCode = pushResult.statusCode;
        throw error;
      }
      if (typeof applyV2PushResult === 'function') {
        applyV2PushResult(pushResult.payload || {}, pushChunk);
      }
    }
    syncState.lastPushAt = Date.now();
    if (typeof saveSyncState === 'function') saveSyncState();

    if (hasMorePullPages && typeof scheduleSyncRun === 'function') {
      scheduleSyncRun(500);
    }

  } catch (error) {
    if (!isCurrentSyncContext()) return;
    const classified = classifyError(error);
    if (typeof emitSyncStatus === 'function') {
      emitSyncStatus({
        level: 'error',
        code: classified.code,
        message: classified.message,
      });
    }
  } finally {
    if (typeof setSyncInFlight === 'function') {
      setSyncInFlight(false);
    }
    if (typeof emitSyncEnd === 'function') {
      emitSyncEnd();
    }
    if (typeof getSyncRerunRequested === 'function' && getSyncRerunRequested()) {
      if (typeof setSyncRerunRequested === 'function') {
        setSyncRerunRequested(false);
      }
      if (typeof scheduleSyncRun === 'function') {
        scheduleSyncRun(500);
      }
    }
  }
}

function classifySyncError(error) {
  const code = String(error && error.code ? error.code : '').toUpperCase();
  const message = String(error && error.message ? error.message : '');
  if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH'].includes(code)
    || /getaddrinfo|network|timed? out|ECONNREFUSED/i.test(message)) {
    return {
      code: 'NETWORK_UNREACHABLE',
      message: 'Cloud sync is offline right now. Check your connection or try again in a moment.',
    };
  }
  return {
    code: 'SYNC_FAILED',
    message: 'Cloud sync failed. Escribolt will keep your local changes and retry.',
  };
}

function getHeaderValue(headers = {}, name) {
  const target = String(name || '').toLowerCase();
  const match = Object.entries(headers || {}).find(([key]) => String(key || '').toLowerCase() === target);
  const value = match ? match[1] : undefined;
  return Array.isArray(value) ? value[0] : value;
}

function parseRetryAfterMs(result = {}) {
  const headerValue = getHeaderValue(result.headers || {}, 'retry-after');
  if (headerValue !== undefined && headerValue !== null) {
    const seconds = Number(headerValue);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.max(1000, Math.floor(seconds * 1000));
    }
    const retryDate = Date.parse(String(headerValue));
    if (Number.isFinite(retryDate)) {
      return Math.max(1000, retryDate - Date.now());
    }
  }

  const retryAfterMs = Number(result.payload && result.payload.retryAfterMs);
  if (Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    return Math.max(1000, Math.floor(retryAfterMs));
  }

  return 60_000;
}

function scheduleSyncRateLimitRetry(result = {}, phase = 'sync', {
  getSyncBackoffUntil,
  setSyncBackoffUntil,
  emitSyncStatus,
  scheduleSyncRun,
  random = Math.random,
} = {}) {
  const jitterMs = 250 + Math.floor(random() * 750);
  const retryDelayMs = parseRetryAfterMs(result) + jitterMs;
  const currentBackoffUntil = typeof getSyncBackoffUntil === 'function' ? Number(getSyncBackoffUntil() || 0) : 0;
  const nextBackoffUntil = Math.max(currentBackoffUntil, Date.now() + retryDelayMs);
  if (typeof setSyncBackoffUntil === 'function') {
    setSyncBackoffUntil(nextBackoffUntil);
  }
  console.warn(`[sync] ${phase} rate limited; retrying in ${retryDelayMs}ms`);
  if (typeof emitSyncStatus === 'function') {
    emitSyncStatus({
      level: 'warning',
      code: 'RATE_LIMITED',
      message: 'Cloud sync is temporarily rate limited. Escribolt will retry shortly.',
      retryAfterMs: retryDelayMs,
    });
  }
  if (typeof scheduleSyncRun === 'function') {
    scheduleSyncRun(retryDelayMs);
  }
}

function createSyncStateController({
  syncStore,
  defaultSyncState = {},
  getDashboardWindow = () => null,
  shouldRunSync: canRunSync = () => false,
  getSyncIntervalMs: readSyncIntervalMs = () => 0,
  runSyncCycle: runSync = () => {},
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  let syncState = loadSyncState({
    syncStore,
    defaultSyncState,
  });
  let pendingSyncConflicts = getPendingSyncConflicts(syncState.pendingSyncConflictsV2 || []);
  let syncIntervalHandle = null;
  let syncRunTimeout = null;
  let syncInFlight = false;
  let syncRerunRequested = false;
  let syncBackoffUntil = 0;
  let syncEpoch = 0;
  let activeAccountId = typeof syncStore?.getScope === 'function' ? syncStore.getScope() : '';

  function getSyncState() {
    return syncState;
  }

  function setSyncState(nextState) {
    syncState = nextState;
  }

  function switchAccountScope(accountId = '') {
    const nextAccountId = String(accountId || '').trim() || 'guest';
    syncEpoch += 1;
    activeAccountId = nextAccountId;
    if (syncIntervalHandle) {
      clearIntervalFn(syncIntervalHandle);
      syncIntervalHandle = null;
    }
    if (syncRunTimeout) {
      clearTimeoutFn(syncRunTimeout);
      syncRunTimeout = null;
    }
    syncRerunRequested = false;
    syncBackoffUntil = 0;
    if (syncStore && typeof syncStore.setScope === 'function') {
      syncStore.setScope(nextAccountId);
    }
    syncState = loadSyncState({ syncStore, defaultSyncState });
    pendingSyncConflicts = getPendingSyncConflicts(syncState.pendingSyncConflictsV2 || []);
    emitSyncConflictsUpdated();
    return syncState;
  }

  function controllerPersistSyncState() {
    return persistSyncState({
      syncStore,
      getSyncState,
    });
  }

  function setPendingSyncConflictsAndPersist(nextConflicts) {
    pendingSyncConflicts = getPendingSyncConflicts(nextConflicts);
    syncState.pendingSyncConflictsV2 = pendingSyncConflicts;
    controllerPersistSyncState();
  }

  function controllerAddSyncOutboxItem(entityType, entry = {}, options = {}) {
    return addSyncOutboxItem(entityType, entry, options, {
      getSyncState,
      setSyncState,
      persistSyncState: controllerPersistSyncState,
    });
  }

  function controllerRemoveSyncOutboxByIds(entityType, idList = [], options = {}) {
    return removeSyncOutboxByIds(entityType, idList, options, {
      getSyncState,
      setSyncState,
      persistSyncState: controllerPersistSyncState,
    });
  }

  function controllerAddPendingDelete(entityType, deleteEntry) {
    return addPendingDelete(entityType, deleteEntry, {
      getSyncState,
      setSyncState,
      addSyncOutboxItem: controllerAddSyncOutboxItem,
      persistSyncState: controllerPersistSyncState,
    });
  }

  function controllerRemovePendingDeleteByIds(entityType, idList = []) {
    return removePendingDeleteByIds(entityType, idList, {
      getSyncState,
      setSyncState,
      persistSyncState: controllerPersistSyncState,
    });
  }

  function emitSyncStatus(payload = {}) {
    const dashboardWindow = getDashboardWindow();
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('sync:status', payload);
    }
  }

  function controllerGetPendingSyncConflicts() {
    return getPendingSyncConflicts(pendingSyncConflicts);
  }

  function emitSyncConflictsUpdated() {
    const dashboardWindow = getDashboardWindow();
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('sync:conflicts-updated', controllerGetPendingSyncConflicts());
    }
  }

  function controllerUpsertPendingSyncConflict(conflict) {
    return upsertPendingSyncConflict(conflict, {
      getPendingSyncConflicts: () => pendingSyncConflicts,
      setPendingSyncConflicts: setPendingSyncConflictsAndPersist,
      sendSyncConflict: (normalized) => {
        const dashboardWindow = getDashboardWindow();
        if (dashboardWindow && !dashboardWindow.isDestroyed()) {
          dashboardWindow.webContents.send('sync:conflict', normalized);
        }
      },
      emitSyncConflictsUpdated,
    });
  }

  function controllerRemovePendingSyncConflict(entityType, entityId) {
    return removePendingSyncConflict(entityType, entityId, {
      getPendingSyncConflicts: () => pendingSyncConflicts,
      setPendingSyncConflicts: setPendingSyncConflictsAndPersist,
      emitSyncConflictsUpdated,
    });
  }

  function controllerReplacePendingSyncConflicts(conflicts = []) {
    const localOnly = pendingSyncConflicts.filter((conflict) => (
      conflict.reason === 'remote_changed_while_paused'
      || String(conflict.conflictId || '').startsWith('paused:')
    ));
    const merged = new Map(localOnly.map((conflict) => [buildSyncConflictKey(conflict), conflict]));
    for (const conflict of Array.isArray(conflicts) ? conflicts : []) {
      const normalized = normalizeRemoteConflict(conflict);
      if (!normalized.localId && cloudSyncStore && typeof cloudSyncStore.getBindingForRemote === 'function') {
        const accountId = String(getActiveAccountId() || '');
        const binding = accountId
          ? cloudSyncStore.getBindingForRemote(accountId, normalized.entityType, normalized.entityId)
          : null;
        if (binding) normalized.localId = binding.localId;
      }
      merged.set(buildSyncConflictKey(normalized), normalized);
    }
    return replacePendingSyncConflicts(conflicts, {
      setPendingSyncConflicts: (nextConflicts) => setPendingSyncConflictsAndPersist([
        ...Array.from(merged.values()).filter((item) => !Array.isArray(nextConflicts)
          || !nextConflicts.some((candidate) => buildSyncConflictKey(candidate) === buildSyncConflictKey(item))),
        ...nextConflicts,
      ]),
      emitSyncConflictsUpdated,
    });
  }

  function getSyncBackoffUntil() {
    return syncBackoffUntil;
  }

  function setSyncBackoffUntil(nextBackoffUntil) {
    syncBackoffUntil = nextBackoffUntil;
  }

  function getSyncInFlight() {
    return syncInFlight;
  }

  function setSyncInFlight(nextValue) {
    syncInFlight = nextValue;
  }

  function getSyncRerunRequested() {
    return syncRerunRequested;
  }

  function setSyncRerunRequested(nextValue) {
    syncRerunRequested = nextValue;
  }

  function scheduleSyncRun(delayMs = 1500) {
    if (!canRunSync()) {
      return;
    }
    const backoffDelayMs = Math.max(0, Number(syncBackoffUntil || 0) - Date.now());
    const requestedDelayMs = Math.max(0, Number(delayMs) || 0);
    const nextDelayMs = Math.max(requestedDelayMs, backoffDelayMs);
    if (syncRunTimeout) {
      clearTimeoutFn(syncRunTimeout);
    }
    syncRunTimeout = setTimeoutFn(() => {
      syncRunTimeout = null;
      void runSync();
    }, nextDelayMs);
  }

  function configureSyncInterval() {
    if (syncIntervalHandle) {
      clearIntervalFn(syncIntervalHandle);
      syncIntervalHandle = null;
    }
    if (!canRunSync()) {
      return;
    }
    const intervalMs = readSyncIntervalMs();
    syncIntervalHandle = setIntervalFn(() => {
      void runSync();
    }, intervalMs);
  }

  function clearSyncTimers() {
    if (syncIntervalHandle) {
      clearIntervalFn(syncIntervalHandle);
      syncIntervalHandle = null;
    }
    if (syncRunTimeout) {
      clearTimeoutFn(syncRunTimeout);
      syncRunTimeout = null;
    }
  }

  return {
    addPendingDelete: controllerAddPendingDelete,
    addSyncOutboxItem: controllerAddSyncOutboxItem,
    clearSyncTimers,
    configureSyncInterval,
    emitSyncConflictsUpdated,
    emitSyncStatus,
    getPendingSyncConflicts: controllerGetPendingSyncConflicts,
    getActiveAccountId: () => activeAccountId === 'guest' ? '' : activeAccountId,
    getSyncEpoch: () => syncEpoch,
    getSyncBackoffUntil,
    getSyncInFlight,
    getSyncRerunRequested,
    getSyncState,
    persistSyncState: controllerPersistSyncState,
    removePendingDeleteByIds: controllerRemovePendingDeleteByIds,
    removePendingSyncConflict: controllerRemovePendingSyncConflict,
    removeSyncOutboxByIds: controllerRemoveSyncOutboxByIds,
    replacePendingSyncConflicts: controllerReplacePendingSyncConflicts,
    scheduleSyncRun,
    setSyncBackoffUntil,
    setSyncInFlight,
    setSyncRerunRequested,
    setSyncState,
    switchAccountScope,
    upsertPendingSyncConflict: controllerUpsertPendingSyncConflict,
  };
}

function createSyncOperationsController({
  notesData = {},
  recordingsData = {},
  chatsData = {},
  getSettings = () => ({}),
  defaultSyncIntervalMs = 0,
  syncIntervalMinMs = 0,
  syncIntervalMaxMs = 0,
  syncPushMaxItems = 0,
  syncPushMaxBytes = 0,
  syncPullLimit = 0,
  backendBaseUrl = '',
  hasStoredAuthJwt,
  readAuthJwtWithAutoRefresh,
  requestJson,
  dialog,
  getDashboardWindow = () => null,
  closeStickyNote = () => {},
  sendStickyNoteLoad = () => {},
  persistNotesData,
  persistRecordingsData,
  persistChatsData,
  getSyncState,
  persistSyncState,
  addSyncOutboxItem,
  removeSyncOutboxByIds,
  removePendingDeleteByIds,
  removePendingSyncConflict,
  replacePendingSyncConflicts,
  upsertPendingSyncConflict,
  getSyncBackoffUntil,
  setSyncBackoffUntil,
  emitSyncStatus,
  scheduleSyncRun,
  getSyncInFlight,
  setSyncInFlight,
  getSyncRerunRequested,
  setSyncRerunRequested,
  getSyncEpoch = () => 0,
  getActiveAccountId = () => '',
  cloudSyncStore = null,
  runLocalStateTransaction = null,
} = {}) {
  function resolveLocalFolderId(remoteFolderId) {
    const remoteId = String(remoteFolderId || '').trim();
    if (!remoteId) return '';
    if (!cloudSyncStore) return remoteId;
    const accountId = String(getActiveAccountId() || '');
    if (!accountId) return '';
    const binding = cloudSyncStore.getBindingForRemote(accountId, 'folders', remoteId);
    return binding ? binding.localId : '';
  }

  function remapRemoteFolderReferences(items = []) {
    return (Array.isArray(items) ? items : []).map((item) => ({
      ...item,
      folderId: resolveLocalFolderId(item && item.folderId),
    }));
  }

  function persistRemoteBindings(entityType, remoteItems, localItems) {
    if (!cloudSyncStore || typeof cloudSyncStore.upsertBinding !== 'function') return;
    const accountId = String(getActiveAccountId() || '');
    if (!accountId) return;
    for (const remote of Array.isArray(remoteItems) ? remoteItems : []) {
      if (!remote || !remote.id) continue;
      const local = (Array.isArray(localItems) ? localItems : []).find((entry) => (
        String(entry.syncAccountId || '') === accountId
        && (
          String(entry.cloudRemoteId || entry.id || '') === String(remote.id)
          || (entityType === 'transcripts' && String(entry.transcriptId || '') === String(remote.id))
          || (entityType === 'transcripts' && String(entry.recordingId || '') === String(remote.recordingId || ''))
          || (entityType === 'transcripts'
            && cloudSyncStore
            && String(cloudSyncStore.getBindingForLocal('recordings', entry.recordingId)?.remoteId || '')
              === String(remote.recordingId || ''))
        )
      ));
      if (!local) continue;
      if (local.cloudPolicy === 'paused' || local.cloudState === 'paused') {
        const currentBinding = cloudSyncStore.getBindingForLocal(entityType, local.id);
        if (!currentBinding) {
          cloudSyncStore.upsertBinding({
            accountId,
            entityType,
            localId: local.id,
            remoteId: remote.id,
            policy: 'paused',
            syncState: 'paused',
            acknowledgedVersion: Number(local.version || 0),
            observedVersion: Number(remote.version || 0),
            observedPayload: remote,
            dirtyRevision: Number(local.localRevision || 1),
          });
        } else {
          cloudSyncStore.observeRemoteVersion(accountId, entityType, remote.id, remote.version, remote);
        }
        continue;
      }
      if (hasProtectedLocalCloudChange(local)) {
        const currentBinding = cloudSyncStore.getBindingForLocal(entityType, local.id);
        if (currentBinding) {
          cloudSyncStore.observeRemoteVersion(accountId, entityType, remote.id, remote.version, remote);
        }
        continue;
      }
      cloudSyncStore.upsertBinding({
        accountId,
        entityType,
        localId: local.id,
        remoteId: remote.id,
        policy: local.cloudPolicy === 'paused' ? 'paused' : 'enabled',
        syncState: local.cloudPolicy === 'paused' ? 'paused' : 'synced',
        acknowledgedVersion: Number(remote.version || 0),
        observedVersion: Number(remote.version || 0),
        observedPayload: remote,
        dirtyRevision: Number(local.localRevision || 1),
      });
    }
  }
  function controllerMarkRecordingsSyncPending() {
    return markRecordingsSyncPending({
      recordingsData,
    });
  }

  function controllerMarkChatsSyncPending() {
    return markChatsSyncPending({
      chatsData,
    });
  }

  function controllerMarkFoldersSyncPending() {
    return markFoldersSyncPending({
      notesData,
    });
  }

  function controllerShouldRunSync() {
    return shouldRunSync({
      hasStoredAuthJwt,
      getActiveAccountId,
    });
  }

  function controllerGetSyncIntervalMs() {
    const settings = getSettings() || {};
    const syncSettings = settings.syncSettings || {};
    return getSyncIntervalMs({
      intervalMs: syncSettings.intervalMs,
      defaultIntervalMs: defaultSyncIntervalMs,
      minMs: syncIntervalMinMs,
      maxMs: syncIntervalMaxMs,
    });
  }

  function controllerGetLocalEntityItem(entityType, entityId) {
    return getLocalEntityItem(entityType, entityId, {
      notesData,
      recordingsData,
      chatsData,
    });
  }

  async function controllerResolveSyncConflict(conflict, resolution) {
    return resolveSyncConflict(conflict, resolution, {
      readAuthJwtWithAutoRefresh,
      getLocalEntityItem: controllerGetLocalEntityItem,
      requestJson,
      backendBaseUrl,
      cloudSyncStore,
      getActiveAccountId,
      runLocalStateTransaction,
      notesData,
      recordingsData,
      chatsData,
      persistSyncEntityStores: controllerPersistSyncEntityStores,
    });
  }

  async function controllerPromptAndResolveConflict(conflict) {
    return promptAndResolveConflict(conflict, {
      dialog,
      emitSyncStatus,
      resolveSyncConflict: controllerResolveSyncConflict,
      removePendingSyncConflict,
    });
  }

  function controllerMergeRemoteRecordings(items = []) {
    const remapped = remapRemoteFolderReferences(items);
    const changed = mergeRemoteRecordings(remapped, {
      recordingsData,
      accountId: getActiveAccountId(),
    });
    persistRemoteBindings('recordings', items, recordingsData.recordings);
    return changed;
  }

  function controllerMergeRemoteTranscripts(items = []) {
    const changed = mergeRemoteTranscripts(items, {
      recordingsData,
      accountId: getActiveAccountId(),
    });
    const virtualItems = getSyncEntityItems('transcripts', { recordingsData });
    persistRemoteBindings('transcripts', items, virtualItems);
    return changed;
  }

  function controllerDetachItemsFromFolder(folderId) {
    return detachItemsFromFolder(folderId, {
      notesData,
      recordingsData,
      chatsData,
      accountId: getActiveAccountId(),
    });
  }

  function controllerMergeRemoteFolders(items = []) {
    const changed = mergeRemoteFolders(items, {
      notesData,
      recordingsData,
      chatsData,
      accountId: getActiveAccountId(),
    });
    persistRemoteBindings('folders', items, notesData.folders);
    notesData.folders = (notesData.folders || []).map((folder) => {
      if (String(folder.syncAccountId || '') !== String(getActiveAccountId() || '') || !folder.parentId) return folder;
      return normalizeFolderEntry({
        ...folder,
        parentId: resolveLocalFolderId(folder.parentId),
      });
    }).filter(Boolean);
    return changed;
  }

  function controllerMergeRemoteNotes(items = []) {
    const remapped = remapRemoteFolderReferences(items);
    const changed = mergeRemoteNotes(remapped, {
      notesData,
      closeStickyNote,
      sendStickyNoteLoad,
      accountId: getActiveAccountId(),
    });
    persistRemoteBindings('notes', items, notesData.notes);
    return changed;
  }

  function controllerMergeRemoteChats(items = []) {
    const remapped = remapRemoteFolderReferences(items);
    const changed = mergeRemoteChats(remapped, {
      chatsData,
      accountId: getActiveAccountId(),
    });
    persistRemoteBindings('chats', items, chatsData.chats);
    return changed;
  }

  function controllerScheduleSyncRateLimitRetry(result = {}, phase = 'sync') {
    return scheduleSyncRateLimitRetry(result, phase, {
      getSyncBackoffUntil,
      setSyncBackoffUntil,
      emitSyncStatus,
      scheduleSyncRun,
    });
  }

  function controllerRefreshSyncOutboxFromLocalState() {
    return refreshSyncOutboxFromLocalState({
      syncState: getSyncState(),
      stores: {
        notesData,
        recordingsData,
        chatsData,
      },
      addSyncOutboxItem,
      persistSyncState,
      activeAccountId: getActiveAccountId(),
    });
  }

  function controllerBuildSyncPushChunks() {
    return buildSyncPushChunks({
      syncState: getSyncState(),
      stores: {
        notesData,
        recordingsData,
        chatsData,
      },
      refreshSyncOutboxFromLocalState: controllerRefreshSyncOutboxFromLocalState,
      removeSyncOutboxByIds,
      persistSyncState,
      maxItems: syncPushMaxItems,
      maxBytes: syncPushMaxBytes,
      activeAccountId: getActiveAccountId(),
    });
  }

  function controllerReconcileSyncV2Outbox() {
    if (!cloudSyncStore) return [];
    const reconcile = () => queueCloudMutationsForCollections({
      cloudSyncStore,
      accountId: getActiveAccountId(),
      collections: {
        folders: notesData.folders,
        recordings: recordingsData.recordings,
        transcripts: getSyncEntityItems('transcripts', { recordingsData }),
        notes: notesData.notes,
        chats: chatsData.chats,
      },
    });
    return typeof runLocalStateTransaction === 'function'
      ? runLocalStateTransaction(reconcile)
      : reconcile();
  }

  function controllerBuildSyncV2PushChunks() {
    if (!cloudSyncStore) return [];
    const accountId = String(getActiveAccountId() || '');
    if (!accountId) return [];
    return buildNormalizedSyncV2PushChunks({
      outboxEntries: cloudSyncStore.listOutbox(accountId, { limit: 500 }),
      getBindingForLocal: (entityType, localId) => cloudSyncStore.getBindingForLocal(entityType, localId),
      maxItems: syncPushMaxItems,
      maxBytes: syncPushMaxBytes,
    });
  }

  function controllerApplySyncV2PushResult(result, chunk) {
    return applySyncV2PushResult(result, chunk, {
      cloudSyncStore,
      runLocalStateTransaction,
      notesData,
      recordingsData,
      chatsData,
      persistSyncEntityStores: controllerPersistSyncEntityStores,
      upsertPendingSyncConflict,
      emitSyncStatus,
    });
  }

  function controllerPersistSyncV2Cursors(cursors = {}) {
    if (!cloudSyncStore) return;
    const accountId = String(getActiveAccountId() || '');
    if (!accountId) return;
    for (const entityType of SYNC_ENTITY_TYPES) {
      cloudSyncStore.setCursor(accountId, entityType, cursors[entityType] || {});
    }
  }

  function controllerMarkSyncEntitiesSynced(entityType, ids = [], versionMap = new Map()) {
    return markSyncEntitiesSynced(entityType, ids, versionMap, {
      notesData,
      recordingsData,
      chatsData,
    });
  }

  function controllerMarkSyncEntitiesFailed(entityType, ids = []) {
    return markSyncEntitiesFailed(entityType, ids, {
      notesData,
      recordingsData,
      chatsData,
    });
  }

  function controllerPersistSyncEntityStores(changeFlags = {}) {
    return persistSyncEntityStores(changeFlags, {
      persistNotesData,
      persistRecordingsData,
      persistChatsData,
      activeAccountId: getActiveAccountId(),
    });
  }

  function controllerApplyPushResultToLocalState(pushPayloadResult = {}) {
    return applyPushResultToLocalState(pushPayloadResult, {
      markSyncEntitiesSynced: controllerMarkSyncEntitiesSynced,
      removeSyncOutboxByIds,
      removePendingDeleteByIds,
      markSyncEntitiesFailed: controllerMarkSyncEntitiesFailed,
      persistSyncState,
      persistSyncEntityStores: controllerPersistSyncEntityStores,
      emitSyncStatus,
    });
  }

  function controllerMarkAllCloudSyncItemsFailed() {
    return markAllCloudSyncItemsFailed({
      notesData,
      recordingsData,
      chatsData,
      persistNotesData,
      persistRecordingsData,
      persistChatsData,
      activeAccountId: getActiveAccountId(),
    });
  }

  async function controllerRunSyncCycle() {
    try {
      if (restoreTranscriptsErasedBySync({ recordingsData, cloudSyncStore })) {
        persistRecordingsData({ triggerSync: false });
      }
    } catch (error) {
      console.warn('[sync] Could not restore meeting transcripts:', error.message);
    }
    return runSyncCycle({
      shouldRunSync: controllerShouldRunSync,
      getSyncBackoffUntil,
      scheduleSyncRun,
      getSyncInFlight,
      setSyncInFlight,
      getSyncRerunRequested,
      setSyncRerunRequested,
      emitSyncStart: () => {
        const dashboardWindow = getDashboardWindow();
        if (dashboardWindow && !dashboardWindow.isDestroyed()) {
          dashboardWindow.webContents.send('sync:start');
        }
      },
      emitSyncEnd: () => {
        const dashboardWindow = getDashboardWindow();
        if (dashboardWindow && !dashboardWindow.isDestroyed()) {
          dashboardWindow.webContents.send('sync:end');
        }
      },
      hasStoredAuthJwt,
      readAuthJwtWithAutoRefresh,
      emitSyncStatus,
      buildSyncPushChunks: controllerBuildSyncPushChunks,
      buildSyncV2PushChunks: controllerBuildSyncV2PushChunks,
      applySyncV2PushResult: controllerApplySyncV2PushResult,
      reconcileSyncV2Outbox: controllerReconcileSyncV2Outbox,
      persistSyncV2Cursors: controllerPersistSyncV2Cursors,
      requestJson,
      backendBaseUrl,
      scheduleSyncRateLimitRetry: controllerScheduleSyncRateLimitRetry,
      applyPushResultToLocalState: controllerApplyPushResultToLocalState,
      getSyncState,
      persistSyncState,
      syncPullLimit,
      mergeRemoteFolders: controllerMergeRemoteFolders,
      mergeRemoteRecordings: controllerMergeRemoteRecordings,
      mergeRemoteTranscripts: controllerMergeRemoteTranscripts,
      mergeRemoteNotes: controllerMergeRemoteNotes,
      mergeRemoteChats: controllerMergeRemoteChats,
      persistRecordingsData,
      persistNotesData,
      persistChatsData,
      replacePendingSyncConflicts,
      shouldPromptConflict: () => {
        const dashboardWindow = getDashboardWindow();
        return !dashboardWindow || dashboardWindow.isDestroyed();
      },
      promptAndResolveConflict: controllerPromptAndResolveConflict,
      markAllCloudSyncItemsFailed: controllerMarkAllCloudSyncItemsFailed,
      classifySyncError,
      getSyncEpoch,
      getActiveAccountId,
      runLocalStateTransaction,
    });
  }

  return {
    applyPushResultToLocalState: controllerApplyPushResultToLocalState,
    buildSyncPushChunks: controllerBuildSyncPushChunks,
    buildSyncV2PushChunks: controllerBuildSyncV2PushChunks,
    detachItemsFromFolder: controllerDetachItemsFromFolder,
    getLocalEntityItem: controllerGetLocalEntityItem,
    getSyncIntervalMs: controllerGetSyncIntervalMs,
    markAllCloudSyncItemsFailed: controllerMarkAllCloudSyncItemsFailed,
    markChatsSyncPending: controllerMarkChatsSyncPending,
    markFoldersSyncPending: controllerMarkFoldersSyncPending,
    markRecordingsSyncPending: controllerMarkRecordingsSyncPending,
    markSyncEntitiesFailed: controllerMarkSyncEntitiesFailed,
    markSyncEntitiesSynced: controllerMarkSyncEntitiesSynced,
    mergeRemoteChats: controllerMergeRemoteChats,
    mergeRemoteFolders: controllerMergeRemoteFolders,
    mergeRemoteNotes: controllerMergeRemoteNotes,
    mergeRemoteRecordings: controllerMergeRemoteRecordings,
    mergeRemoteTranscripts: controllerMergeRemoteTranscripts,
    persistSyncEntityStores: controllerPersistSyncEntityStores,
    promptAndResolveConflict: controllerPromptAndResolveConflict,
    refreshSyncOutboxFromLocalState: controllerRefreshSyncOutboxFromLocalState,
    resolveSyncConflict: controllerResolveSyncConflict,
    runSyncCycle: controllerRunSyncCycle,
    scheduleSyncRateLimitRetry: controllerScheduleSyncRateLimitRetry,
    shouldRunSync: controllerShouldRunSync,
  };
}

module.exports = {
  restoreTranscriptsErasedBySync,
  SYNC_ENTITY_TYPES,
  addPendingDelete,
  addSyncOutboxItem,
  applySyncV2PushResult,
  applyPushResultToLocalState,
  buildDeletedItem,
  buildSyncItemForOutbox,
  buildSyncPushChunks,
  buildSyncConflictKey,
  classifySyncError,
  createSyncOperationsController,
  createSyncStateController,
  detachItemsFromFolder,
  emptySyncPushPayload,
  getHeaderValue,
  getLocalEntityItem,
  getPendingSyncConflicts,
  getPayloadByteLength,
  getPendingDeleteMap,
  getResultIds,
  getResultVersionMap,
  getSyncEntityItems,
  getSyncIntervalMs,
  loadSyncState,
  markAllCloudSyncItemsFailed,
  markChatsSyncPending,
  markFoldersSyncPending,
  markRecordingsSyncPending,
  markSyncEntitiesFailed,
  markSyncEntitiesSynced,
  mergeRemoteChats,
  mergeRemoteFolders,
  mergeRemoteNotes,
  mergeRemoteRecordings,
  mergeRemoteTranscripts,
  normalizePendingDeleteList,
  normalizeRemoteConflict,
  normalizeSyncCursor,
  normalizeSyncCursorMap,
  normalizeSyncOutbox,
  normalizeSyncUpdatedAt,
  parseRetryAfterMs,
  persistSyncEntityStores,
  persistSyncState,
  refreshSyncOutboxFromLocalState,
  removePendingDeleteByIds,
  removePendingSyncConflict,
  removeSyncOutboxByIds,
  replacePendingSyncConflicts,
  resolveSyncConflict,
  runSyncCycle,
  shouldQueueLocalSyncItem,
  scheduleSyncRateLimitRetry,
  shouldRunSync,
  promptAndResolveConflict,
  upsertPendingSyncConflict,
  updateLocalSyncV2Entity,
};
