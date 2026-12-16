const fs = require('fs');
const path = require('path');

function getAllRecordings({
  getSortedRecordings,
  hasStoredAuthJwt,
} = {}) {
  return {
    status: 'success',
    recordings: getSortedRecordings(),
    isAuthenticated: hasStoredAuthJwt(),
  };
}

async function importAudioFile({
  dialog,
  getParentWindow = () => null,
  transcribeImportedAudioFile,
  probeAudioDurationMs,
  getFfmpegBinaryPath = () => null,
  addRecordingEntry,
} = {}) {
  try {
    const parentWindow = getParentWindow();
    const pickerResult = await dialog.showOpenDialog(parentWindow || undefined, {
      title: 'Import Audio File',
      buttonLabel: 'Transcribe',
      properties: ['openFile'],
      filters: [
        {
          name: 'Audio',
          extensions: ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'webm', 'mp4'],
        },
        { name: 'All files', extensions: ['*'] },
      ],
    });

    if (!pickerResult || pickerResult.canceled || !Array.isArray(pickerResult.filePaths) || !pickerResult.filePaths[0]) {
      return { status: 'cancelled' };
    }

    const audioPath = pickerResult.filePaths[0];
    const transcription = await transcribeImportedAudioFile(audioPath);
    const transcriptText = String(transcription && transcription.text ? transcription.text : '').trim();
    if (!transcriptText) {
      return { status: 'error', message: 'No transcript text was produced for this file.' };
    }

    const fileStats = await fs.promises.stat(audioPath).catch(() => null);
    const durationMs = await probeAudioDurationMs(audioPath, { ffmpegBinaryPath: getFfmpegBinaryPath() });
    const recording = addRecordingEntry({
      transcript: transcriptText,
      route: {
        ...(transcription.route || {}),
        source: 'file-upload',
      },
      stats: {
        chunkCount: 1,
        totalBytes: Number(fileStats && fileStats.size ? fileStats.size : 0),
        durationMs,
        // Best guess for when an uploaded recording started: file modified time minus its length.
        startedAt: fileStats && fileStats.mtimeMs
          ? Math.max(0, Math.round(fileStats.mtimeMs - (Number(durationMs) || 0)))
          : null,
        source: 'file-upload',
        fileName: path.basename(audioPath),
      },
    });

    return {
      status: 'success',
      recording,
    };
  } catch (error) {
    return {
      status: 'error',
      message: error && error.message ? error.message : 'Failed to import and transcribe audio file',
    };
  }
}

function updateRecordingMetadataHandler(payload = {}, {
  updateRecordingMetadata,
  getRecordingById = () => null,
  getActiveAccountId = () => '',
} = {}) {
  const recordingId = payload.id;
  if (!recordingId || typeof recordingId !== 'string') {
    return { status: 'error', message: 'Recording id is required' };
  }
  const updates = { ...payload };
  if (Object.prototype.hasOwnProperty.call(updates, 'isCloudSynced')) {
    const current = getRecordingById(recordingId) || {};
    if (updates.isCloudSynced === true) {
      const activeAccountId = String(getActiveAccountId() || '').trim();
      if (current.syncAccountId && current.syncAccountId !== activeAccountId) {
        return {
          status: 'error',
          code: 'ACCOUNT_MISMATCH',
          message: 'This recording is bound to another account. Duplicate it to sync with the active account.',
          recording: current,
        };
      }
      updates.isCloudSynced = Boolean(activeAccountId);
      updates.cloudPolicy = activeAccountId ? 'enabled' : 'paused';
      updates.cloudState = activeAccountId ? 'pending' : 'local-only';
      updates.syncAccountId = activeAccountId;
      if (current.syncAccountId !== activeAccountId) updates.cloudRemoteId = '';
    } else {
      updates.cloudPolicy = 'paused';
      updates.cloudState = current.syncAccountId ? 'paused' : 'local-only';
    }
  }
  const updated = updateRecordingMetadata(recordingId, updates);
  if (!updated) {
    return { status: 'error', message: 'Recording not found' };
  }
  return {
    status: 'success',
    recording: updated,
  };
}

