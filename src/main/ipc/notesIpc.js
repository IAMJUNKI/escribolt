const crypto = require('crypto');

function createFolder(payload, {
  notesData,
  normalizeFolderEntry,
  hasStoredAuthJwt,
  isStrictPrivacyModeEnabled,
  persistNotesData,
} = {}) {
  const nextName = typeof payload === 'string'
    ? payload.trim()
    : (typeof payload?.name === 'string' ? payload.name.trim() : '');
  if (!nextName) return;
  const requestedParentId = typeof payload === 'string'
    ? ''
    : (typeof payload?.parentId === 'string' ? payload.parentId.trim() : '');
  const existingFolderIds = new Set((notesData.folders || []).map((folder) => folder.id));
  const parentId = requestedParentId && existingFolderIds.has(requestedParentId) ? requestedParentId : '';
  const now = Date.now();
  const shouldCloudSync = hasStoredAuthJwt() && !isStrictPrivacyModeEnabled();
  const newFolder = normalizeFolderEntry({
    id: crypto.randomUUID(),
    name: nextName,
    parentId,
    createdAt: now,
    updatedAt: now,
    version: 1,
    isCloudSynced: shouldCloudSync,
    syncStatus: shouldCloudSync ? 'pending' : 'synced',
  });
  if (!newFolder) return;
  notesData.folders.push(newFolder);
  persistNotesData();
}

function renameFolder(payload, {
  notesData,
  normalizeFolderEntry,
  persistNotesData,
} = {}) {
  const folderId = typeof payload?.id === 'string' ? payload.id : '';
  if (!folderId) return;

  const folderIndex = notesData.folders.findIndex((folder) => folder.id === folderId);
  if (folderIndex === -1) return;

  const current = normalizeFolderEntry(notesData.folders[folderIndex]);
  if (!current) return;
  const updated = { ...current };
  if (typeof payload.name === 'string') {
    const trimmed = payload.name.trim();
    if (trimmed) {
      updated.name = trimmed;
    }
  }
  if (typeof payload.iconId === 'string') {
    updated.iconId = payload.iconId;
  }
  if (typeof payload.colorId === 'string') {
    updated.colorId = payload.colorId;
  }
  notesData.folders[folderIndex] = normalizeFolderEntry({
    ...updated,
    updatedAt: Date.now(),
    version: current.isCloudSynced
      ? (Number.parseInt(current.version, 10) || 1) + 1
      : (Number.parseInt(current.version, 10) || 1),
    syncStatus: current.isCloudSynced ? 'pending' : current.syncStatus,
  });
  persistNotesData();
}

