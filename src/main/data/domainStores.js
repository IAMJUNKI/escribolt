const crypto = require('crypto');

function normalizeFolderEntry(folder = {}) {
  const id = typeof folder.id === 'string' ? folder.id.trim() : '';
  if (!id || id === 'default') return null;
  const name = typeof folder.name === 'string' && folder.name.trim()
    ? folder.name.trim()
    : 'Untitled folder';
  const rawParentId = typeof folder.parentId === 'string' ? folder.parentId.trim() : '';
  const parentId = rawParentId && rawParentId !== id && rawParentId !== 'default' ? rawParentId : '';
  const iconId = typeof folder.iconId === 'string' ? folder.iconId.trim() : '';
  const colorId = typeof folder.colorId === 'string' ? folder.colorId.trim() : '';
  const createdAtRaw = Number(folder.createdAt || folder.updatedAt || Date.now());
  const createdAt = Number.isFinite(createdAtRaw) ? createdAtRaw : Date.now();
  const updatedAtRaw = Number(folder.updatedAt || createdAt || Date.now());
  const updatedAt = Number.isFinite(updatedAtRaw) ? updatedAtRaw : Date.now();
  const versionRaw = Number.parseInt(folder.version, 10);
  const version = Number.isFinite(versionRaw) && versionRaw > 0 ? versionRaw : 1;
  const deletedAtRaw = Number(folder.deletedAt || 0);
  const deletedAt = Number.isFinite(deletedAtRaw) && deletedAtRaw > 0 ? deletedAtRaw : null;
  const syncedAtRaw = Number(folder.syncedAt || 0);
  const syncedAt = Number.isFinite(syncedAtRaw) && syncedAtRaw > 0 ? syncedAtRaw : null;
  const isCloudSynced = typeof folder.isCloudSynced === 'boolean' ? folder.isCloudSynced : true;
  const syncStatus = typeof folder.syncStatus === 'string'
    ? folder.syncStatus
    : (isCloudSynced ? 'synced' : 'pending');
  return {
    id,
    name,
    parentId,
    iconId,
    colorId,
    createdAt,
    updatedAt,
    version,
    deletedAt,
    syncedAt,
    isCloudSynced,
    syncStatus,
  };
}

function normalizeFolderList(folders = []) {
  const source = Array.isArray(folders) ? folders : [];
  const deduped = [];
  const seen = new Set();
  source.forEach((folder) => {
    const normalized = normalizeFolderEntry(folder);
    if (!normalized) return;
    if (seen.has(normalized.id)) return;
    seen.add(normalized.id);
    deduped.push(normalized);
  });

  const ids = new Set(deduped.map((folder) => folder.id));
  const byId = new Map(deduped.map((folder) => [folder.id, folder]));
  const createsParentCycle = (folderId, parentId) => {
    if (!parentId || parentId === folderId) return true;
    const visited = new Set([folderId]);
    let cursor = parentId;
    while (cursor) {
      if (visited.has(cursor)) return true;
      visited.add(cursor);
      const next = byId.get(cursor);
      if (!next || !next.parentId) return false;
      cursor = next.parentId;
    }
    return false;
  };

  return deduped.map((folder) => {
    const parentId = folder.parentId && ids.has(folder.parentId) ? folder.parentId : '';
    if (!parentId) {
      return { ...folder, parentId: '' };
    }
    if (createsParentCycle(folder.id, parentId)) {
      return { ...folder, parentId: '' };
    }
    return { ...folder, parentId };
  });
}

function normalizeNoteFolderId(rawFolderId, availableFolderIds = new Set()) {
  const normalized = typeof rawFolderId === 'string' ? rawFolderId.trim() : '';
  if (!normalized || normalized === 'default') return '';
  return availableFolderIds.has(normalized) ? normalized : '';
}