function updateRecordingTranscriptHandler(payload = {}, {
  updateRecordingTranscript,
} = {}) {
  const recordingId = payload.id;
  if (!recordingId || typeof recordingId !== 'string') {
    return { status: 'error', message: 'Recording id is required' };
  }
  const updated = updateRecordingTranscript(recordingId, payload.transcript || '');
  if (!updated) {
    return { status: 'error', message: 'Recording not found' };
  }
  return { status: 'success', recording: updated };
}

function createLinkedNoteHandler(payload = {}, {
  createLinkedNoteFromRecording,
} = {}) {
  const recordingId = payload.id;
  if (!recordingId || typeof recordingId !== 'string') {
    return { status: 'error', message: 'Recording id is required' };
  }
  const linked = createLinkedNoteFromRecording(recordingId);
  if (!linked) {
    return { status: 'error', message: 'Recording not found' };
  }
  return { status: 'success', ...linked };
}

function linkRecordingToNoteHandler(payload = {}, {
  linkRecordingToNote,
} = {}) {
  const recordingId = typeof payload.id === 'string' ? payload.id : '';
  const noteId = typeof payload.noteId === 'string' ? payload.noteId : '';
  if (!recordingId || !noteId) {
    return { status: 'error', message: 'Recording id and note id are required' };
  }
  const linked = linkRecordingToNote(recordingId, noteId);
  if (!linked) {
    return { status: 'error', message: 'Recording or note not found' };
  }
  return { status: 'success', ...linked };
}

function unlinkRecordingFromNoteHandler(payload = {}, {
  unlinkRecordingFromNote,
} = {}) {
  const recordingId = typeof payload.id === 'string' ? payload.id : '';
  if (!recordingId) {
    return { status: 'error', message: 'Recording id is required' };
  }
  const unlinked = unlinkRecordingFromNote(recordingId);
  if (!unlinked) {
    return { status: 'error', message: 'Recording not found' };
  }
  return { status: 'success', ...unlinked };
}

function deleteRecordingHandler(payload = {}, {
  deleteRecording,
  discardRecordingRetryAudio = async () => {},
} = {}) {
  const recordingId = payload.id;
  if (!recordingId || typeof recordingId !== 'string') {
    return { status: 'error', message: 'Recording id is required' };
  }
  if (!deleteRecording(recordingId)) {
    return { status: 'error', message: 'Recording not found' };
  }
  // A deleted meeting's kept audio (from a failed transcription) goes too.
  Promise.resolve(discardRecordingRetryAudio(recordingId)).catch(() => {});
  return { status: 'success' };
}

async function retryAudioStatusHandler(payload = {}, {
  hasRecordingRetryAudio = async () => false,
} = {}) {
  const recordingId = typeof payload.id === 'string' ? payload.id : '';
  if (!recordingId) return { status: 'error', message: 'Recording id is required' };
  return { status: 'success', available: await hasRecordingRetryAudio(recordingId) };
}

async function retryTranscriptionHandler(payload = {}, {
  retryRecordingTranscription,
} = {}) {
  const recordingId = typeof payload.id === 'string' ? payload.id : '';
  if (!recordingId) return { status: 'error', message: 'Recording id is required' };
  try {
    const recording = await retryRecordingTranscription(recordingId);
    return { status: 'success', recording };
  } catch (error) {
    return { status: 'error', message: error && error.message ? error.message : 'Could not transcribe the meeting again.' };
  }
}

async function generateRecordingSummary(payload = {}, {
  getRecordingById,
  executeRecordingSummary,
  updateRecordingSummary,
  sendSummaryChunk = () => {},
  sendSummaryProgress = () => {},
} = {}) {
  const recordingId = payload.id;
  const shouldStream = payload.stream === true;

  if (!recordingId || typeof recordingId !== 'string') {
    return { status: 'error', message: 'Recording id is required' };
  }
  const recording = getRecordingById(recordingId);
  if (!recording) {
    return { status: 'error', message: 'Recording not found' };
  }
  if (!recording.transcript || !recording.transcript.trim()) {
    return { status: 'error', message: 'Transcript is empty' };
  }

  try {
    let finalSummary = '';
    let summaryRoute = null;
    const executeOptions = {
      transcript: recording.transcript,
      onRoute: (route) => {
        summaryRoute = route && typeof route === 'object' ? route : null;
      },
    };
    if (shouldStream) {
      finalSummary = await executeRecordingSummary({
        ...executeOptions,
        onChunk: (chunk) => {
          sendSummaryChunk({ recordingId, chunk });
        },
        // The local model is loading after an idle unload: the dashboard shows a countdown.
        onProgress: (progress) => {
          sendSummaryProgress({ recordingId, ...progress, startedAt: Date.now() });
        },
      });
    } else {
      finalSummary = await executeRecordingSummary(executeOptions);
    }

    const updated = updateRecordingSummary(recordingId, finalSummary, summaryRoute);
    if (!updated) {
      return { status: 'error', message: 'Recording not found after summary generation' };
    }
    return {
      status: 'success',
      summary: finalSummary,
      recording: updated,
    };
  } catch (error) {
    return {
      status: 'error',
      message: error.message,
    };
  }
}

