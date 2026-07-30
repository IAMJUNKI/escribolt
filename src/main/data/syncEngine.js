const {
  normalizeChatEntry,
  normalizeFolderEntry,
  normalizeFolderList,
  normalizeNoteEntry,
  normalizeRecordingEntry,
} = require('./domainStores');

const SYNC_ENTITY_TYPES = ['folders', 'recordings', 'notes', 'chats'];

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
    entityType: typeof conflict.entityType === 'string' ? conflict.entityType : '',
    entityId: typeof conflict.entityId === 'string' ? conflict.entityId : '',
    clientPayload: conflict.clientPayload && typeof conflict.clientPayload === 'object' ? conflict.clientPayload : {},
    serverPayload: conflict.serverPayload && typeof conflict.serverPayload === 'object' ? conflict.serverPayload : {},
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

function shouldQueueLocalSyncItem(item = {}) {
  if (!item || item.isCloudSynced !== true || item.deletedAt) return false;
  const updatedAt = normalizeSyncUpdatedAt(item);
  const syncedAt = Number(item.syncedAt || 0);
  if (item.syncStatus === 'pending' || item.syncStatus === 'failed') return true;
  return Number.isFinite(updatedAt) && (!Number.isFinite(syncedAt) || syncedAt <= 0 || updatedAt > syncedAt);
}

