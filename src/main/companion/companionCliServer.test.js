const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  CAPABILITIES,
  boundedLimit,
  createCompanionCliServerController,
  handleCompanionCommand,
} = require('./companionCliServer');

const DAY_1 = Date.parse('2026-12-10T10:00:00.000Z');
const DAY_2 = Date.parse('2026-12-15T14:30:00.000Z');
const DAY_3 = Date.parse('2026-12-18T09:15:00.000Z');

const data = {
  notesData: {
    folders: [
      { id: 'f2', name: 'Work', parentId: '', createdAt: DAY_1, updatedAt: DAY_2 },
      { id: 'f1', name: 'Personal', parentId: '', createdAt: DAY_1, updatedAt: DAY_1 },
      { id: 'f-deleted', name: 'Deleted', deletedAt: DAY_3 },
    ],
    notes: [
      {
        id: 'n1',
        title: 'Old Note',
        text: 'Quarterly roadmap budget planning',
        folderId: 'f2',
        createdAt: DAY_1,
        lastModified: DAY_1,
        sourceRecordingIds: ['r1'],
        syncAccountId: 'acct-secret-123',
        cloudRemoteId: 'remote-note-1',
        cloudPolicy: 'enabled',
      },
      {
        id: 'n2',
        title: 'New Note',
        text: 'Grocery list and weekend ideas',
        folderId: 'f1',
        createdAt: DAY_2,
        lastModified: DAY_3,
      },
      { id: 'n-deleted', title: 'Deleted Note', text: 'roadmap', folderId: 'f2', deletedAt: DAY_3 },
    ],
  },
  recordingsData: {
    recordings: [
      {
        id: 'r1',
        title: 'Product Sync',
        summary: 'Discussed Q4 roadmap milestones',
        summaryUpdatedAt: DAY_2,
        transcript: 'Hello team, let us review the roadmap and launch timeline.',
        folderId: 'f2',
        createdAt: DAY_2,
        updatedAt: DAY_2,
        stats: { durationMs: 1_800_000 },
        linkedNoteId: 'n1',
        liveStatus: 'live',
        syncAccountId: 'acct-secret-123',
        cloudRemoteId: 'remote-rec-1',
        route: { provider: 'deepgram', mode: 'cloud' },
        recordingConsentAt: DAY_2,
      },
      {
        id: 'r2',
        title: 'Long Recording',
        transcript: 'a'.repeat(500),
        folderId: 'f1',
        createdAt: DAY_1,
        updatedAt: DAY_1,
      },
    ],
  },
  chatsData: {
    chats: [
      {
        id: 'c1',
        title: 'Roadmap Chat',
        folderId: 'f2',
        createdAt: DAY_1,
        updatedAt: DAY_3,
        syncAccountId: 'acct-secret-123',
        messages: [
          { role: 'user', content: 'What did we decide on the roadmap?' },
          { role: 'assistant', content: 'We prioritized MCP integration.' },
        ],
      },
      {
        id: 'global',
        title: 'Global Ask',
        messages: [{ role: 'user', content: 'roadmap' }],
      },
    ],
  },
  compressChatHistory: () => 'compressed',
  localSearchSpace: () => ({ notes: [{ id: 'n1', title: 'Old Note', text: 'body' }], recordings: [] }),
};

test('companion status advertises protocol capabilities and counts', () => {
  const result = handleCompanionCommand('status', {}, data);
  assert.equal(result.status, 'ok');
  assert.equal(result.protocolVersion, 2);
  assert.deepEqual(result.capabilities, CAPABILITIES);
  assert.deepEqual(result.counts, { notes: 2, folders: 2, recordings: 2, chats: 1 });
});

test('companion lists folders with item counts, ISO timestamps, and excludes deleted folders', () => {
  const result = handleCompanionCommand('folders.list', {}, data);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.folders.map((f) => f.id), ['f1', 'f2']);
  assert.equal(result.folders[1].notesCount, 1);
  assert.equal(result.folders[1].recordingsCount, 1);
  assert.equal(result.folders[1].chatsCount, 1);
  assert.equal(result.folders[1].updatedAt, '2026-12-15T14:30:00.000Z');
});