function normalizeNoteEntry(note = {}) {
  const createdAtRaw = Number(note.createdAt || note.lastModified || Date.now());
  const createdAt = Number.isFinite(createdAtRaw) ? createdAtRaw : Date.now();
  const lastModifiedRaw = Number(note.lastModified || note.updatedAt || createdAt || Date.now());
  const lastModified = Number.isFinite(lastModifiedRaw) ? lastModifiedRaw : Date.now();
  const updatedAtRaw = Number(note.updatedAt || lastModified || Date.now());
  const updatedAt = Number.isFinite(updatedAtRaw) ? updatedAtRaw : Date.now();
  const versionRaw = Number.parseInt(note.version, 10);
  const version = Number.isFinite(versionRaw) && versionRaw > 0 ? versionRaw : 1;
  const isCloudSynced = typeof note.isCloudSynced === 'boolean' ? note.isCloudSynced : true;
  const syncedAtRaw = Number(note.syncedAt || 0);
  const syncedAt = Number.isFinite(syncedAtRaw) && syncedAtRaw > 0 ? syncedAtRaw : null;
  const syncStatus = typeof note.syncStatus === 'string'
    ? note.syncStatus
    : (isCloudSynced ? 'synced' : 'pending');
  const sourceRecordingIds = Array.isArray(note.sourceRecordingIds)
    ? Array.from(new Set(note.sourceRecordingIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim())))
    : [];
  return {
    id: typeof note.id === 'string' && note.id ? note.id : crypto.randomUUID(),
    title: typeof note.title === 'string' ? note.title : '',
    text: typeof note.text === 'string' ? note.text : '',
    colorId: typeof note.colorId === 'string' ? note.colorId : 'yellow',
    folderId: typeof note.folderId === 'string' ? note.folderId : '',
    createdAt,
    lastModified,
    updatedAt,
    isCloudSynced,
    syncStatus,
    syncedAt,
    version,
    deletedAt: note.deletedAt ? Number(note.deletedAt) : null,
    sourceRecordingIds,
  };
}

function normalizeChatEntry(entry = {}, { availableFolderIds = new Set() } = {}) {
  const createdAtRaw = Number(entry.createdAt || Date.now());
  const createdAt = Number.isFinite(createdAtRaw) ? createdAtRaw : Date.now();
  const updatedAtRaw = Number(entry.updatedAt || createdAt || Date.now());
  const updatedAt = Number.isFinite(updatedAtRaw) ? updatedAtRaw : Date.now();
  const versionRaw = Number.parseInt(entry.version, 10);
  const version = Number.isFinite(versionRaw) && versionRaw > 0 ? versionRaw : 1;
  const deletedAtRaw = Number(entry.deletedAt || 0);
  const deletedAt = Number.isFinite(deletedAtRaw) && deletedAtRaw > 0 ? deletedAtRaw : null;
  const syncedAtRaw = Number(entry.syncedAt || 0);
  const syncedAt = Number.isFinite(syncedAtRaw) && syncedAtRaw > 0 ? syncedAtRaw : null;
  const rawFolderId = typeof entry.folderId === 'string' ? entry.folderId.trim() : '';
  const folderId = normalizeNoteFolderId(rawFolderId, availableFolderIds);
  const isCloudSynced = typeof entry.isCloudSynced === 'boolean' ? entry.isCloudSynced : false;
  const syncStatus = typeof entry.syncStatus === 'string'
    ? entry.syncStatus
    : 'synced';

  return {
    id: typeof entry.id === 'string' && entry.id ? entry.id : crypto.randomUUID(),
    title: typeof entry.title === 'string' && entry.title.trim() ? entry.title : 'Untitled Chat',
    messages: Array.isArray(entry.messages) ? entry.messages : [],
    isCloudSynced,
    syncStatus,
    version,
    createdAt,
    updatedAt,
    deletedAt,
    syncedAt,
    folderId,
    contextOptionIds: Array.isArray(entry.contextOptionIds) ? entry.contextOptionIds : [],
  };
}

