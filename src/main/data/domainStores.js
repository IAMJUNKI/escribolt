const crypto = require('crypto');
const { persistDomainMutation, persistDomainMutationBatch } = require('./cloudMutationService');

const CLOUD_POLICIES = new Set(['enabled', 'paused']);
const CLOUD_STATES = new Set(['local-only', 'pending', 'synced', 'paused', 'deletion-pending', 'conflict', 'failed']);

function normalizeCloudMetadata(entry = {}, { version = 1 } = {}) {
  const syncAccountId = typeof entry.syncAccountId === 'string' ? entry.syncAccountId.trim() : '';
  const cloudRemoteId = typeof entry.cloudRemoteId === 'string' ? entry.cloudRemoteId.trim() : '';
  const hasAccountScope = Boolean(syncAccountId);
  const requestedPolicy = CLOUD_POLICIES.has(entry.cloudPolicy) ? entry.cloudPolicy : '';
  const cloudPolicy = hasAccountScope
    ? (requestedPolicy || (entry.isCloudSynced === false ? 'paused' : 'enabled'))
    : 'paused';
  const isCloudSynced = hasAccountScope && cloudPolicy === 'enabled';
  const requestedState = CLOUD_STATES.has(entry.cloudState) ? entry.cloudState : '';
  let cloudState = 'local-only';
  if (hasAccountScope && cloudPolicy === 'paused') {
    cloudState = 'paused';
  } else if (isCloudSynced) {
    cloudState = requestedState && requestedState !== 'local-only' && requestedState !== 'paused'
      ? requestedState
      : (cloudRemoteId ? 'synced' : 'pending');
  }
  const localRevisionRaw = Number.parseInt(entry.localRevision, 10);
  const localRevision = Math.max(
    1,
    Number.isFinite(localRevisionRaw) ? localRevisionRaw : 0,
    Number.parseInt(version, 10) || 1,
  );
  return {
    cloudPolicy,
    cloudState,
    syncAccountId,
    cloudRemoteId,
    localRevision,
    isCloudSynced,
  };
}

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
  const cloudMetadata = normalizeCloudMetadata(folder, { version });
  const isCloudSynced = cloudMetadata.isCloudSynced;
  const syncStatus = typeof folder.syncStatus === 'string'
    ? folder.syncStatus
    : 'synced';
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
    ...cloudMetadata,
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
  const cloudMetadata = normalizeCloudMetadata(note, { version });
  const isCloudSynced = cloudMetadata.isCloudSynced;
  const syncedAtRaw = Number(note.syncedAt || 0);
  const syncedAt = Number.isFinite(syncedAtRaw) && syncedAtRaw > 0 ? syncedAtRaw : null;
  const syncStatus = typeof note.syncStatus === 'string'
    ? note.syncStatus
    : 'synced';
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
    ...cloudMetadata,
  };
}