test('companion list commands sort newest-first, include folderName, stats.durationMs, links, and date filters', () => {
  const allNotes = handleCompanionCommand('notes.list', {}, data);
  assert.deepEqual(allNotes.notes.map((n) => n.id), ['n2', 'n1']);
  assert.equal(allNotes.notes[0].folderName, 'Personal');
  assert.equal(allNotes.notes[0].lastModified, '2026-12-18T09:15:00.000Z');
  assert.deepEqual(allNotes.notes[1].sourceRecordingIds, ['r1']);

  const recentNotes = handleCompanionCommand('notes.list', { since: '2026-12-16' }, data);
  assert.deepEqual(recentNotes.notes.map((n) => n.id), ['n2']);

  const oldNotes = handleCompanionCommand('notes.list', { until: '2026-12-10' }, data);
  assert.deepEqual(oldNotes.notes.map((n) => n.id), ['n1']);

  const workNotes = handleCompanionCommand('notes.list', { folderId: 'f2' }, data);
  assert.deepEqual(workNotes.notes.map((n) => n.id), ['n1']);

  const allRecs = handleCompanionCommand('recordings.list', {}, data);
  assert.deepEqual(allRecs.recordings.map((r) => r.id), ['r1', 'r2']);
  assert.equal(allRecs.recordings[0].folderName, 'Work');
  assert.equal(allRecs.recordings[0].hasSummary, true);
  assert.equal(allRecs.recordings[0].durationSec, 1800);
  assert.equal(allRecs.recordings[0].linkedNoteId, 'n1');
  assert.equal(allRecs.recordings[0].liveStatus, 'live');
  assert.equal(allRecs.recordings[1].hasSummary, false);

  const personalChats = handleCompanionCommand('chats.list', { folderId: 'f1' }, data);
  assert.equal(personalChats.chats.length, 0);

  const badDate = handleCompanionCommand('notes.list', { since: 'not-a-date' }, data);
  assert.equal(badDate.error, 'invalid_payload');

  const invertedDate = handleCompanionCommand('notes.list', { since: '2026-12-20', until: '2026-12-10' }, data);
  assert.equal(invertedDate.error, 'invalid_payload');
});

test('companion detail commands strip internal sync metadata and resolve linkedNoteId transcripts', () => {
  const noteResp = handleCompanionCommand('notes.get', { id: 'n1' }, data);
  assert.equal(noteResp.note.id, 'n1');
  assert.equal(noteResp.note.folderName, 'Work');
  assert.deepEqual(noteResp.note.sourceRecordingIds, ['r1']);
  assert.equal(noteResp.note.syncAccountId, undefined);
  assert.equal(noteResp.note.cloudRemoteId, undefined);
  assert.equal(noteResp.note.cloudPolicy, undefined);

  const recResp = handleCompanionCommand('recordings.get', { id: 'r1' }, data);
  assert.equal(recResp.recording.id, 'r1');
  assert.equal(recResp.recording.folderName, 'Work');
  assert.equal(recResp.recording.durationSec, 1800);
  assert.equal(recResp.recording.linkedNoteId, 'n1');
  assert.equal(recResp.recording.liveStatus, 'live');
  assert.equal(recResp.recording.syncAccountId, undefined);
  assert.equal(recResp.recording.route, undefined);
  assert.equal(recResp.recording.recordingConsentAt, undefined);

  const noTranscript = handleCompanionCommand('recordings.get', { id: 'r1', includeTranscript: false }, data);
  assert.equal(noTranscript.transcriptIncluded, false);
  assert.equal(noTranscript.recording.transcript, undefined);
  assert.ok(noTranscript.transcriptTotalChars > 0);

  const truncated = handleCompanionCommand('recordings.get', { id: 'r2', transcriptMaxChars: 100 }, data);
  assert.equal(truncated.transcriptTruncated, true);
  assert.equal(truncated.recording.transcript.length, 100);
  assert.equal(truncated.transcriptTotalChars, 500);

  // Transcript lookup works by linkedNoteId too.
  const viaLinkedNote = handleCompanionCommand('recordings.transcript', { id: 'n1' }, data);
  assert.equal(viaLinkedNote.id, 'r1');
  assert.match(viaLinkedNote.transcript, /roadmap/);

  const page1 = handleCompanionCommand('recordings.transcript', { id: 'r2', offset: 0, maxChars: 200 }, data);
  assert.equal(page1.transcript.length, 200);
  assert.equal(page1.totalChars, 500);
  assert.equal(page1.hasMore, true);

  const page3 = handleCompanionCommand('recordings.transcript', { id: 'r2', offset: 400, maxChars: 200 }, data);
  assert.equal(page3.transcript.length, 100);
  assert.equal(page3.hasMore, false);

  const chatCompressed = handleCompanionCommand('chats.get', { id: 'c1' }, data);
  assert.equal(chatCompressed.compressedHistory, 'compressed');
  assert.equal(chatCompressed.folderName, 'Work');

  const chatFull = handleCompanionCommand('chats.get', { id: 'c1', full: true }, data);
  assert.equal(chatFull.chat.id, 'c1');
  assert.equal(chatFull.chat.syncAccountId, undefined);
  assert.equal(chatFull.chat.messages.length, 2);

  assert.equal(handleCompanionCommand('space.search', { folderId: 'f2', query: 'body' }, data).notes[0].id, 'n1');
});