function registerRecordingsIpc({
  ipcMain,
  dialog,
  getParentWindow,
  getSortedRecordings,
  hasStoredAuthJwt,
  getActiveAccountId = () => '',
  transcribeImportedAudioFile,
  retryRecordingTranscription,
  hasRecordingRetryAudio,
  discardRecordingRetryAudio,
  probeAudioDurationMs,
  getFfmpegBinaryPath,
  addRecordingEntry,
  updateRecordingMetadata,
  updateRecordingTranscript,
  createLinkedNoteFromRecording,
  linkRecordingToNote,
  unlinkRecordingFromNote,
  deleteRecording,
  getRecordingById,
  executeRecordingSummary,
  updateRecordingSummary,
  sendSummaryChunk,
  sendSummaryProgress,
} = {}) {
  ipcMain.removeHandler('recordings:get-all');
  ipcMain.handle('recordings:get-all', () => getAllRecordings({
    getSortedRecordings,
    hasStoredAuthJwt,
  }));

  ipcMain.handle('recordings:import-audio-file', async () => importAudioFile({
    dialog,
    getParentWindow,
    transcribeImportedAudioFile,
    probeAudioDurationMs,
    getFfmpegBinaryPath,
    addRecordingEntry,
  }));
  console.log('[escribolt-main-startup] recordings:import-audio-file handler registered');

  ipcMain.handle('recordings:update-metadata', (_event, payload = {}) => updateRecordingMetadataHandler(payload, {
    updateRecordingMetadata,
    getRecordingById,
    getActiveAccountId,
  }));

  ipcMain.handle('recordings:update-transcript', (_event, payload = {}) => updateRecordingTranscriptHandler(payload, {
    updateRecordingTranscript,
  }));

  ipcMain.handle('recordings:create-linked-note', (_event, payload = {}) => createLinkedNoteHandler(payload, {
    createLinkedNoteFromRecording,
  }));

  ipcMain.handle('recordings:link-note', (_event, payload = {}) => linkRecordingToNoteHandler(payload, {
    linkRecordingToNote,
  }));

  ipcMain.handle('recordings:unlink-note', (_event, payload = {}) => unlinkRecordingFromNoteHandler(payload, {
    unlinkRecordingFromNote,
  }));

  ipcMain.handle('recordings:delete', (_event, payload = {}) => deleteRecordingHandler(payload, {
    deleteRecording,
    discardRecordingRetryAudio,
  }));

  ipcMain.handle('recordings:retry-audio-status', (_event, payload = {}) => retryAudioStatusHandler(payload, {
    hasRecordingRetryAudio,
  }));

  ipcMain.handle('recordings:retry-transcription', (_event, payload = {}) => retryTranscriptionHandler(payload, {
    retryRecordingTranscription,
  }));

  ipcMain.handle('recordings:generate-summary', async (_event, payload = {}) => generateRecordingSummary(payload, {
    getRecordingById,
    executeRecordingSummary,
    updateRecordingSummary,
    sendSummaryChunk,
    sendSummaryProgress,
  }));
}

module.exports = {
  createLinkedNoteHandler,
  deleteRecordingHandler,
  generateRecordingSummary,
  getAllRecordings,
  importAudioFile,
  linkRecordingToNoteHandler,
  registerRecordingsIpc,
  retryAudioStatusHandler,
  retryTranscriptionHandler,
  unlinkRecordingFromNoteHandler,
  updateRecordingMetadataHandler,
  updateRecordingTranscriptHandler,
};