function normalizeChatEntry(entry = {}, { availableFolderIds = null } = {}) {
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
  const folderId = availableFolderIds instanceof Set
    ? normalizeNoteFolderId(rawFolderId, availableFolderIds)
    : (rawFolderId === 'default' ? '' : rawFolderId);
  const cloudMetadata = normalizeCloudMetadata(entry, { version });
  const isCloudSynced = cloudMetadata.isCloudSynced;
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
    ...cloudMetadata,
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
    || String(currentNote.cloudPolicy || '') !== String(nextNote.cloudPolicy || '')
    || String(currentNote.syncAccountId || '') !== String(nextNote.syncAccountId || '')
    || String(currentNote.cloudRemoteId || '') !== String(nextNote.cloudRemoteId || '')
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

const LIVE_RECORDING_STATUSES = ['live', 'interrupted'];

function normalizeRecordingEntry(entry = {}) {
  const createdAt = Number(entry.createdAt || Date.now());
  const updatedAt = Number(entry.updatedAt || createdAt || Date.now());
  const transcript = typeof entry.transcript === 'string' ? entry.transcript : '';
  const summary = typeof entry.summary === 'string' ? entry.summary : '';
  const route = entry.route && typeof entry.route === 'object' ? entry.route : {};
  const summaryRoute = entry.summaryRoute && typeof entry.summaryRoute === 'object' ? entry.summaryRoute : null;
  const captureMode = entry.captureMode === 'all-audio' ? 'all-audio' : 'system-only';
  const versionRaw = Number.parseInt(entry.version, 10);
  const version = Number.isFinite(versionRaw) && versionRaw > 0 ? versionRaw : 1;
  const cloudMetadata = normalizeCloudMetadata(entry, { version });
  const isCloudSynced = cloudMetadata.isCloudSynced;
  const syncStatus = typeof entry.syncStatus === 'string' ? entry.syncStatus : 'synced';
  const deletedAtRaw = Number(entry.deletedAt || 0);
  const deletedAt = Number.isFinite(deletedAtRaw) && deletedAtRaw > 0 ? deletedAtRaw : null;
  const syncedAtRaw = Number(entry.syncedAt || 0);
  const syncedAt = Number.isFinite(syncedAtRaw) && syncedAtRaw > 0 ? syncedAtRaw : null;
  const linkedNoteId = typeof entry.linkedNoteId === 'string' && entry.linkedNoteId.trim()
    ? entry.linkedNoteId.trim()
    : null;
  const rawFolderId = typeof entry.folderId === 'string' ? entry.folderId.trim() : '';
  const folderId = rawFolderId && rawFolderId !== 'default' ? rawFolderId : '';
  const transcriptId = typeof entry.transcriptId === 'string' && entry.transcriptId.trim()
    ? entry.transcriptId.trim()
    : '';

  return {
    id: typeof entry.id === 'string' && entry.id ? entry.id : crypto.randomUUID(),
    title: typeof entry.title === 'string'
      ? entry.title
      : buildRecordingTitle(transcript, createdAt),
    transcript,
    transcriptId,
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
    summaryRoute,
    captureMode,
    recordingConsentAt: Number(entry.recordingConsentAt || 0) || null,
    stats: entry.stats && typeof entry.stats === 'object' ? entry.stats : {},
    linkedNoteId,
    folderId,
    // 'live' while a live meeting is being transcribed; 'interrupted' if it never finished.
    liveStatus: LIVE_RECORDING_STATUSES.includes(entry.liveStatus) ? entry.liveStatus : '',
    ...cloudMetadata,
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
    return normalizeNoteEntry({
      ...note,
      folderId: normalizedFolderId,
    });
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
  recordingsData.recordings = recordingsData.recordings.map((entry) => normalizeRecordingEntry(
    // A meeting still marked live at startup was cut off (the app quit or crashed).
    entry && entry.liveStatus === 'live' ? { ...entry, liveStatus: 'interrupted' } : entry,
  ));
  if (Object.prototype.hasOwnProperty.call(recordingsData, 'tags')) {
    delete recordingsData.tags;
  }
  writeLocalStateValue(recordingsStateKey, recordingsData);
  return recordingsData;
}

function padTwo(value) {
  return String(value).padStart(2, '0');
}

/**
 * Default meeting title: "Meeting DD-MM-YYYY HH:MM" in local time, using when the meeting
 * started. Falls back to save time minus duration, then to save time.
 */
function buildDefaultMeetingTitle(stats = {}, createdAt = Date.now()) {
  const startedAt = Number(stats && stats.startedAt) || 0;
  const durationMs = Number(stats && stats.durationMs) || 0;
  const timestamp = startedAt > 0
    ? startedAt
    : (durationMs > 0 ? createdAt - durationMs : createdAt);
  const date = new Date(timestamp);
  return `Meeting ${padTwo(date.getDate())}-${padTwo(date.getMonth() + 1)}-${date.getFullYear()} ${padTwo(date.getHours())}:${padTwo(date.getMinutes())}`;
}

function resolveNewRecordingCloudFields({ settings, hasStoredAuthJwt, getActiveAccountId = () => '' } = {}) {
  const isAuthenticated = hasStoredAuthJwt();
  const isStrictPrivacy = settings?.syncSettings?.strictPrivacyMode === true;
  const syncAccountId = String(getActiveAccountId() || '').trim();
  const shouldCloudSync = isAuthenticated && Boolean(syncAccountId) && !isStrictPrivacy;
  return {
    isCloudSynced: shouldCloudSync,
    syncStatus: shouldCloudSync ? 'pending' : 'synced',
    cloudPolicy: shouldCloudSync ? 'enabled' : 'paused',
    cloudState: shouldCloudSync ? 'pending' : 'local-only',
    syncAccountId: shouldCloudSync ? syncAccountId : '',
  };
}

/**
 * A meeting with a live transcript gets its entry (and tab) as soon as it starts.
 * It stays local-only until it is finished, so a half-done meeting is never synced.
 */
function addLiveRecordingEntry({ captureMode = 'system-only', recordingConsentAt = null, startedAt = Date.now() } = {}, {
  recordingsData,
  persistRecordingsData,
} = {}) {
  const createdAt = Date.now();
  const stats = { startedAt };
  const entry = normalizeRecordingEntry({
    id: crypto.randomUUID(),
    title: buildDefaultMeetingTitle(stats, createdAt),
    transcript: '',
    summary: '',
    summaryUpdatedAt: null,
    createdAt,
    updatedAt: createdAt,
    route: { transport: 'live-stream' },
    summaryRoute: null,
    captureMode,
    recordingConsentAt,
    stats,
    version: 1,
    isCloudSynced: false,
    syncStatus: 'synced',
    cloudPolicy: 'paused',
    cloudState: 'local-only',
    syncAccountId: '',
    cloudRemoteId: '',
    localRevision: 1,
    liveStatus: 'live',
  });
  recordingsData.recordings.push(entry);
  persistRecordingsData();
  return entry;
}

/** Fill in a live meeting when it ends (or mark it interrupted), then let it sync like any other. */
function finishLiveRecordingEntry(recordingId, {
  transcript = '',
  route = null,
  stats = null,
  liveStatus = '',
} = {}, {
  recordingsData,
  settings,
  hasStoredAuthJwt,
  getActiveAccountId = () => '',
  persistRecordingsData,
} = {}) {
  const index = recordingsData.recordings.findIndex((item) => item.id === recordingId);
  if (index < 0) return null;
  const current = recordingsData.recordings[index];
  const updatedAt = Date.now();
  const updated = normalizeRecordingEntry({
    ...current,
    ...resolveNewRecordingCloudFields({ settings, hasStoredAuthJwt, getActiveAccountId }),
    transcript: typeof transcript === 'string' ? transcript.trim() : '',
    route: route && typeof route === 'object' ? route : current.route,
    stats: stats && typeof stats === 'object' ? { ...current.stats, ...stats } : current.stats,
    liveStatus,
    updatedAt,
    version: (Number.parseInt(current.version, 10) || 1) + 1,
    localRevision: (Number.parseInt(current.localRevision, 10) || 1) + 1,
  });
  recordingsData.recordings[index] = updated;
  persistRecordingsData();
  return updated;
}

/**
 * Save a live meeting's transcript as it grows (for chat context and crash safety).
 * No version bump: the meeting is not synced until it ends.
 */
function updateLiveRecordingTranscript(recordingId, transcript, {
  recordingsData,
  persistRecordingsData,
} = {}) {
  const index = recordingsData.recordings.findIndex((item) => item.id === recordingId);
  if (index < 0 || recordingsData.recordings[index].liveStatus !== 'live') return null;
  const nextTranscript = typeof transcript === 'string' ? transcript.trim() : '';
  if (recordingsData.recordings[index].transcript === nextTranscript) return recordingsData.recordings[index];
  recordingsData.recordings[index] = normalizeRecordingEntry({
    ...recordingsData.recordings[index],
    transcript: nextTranscript,
    updatedAt: Date.now(),
  });
  persistRecordingsData();
  return recordingsData.recordings[index];
}

/** Resuming a finished meeting: mark it live again (when transcribing live) and keep everything else. */
function resumeRecordingEntry(recordingId, { live = false } = {}, {
  recordingsData,
  persistRecordingsData,
} = {}) {
  const index = recordingsData.recordings.findIndex((item) => item.id === recordingId);
  if (index < 0) return null;
  if (live) {
    recordingsData.recordings[index] = normalizeRecordingEntry({
      ...recordingsData.recordings[index],
      liveStatus: 'live',
      updatedAt: Date.now(),
    });
    persistRecordingsData();
  }
  return recordingsData.recordings[index];
}

/** A resumed meeting ends: keep its sync choices, add the new time, and sync if it syncs. */
function finishResumedRecordingEntry(recordingId, {
  transcript,
  addedDurationMs = 0,
  liveStatus = '',
} = {}, {
  recordingsData,
  persistRecordingsData,
} = {}) {
  const index = recordingsData.recordings.findIndex((item) => item.id === recordingId);
  if (index < 0) return null;
  const current = recordingsData.recordings[index];
  const nextTranscript = typeof transcript === 'string' ? transcript.trim() : current.transcript;
  const changed = nextTranscript !== current.transcript;
  const previousDuration = Number(current.stats && current.stats.durationMs) || 0;
  recordingsData.recordings[index] = normalizeRecordingEntry({
    ...current,
    transcript: nextTranscript,
    stats: {
      ...(current.stats || {}),
      ...(addedDurationMs > 0 ? { durationMs: previousDuration + addedDurationMs } : {}),
    },
    liveStatus,
    updatedAt: Date.now(),
    ...(changed ? {
      syncStatus: current.isCloudSynced ? 'pending' : current.syncStatus,
      version: (Number.parseInt(current.version, 10) || 1) + 1,
      localRevision: (Number.parseInt(current.localRevision, 10) || 1) + 1,
    } : {}),
  });
  persistRecordingsData();
  return recordingsData.recordings[index];
}

function addRecordingEntry({ transcript = '', route = {}, summaryRoute = null, captureMode = 'system-only', recordingConsentAt = null, stats = {}, liveStatus = '' } = {}, {
  recordingsData,
  settings,
  hasStoredAuthJwt,
  getActiveAccountId = () => '',
  persistRecordingsData,
} = {}) {
  const createdAt = Date.now();
  const cleanTranscript = typeof transcript === 'string' ? transcript.trim() : '';
  const isAuthenticated = hasStoredAuthJwt();
  const isStrictPrivacy = settings?.syncSettings?.strictPrivacyMode === true;
  const syncAccountId = String(getActiveAccountId() || '').trim();
  const shouldCloudSync = isAuthenticated && Boolean(syncAccountId) && !isStrictPrivacy;

  const entry = normalizeRecordingEntry({
    id: crypto.randomUUID(),
    title: buildDefaultMeetingTitle(stats, createdAt),
    transcript: cleanTranscript,
    summary: '',
    summaryUpdatedAt: null,
    createdAt,
    updatedAt: createdAt,
    route,
    summaryRoute,
    captureMode,
    recordingConsentAt,
    stats,
    version: 1,
    isCloudSynced: shouldCloudSync,
    syncStatus: shouldCloudSync ? 'pending' : 'synced',
    cloudPolicy: shouldCloudSync ? 'enabled' : 'paused',
    cloudState: shouldCloudSync ? 'pending' : 'local-only',
    syncAccountId: shouldCloudSync ? syncAccountId : '',
    cloudRemoteId: '',
    localRevision: 1,
    liveStatus,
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
    localRevision: (Number.parseInt(current.localRevision, 10) || 1) + 1,
  });
  recordingsData.recordings[index] = updated;
  persistRecordingsData();
  return updated;
}

/**
 * Fill in a meeting whose transcription failed once it has been transcribed
 * again from the kept audio: new transcript and route, no longer "cut off".
 */
function completeRecordingRetry(recordingId, { transcript = '', route = null } = {}, {
  recordingsData,
  persistRecordingsData,
} = {}) {
  const index = recordingsData.recordings.findIndex((item) => item.id === recordingId);
  if (index < 0) return null;
  const current = recordingsData.recordings[index];
  const { endedBecause: _endedBecause, ...stats } = current.stats || {};
  const updated = normalizeRecordingEntry({
    ...current,
    transcript: typeof transcript === 'string' ? transcript.trim() : '',
    route: route && typeof route === 'object' ? route : current.route,
    stats,
    summary: '',
    summaryUpdatedAt: null,
    liveStatus: '',
    updatedAt: Date.now(),
    syncStatus: current.isCloudSynced ? 'pending' : current.syncStatus,
    version: (Number.parseInt(current.version, 10) || 1) + 1,
    localRevision: (Number.parseInt(current.localRevision, 10) || 1) + 1,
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
    ...Object.fromEntries(
      ['cloudPolicy', 'cloudState', 'syncAccountId', 'cloudRemoteId']
        .filter((field) => Object.prototype.hasOwnProperty.call(updates, field))
        .map((field) => [field, updates[field]]),
    ),
    title: nextTitle,
    isCloudSynced: nextIsCloudSynced,
    syncStatus: nextIsCloudSynced ? 'pending' : 'synced',
    folderId: nextFolderId,
    updatedAt,
    version: (Number.parseInt(current.version, 10) || 1) + 1,
    localRevision: (Number.parseInt(current.localRevision, 10) || 1) + 1,
  });
  recordingsData.recordings[index] = updated;
  persistRecordingsData();
  return updated;
}

function updateRecordingSummary(recordingId, summaryText, summaryRoute = null, {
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
    summaryRoute: summaryRoute && typeof summaryRoute === 'object' ? summaryRoute : current.summaryRoute || null,
    summaryUpdatedAt: updatedAt,
    updatedAt,
    syncStatus: current.isCloudSynced ? 'pending' : current.syncStatus,
    version: (Number.parseInt(current.version, 10) || 1) + 1,
    localRevision: (Number.parseInt(current.localRevision, 10) || 1) + 1,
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
  persistDomainBatch,
} = {}) {
  const existing = recordingsData.recordings.find((item) => item.id === recordingId);
  const deletedAt = Date.now();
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
      localRevision: (Number.parseInt(normalized.localRevision, 10) || 1) + 1,
    });
  });
  if (typeof persistDomainBatch === 'function') {
    persistDomainBatch({
      cloudDeletions: existing
        ? [{ entityType: 'recordings', item: existing, deletedAt }]
        : [],
    });
  } else {
    persistNotesData();
    persistRecordingsData({
      cloudDeletions: existing
        ? [{ entityType: 'recordings', item: existing, deletedAt }]
        : [],
    });
  }
  return true;
}

