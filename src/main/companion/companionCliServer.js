const net = require('net');
const readline = require('readline');
const os = require('os');

const COMPANION_PROTOCOL_VERSION = 2;
const MAX_LINE_BYTES = 1024 * 1024;
const MAX_LIST_LIMIT = 500;
const MAX_SEARCH_LIMIT = 25;
const MAX_ACTIVITY_LIMIT = 100;
const DEFAULT_TRANSCRIPT_MAX_CHARS = 40_000;
const MAX_TRANSCRIPT_MAX_CHARS = 200_000;
const SEARCH_EXCERPT_CHARS = 500;
const ACTIVITY_PREVIEW_CHARS = 240;
const VALID_SEARCH_TYPES = new Set(['note', 'recording', 'chat']);
const ISO_DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const CAPABILITIES = Object.freeze([
  'status',
  'activity.recent',
  'folders.list',
  'notes.list',
  'notes.get',
  'recordings.list',
  'recordings.get',
  'recordings.transcript',
  'chats.list',
  'chats.get',
  'space.search',
  'search',
]);

function writeJsonLine(socket, payload) {
  socket.write(`${JSON.stringify(payload)}\n`);
}

function boundedLimit(value, fallback = 100, max = MAX_LIST_LIMIT) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(max, parsed);
}

function boundedNonNegativeInt(value, fallback = 0) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

function itemTimestamp(entry = {}) {
  const raw = Number(entry.updatedAt || entry.lastModified || entry.createdAt || 0);
  return Number.isFinite(raw) ? raw : 0;
}

function toIsoTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  const date = new Date(num);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseDateBoundary(raw, { endOfDay = false, fieldName = 'date' } = {}) {
  if (raw === undefined || raw === null || raw === '') {
    return { value: null };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) {
      return { error: `Invalid "${fieldName}" timestamp` };
    }
    return { value: raw };
  }
  if (typeof raw !== 'string') {
    return { error: `Invalid "${fieldName}": expected an ISO-8601 date or datetime string` };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { value: null };

  if (ISO_DATE_ONLY_PATTERN.test(trimmed)) {
    const ms = Date.parse(endOfDay ? `${trimmed}T23:59:59.999Z` : `${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(ms)) return { error: `Invalid "${fieldName}": ${trimmed}` };
    return { value: ms };
  }

  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    return { error: `Invalid "${fieldName}": expected ISO-8601 date (e.g. "2026-12-18" or "2026-12-18T10:00:00Z")` };
  }
  return { value: ms };
}

function parseDateRange(payload = {}) {
  const since = parseDateBoundary(payload.since, { endOfDay: false, fieldName: 'since' });
  if (since.error) return { error: since.error };
  const until = parseDateBoundary(payload.until, { endOfDay: true, fieldName: 'until' });
  if (until.error) return { error: until.error };
  if (since.value !== null && until.value !== null && since.value > until.value) {
    return { error: '"since" must be earlier than or equal to "until"' };
  }
  return { sinceMs: since.value, untilMs: until.value };
}

function matchesDateRange(entry, sinceMs, untilMs) {
  if (sinceMs === null && untilMs === null) return true;
  const ts = itemTimestamp(entry);
  if (sinceMs !== null && ts < sinceMs) return false;
  if (untilMs !== null && ts > untilMs) return false;
  return true;
}

function sortByNewest(entries = []) {
  return [...entries].sort((left, right) => itemTimestamp(right) - itemTimestamp(left));
}

function sanitizeControlChars(value) {
  return String(value || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

function buildFolderNameMap(folders = []) {
  const map = new Map();
  for (const folder of folders) {
    if (!folder || folder.deletedAt || !folder.id) continue;
    map.set(folder.id, folder.name || 'Untitled folder');
  }
  return map;
}

function resolveFolderName(folderId, folderNames) {
  if (!folderId) return '';
  return folderNames.get(folderId) || '';
}

function resolveRecordingDurationSec(recording = {}) {
  const durationMs = Number(recording.stats && recording.stats.durationMs);
  if (Number.isFinite(durationMs) && durationMs > 0) {
    return Math.round(durationMs / 1000);
  }
  const durationSec = Number(recording.durationSec);
  if (Number.isFinite(durationSec) && durationSec > 0) {
    return Math.round(durationSec);
  }
  return null;
}

function normalizeSourceRecordingIds(note = {}) {
  if (!Array.isArray(note.sourceRecordingIds)) return [];
  return note.sourceRecordingIds.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim());
}

function serializeNoteSummary(note, folderNames) {
  const folderId = note.folderId || '';
  const sourceRecordingIds = normalizeSourceRecordingIds(note);
  return {
    id: note.id,
    title: sanitizeControlChars(note.title || '').slice(0, 300),
    folderId,
    folderName: resolveFolderName(folderId, folderNames),
    createdAt: toIsoTimestamp(note.createdAt),
    lastModified: toIsoTimestamp(note.lastModified || note.updatedAt || note.createdAt),
    ...(sourceRecordingIds.length ? { sourceRecordingIds } : {}),
  };
}

function serializeNoteDetail(note, folderNames) {
  const folderId = note.folderId || '';
  const sourceRecordingIds = normalizeSourceRecordingIds(note);
  return {
    id: note.id,
    title: sanitizeControlChars(note.title || ''),
    text: sanitizeControlChars(note.text || note.content || ''),
    folderId,
    folderName: resolveFolderName(folderId, folderNames),
    createdAt: toIsoTimestamp(note.createdAt),
    lastModified: toIsoTimestamp(note.lastModified || note.updatedAt || note.createdAt),
    updatedAt: toIsoTimestamp(note.updatedAt || note.lastModified || note.createdAt),
    ...(sourceRecordingIds.length ? { sourceRecordingIds } : {}),
  };
}

function serializeRecordingSummary(recording, folderNames) {
  const folderId = recording.folderId || '';
  const durationSec = resolveRecordingDurationSec(recording);
  const linkedNoteId = recording.linkedNoteId || recording.noteId || null;
  const liveStatus = typeof recording.liveStatus === 'string' && recording.liveStatus ? recording.liveStatus : '';
  return {
    id: recording.id,
    title: sanitizeControlChars(recording.title || 'Untitled Recording').slice(0, 300),
    folderId,
    folderName: resolveFolderName(folderId, folderNames),
    createdAt: toIsoTimestamp(recording.createdAt),
    updatedAt: toIsoTimestamp(recording.updatedAt || recording.createdAt),
    hasSummary: Boolean(recording.summary && String(recording.summary).trim()),
    ...(durationSec !== null ? { durationSec } : {}),
    ...(linkedNoteId ? { linkedNoteId } : {}),
    ...(liveStatus ? { liveStatus } : {}),
  };
}

function serializeRecordingDetail(recording, folderNames, {
  includeTranscript = true,
  transcriptMaxChars = MAX_TRANSCRIPT_MAX_CHARS,
} = {}) {
  const folderId = recording.folderId || '';
  const durationSec = resolveRecordingDurationSec(recording);
  const linkedNoteId = recording.linkedNoteId || recording.noteId || null;
  const liveStatus = typeof recording.liveStatus === 'string' && recording.liveStatus ? recording.liveStatus : '';
  const rawTranscript = sanitizeControlChars(recording.transcript || recording.transcription || '');
  const summary = sanitizeControlChars(recording.summary || '');

  const base = {
    id: recording.id,
    title: sanitizeControlChars(recording.title || 'Untitled Recording'),
    summary,
    summaryUpdatedAt: toIsoTimestamp(recording.summaryUpdatedAt),
    folderId,
    folderName: resolveFolderName(folderId, folderNames),
    createdAt: toIsoTimestamp(recording.createdAt),
    updatedAt: toIsoTimestamp(recording.updatedAt || recording.createdAt),
    ...(durationSec !== null ? { durationSec } : {}),
    ...(linkedNoteId ? { linkedNoteId } : {}),
    ...(liveStatus ? { liveStatus } : {}),
  };

  if (!includeTranscript) {
    return {
      status: 'ok',
      recording: base,
      transcriptIncluded: false,
      transcriptTotalChars: rawTranscript.length,
    };
  }

  if (rawTranscript.length > transcriptMaxChars) {
    const truncated = rawTranscript.slice(0, transcriptMaxChars);
    return {
      status: 'ok',
      recording: { ...base, transcript: truncated },
      transcriptIncluded: true,
      transcriptTruncated: true,
      transcriptReturnedChars: truncated.length,
      transcriptTotalChars: rawTranscript.length,
    };
  }

  return {
    status: 'ok',
    recording: { ...base, transcript: rawTranscript },
    transcriptIncluded: true,
    transcriptTruncated: false,
    transcriptTotalChars: rawTranscript.length,
  };
}

function serializeChatSummary(chat, folderNames) {
  const folderId = chat.folderId || '';
  return {
    id: chat.id,
    title: sanitizeControlChars(chat.title || 'Untitled Chat').slice(0, 300),
    folderId,
    folderName: resolveFolderName(folderId, folderNames),
    createdAt: toIsoTimestamp(chat.createdAt),
    updatedAt: toIsoTimestamp(chat.updatedAt || chat.createdAt),
    messagesCount: Array.isArray(chat.messages) ? chat.messages.length : 0,
  };
}

function serializeChatDetail(chat, folderNames, { full = false, compressChatHistory = () => '' } = {}) {
  const folderId = chat.folderId || '';
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  if (!full) {
    return {
      status: 'ok',
      id: chat.id,
      title: sanitizeControlChars(chat.title || 'Untitled Chat'),
      folderId,
      folderName: resolveFolderName(folderId, folderNames),
      createdAt: toIsoTimestamp(chat.createdAt),
      updatedAt: toIsoTimestamp(chat.updatedAt || chat.createdAt),
      messagesCount: messages.length,
      compressedHistory: compressChatHistory(messages),
    };
  }
  return {
    status: 'ok',
    chat: {
      id: chat.id,
      title: sanitizeControlChars(chat.title || 'Untitled Chat'),
      folderId,
      folderName: resolveFolderName(folderId, folderNames),
      createdAt: toIsoTimestamp(chat.createdAt),
      updatedAt: toIsoTimestamp(chat.updatedAt || chat.createdAt),
      messagesCount: messages.length,
      messages: messages.map((msg) => ({
        role: msg.role,
        content: sanitizeControlChars(msg.content || ''),
        ...(toIsoTimestamp(msg.createdAt) ? { createdAt: toIsoTimestamp(msg.createdAt) } : {}),
      })),
    },
  };
}

function buildTextPreview(rawText, maxChars = ACTIVITY_PREVIEW_CHARS) {
  const clean = sanitizeControlChars(rawText).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars).trimEnd()}...`;
}

function buildSearchExcerpt(rawText, terms, maxChars = SEARCH_EXCERPT_CHARS) {
  const text = sanitizeControlChars(rawText).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text.length <= maxChars) return text;
  const lower = text.toLowerCase();
  let firstMatch = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx >= 0 && (firstMatch === -1 || idx < firstMatch)) {
      firstMatch = idx;
    }
  }
  if (firstMatch === -1 || firstMatch < Math.floor(maxChars / 3)) {
    return `${text.slice(0, maxChars).trimEnd()}...`;
  }
  const start = Math.max(0, firstMatch - Math.floor(maxChars / 3));
  const end = Math.min(text.length, start + maxChars);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < text.length ? '...' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