test('companion global search ranks across notes, recordings, and chats with folder, type, and date filters', () => {
  const all = handleCompanionCommand('search', { query: 'roadmap' }, data);
  assert.equal(all.status, 'ok');
  assert.equal(all.totalMatches, 3);
  assert.deepEqual(new Set(all.results.map((r) => r.type)), new Set(['note', 'recording', 'chat']));
  assert.ok(all.results.every((r) => r.folderName === 'Work'));
  assert.ok(all.results.every((r) => typeof r.updatedAt === 'string' && r.updatedAt.endsWith('Z')));

  const afterDec14 = handleCompanionCommand('search', { query: 'roadmap', since: '2026-12-14' }, data);
  assert.equal(afterDec14.totalMatches, 2);
  assert.deepEqual(new Set(afterDec14.results.map((r) => r.id)), new Set(['r1', 'c1']));

  const notesOnly = handleCompanionCommand('search', { query: 'roadmap', types: ['note'] }, data);
  assert.equal(notesOnly.results.length, 1);
  assert.equal(notesOnly.results[0].id, 'n1');

  const personalOnly = handleCompanionCommand('search', { query: 'roadmap', folderId: 'f1' }, data);
  assert.equal(personalOnly.results.length, 0);

  const missingQuery = handleCompanionCommand('search', { query: '   ' }, data);
  assert.equal(missingQuery.error, 'invalid_payload');
});

test('companion activity.recent returns unified chronological feed with filters', () => {
  const all = handleCompanionCommand('activity.recent', {}, data);
  assert.equal(all.status, 'ok');
  assert.equal(all.totalCount, 5);
  assert.equal(all.items[0].updatedAt, '2026-12-18T09:15:00.000Z');
  assert.ok(all.items.some((i) => i.type === 'recording' && i.durationSec === 1800 && i.folderName === 'Work'));

  const midWeek = handleCompanionCommand('activity.recent', {
    since: '2026-12-15',
    until: '2026-12-15',
  }, data);
  assert.deepEqual(midWeek.items.map((i) => i.id), ['r1']);
  assert.match(midWeek.items[0].preview, /roadmap/i);

  const workOnly = handleCompanionCommand('activity.recent', { folderId: 'f2', types: ['note', 'chat'] }, data);
  assert.deepEqual(workOnly.items.map((i) => i.id), ['c1', 'n1']);
});

test('companion list limits are bounded and invalid commands fail', () => {
  assert.equal(boundedLimit(-1), 100);
  assert.equal(boundedLimit(9999), 500);
  assert.equal(handleCompanionCommand('missing', {}, data).error, 'unknown_command');
});

test('companion controller initialize is idempotent and tracks running state', () => {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'escribolt-comp-'));
  const controller = createCompanionCliServerController({
    fs,
    path,
    crypto,
    notesData: data.notesData,
    recordingsData: data.recordingsData,
    chatsData: data.chatsData,
    companionHome: tempHome,
    logger: { log() {}, error() {} },
  });

  try {
    assert.equal(controller.isCompanionCliServerRunning(), false);
    const first = controller.initializeCompanionCliServer();
    assert.equal(controller.isCompanionCliServerRunning(), true);
    const second = controller.initializeCompanionCliServer();
    assert.equal(second.token, first.token);

    controller.cleanupCompanionCliServer();
    assert.equal(controller.isCompanionCliServerRunning(), false);
    assert.equal(fs.existsSync(first.socketPath), false);
    assert.equal(fs.existsSync(first.tokenPath), false);
  } finally {
    controller.cleanupCompanionCliServer();
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});