function deleteFolder(folderId, {
  notesData,
  recordingsData,
  chatsData,
  normalizeFolderEntry,
  normalizeNoteEntry,
  normalizeRecordingEntry,
  normalizeChatEntry,
  addPendingDelete,
  persistNotesData,
  persistRecordingsData,
  persistChatsData,
} = {}) {
  const normalizedFolderId = typeof folderId === 'string' ? folderId.trim() : '';
  if (!normalizedFolderId) return;
  const folderToDelete = notesData.folders.find((folder) => folder.id === normalizedFolderId);
  if (!folderToDelete) return;
  const normalizedFolderToDelete = normalizeFolderEntry(folderToDelete);
  if (normalizedFolderToDelete && normalizedFolderToDelete.isCloudSynced) {
    addPendingDelete('folders', {
      id: normalizedFolderToDelete.id,
      updatedAt: Date.now(),
      version: (Number.parseInt(normalizedFolderToDelete.version, 10) || 1) + 1,
    });
  }
  const parentForChildren = typeof folderToDelete.parentId === 'string' ? folderToDelete.parentId : '';
  notesData.folders = notesData.folders
    .filter((folder) => folder.id !== normalizedFolderId)
    .map((folder) => {
      if (folder.parentId !== normalizedFolderId) return folder;
      const normalizedChild = normalizeFolderEntry(folder);
      if (!normalizedChild) return folder;
      return normalizeFolderEntry({
        ...normalizedChild,
        parentId: parentForChildren,
        updatedAt: Date.now(),
        version: normalizedChild.isCloudSynced
          ? (Number.parseInt(normalizedChild.version, 10) || 1) + 1
          : (Number.parseInt(normalizedChild.version, 10) || 1),
        syncStatus: normalizedChild.isCloudSynced ? 'pending' : normalizedChild.syncStatus,
      });
    });
  notesData.notes = notesData.notes.map((note) => {
    if (note.folderId !== normalizedFolderId) return note;
    return normalizeNoteEntry({
      ...note,
      folderId: '',
      lastModified: Date.now(),
      updatedAt: Date.now(),
      version: (Number.parseInt(note.version, 10) || 1) + 1,
    });
  });
  recordingsData.recordings = recordingsData.recordings.map((entry) => {
    const normalized = normalizeRecordingEntry(entry);
    if (String(normalized.folderId || '') !== normalizedFolderId) return normalized;
    return normalizeRecordingEntry({
      ...normalized,
      folderId: '',
      updatedAt: Date.now(),
      syncStatus: normalized.isCloudSynced ? 'pending' : normalized.syncStatus,
      version: (Number.parseInt(normalized.version, 10) || 1) + 1,
    });
  });
  chatsData.chats = chatsData.chats.map((entry) => {
    const normalized = normalizeChatEntry(entry);
    if (String(normalized.folderId || '') !== normalizedFolderId) return normalized;
    return normalizeChatEntry({
      ...normalized,
      folderId: '',
      updatedAt: Date.now(),
      syncStatus: normalized.isCloudSynced ? 'pending' : normalized.syncStatus,
      version: normalized.isCloudSynced
        ? (Number.parseInt(normalized.version, 10) || 1) + 1
        : (Number.parseInt(normalized.version, 10) || 1),
    });
  });
  persistNotesData();
  persistRecordingsData();
  persistChatsData();
}

function deleteNote(noteId, {
  notesData,
  recordingsData,
  normalizeRecordingEntry,
  addPendingDelete,
  persistNotesData,
  persistRecordingsData,
  closeStickyWindow = () => {},
} = {}) {
  const existing = notesData.notes.find((note) => note.id === noteId);
  if (existing && existing.isCloudSynced) {
    addPendingDelete('notes', {
      id: existing.id,
      updatedAt: Date.now(),
      version: (Number.parseInt(existing.version, 10) || 1) + 1,
    });
  }

  notesData.notes = notesData.notes.filter((note) => note.id !== noteId);
  recordingsData.recordings = recordingsData.recordings.map((entry) => {
    const normalized = normalizeRecordingEntry(entry);
    if (normalized.linkedNoteId !== noteId) {
      return normalized;
    }
    return normalizeRecordingEntry({
      ...normalized,
      linkedNoteId: null,
      updatedAt: Date.now(),
      syncStatus: normalized.isCloudSynced ? 'pending' : normalized.syncStatus,
      version: (Number.parseInt(normalized.version, 10) || 1) + 1,
    });
  });
  persistNotesData();
  persistRecordingsData();
  closeStickyWindow(noteId);
}