function scoreSearchText(text, terms, phrase) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return 0;
  let score = 0;
  for (const term of terms) {
    const matches = lower.split(term).length - 1;
    score += matches;
  }
  if (phrase && terms.length > 1 && lower.includes(phrase)) {
    score += 3;
  }
  return score;
}

function parseTypesFilter(types) {
  if (!Array.isArray(types) || types.length === 0) {
    return { set: VALID_SEARCH_TYPES };
  }
  const filtered = new Set(
    types.map((t) => String(t || '').trim().toLowerCase()).filter((t) => VALID_SEARCH_TYPES.has(t)),
  );
  if (filtered.size === 0) {
    return { error: 'types must include at least one of: note, recording, chat' };
  }
  return { set: filtered };
}

function runGlobalSearch({
  query,
  folderId = '',
  types = null,
  since,
  until,
  limit = 10,
  notesData = {},
  recordingsData = {},
  chatsData = {},
  folderNames = new Map(),
}) {
  const cleanQuery = sanitizeControlChars(query).trim().slice(0, 1000);
  if (!cleanQuery) {
    return { error: 'invalid_payload', message: 'query is required' };
  }
  const typesResult = parseTypesFilter(types);
  if (typesResult.error) return { error: 'invalid_payload', message: typesResult.error };
  const dateRange = parseDateRange({ since, until });
  if (dateRange.error) return { error: 'invalid_payload', message: dateRange.error };

  const requestedTypes = typesResult.set;
  const normalizedFolderId = typeof folderId === 'string' ? folderId.trim() : '';
  const lowerPhrase = cleanQuery.toLowerCase();
  const tokenized = lowerPhrase.split(/\s+/).filter((term) => term.length > 1);
  const terms = tokenized.length > 0 ? tokenized : [lowerPhrase];
  const matchesFilters = (entry) => (
    (!normalizedFolderId || entry.folderId === normalizedFolderId)
    && matchesDateRange(entry, dateRange.sinceMs, dateRange.untilMs)
  );

  const candidates = [];

  if (requestedTypes.has('note')) {
    for (const note of (notesData.notes || [])) {
      if (note.deletedAt || !matchesFilters(note)) continue;
      const body = note.text || note.content || '';
      const score = scoreSearchText(note.title, terms, lowerPhrase) * 3
        + scoreSearchText(body, terms, lowerPhrase);
      if (score > 0) {
        const fid = note.folderId || '';
        candidates.push({
          type: 'note',
          id: note.id,
          title: sanitizeControlChars(note.title || 'Untitled Note').slice(0, 200),
          folderId: fid,
          folderName: resolveFolderName(fid, folderNames),
          updatedAtMs: itemTimestamp(note),
          updatedAt: toIsoTimestamp(itemTimestamp(note)),
          score,
          excerpt: buildSearchExcerpt(body, terms),
        });
      }
    }
  }

  if (requestedTypes.has('recording')) {
    for (const recording of (recordingsData.recordings || [])) {
      if (recording.deletedAt || !matchesFilters(recording)) continue;
      const summary = recording.summary || '';
      const transcript = recording.transcript || recording.transcription || '';
      const score = scoreSearchText(recording.title, terms, lowerPhrase) * 3
        + scoreSearchText(summary, terms, lowerPhrase) * 2
        + scoreSearchText(transcript, terms, lowerPhrase);
      if (score > 0) {
        const excerptSource = summary && scoreSearchText(summary, terms, lowerPhrase) > 0
          ? summary
          : (transcript || summary);
        const fid = recording.folderId || '';
        candidates.push({
          type: 'recording',
          id: recording.id,
          title: sanitizeControlChars(recording.title || 'Untitled Recording').slice(0, 200),
          folderId: fid,
          folderName: resolveFolderName(fid, folderNames),
          updatedAtMs: itemTimestamp(recording),
          updatedAt: toIsoTimestamp(itemTimestamp(recording)),
          score,
          excerpt: buildSearchExcerpt(excerptSource, terms),
        });
      }
    }
  }

  if (requestedTypes.has('chat')) {
    for (const chat of (chatsData.chats || [])) {
      if (chat.deletedAt || chat.id === 'global' || !Array.isArray(chat.messages) || chat.messages.length === 0) continue;
      if (!matchesFilters(chat)) continue;
      const combined = chat.messages.map((msg) => `${msg.role}: ${msg.content || ''}`).join('\n');
      const score = scoreSearchText(chat.title, terms, lowerPhrase) * 3
        + scoreSearchText(combined, terms, lowerPhrase);
      if (score > 0) {
        const fid = chat.folderId || '';
        candidates.push({
          type: 'chat',
          id: chat.id,
          title: sanitizeControlChars(chat.title || 'Untitled Chat').slice(0, 200),
          folderId: fid,
          folderName: resolveFolderName(fid, folderNames),
          updatedAtMs: itemTimestamp(chat),
          updatedAt: toIsoTimestamp(itemTimestamp(chat)),
          score,
          excerpt: buildSearchExcerpt(combined, terms),
        });
      }
    }
  }

  candidates.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    return right.updatedAtMs - left.updatedAtMs;
  });

  const maxResults = boundedLimit(limit, 10, MAX_SEARCH_LIMIT);
  return {
    status: 'ok',
    query: cleanQuery,
    totalMatches: candidates.length,
    results: candidates.slice(0, maxResults).map(({ updatedAtMs: _ts, ...entry }) => entry),
  };
}