function noteSourceRecordingIdsEqual(leftIds = [], rightIds = []) {
  const left = Array.isArray(leftIds) ? leftIds : [];
  const right = Array.isArray(rightIds) ? rightIds : [];
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function hasNoteMutableFieldChanges(currentNote = {}, nextNote = {}) {
  return (
    String(currentNote.title || '') !== String(nextNote.title || '')
    || String(currentNote.text || '') !== String(nextNote.text || '')
    || String(currentNote.colorId || 'yellow') !== String(nextNote.colorId || 'yellow')
    || String(currentNote.folderId || '') !== String(nextNote.folderId || '')
    || Boolean(currentNote.isCloudSynced !== false) !== Boolean(nextNote.isCloudSynced !== false)
    || !noteSourceRecordingIdsEqual(currentNote.sourceRecordingIds, nextNote.sourceRecordingIds)
  );
}

function buildRecordingTitle(transcript, createdAt) {
  const clean = typeof transcript === 'string' ? transcript.trim() : '';
  if (!clean) {
    const stamp = new Date(createdAt || Date.now()).toLocaleString();
    return `Recording ${stamp}`;
  }
  const firstLine = clean.split(/\r?\n/).find((line) => line.trim().length > 0) || clean;
  return firstLine.trim().slice(0, 72);
}

function normalizeRecordingEntry(entry = {}) {
  const createdAt = Number(entry.createdAt || Date.now());
  const updatedAt = Number(entry.updatedAt || createdAt || Date.now());
  const transcript = typeof entry.transcript === 'string' ? entry.transcript : '';
  const summary = typeof entry.summary === 'string' ? entry.summary : '';
  const route = entry.route && typeof entry.route === 'object' ? entry.route : {};
  const explicitSync = entry.isCloudSynced;
  const inferredCloudSync = route.mode === 'local' ? false : true;
  const isCloudSynced = typeof explicitSync === 'boolean' ? explicitSync : inferredCloudSync;
  const syncStatus = typeof entry.syncStatus === 'string' ? entry.syncStatus : (isCloudSynced ? 'synced' : 'pending');
  const versionRaw = Number.parseInt(entry.version, 10);
  const version = Number.isFinite(versionRaw) && versionRaw > 0 ? versionRaw : 1;
  const deletedAtRaw = Number(entry.deletedAt || 0);
  const deletedAt = Number.isFinite(deletedAtRaw) && deletedAtRaw > 0 ? deletedAtRaw : null;
  const syncedAtRaw = Number(entry.syncedAt || 0);
  const syncedAt = Number.isFinite(syncedAtRaw) && syncedAtRaw > 0 ? syncedAtRaw : null;
  const linkedNoteId = typeof entry.linkedNoteId === 'string' && entry.linkedNoteId.trim()
    ? entry.linkedNoteId.trim()
    : null;
  const rawFolderId = typeof entry.folderId === 'string' ? entry.folderId.trim() : '';
  const folderId = rawFolderId && rawFolderId !== 'default' ? rawFolderId : '';

  return {
    id: typeof entry.id === 'string' && entry.id ? entry.id : crypto.randomUUID(),
    title: typeof entry.title === 'string'
      ? entry.title
      : buildRecordingTitle(transcript, createdAt),
    transcript,
    summary,
    summaryUpdatedAt: Number(entry.summaryUpdatedAt || 0) || null,
    isCloudSynced,
    syncStatus,
    version,
    createdAt,
    updatedAt,
    deletedAt,
    syncedAt,
    route,
    stats: entry.stats && typeof entry.stats === 'object' ? entry.stats : {},
    linkedNoteId,
    folderId,
  };
}

function buildLinkedNoteTextFromRecording(recording = {}) {
  const summary = String(recording.summary || '').trim();
  const transcript = String(recording.transcript || '').trim();
  const createdAt = Number(recording.createdAt || Date.now());
  const durationMs = Number(recording.stats && recording.stats.durationMs ? recording.stats.durationMs : 0);
  const durationLine = Number.isFinite(durationMs) && durationMs > 0
    ? `- Duration: ${Math.round(durationMs / 60000)} min`
    : '';
  return [
    summary ? `## Summary\n${summary}` : '## Summary\nNo summary has been generated yet.',
    '## Source Recording',
    `- Recorded: ${new Date(Number.isFinite(createdAt) ? createdAt : Date.now()).toLocaleString()}`,
    durationLine,
    '',
    '## Transcript',
    transcript || 'Transcript is empty.',
  ].filter((line) => line !== '').join('\n');
}

function getSortedRecordings(recordings = []) {
  return (Array.isArray(recordings) ? recordings : [])
    .slice()
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function loadNotesData({
  readLocalStateValue,
  writeLocalStateValue,
  notesStateKey,
} = {}) {
  let notesData = readLocalStateValue(notesStateKey, null);
  if (!notesData || Array.isArray(notesData)) {
    notesData = {
      folders: [],
      notes: [],
    };
  }
  if (!notesData.folders) notesData.folders = [];
  if (!notesData.notes) notesData.notes = [];
  notesData.folders = normalizeFolderList(notesData.folders);
  const availableNoteFolderIds = new Set(notesData.folders.map((folder) => folder.id));
  notesData.notes = notesData.notes.map((note) => {
    const normalizedFolderId = normalizeNoteFolderId(note.folderId, availableNoteFolderIds);
    const createdAtRaw = Number(note.createdAt || note.lastModified || Date.now());
    const createdAt = Number.isFinite(createdAtRaw) ? createdAtRaw : Date.now();
    const lastModifiedRaw = Number(note.lastModified || note.updatedAt || createdAt || Date.now());
    const lastModified = Number.isFinite(lastModifiedRaw) ? lastModifiedRaw : Date.now();
    const syncedAtRaw = Number(note.syncedAt || 0);
    const isCloudSynced = typeof note.isCloudSynced === 'boolean' ? note.isCloudSynced : true;
    const versionRaw = Number.parseInt(note.version, 10);
    return {
      ...note,
      folderId: normalizedFolderId,
      createdAt,
      lastModified,
      updatedAt: Number(note.updatedAt || lastModified) || lastModified,
      isCloudSynced,
      syncStatus: typeof note.syncStatus === 'string' ? note.syncStatus : (isCloudSynced ? 'synced' : 'pending'),
      syncedAt: Number.isFinite(syncedAtRaw) && syncedAtRaw > 0 ? syncedAtRaw : null,
      version: Number.isFinite(versionRaw) && versionRaw > 0 ? versionRaw : 1,
      deletedAt: note.deletedAt ? Number(note.deletedAt) : null,
    };
  });
  writeLocalStateValue(notesStateKey, notesData);
  return notesData;
}

function loadChatsData({
  readLocalStateValue,
  writeLocalStateValue,
  chatsStateKey,
  notesData,
} = {}) {
  const normalizeChatForFolders = (entry = {}) => {
    const availableFolderIds = new Set((notesData.folders || []).map((folder) => folder.id));
    return normalizeChatEntry(entry, { availableFolderIds });
  };

  let chatsData = readLocalStateValue(chatsStateKey, null);
  if (!chatsData || !Array.isArray(chatsData.chats)) {
    chatsData = {
      chats: [],
    };
  } else {
    const uniqueChats = [];
    const seen = new Set();
    for (const chat of chatsData.chats) {
      if (chat && chat.id && !seen.has(chat.id)) {
        seen.add(chat.id);
        uniqueChats.push(normalizeChatForFolders(chat));
      }
    }
    chatsData.chats = uniqueChats;
  }
  writeLocalStateValue(chatsStateKey, chatsData);
  return chatsData;
}

function loadRecordingsData({
  readLocalStateValue,
  writeLocalStateValue,
  recordingsStateKey,
} = {}) {
  let recordingsData = readLocalStateValue(recordingsStateKey, null);
  if (!recordingsData || Array.isArray(recordingsData)) {
    recordingsData = {
      recordings: [],
    };
  }
  if (!Array.isArray(recordingsData.recordings)) {
    recordingsData.recordings = [];
  }
  recordingsData.recordings = recordingsData.recordings.map((entry) => normalizeRecordingEntry(entry));
  if (Object.prototype.hasOwnProperty.call(recordingsData, 'tags')) {
    delete recordingsData.tags;
  }
  writeLocalStateValue(recordingsStateKey, recordingsData);
  return recordingsData;
}

function addRecordingEntry({ transcript = '', route = {}, stats = {} } = {}, {
  recordingsData,
  settings,
  hasStoredAuthJwt,
  persistRecordingsData,
} = {}) {
  const createdAt = Date.now();
  const cleanTranscript = typeof transcript === 'string' ? transcript.trim() : '';
  const nextNumber = recordingsData.recordings.length + 1;
  const isAuthenticated = hasStoredAuthJwt();
  const isStrictPrivacy = settings?.syncSettings?.strictPrivacyMode === true;
  const shouldCloudSync = isAuthenticated && !isStrictPrivacy;

  const entry = normalizeRecordingEntry({
    id: crypto.randomUUID(),
    title: `Recording #${nextNumber}`,
    transcript: cleanTranscript,
    summary: '',
    summaryUpdatedAt: null,
    createdAt,
    updatedAt: createdAt,
    route,
    stats,
    version: 1,
    isCloudSynced: shouldCloudSync,
    syncStatus: shouldCloudSync ? 'pending' : 'synced',
  });
  recordingsData.recordings.push(entry);
  persistRecordingsData();
  return entry;
}

function updateRecordingTranscript(recordingId, transcript, {
  recordingsData,
  persistRecordingsData,
} = {}) {
  const index = recordingsData.recordings.findIndex((item) => item.id === recordingId);
  if (index < 0) {
    return null;
  }

  const current = recordingsData.recordings[index];
  const nextTranscript = typeof transcript === 'string' ? transcript.trim() : '';
  const updatedAt = Date.now();
  const updated = normalizeRecordingEntry({
    ...current,
    transcript: nextTranscript,
    title: current.title,
    summary: '',
    summaryUpdatedAt: null,
    updatedAt,
    syncStatus: current.isCloudSynced ? 'pending' : current.syncStatus,
    version: (Number.parseInt(current.version, 10) || 1) + 1,
  });
  recordingsData.recordings[index] = updated;
  persistRecordingsData();
  return updated;
}

function updateRecordingMetadata(recordingId, updates = {}, {
  recordingsData,
  notesData,
  persistRecordingsData,
} = {}) {
  const index = recordingsData.recordings.findIndex((item) => item.id === recordingId);
  if (index < 0) {
    return null;
  }

  const current = recordingsData.recordings[index];
  const updatedAt = Date.now();

  const nextTitle = typeof updates.title === 'string' ? updates.title : current.title;
  const nextIsCloudSynced = typeof updates.isCloudSynced === 'boolean'
    ? updates.isCloudSynced
    : current.isCloudSynced;
  const requestedFolderId = typeof updates.folderId === 'string'
    ? updates.folderId.trim()
    : String(current.folderId || '').trim();
  let nextFolderId = requestedFolderId;
  if (nextFolderId && nextFolderId !== 'default') {
    const hasFolder = Array.isArray(notesData?.folders)
      && notesData.folders.some((folder) => String(folder?.id || '').trim() === nextFolderId);
    if (!hasFolder) {
      nextFolderId = '';
    }
  } else {
    nextFolderId = '';
  }

  const updated = normalizeRecordingEntry({
    ...current,
    title: nextTitle,
    isCloudSynced: nextIsCloudSynced,
    syncStatus: nextIsCloudSynced ? 'pending' : 'synced',
    folderId: nextFolderId,
    updatedAt,
    version: (Number.parseInt(current.version, 10) || 1) + 1,
  });
  recordingsData.recordings[index] = updated;
  persistRecordingsData();
  return updated;
}

function updateRecordingSummary(recordingId, summaryText, {
  recordingsData,
  persistRecordingsData,
} = {}) {
  const index = recordingsData.recordings.findIndex((item) => item.id === recordingId);
  if (index < 0) {
    return null;
  }

  const current = recordingsData.recordings[index];
  const updatedAt = Date.now();
  const updated = normalizeRecordingEntry({
    ...current,
    summary: typeof summaryText === 'string' ? summaryText.trim() : '',
    summaryUpdatedAt: updatedAt,
    updatedAt,
    syncStatus: current.isCloudSynced ? 'pending' : current.syncStatus,
    version: (Number.parseInt(current.version, 10) || 1) + 1,
  });
  recordingsData.recordings[index] = updated;
  persistRecordingsData();
  return updated;
}

function deleteRecording(recordingId, {
  recordingsData,
  notesData,
  addPendingDelete,
  persistNotesData,
  persistRecordingsData,
} = {}) {
  const existing = recordingsData.recordings.find((item) => item.id === recordingId);
  if (existing && existing.isCloudSynced) {
    addPendingDelete('recordings', {
      id: existing.id,
      updatedAt: Date.now(),
      version: (Number.parseInt(existing.version, 10) || 1) + 1,
    });
  }
  const beforeCount = recordingsData.recordings.length;
  recordingsData.recordings = recordingsData.recordings.filter((item) => item.id !== recordingId);
  if (recordingsData.recordings.length === beforeCount) {
    return false;
  }
  notesData.notes = notesData.notes.map((note) => {
    const normalized = normalizeNoteEntry(note);
    if (!normalized.sourceRecordingIds.includes(recordingId)) {
      return normalized;
    }
    const now = Date.now();
    return normalizeNoteEntry({
      ...normalized,
      sourceRecordingIds: normalized.sourceRecordingIds.filter((id) => id !== recordingId),
      lastModified: now,
      updatedAt: now,
      version: normalized.isCloudSynced
        ? (Number.parseInt(normalized.version, 10) || 1) + 1
        : (Number.parseInt(normalized.version, 10) || 1),
    });
  });
  persistNotesData();
  persistRecordingsData();
  return true;
}

function createLinkedNoteFromRecording(recordingId, {
  recordingsData,
  notesData,
  hasStoredAuthJwt,
  isStrictPrivacyModeEnabled,
  getDefaultStickyNoteColorId,
  persistNotesData,
  persistRecordingsData,
} = {}) {
  const recordingIndex = recordingsData.recordings.findIndex((entry) => entry.id === recordingId);
  if (recordingIndex < 0) {
    return null;
  }

  const recording = normalizeRecordingEntry(recordingsData.recordings[recordingIndex]);
  if (recording.linkedNoteId) {
    const existingNote = notesData.notes.find((entry) => entry.id === recording.linkedNoteId);
    if (existingNote) {
      return {
        note: normalizeNoteEntry(existingNote),
        recording,
      };
    }
  }
  const now = Date.now();
  const isAuthenticated = hasStoredAuthJwt();
  const shouldCloudSync = isAuthenticated && !isStrictPrivacyModeEnabled();
  const note = normalizeNoteEntry({
    id: crypto.randomUUID(),
    title: recording.title || 'Recording note',
    text: buildLinkedNoteTextFromRecording(recording),
    colorId: getDefaultStickyNoteColorId(),
    folderId: '',
    createdAt: now,
    lastModified: now,
    updatedAt: now,
    version: 1,
    isCloudSynced: shouldCloudSync,
    sourceRecordingIds: [recording.id],
  });

  const updatedRecording = normalizeRecordingEntry({
    ...recording,
    linkedNoteId: note.id,
    updatedAt: now,
    syncStatus: recording.isCloudSynced ? 'pending' : recording.syncStatus,
    version: (Number.parseInt(recording.version, 10) || 1) + 1,
  });

  notesData.notes.push(note);
  recordingsData.recordings[recordingIndex] = updatedRecording;
  persistNotesData();
  persistRecordingsData();
  return {
    note,
    recording: updatedRecording,
  };
}

function linkRecordingToNote(recordingId, noteId, {
  recordingsData,
  notesData,
  persistNotesData,
  persistRecordingsData,
} = {}) {
  const recordingIndex = recordingsData.recordings.findIndex((entry) => entry.id === recordingId);
  const noteIndex = notesData.notes.findIndex((entry) => entry.id === noteId);
  if (recordingIndex < 0 || noteIndex < 0) {
    return null;
  }

  const now = Date.now();
  const recording = normalizeRecordingEntry(recordingsData.recordings[recordingIndex]);
  const note = normalizeNoteEntry(notesData.notes[noteIndex]);
  const previousNoteId = recording.linkedNoteId;
  const sourceRecordingIds = Array.from(new Set([...(note.sourceRecordingIds || []), recording.id]));

  if (previousNoteId && previousNoteId !== note.id) {
    const previousNoteIndex = notesData.notes.findIndex((entry) => entry.id === previousNoteId);
    if (previousNoteIndex >= 0) {
      const previousNote = normalizeNoteEntry(notesData.notes[previousNoteIndex]);
      notesData.notes[previousNoteIndex] = normalizeNoteEntry({
        ...previousNote,
        sourceRecordingIds: previousNote.sourceRecordingIds.filter((id) => id !== recording.id),
        lastModified: now,
        updatedAt: now,
        version: previousNote.isCloudSynced
          ? (Number.parseInt(previousNote.version, 10) || 1) + 1
          : (Number.parseInt(previousNote.version, 10) || 1),
      });
    }
  }

  const updatedNote = normalizeNoteEntry({
    ...note,
    sourceRecordingIds,
    lastModified: now,
    updatedAt: now,
    version: note.isCloudSynced
      ? (Number.parseInt(note.version, 10) || 1) + 1
      : (Number.parseInt(note.version, 10) || 1),
  });
  const updatedRecording = normalizeRecordingEntry({
    ...recording,
    linkedNoteId: updatedNote.id,
    updatedAt: now,
    syncStatus: recording.isCloudSynced ? 'pending' : recording.syncStatus,
    version: (Number.parseInt(recording.version, 10) || 1) + 1,
  });

  notesData.notes[noteIndex] = updatedNote;
  recordingsData.recordings[recordingIndex] = updatedRecording;
  persistNotesData();
  persistRecordingsData();
  return {
    note: updatedNote,
    recording: updatedRecording,
  };
}

function unlinkRecordingFromNote(recordingId, {
  recordingsData,
  notesData,
  persistNotesData,
  persistRecordingsData,
} = {}) {
  const recordingIndex = recordingsData.recordings.findIndex((entry) => entry.id === recordingId);
  if (recordingIndex < 0) {
    return null;
  }

  const now = Date.now();
  const recording = normalizeRecordingEntry(recordingsData.recordings[recordingIndex]);
  const previousNoteId = recording.linkedNoteId;
  let updatedNote = null;

  if (previousNoteId) {
    const noteIndex = notesData.notes.findIndex((entry) => entry.id === previousNoteId);
    if (noteIndex >= 0) {
      const note = normalizeNoteEntry(notesData.notes[noteIndex]);
      updatedNote = normalizeNoteEntry({
        ...note,
        sourceRecordingIds: (note.sourceRecordingIds || []).filter((id) => id !== recording.id),
        lastModified: now,
        updatedAt: now,
        version: note.isCloudSynced
          ? (Number.parseInt(note.version, 10) || 1) + 1
          : (Number.parseInt(note.version, 10) || 1),
      });
      notesData.notes[noteIndex] = updatedNote;
    }
  }

  const updatedRecording = normalizeRecordingEntry({
    ...recording,
    linkedNoteId: null,
    updatedAt: now,
    syncStatus: recording.isCloudSynced ? 'pending' : recording.syncStatus,
    version: (Number.parseInt(recording.version, 10) || 1) + 1,
  });

  recordingsData.recordings[recordingIndex] = updatedRecording;
  persistNotesData();
  persistRecordingsData();
  return {
    note: updatedNote,
    recording: updatedRecording,
  };
}

function createDomainDataController({
  readLocalStateValue,
  writeLocalStateValue,
  notesStateKey,
  chatsStateKey,
  recordingsStateKey,
  getDashboardWindow = () => null,
  hasStoredAuthJwt = () => false,
  rebuildTrayMenuIfReady = () => {},
  scheduleSyncRun = () => {},
  getSettings = () => ({}),
  addPendingDelete = () => {},
  isStrictPrivacyModeEnabled = () => false,
  getDefaultStickyNoteColorId = () => 'yellow',
} = {}) {
  const notesData = loadNotesData({
    readLocalStateValue,
    writeLocalStateValue,
    notesStateKey,
  });

  const normalizeChatForCurrentFolders = (entry = {}) => {
    const availableFolderIds = new Set((notesData.folders || []).map((folder) => folder.id));
    return normalizeChatEntry(entry, { availableFolderIds });
  };

  const chatsData = loadChatsData({
    readLocalStateValue,
    writeLocalStateValue,
    chatsStateKey,
    notesData,
  });

  const recordingsData = loadRecordingsData({
    readLocalStateValue,
    writeLocalStateValue,
    recordingsStateKey,
  });

  function broadcastChatsUpdate() {
    const dashboardWindow = getDashboardWindow();
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('chats-updated', chatsData);
    }
  }

  function persistChatsData(options = {}) {
    const shouldScheduleSync = options.triggerSync !== false;
    chatsData.chats = (Array.isArray(chatsData.chats) ? chatsData.chats : [])
      .map((entry) => normalizeChatForCurrentFolders(entry));
    writeLocalStateValue(chatsStateKey, chatsData);
    broadcastChatsUpdate();
    rebuildTrayMenuIfReady();
    if (shouldScheduleSync) {
      scheduleSyncRun();
    }
  }

  function broadcastNotesUpdate() {
    const dashboardWindow = getDashboardWindow();
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('notes-updated', {
        ...notesData,
        isAuthenticated: hasStoredAuthJwt(),
      });
    }
  }

  function persistNotesData(options = {}) {
    const shouldScheduleSync = options.triggerSync !== false;
    notesData.folders = normalizeFolderList(notesData.folders);
    const availableFolderIds = new Set(notesData.folders.map((folder) => folder.id));
    notesData.notes = notesData.notes.map((note) => normalizeNoteEntry({
      ...note,
      folderId: normalizeNoteFolderId(note.folderId, availableFolderIds),
    }));
    writeLocalStateValue(notesStateKey, notesData);
    broadcastNotesUpdate();
    rebuildTrayMenuIfReady();
    if (shouldScheduleSync) {
      scheduleSyncRun();
    }
  }

  function getSortedRecordingsForController() {
    return getSortedRecordings(recordingsData.recordings);
  }

  function broadcastRecordingsUpdate() {
    const dashboardWindow = getDashboardWindow();
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('recordings-updated', {
        recordings: getSortedRecordingsForController(),
      });
    }
  }

  function persistRecordingsData(options = {}) {
    const shouldScheduleSync = options.triggerSync !== false;
    writeLocalStateValue(recordingsStateKey, recordingsData);
    broadcastRecordingsUpdate();
    rebuildTrayMenuIfReady();
    if (shouldScheduleSync) {
      scheduleSyncRun();
    }
  }

  function addRecordingEntryForController({ transcript = '', route = {}, stats = {} } = {}) {
    return addRecordingEntry({ transcript, route, stats }, {
      recordingsData,
      settings: getSettings(),
      hasStoredAuthJwt,
      persistRecordingsData,
    });
  }

  function updateRecordingTranscriptForController(recordingId, transcript) {
    return updateRecordingTranscript(recordingId, transcript, {
      recordingsData,
      persistRecordingsData,
    });
  }

  function updateRecordingMetadataForController(recordingId, updates = {}) {
    return updateRecordingMetadata(recordingId, updates, {
      recordingsData,
      notesData,
      persistRecordingsData,
    });
  }

  function updateRecordingSummaryForController(recordingId, summaryText) {
    return updateRecordingSummary(recordingId, summaryText, {
      recordingsData,
      persistRecordingsData,
    });
  }

  function deleteRecordingForController(recordingId) {
    return deleteRecording(recordingId, {
      recordingsData,
      notesData,
      addPendingDelete,
      persistNotesData,
      persistRecordingsData,
    });
  }

  function createLinkedNoteFromRecordingForController(recordingId) {
    return createLinkedNoteFromRecording(recordingId, {
      recordingsData,
      notesData,
      hasStoredAuthJwt,
      isStrictPrivacyModeEnabled,
      getDefaultStickyNoteColorId,
      persistNotesData,
      persistRecordingsData,
    });
  }

  function linkRecordingToNoteForController(recordingId, noteId) {
    return linkRecordingToNote(recordingId, noteId, {
      recordingsData,
      notesData,
      persistNotesData,
      persistRecordingsData,
    });
  }

  function unlinkRecordingFromNoteForController(recordingId) {
    return unlinkRecordingFromNote(recordingId, {
      recordingsData,
      notesData,
      persistNotesData,
      persistRecordingsData,
    });
  }

  return {
    addRecordingEntry: addRecordingEntryForController,
    broadcastChatsUpdate,
    broadcastNotesUpdate,
    broadcastRecordingsUpdate,
    createLinkedNoteFromRecording: createLinkedNoteFromRecordingForController,
    deleteRecording: deleteRecordingForController,
    getChatsData: () => chatsData,
    getNotesData: () => notesData,
    getRecordingsData: () => recordingsData,
    getSortedRecordings: getSortedRecordingsForController,
    linkRecordingToNote: linkRecordingToNoteForController,
    normalizeChatEntry: normalizeChatForCurrentFolders,
    persistChatsData,
    persistNotesData,
    persistRecordingsData,
    unlinkRecordingFromNote: unlinkRecordingFromNoteForController,
    updateRecordingMetadata: updateRecordingMetadataForController,
    updateRecordingSummary: updateRecordingSummaryForController,
    updateRecordingTranscript: updateRecordingTranscriptForController,
  };
}

module.exports = {
  addRecordingEntry,
  buildLinkedNoteTextFromRecording,
  buildRecordingTitle,
  createDomainDataController,
  createLinkedNoteFromRecording,
  deleteRecording,
  getSortedRecordings,
  hasNoteMutableFieldChanges,
  linkRecordingToNote,
  loadChatsData,
  loadNotesData,
  loadRecordingsData,
  normalizeChatEntry,
  normalizeFolderEntry,
  normalizeFolderList,
  normalizeNoteEntry,
  normalizeNoteFolderId,
  normalizeRecordingEntry,
  noteSourceRecordingIdsEqual,
  unlinkRecordingFromNote,
  updateRecordingMetadata,
  updateRecordingSummary,
  updateRecordingTranscript,
};