function saveNoteDataFromInput(noteDataInput = {}, {
  notesData,
  normalizeNoteEntry,
  hasNoteMutableFieldChanges,
  isStrictPrivacyModeEnabled,
  persistNotesData,
} = {}) {
  if (!noteDataInput || typeof noteDataInput !== 'object' || typeof noteDataInput.id !== 'string') {
    return { didMutate: false, updatedNote: null };
  }

  const idx = notesData.notes.findIndex((note) => note.id === noteDataInput.id);
  const resolveFolderId = (candidate) => {
    const normalized = typeof candidate === 'string' ? candidate.trim() : '';
    if (!normalized || normalized === 'default') return '';
    const folderExists = (notesData.folders || []).some((folder) => folder.id === normalized);
    return folderExists ? normalized : '';
  };
  const payload = { ...noteDataInput };
  if (Object.prototype.hasOwnProperty.call(payload, 'folderId')) {
    payload.folderId = resolveFolderId(payload.folderId);
  }
  let updatedNote;
  let didMutate = false;
  if (idx !== -1) {
    const current = normalizeNoteEntry(notesData.notes[idx]);
    const mergedCandidate = normalizeNoteEntry({
      ...current,
      ...payload,
      lastModified: current.lastModified,
      updatedAt: current.updatedAt,
      version: Number.parseInt(current.version, 10) || 1,
    });
    if (hasNoteMutableFieldChanges(current, mergedCandidate)) {
      const now = Date.now();
      notesData.notes[idx] = normalizeNoteEntry({
        ...mergedCandidate,
        lastModified: now,
        updatedAt: now,
        version: current.isCloudSynced
          ? (Number.parseInt(current.version, 10) || 1) + 1
          : (Number.parseInt(current.version, 10) || 1),
        syncStatus: mergedCandidate.isCloudSynced ? 'pending' : 'synced',
      });
      updatedNote = notesData.notes[idx];
      didMutate = true;
    } else {
      updatedNote = current;
    }
  } else {
    const now = Date.now();
    updatedNote = normalizeNoteEntry({
      ...payload,
      folderId: resolveFolderId(payload.folderId),
      createdAt: now,
      lastModified: now,
      updatedAt: now,
      version: 1,
      isCloudSynced: typeof payload.isCloudSynced === 'boolean'
        ? payload.isCloudSynced
        : !isStrictPrivacyModeEnabled(),
      syncStatus: (typeof payload.isCloudSynced === 'boolean' ? payload.isCloudSynced : !isStrictPrivacyModeEnabled())
        ? 'pending'
        : 'synced',
    });
    notesData.notes.push(updatedNote);
    didMutate = true;
  }
  if (didMutate) {
    persistNotesData();
  }

  return { didMutate, updatedNote };
}

function registerNotesIpc({
  ipcMain,
  getNotesData,
  getRecordingsData,
  getChatsData,
  normalizeFolderEntry,
  normalizeNoteEntry,
  normalizeRecordingEntry,
  normalizeChatEntry,
  hasNoteMutableFieldChanges,
  hasStoredAuthJwt,
  isStrictPrivacyModeEnabled,
  addPendingDelete,
  persistNotesData,
  persistRecordingsData,
  persistChatsData,
  closeStickyWindow,
  notifyStickyNoteSaved = () => {},
} = {}) {
  ipcMain.removeHandler('get-notes-data');
  ipcMain.handle('get-notes-data', () => ({
    ...getNotesData(),
    isAuthenticated: hasStoredAuthJwt(),
  }));

  ipcMain.on('create-folder', (_event, payload) => {
    createFolder(payload, {
      notesData: getNotesData(),
      normalizeFolderEntry,
      hasStoredAuthJwt,
      isStrictPrivacyModeEnabled,
      persistNotesData,
    });
  });

  ipcMain.on('rename-folder', (_event, payload) => {
    renameFolder(payload, {
      notesData: getNotesData(),
      normalizeFolderEntry,
      persistNotesData,
    });
  });

  ipcMain.on('delete-folder', (_event, folderId) => {
    deleteFolder(folderId, {
      notesData: getNotesData(),
      recordingsData: getRecordingsData(),
      chatsData: getChatsData(),
      normalizeFolderEntry,
      normalizeNoteEntry,
      normalizeRecordingEntry,
      normalizeChatEntry,
      addPendingDelete,
      persistNotesData,
      persistRecordingsData,
      persistChatsData,
    });
  });

  ipcMain.on('delete-note', (_event, noteId) => {
    deleteNote(noteId, {
      notesData: getNotesData(),
      recordingsData: getRecordingsData(),
      normalizeRecordingEntry,
      addPendingDelete,
      persistNotesData,
      persistRecordingsData,
      closeStickyWindow,
    });
  });

  ipcMain.on('save-note', (event, noteDataInput) => {
    const result = saveNoteDataFromInput(noteDataInput, {
      notesData: getNotesData(),
      normalizeNoteEntry,
      hasNoteMutableFieldChanges,
      isStrictPrivacyModeEnabled,
      persistNotesData,
    });
    notifyStickyNoteSaved({ event, noteDataInput, ...result });
  });
}

module.exports = {
  createFolder,
  deleteFolder,
  deleteNote,
  registerNotesIpc,
  renameFolder,
  saveNoteDataFromInput,
};