function runRecentActivity({
  folderId = '',
  types = null,
  since,
  until,
  limit = 20,
  activeNotes = [],
  activeRecordings = [],
  activeChats = [],
  folderNames = new Map(),
}) {
  const typesResult = parseTypesFilter(types);
  if (typesResult.error) return { error: 'invalid_payload', message: typesResult.error };
  const dateRange = parseDateRange({ since, until });
  if (dateRange.error) return { error: 'invalid_payload', message: dateRange.error };

  const requestedTypes = typesResult.set;
  const normalizedFolderId = typeof folderId === 'string' ? folderId.trim() : '';
  const matchesFilters = (entry) => (
    (!normalizedFolderId || entry.folderId === normalizedFolderId)
    && matchesDateRange(entry, dateRange.sinceMs, dateRange.untilMs)
  );

  const items = [];

  if (requestedTypes.has('note')) {
    for (const note of activeNotes) {
      if (!matchesFilters(note)) continue;
      const fid = note.folderId || '';
      const sourceRecordingIds = normalizeSourceRecordingIds(note);
      const ts = itemTimestamp(note);
      items.push({
        sortTs: ts,
        type: 'note',
        id: note.id,
        title: sanitizeControlChars(note.title || 'Untitled Note').slice(0, 200),
        folderId: fid,
        folderName: resolveFolderName(fid, folderNames),
        createdAt: toIsoTimestamp(note.createdAt),
        updatedAt: toIsoTimestamp(ts),
        preview: buildTextPreview(note.text || note.content || ''),
        ...(sourceRecordingIds.length ? { sourceRecordingIds } : {}),
      });
    }
  }

  if (requestedTypes.has('recording')) {
    for (const recording of activeRecordings) {
      if (!matchesFilters(recording)) continue;
      const fid = recording.folderId || '';
      const durationSec = resolveRecordingDurationSec(recording);
      const linkedNoteId = recording.linkedNoteId || recording.noteId || null;
      const liveStatus = typeof recording.liveStatus === 'string' && recording.liveStatus ? recording.liveStatus : '';
      const ts = itemTimestamp(recording);
      const previewSource = (recording.summary && String(recording.summary).trim())
        ? recording.summary
        : (recording.transcript || recording.transcription || '');
      items.push({
        sortTs: ts,
        type: 'recording',
        id: recording.id,
        title: sanitizeControlChars(recording.title || 'Untitled Recording').slice(0, 200),
        folderId: fid,
        folderName: resolveFolderName(fid, folderNames),
        createdAt: toIsoTimestamp(recording.createdAt),
        updatedAt: toIsoTimestamp(ts),
        hasSummary: Boolean(recording.summary && String(recording.summary).trim()),
        ...(durationSec !== null ? { durationSec } : {}),
        ...(linkedNoteId ? { linkedNoteId } : {}),
        ...(liveStatus ? { liveStatus } : {}),
        preview: buildTextPreview(previewSource),
      });
    }
  }

  if (requestedTypes.has('chat')) {
    for (const chat of activeChats) {
      if (!Array.isArray(chat.messages) || chat.messages.length === 0) continue;
      if (!matchesFilters(chat)) continue;
      const fid = chat.folderId || '';
      const ts = itemTimestamp(chat);
      const lastUserMsg = [...chat.messages].reverse().find((m) => m.role === 'user');
      const fallbackMsg = chat.messages[chat.messages.length - 1];
      items.push({
        sortTs: ts,
        type: 'chat',
        id: chat.id,
        title: sanitizeControlChars(chat.title || 'Untitled Chat').slice(0, 200),
        folderId: fid,
        folderName: resolveFolderName(fid, folderNames),
        createdAt: toIsoTimestamp(chat.createdAt),
        updatedAt: toIsoTimestamp(ts),
        messagesCount: chat.messages.length,
        preview: buildTextPreview((lastUserMsg && lastUserMsg.content) || (fallbackMsg && fallbackMsg.content) || ''),
      });
    }
  }

  items.sort((left, right) => right.sortTs - left.sortTs);
  const maxItems = boundedLimit(limit, 20, MAX_ACTIVITY_LIMIT);
  return {
    status: 'ok',
    totalCount: items.length,
    items: items.slice(0, maxItems).map(({ sortTs: _ts, ...entry }) => entry),
  };
}