/**
 * Deletes the chats about a meeting (any chat whose context includes it), so deleting a
 * meeting does not leave answers that quote its transcript behind. Returns the number deleted.
 */
function deleteChatsForRecording(recordingId, {
  chatsData,
  persistChatsData,
} = {}) {
  const contextId = `ctx:recording:${recordingId}`;
  const chats = Array.isArray(chatsData && chatsData.chats) ? chatsData.chats : [];
  const related = chats.filter((chat) => Array.isArray(chat.contextOptionIds) && chat.contextOptionIds.includes(contextId));
  if (!related.length) return 0;
  const deletedAt = Date.now();
  const relatedIds = new Set(related.map((chat) => chat.id));
  chatsData.chats = chats.filter((chat) => !relatedIds.has(chat.id));
  persistChatsData({
    cloudDeletions: related.map((item) => ({ entityType: 'chats', item, deletedAt })),
  });
  return related.length;
}

function createLinkedNoteFromRecording(recordingId, {
  recordingsData,
  notesData,
  hasStoredAuthJwt,
  isStrictPrivacyModeEnabled,
  getActiveAccountId = () => '',
  getDefaultStickyNoteColorId,
  persistNotesData,
  persistRecordingsData,
  persistDomainBatch,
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
  const syncAccountId = String(getActiveAccountId() || '').trim();
  const shouldCloudSync = isAuthenticated && Boolean(syncAccountId) && !isStrictPrivacyModeEnabled();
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
    syncStatus: shouldCloudSync ? 'pending' : 'synced',
    cloudPolicy: shouldCloudSync ? 'enabled' : 'paused',
    cloudState: shouldCloudSync ? 'pending' : 'local-only',
    syncAccountId: shouldCloudSync ? syncAccountId : '',
    cloudRemoteId: '',
    localRevision: 1,
    sourceRecordingIds: [recording.id],
  });

  const updatedRecording = normalizeRecordingEntry({
    ...recording,
    linkedNoteId: note.id,
    updatedAt: now,
    syncStatus: recording.isCloudSynced ? 'pending' : recording.syncStatus,
    version: (Number.parseInt(recording.version, 10) || 1) + 1,
    localRevision: (Number.parseInt(recording.localRevision, 10) || 1) + 1,
  });

  notesData.notes.push(note);
  recordingsData.recordings[recordingIndex] = updatedRecording;
  if (typeof persistDomainBatch === 'function') persistDomainBatch();
  else { persistNotesData(); persistRecordingsData(); }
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
  persistDomainBatch,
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
        localRevision: (Number.parseInt(previousNote.localRevision, 10) || 1) + 1,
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
    localRevision: (Number.parseInt(note.localRevision, 10) || 1) + 1,
  });
  const updatedRecording = normalizeRecordingEntry({
    ...recording,
    linkedNoteId: updatedNote.id,
    updatedAt: now,
    syncStatus: recording.isCloudSynced ? 'pending' : recording.syncStatus,
    version: (Number.parseInt(recording.version, 10) || 1) + 1,
    localRevision: (Number.parseInt(recording.localRevision, 10) || 1) + 1,
  });

  notesData.notes[noteIndex] = updatedNote;
  recordingsData.recordings[recordingIndex] = updatedRecording;
  if (typeof persistDomainBatch === 'function') persistDomainBatch();
  else { persistNotesData(); persistRecordingsData(); }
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
  persistDomainBatch,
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
        localRevision: (Number.parseInt(note.localRevision, 10) || 1) + 1,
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
    localRevision: (Number.parseInt(recording.localRevision, 10) || 1) + 1,
  });

  recordingsData.recordings[recordingIndex] = updatedRecording;
  if (typeof persistDomainBatch === 'function') persistDomainBatch();
  else { persistNotesData(); persistRecordingsData(); }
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
  getActiveAccountId = () => '',
  rebuildTrayMenuIfReady = () => {},
  scheduleSyncRun = () => {},
  getSettings = () => ({}),
  addPendingDelete = () => {},
  isStrictPrivacyModeEnabled = () => false,
  getDefaultStickyNoteColorId = () => 'yellow',
  cloudSyncStore = null,
  runLocalStateTransaction = null,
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
    persistDomainMutation({
      runTransaction: runLocalStateTransaction,
      writeState: writeLocalStateValue,
      stateKey: chatsStateKey,
      stateValue: chatsData,
      cloudSyncStore,
      accountId: getActiveAccountId(),
      collections: { chats: chatsData.chats },
      deletions: options.cloudDeletions,
      queueCloud: shouldScheduleSync,
    });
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
    persistDomainMutation({
      runTransaction: runLocalStateTransaction,
      writeState: writeLocalStateValue,
      stateKey: notesStateKey,
      stateValue: notesData,
      cloudSyncStore,
      accountId: getActiveAccountId(),
      collections: {
        folders: notesData.folders,
        notes: notesData.notes,
      },
      deletions: options.cloudDeletions,
      queueCloud: shouldScheduleSync,
    });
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
    persistDomainMutation({
      runTransaction: runLocalStateTransaction,
      writeState: writeLocalStateValue,
      stateKey: recordingsStateKey,
      stateValue: recordingsData,
      cloudSyncStore,
      accountId: getActiveAccountId(),
      collections: { recordings: recordingsData.recordings },
      deletions: options.cloudDeletions,
      queueCloud: shouldScheduleSync,
    });
    broadcastRecordingsUpdate();
    rebuildTrayMenuIfReady();
    if (shouldScheduleSync) {
      scheduleSyncRun();
    }
  }

  function persistDomainBatch(options = {}) {
    const shouldScheduleSync = options.triggerSync !== false;
    notesData.folders = normalizeFolderList(notesData.folders);
    const availableFolderIds = new Set(notesData.folders.map((folder) => folder.id));
    notesData.notes = notesData.notes.map((note) => normalizeNoteEntry({
      ...note,
      folderId: normalizeNoteFolderId(note.folderId, availableFolderIds),
    }));
    chatsData.chats = (Array.isArray(chatsData.chats) ? chatsData.chats : [])
      .map((entry) => normalizeChatForCurrentFolders(entry));
    persistDomainMutationBatch({
      runTransaction: runLocalStateTransaction,
      writeState: writeLocalStateValue,
      states: [
        { key: notesStateKey, value: notesData },
        { key: recordingsStateKey, value: recordingsData },
        { key: chatsStateKey, value: chatsData },
      ],
      cloudSyncStore,
      accountId: getActiveAccountId(),
      collections: {
        folders: notesData.folders,
        notes: notesData.notes,
        recordings: recordingsData.recordings,
        transcripts: recordingsData.recordings.map((recording) => ({
          id: recording.transcriptId || recording.id,
          transcriptId: recording.transcriptId || recording.id,
          recordingId: recording.id,
          transcript: recording.transcript || '',
          version: recording.version,
          updatedAt: recording.updatedAt,
          localRevision: recording.localRevision,
          isCloudSynced: recording.isCloudSynced,
          cloudPolicy: recording.cloudPolicy,
          cloudState: recording.cloudState,
          syncStatus: recording.syncStatus,
          syncAccountId: recording.syncAccountId,
          cloudRemoteId: recording.cloudRemoteId,
        })),
        chats: chatsData.chats,
      },
      deletions: options.cloudDeletions,
      queueCloud: shouldScheduleSync,
    });
    broadcastNotesUpdate();
    broadcastRecordingsUpdate();
    broadcastChatsUpdate();
    rebuildTrayMenuIfReady();
    if (shouldScheduleSync) scheduleSyncRun();
  }

  function addRecordingEntryForController({ transcript = '', route = {}, summaryRoute = null, captureMode = 'system-only', recordingConsentAt = null, stats = {} } = {}) {
    return addRecordingEntry({ transcript, route, summaryRoute, captureMode, recordingConsentAt, stats }, {
      recordingsData,
      settings: getSettings(),
      hasStoredAuthJwt,
      getActiveAccountId,
      persistRecordingsData,
    });
  }

  function addLiveRecordingEntryForController(options = {}) {
    return addLiveRecordingEntry(options, { recordingsData, persistRecordingsData });
  }

  function finishLiveRecordingEntryForController(recordingId, updates = {}) {
    return finishLiveRecordingEntry(recordingId, updates, {
      recordingsData,
      settings: getSettings(),
      hasStoredAuthJwt,
      getActiveAccountId,
      persistRecordingsData,
    });
  }

  function updateLiveRecordingTranscriptForController(recordingId, transcript) {
    return updateLiveRecordingTranscript(recordingId, transcript, { recordingsData, persistRecordingsData });
  }

  function resumeRecordingEntryForController(recordingId, options = {}) {
    return resumeRecordingEntry(recordingId, options, { recordingsData, persistRecordingsData });
  }

  function finishResumedRecordingEntryForController(recordingId, updates = {}) {
    return finishResumedRecordingEntry(recordingId, updates, { recordingsData, persistRecordingsData });
  }

  function completeRecordingRetryForController(recordingId, updates = {}) {
    return completeRecordingRetry(recordingId, updates, { recordingsData, persistRecordingsData });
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

  function updateRecordingSummaryForController(recordingId, summaryText, summaryRoute = null) {
    return updateRecordingSummary(recordingId, summaryText, summaryRoute, {
      recordingsData,
      persistRecordingsData,
    });
  }

  function deleteRecordingForController(recordingId) {
    const deleted = deleteRecording(recordingId, {
      recordingsData,
      notesData,
      addPendingDelete,
      persistNotesData,
      persistRecordingsData,
      persistDomainBatch,
    });
    if (deleted) {
      deleteChatsForRecording(recordingId, { chatsData, persistChatsData });
    }
    return deleted;
  }

  function createLinkedNoteFromRecordingForController(recordingId) {
    return createLinkedNoteFromRecording(recordingId, {
      recordingsData,
      notesData,
      hasStoredAuthJwt,
      getActiveAccountId,
      isStrictPrivacyModeEnabled,
      getDefaultStickyNoteColorId,
      persistNotesData,
      persistRecordingsData,
      persistDomainBatch,
    });
  }

  function linkRecordingToNoteForController(recordingId, noteId) {
    return linkRecordingToNote(recordingId, noteId, {
      recordingsData,
      notesData,
      persistNotesData,
      persistRecordingsData,
      persistDomainBatch,
    });
  }

  function unlinkRecordingFromNoteForController(recordingId) {
    return unlinkRecordingFromNote(recordingId, {
      recordingsData,
      notesData,
      persistNotesData,
      persistRecordingsData,
      persistDomainBatch,
    });
  }

  return {
    addRecordingEntry: addRecordingEntryForController,
    addLiveRecordingEntry: addLiveRecordingEntryForController,
    finishLiveRecordingEntry: finishLiveRecordingEntryForController,
    updateLiveRecordingTranscript: updateLiveRecordingTranscriptForController,
    resumeRecordingEntry: resumeRecordingEntryForController,
    finishResumedRecordingEntry: finishResumedRecordingEntryForController,
    completeRecordingRetry: completeRecordingRetryForController,
    getRecordingEntry: (recordingId) => recordingsData.recordings.find((item) => item.id === recordingId) || null,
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
    persistDomainBatch,
    persistRecordingsData,
    unlinkRecordingFromNote: unlinkRecordingFromNoteForController,
    updateRecordingMetadata: updateRecordingMetadataForController,
    updateRecordingSummary: updateRecordingSummaryForController,
    updateRecordingTranscript: updateRecordingTranscriptForController,
  };
}

module.exports = {
  addLiveRecordingEntry,
  completeRecordingRetry,
  addRecordingEntry,
  finishLiveRecordingEntry,
  finishResumedRecordingEntry,
  resumeRecordingEntry,
  updateLiveRecordingTranscript,
  buildDefaultMeetingTitle,
  deleteChatsForRecording,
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
  normalizeCloudMetadata,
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