function shouldRunSync({
  hasStoredAuthJwt,
} = {}) {
  return typeof hasStoredAuthJwt === 'function' && hasStoredAuthJwt();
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

function mergeRemoteRecordings(items = [], {
  recordingsData = {},
} = {}) {
  const incoming = Array.isArray(items) ? items : [];
  if (!incoming.length) return false;
  recordingsData.recordings = Array.isArray(recordingsData.recordings) ? recordingsData.recordings : [];
  let changed = false;
  const byId = new Map(recordingsData.recordings.map((entry) => [entry.id, entry]));

  incoming.forEach((remoteRaw) => {
    const remote = normalizeRecordingEntry({
      ...remoteRaw,
      isCloudSynced: true,
      syncStatus: 'synced',
    });
    const existing = byId.get(remote.id);

    if (remote.deletedAt) {
      if (existing) {
        recordingsData.recordings = recordingsData.recordings.filter((entry) => entry.id !== remote.id);
        byId.delete(remote.id);
        changed = true;
      }
      return;
    }

    if (!existing) {
      recordingsData.recordings.push(remote);
      byId.set(remote.id, remote);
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
      const index = recordingsData.recordings.findIndex((entry) => entry.id === remote.id);
      if (index >= 0) {
        recordingsData.recordings[index] = next;
        byId.set(remote.id, next);
        changed = true;
      }
    }
  });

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

  const byId = new Map(notesData.folders.map((entry) => [entry.id, entry]));

  incoming.forEach((remoteRaw) => {
    const remote = normalizeFolderEntry({
      ...remoteRaw,
      isCloudSynced: true,
      syncStatus: 'synced',
    });
    if (!remote) return;
    const existing = byId.get(remote.id);

    if (remote.deletedAt) {
      if (existing) {
        notesData.folders = notesData.folders.filter((entry) => entry.id !== remote.id);
        byId.delete(remote.id);
        result.foldersChanged = true;
        const detached = detachItemsFromFolder(remote.id, {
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
      byId.set(remote.id, remote);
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
      const index = notesData.folders.findIndex((entry) => entry.id === remote.id);
      if (index >= 0 && next) {
        notesData.folders[index] = next;
        byId.set(remote.id, next);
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
} = {}) {
  const incoming = Array.isArray(items) ? items : [];
  if (!incoming.length) return false;
  notesData.notes = Array.isArray(notesData.notes) ? notesData.notes : [];
  let changed = false;
  const byId = new Map(notesData.notes.map((entry) => [entry.id, entry]));

  incoming.forEach((remoteRaw) => {
    const remote = normalizeNoteEntry({
      ...remoteRaw,
      lastModified: remoteRaw.updatedAt,
      isCloudSynced: true,
    });
    const existing = byId.get(remote.id);

    if (remote.deletedAt) {
      if (existing) {
        notesData.notes = notesData.notes.filter((entry) => entry.id !== remote.id);
        if (typeof closeStickyNote === 'function') {
          closeStickyNote(remote.id);
        }
        byId.delete(remote.id);
        changed = true;
      }
      return;
    }

    if (!existing) {
      notesData.notes.push(remote);
      byId.set(remote.id, remote);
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
      const index = notesData.notes.findIndex((entry) => entry.id === remote.id);
      if (index >= 0) {
        notesData.notes[index] = next;
        byId.set(remote.id, next);
        changed = true;
        if (typeof sendStickyNoteLoad === 'function') {
          sendStickyNoteLoad(remote.id, next);
        }
      }
    }
  });

  return changed;
}

function mergeRemoteChats(items = [], {
  chatsData = {},
} = {}) {
  const incoming = Array.isArray(items) ? items : [];
  if (!incoming.length) return false;
  chatsData.chats = Array.isArray(chatsData.chats) ? chatsData.chats : [];
  let changed = false;
  const byId = new Map(chatsData.chats.map((entry) => [entry.id, entry]));

  incoming.forEach((remoteRaw) => {
    const remote = normalizeChatEntry({
      ...remoteRaw,
      isCloudSynced: true,
      syncStatus: 'synced',
    });
    const existing = byId.get(remote.id);

    if (remote.deletedAt) {
      if (existing) {
        chatsData.chats = chatsData.chats.filter((entry) => entry.id !== remote.id);
        byId.delete(remote.id);
        changed = true;
      }
      return;
    }

    if (!existing) {
      chatsData.chats.push(remote);
      byId.set(remote.id, remote);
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
      const index = chatsData.chats.findIndex((entry) => entry.id === remote.id);
      if (index >= 0) {
        chatsData.chats[index] = next;
        byId.set(remote.id, next);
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
      return normalizeFolderEntry({ ...normalized, syncStatus: 'failed' });
    }).filter(Boolean);
  } else if (entityType === 'recordings') {
    recordingsData.recordings = (recordingsData.recordings || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeRecordingEntry({ ...entry, syncStatus: 'failed' });
    });
  } else if (entityType === 'notes') {
    notesData.notes = (notesData.notes || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeNoteEntry({ ...entry, syncStatus: 'failed' });
    });
  } else if (entityType === 'chats') {
    chatsData.chats = (chatsData.chats || []).map((entry) => {
      if (!idSet.has(entry.id)) return entry;
      changed = true;
      return normalizeChatEntry({ ...entry, syncStatus: 'failed' });
    });
  }
  return changed;
}

function persistSyncEntityStores(changeFlags = {}, {
  persistNotesData,
  persistRecordingsData,
  persistChatsData,
} = {}) {
  if (changeFlags.recordings && typeof persistRecordingsData === 'function') {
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
} = {}) {
  notesData.folders = (notesData.folders || []).map((entry) => {
    const normalized = normalizeFolderEntry(entry);
    if (normalized && normalized.isCloudSynced) {
      return normalizeFolderEntry({
        ...normalized,
        syncStatus: 'failed',
      });
    }
    return normalized;
  }).filter(Boolean);
  recordingsData.recordings = (recordingsData.recordings || []).map((entry) => {
    if (entry.isCloudSynced) {
      return normalizeRecordingEntry({
        ...entry,
        syncStatus: 'failed',
      });
    }
    return entry;
  });
  notesData.notes = (notesData.notes || []).map((entry) => {
    const normalized = normalizeNoteEntry(entry);
    if (normalized.isCloudSynced) {
      return normalizeNoteEntry({
        ...normalized,
        syncStatus: 'failed',
      });
    }
    return normalized;
  });
  chatsData.chats = (chatsData.chats || []).map((entry) => {
    if (entry.isCloudSynced) {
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
} = {}) {
  const pendingDelete = getPendingDeleteMap(entityType, pendingDeletes).get(outboxEntry.id);
  if (pendingDelete) {
    return buildDeletedItem(pendingDelete);
  }
  const localItem = getLocalEntityItem(entityType, outboxEntry.id, stores);
  if (!localItem || localItem.isCloudSynced !== true) {
    return null;
  }
  return {
    ...localItem,
    updatedAt: normalizeSyncUpdatedAt(localItem),
  };
}

function refreshSyncOutboxFromLocalState({
  syncState = {},
  stores = {},
  addSyncOutboxItem: queueSyncOutboxItem,
  persistSyncState: saveSyncState,
  entityTypes = SYNC_ENTITY_TYPES,
} = {}) {
  let changed = false;
  for (const entityType of entityTypes) {
    for (const item of getSyncEntityItems(entityType, stores)) {
      if (!shouldQueueLocalSyncItem(item)) continue;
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

  const payload = {
    resolution,
  };

  if (resolution === 'client_wins') {
    const localItem = typeof findLocalEntityItem === 'function'
      ? findLocalEntityItem(entityType, entityId)
      : null;
    if (!localItem) {
      throw new Error('Local item not found for conflict resolution');
    }
    payload.item = localItem;
  }

  if (typeof requestJson !== 'function') {
    throw new Error('Sync conflict resolution is unavailable');
  }
  const result = await requestJson({
    targetUrl: `${backendBaseUrl}/api/sync/conflicts/${entityType}/${encodeURIComponent(entityId)}/resolve`,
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
  requestJson,
  backendBaseUrl = '',
  scheduleSyncRateLimitRetry: scheduleRateLimitRetry,
  applyPushResultToLocalState: applyPushResult,
  getSyncState,
  persistSyncState: saveSyncState,
  syncPullLimit,
  mergeRemoteFolders: mergeFolders,
  mergeRemoteRecordings: mergeRecordings,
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

  try {
    const hadJwtBeforeRefresh = typeof hasStoredAuthJwt === 'function' && hasStoredAuthJwt();
    const jwt = typeof readAuthJwtWithAutoRefresh === 'function'
      ? await readAuthJwtWithAutoRefresh()
      : '';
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

    const pushChunks = typeof buildPushChunks === 'function' ? buildPushChunks() : [];
    for (const pushPayload of pushChunks) {
      const pushResult = await requestJson({
        targetUrl: `${backendBaseUrl}/api/sync/push`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${jwt}`,
        },
        body: pushPayload,
      });

      if (pushResult.statusCode === 429) {
        if (typeof scheduleRateLimitRetry === 'function') {
          scheduleRateLimitRetry(pushResult, 'push');
        }
        return;
      }

      if (pushResult.statusCode < 200 || pushResult.statusCode >= 300) {
        const error = new Error((pushResult.payload && pushResult.payload.error) || `Sync push failed (${pushResult.statusCode})`);
        error.statusCode = pushResult.statusCode;
        throw error;
      }

      if (typeof applyPushResult === 'function') {
        applyPushResult(pushResult.payload || {});
      }
    }

    const syncState = typeof getSyncState === 'function' ? getSyncState() : {};
    syncState.lastPushAt = Date.now();
    if (typeof saveSyncState === 'function') {
      saveSyncState();
    }

    const pullSince = Number(syncState.lastPullSince || 0);
    const pullCursors = normalizeSyncCursorMap(syncState.pullCursors);
    const pullQuery = `cursors=${encodeURIComponent(JSON.stringify(pullCursors))}&limit=${syncPullLimit}&since=${encodeURIComponent(String(pullSince))}`;
    const pullResult = await requestJson({
      targetUrl: `${backendBaseUrl}/api/sync/pull?${pullQuery}`,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
    });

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
    const pulledFolders = Array.isArray(pulled.folders)
      ? pulled.folders
      : (Array.isArray(pulled.spaces) ? pulled.spaces : []);
    const folderMergeResult = typeof mergeFolders === 'function' ? mergeFolders(pulledFolders) : {};
    const recordingsChanged = typeof mergeRecordings === 'function' && mergeRecordings(pulled.recordings || []);
    const notesChanged = typeof mergeNotes === 'function' && mergeNotes(pulled.notes || []);
    const chatsChanged = typeof mergeChats === 'function' && mergeChats(pulled.chats || []);

    if ((recordingsChanged || folderMergeResult.recordingsChanged) && typeof persistRecordingsData === 'function') {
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
    if (typeof saveSyncState === 'function') {
      saveSyncState();
    }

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

    const hasMorePullPages = entityTypes.some((entityType) => {
      const items = Array.isArray(pulled[entityType]) ? pulled[entityType] : [];
      return items.length >= syncPullLimit;
    });
    const hasMorePush = entityTypes.some((entityType) => (
      Array.isArray(syncState.outbox && syncState.outbox[entityType])
      && syncState.outbox[entityType].length > 0
    ));
    if ((hasMorePullPages || hasMorePush) && typeof scheduleSyncRun === 'function') {
      scheduleSyncRun(500);
    }

  } catch (error) {
    if (typeof markAllFailed === 'function') {
      markAllFailed();
    }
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
  let pendingSyncConflicts = [];
  let syncIntervalHandle = null;
  let syncRunTimeout = null;
  let syncInFlight = false;
  let syncRerunRequested = false;
  let syncBackoffUntil = 0;

  function getSyncState() {
    return syncState;
  }

  function setSyncState(nextState) {
    syncState = nextState;
  }

  function controllerPersistSyncState() {
    return persistSyncState({
      syncStore,
      getSyncState,
    });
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
      setPendingSyncConflicts: (nextConflicts) => {
        pendingSyncConflicts = nextConflicts;
      },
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
      setPendingSyncConflicts: (nextConflicts) => {
        pendingSyncConflicts = nextConflicts;
      },
      emitSyncConflictsUpdated,
    });
  }

  function controllerReplacePendingSyncConflicts(conflicts = []) {
    return replacePendingSyncConflicts(conflicts, {
      setPendingSyncConflicts: (nextConflicts) => {
        pendingSyncConflicts = nextConflicts;
      },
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
  getSyncBackoffUntil,
  setSyncBackoffUntil,
  emitSyncStatus,
  scheduleSyncRun,
  getSyncInFlight,
  setSyncInFlight,
  getSyncRerunRequested,
  setSyncRerunRequested,
} = {}) {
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
    return mergeRemoteRecordings(items, {
      recordingsData,
    });
  }

  function controllerDetachItemsFromFolder(folderId) {
    return detachItemsFromFolder(folderId, {
      notesData,
      recordingsData,
      chatsData,
    });
  }

  function controllerMergeRemoteFolders(items = []) {
    return mergeRemoteFolders(items, {
      notesData,
      recordingsData,
      chatsData,
    });
  }

  function controllerMergeRemoteNotes(items = []) {
    return mergeRemoteNotes(items, {
      notesData,
      closeStickyNote,
      sendStickyNoteLoad,
    });
  }

  function controllerMergeRemoteChats(items = []) {
    return mergeRemoteChats(items, {
      chatsData,
    });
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
    });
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
    });
  }

  async function controllerRunSyncCycle() {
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
      requestJson,
      backendBaseUrl,
      scheduleSyncRateLimitRetry: controllerScheduleSyncRateLimitRetry,
      applyPushResultToLocalState: controllerApplyPushResultToLocalState,
      getSyncState,
      persistSyncState,
      syncPullLimit,
      mergeRemoteFolders: controllerMergeRemoteFolders,
      mergeRemoteRecordings: controllerMergeRemoteRecordings,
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
    });
  }

  return {
    applyPushResultToLocalState: controllerApplyPushResultToLocalState,
    buildSyncPushChunks: controllerBuildSyncPushChunks,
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
  SYNC_ENTITY_TYPES,
  addPendingDelete,
  addSyncOutboxItem,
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
};