function handleCompanionCommand(command, payload = {}, {
  notesData = {},
  recordingsData = {},
  chatsData = {},
  compressChatHistory = () => '',
  localSearchSpace = () => ({ notes: [], recordings: [] }),
} = {}) {
  const activeNotes = (notesData.notes || []).filter((entry) => !entry.deletedAt);
  const activeFolders = (notesData.folders || []).filter((entry) => !entry.deletedAt);
  const activeRecordings = (recordingsData.recordings || []).filter((entry) => !entry.deletedAt);
  const activeChats = (chatsData.chats || []).filter((entry) => !entry.deletedAt && entry.id !== 'global');
  const folderNames = buildFolderNameMap(activeFolders);
  const filterFolderId = typeof payload.folderId === 'string' ? payload.folderId.trim() : '';

  if (command === 'status') {
    return {
      status: 'ok',
      protocolVersion: COMPANION_PROTOCOL_VERSION,
      capabilities: CAPABILITIES,
      counts: {
        notes: activeNotes.length,
        folders: activeFolders.length,
        recordings: activeRecordings.length,
        chats: activeChats.length,
      },
    };
  }
  if (command === 'activity.recent') {
    return runRecentActivity({
      folderId: filterFolderId,
      types: payload.types,
      since: payload.since,
      until: payload.until,
      limit: payload.limit,
      activeNotes,
      activeRecordings,
      activeChats,
      folderNames,
    });
  }
  if (command === 'folders.list') {
    const folders = [...activeFolders]
      .sort((left, right) => String(left.name || '').localeCompare(String(right.name || '')))
      .map((folder) => ({
        id: folder.id,
        name: folder.name || 'Untitled folder',
        parentId: folder.parentId || '',
        createdAt: toIsoTimestamp(folder.createdAt),
        updatedAt: toIsoTimestamp(folder.updatedAt || folder.createdAt),
        notesCount: activeNotes.filter((note) => note.folderId === folder.id).length,
        recordingsCount: activeRecordings.filter((rec) => rec.folderId === folder.id).length,
        chatsCount: activeChats.filter((chat) => chat.folderId === folder.id && Array.isArray(chat.messages) && chat.messages.length > 0).length,
      }));
    return { status: 'ok', folders };
  }
  if (command === 'notes.list') {
    const dateRange = parseDateRange(payload);
    if (dateRange.error) return { error: 'invalid_payload', message: dateRange.error };
    const filtered = activeNotes.filter((note) => (
      (!filterFolderId || note.folderId === filterFolderId)
      && matchesDateRange(note, dateRange.sinceMs, dateRange.untilMs)
    ));
    const notes = sortByNewest(filtered)
      .slice(0, boundedLimit(payload.limit))
      .map((note) => serializeNoteSummary(note, folderNames));
    return { status: 'ok', notes };
  }
  if (command === 'notes.get') {
    const note = activeNotes.find((entry) => entry.id === payload.id);
    return note
      ? { status: 'ok', note: serializeNoteDetail(note, folderNames) }
      : { error: 'not_found', message: 'Note not found' };
  }
  if (command === 'notes.transcript.get' || command === 'recordings.transcript') {
    const recording = activeRecordings.find((entry) => (
      entry.id === payload.id
      || entry.linkedNoteId === payload.id
      || entry.noteId === payload.id
    ));
    if (!recording) {
      return { error: 'not_found', message: 'Transcript not found' };
    }
    const fullTranscript = sanitizeControlChars(recording.transcription || recording.transcript || '');
    const offset = boundedNonNegativeInt(payload.offset, 0);
    const maxChars = boundedLimit(payload.maxChars, DEFAULT_TRANSCRIPT_MAX_CHARS, MAX_TRANSCRIPT_MAX_CHARS);
    const slice = fullTranscript.slice(offset, offset + maxChars);
    return {
      status: 'ok',
      id: recording.id,
      title: sanitizeControlChars(recording.title || 'Untitled Recording'),
      transcript: slice,
      offset,
      returnedChars: slice.length,
      totalChars: fullTranscript.length,
      hasMore: offset + slice.length < fullTranscript.length,
    };
  }
  if (command === 'recordings.list') {
    const dateRange = parseDateRange(payload);
    if (dateRange.error) return { error: 'invalid_payload', message: dateRange.error };
    const filtered = activeRecordings.filter((recording) => (
      (!filterFolderId || recording.folderId === filterFolderId)
      && matchesDateRange(recording, dateRange.sinceMs, dateRange.untilMs)
    ));
    const recordings = sortByNewest(filtered)
      .slice(0, boundedLimit(payload.limit))
      .map((recording) => serializeRecordingSummary(recording, folderNames));
    return { status: 'ok', recordings };
  }
  if (command === 'recordings.get') {
    const recording = activeRecordings.find((entry) => entry.id === payload.id);
    if (!recording) {
      return { error: 'not_found', message: 'Recording not found' };
    }
    const includeTranscript = payload.includeTranscript !== false;
    const transcriptMaxChars = payload.transcriptMaxChars !== undefined
      ? boundedLimit(payload.transcriptMaxChars, DEFAULT_TRANSCRIPT_MAX_CHARS, MAX_TRANSCRIPT_MAX_CHARS)
      : MAX_TRANSCRIPT_MAX_CHARS;
    return serializeRecordingDetail(recording, folderNames, { includeTranscript, transcriptMaxChars });
  }
  if (command === 'chats.list') {
    const dateRange = parseDateRange(payload);
    if (dateRange.error) return { error: 'invalid_payload', message: dateRange.error };
    const filtered = activeChats.filter((chat) => (
      chat.messages && chat.messages.length > 0
      && (!filterFolderId || chat.folderId === filterFolderId)
      && matchesDateRange(chat, dateRange.sinceMs, dateRange.untilMs)
    ));
    const chats = sortByNewest(filtered)
      .slice(0, boundedLimit(payload.limit))
      .map((chat) => serializeChatSummary(chat, folderNames));
    return { status: 'ok', chats };
  }
  if (command === 'chats.get') {
    const chat = activeChats.find((entry) => entry.id === payload.id);
    if (!chat) return { error: 'not_found', message: 'Chat not found' };
    return serializeChatDetail(chat, folderNames, {
      full: payload.full === true,
      compressChatHistory,
    });
  }
  if (command === 'space.search') {
    const folderId = typeof payload.folderId === 'string' ? payload.folderId.trim() : '';
    const query = typeof payload.query === 'string' ? payload.query.slice(0, 10_000) : '';
    if (!folderId) return { error: 'invalid_payload', message: 'folderId is required' };
    const results = localSearchSpace(folderId, query, notesData.notes, recordingsData.recordings);
    return {
      status: 'ok',
      notes: (results.notes || []).map((note) => ({
        id: note.id,
        title: note.title,
        text: note.text || note.content || '',
      })),
      recordings: (results.recordings || []).map((recording) => ({
        id: recording.id,
        title: recording.title || 'Untitled Recording',
        transcript: recording.transcription || recording.transcript || '',
      })),
    };
  }
  if (command === 'search') {
    return runGlobalSearch({
      query: payload.query,
      folderId: filterFolderId,
      types: payload.types,
      since: payload.since,
      until: payload.until,
      limit: payload.limit,
      notesData,
      recordingsData,
      chatsData,
      folderNames,
    });
  }
  return { error: 'unknown_command', message: `Command ${command} not supported` };
}

function initializeCompanionCliServer({
  fs,
  path,
  crypto,
  notesData = {},
  recordingsData = {},
  chatsData = {},
  compressChatHistory,
  localSearchSpace,
  logger = console,
  companionHome = process.env.ESCRIBOLT_COMPANION_HOME || path.join(os.homedir(), '.escribolt'),
} = {}) {
  try {
    const socketDir = path.resolve(companionHome);
    if (!fs.existsSync(socketDir)) fs.mkdirSync(socketDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(socketDir, 0o700);

    const socketPath = path.join(socketDir, 'escribolt-companion-cli.sock');
    const tokenPath = path.join(socketDir, 'companion-cli.token');
    if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);

    const token = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(tokenPath, token, { mode: 0o600 });
    fs.chmodSync(tokenPath, 0o600);

    const dependencies = {
      notesData,
      recordingsData,
      chatsData,
      compressChatHistory,
      localSearchSpace,
    };
    const server = net.createServer((socket) => {
      let authenticated = false;
      const rl = readline.createInterface({ input: socket, terminal: false });
      rl.on('error', () => {});

      rl.on('line', (line) => {
        if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
          writeJsonLine(socket, { error: 'payload_too_large', message: 'Request exceeds the 1 MiB limit' });
          socket.end();
          return;
        }
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const msg = JSON.parse(trimmed);
          const requestId = typeof msg.requestId === 'string' ? msg.requestId.slice(0, 256) : undefined;
          const reply = (payload) => writeJsonLine(socket, requestId ? { ...payload, requestId } : payload);
          if (!authenticated) {
            const supplied = Buffer.from(String(msg.token || ''));
            const expected = Buffer.from(token);
            if (supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected)) {
              authenticated = true;
              reply({
                status: 'authenticated',
                protocolVersion: COMPANION_PROTOCOL_VERSION,
                capabilities: CAPABILITIES,
              });
            } else {
              reply({ error: 'unauthorized', message: 'Invalid token' });
              socket.end();
            }
            return;
          }
          reply(handleCompanionCommand(msg.command, msg.payload, dependencies));
        } catch (error) {
          writeJsonLine(socket, { error: 'invalid_json', message: error.message });
        }
      });
      socket.on('error', () => {});
    });

    server.listen(socketPath, () => {
      try { fs.chmodSync(socketPath, 0o600); } catch (_error) {}
      logger.log(`[cli-server] Secure protocol v${COMPANION_PROTOCOL_VERSION} server listening.`);
    });
    return { token, tokenPath, socketPath, server };
  } catch (error) {
    logger.error('[cli-server] Failed to start Unix socket server:', error.message);
    return { token: '', tokenPath: '', socketPath: '', server: null };
  }
}

function createCompanionCliServerController(options = {}) {
  const { fs } = options;
  let current = { token: '', tokenPath: '', socketPath: '', server: null };
  let active = false;
  function controllerInitializeCompanionCliServer() {
    if (active && current.server) {
      return current;
    }
    current = initializeCompanionCliServer(options);
    active = Boolean(current.server);
    if (current.server) {
      const serverRef = current.server;
      serverRef.on('close', () => {
        if (current.server === serverRef) active = false;
      });
      serverRef.on('error', () => {
        if (current.server === serverRef) active = false;
      });
    }
    return current;
  }
  function cleanupCompanionCliServer() {
    active = false;
    if (current.server) {
      try { current.server.close(); } catch (_error) {}
    }
    for (const target of [current.socketPath, current.tokenPath]) {
      if (!target || !fs.existsSync(target)) continue;
      try {
        if (target === current.tokenPath && fs.readFileSync(target, 'utf8').trim() !== current.token) continue;
        fs.unlinkSync(target);
      } catch (_error) {}
    }
    current = { token: '', tokenPath: '', socketPath: '', server: null };
  }
  return {
    cleanupCompanionCliServer,
    getCompanionCliServerSocketPath: () => current.socketPath,
    getCompanionCliServerToken: () => current.token,
    initializeCompanionCliServer: controllerInitializeCompanionCliServer,
    isCompanionCliServerRunning: () => Boolean(active && current.server),
  };
}

module.exports = {
  CAPABILITIES,
  COMPANION_PROTOCOL_VERSION,
  DEFAULT_TRANSCRIPT_MAX_CHARS,
  MAX_ACTIVITY_LIMIT,
  MAX_LINE_BYTES,
  MAX_LIST_LIMIT,
  MAX_SEARCH_LIMIT,
  MAX_TRANSCRIPT_MAX_CHARS,
  boundedLimit,
  createCompanionCliServerController,
  handleCompanionCommand,
  initializeCompanionCliServer,
  parseDateBoundary,
  runGlobalSearch,
  runRecentActivity,
  toIsoTimestamp,
  writeJsonLine,
};
