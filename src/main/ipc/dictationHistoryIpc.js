/**
 * Dashboard access to dictation history (kept on this Mac only).
 */
/**
 * Transcribe a failed dictation again from its kept audio. The text goes into
 * the history entry (to copy from there); nothing is pasted, since the app
 * the user was typing into may no longer be in front.
 */
async function retryFailedDictation(id, {
  historyStore,
  retryAudioStore,
  transcribeAudioPath,
  finalizeTranscript = (text) => ({ text: String(text || '').trim(), message: '' }),
} = {}) {
  const entry = historyStore.get(id);
  if (!entry || entry.status !== 'failed') {
    return { status: 'error', message: 'That dictation is no longer in your history.' };
  }
  const audioPath = retryAudioStore ? await retryAudioStore.find(id) : '';
  if (!audioPath) {
    if (entry.retryAudio) historyStore.update(id, { retryAudio: false });
    return { status: 'error', message: 'The recording of this dictation is no longer available.' };
  }
  let transcription;
  try {
    transcription = await transcribeAudioPath(audioPath);
  } catch (error) {
    return { status: 'error', message: `Still could not transcribe it: ${error && error.message ? error.message : error}` };
  }
  const rawText = String((transcription && transcription.text) || '').trim();
  if (!rawText) {
    return { status: 'error', message: 'No speech was found in this recording.' };
  }
  const finalized = finalizeTranscript(rawText) || {};
  const text = String(finalized.text || '').trim();
  const updated = historyStore.update(id, {
    status: text ? 'completed' : 'failed',
    text,
    rawText,
    error: text ? '' : (finalized.message || 'Nothing was left after clean-up.'),
    delivered: false,
    retryAudio: false,
    route: transcription && transcription.route ? transcription.route : entry.route,
  });
  await retryAudioStore.remove(id);
  return { status: 'success', entry: updated };
}

function registerDictationHistoryIpc({
  ipcMain,
  historyStore,
  retryAudioStore = null,
  transcribeAudioPath = null,
  finalizeTranscript,
  onEntryRemoved = () => {},
  onCleared = () => {},
} = {}) {
  const pruneRetryAudio = () => {
    if (!retryAudioStore) return;
    const ids = new Set(historyStore.list().filter((entry) => entry.retryAudio).map((entry) => entry.id));
    retryAudioStore.prune(ids).catch(() => {});
  };
  pruneRetryAudio();

  const snapshot = () => ({
    status: 'success',
    entries: historyStore.list(),
    retention: historyStore.getRetention(),
  });

  ipcMain.handle('dictation-history:get', () => snapshot());

  ipcMain.handle('dictation-history:delete', (_event, id) => {
    const safeId = typeof id === 'string' ? id : '';
    const entry = safeId ? historyStore.get(safeId) : null;
    if (!entry || !historyStore.remove(safeId)) {
      return { status: 'error', message: 'That dictation is no longer in your history.' };
    }
    onEntryRemoved(entry);
    if (retryAudioStore) retryAudioStore.remove(safeId).catch(() => {});
    return snapshot();
  });

  ipcMain.handle('dictation-history:clear', () => {
    historyStore.clear();
    onCleared();
    pruneRetryAudio();
    return snapshot();
  });

  ipcMain.handle('dictation-history:set-retention', (_event, retention) => {
    historyStore.setRetention(retention);
    if (historyStore.getRetention() === 'off') onCleared();
    pruneRetryAudio();
    return snapshot();
  });

  ipcMain.handle('dictation-history:retry', async (_event, id) => {
    const safeId = typeof id === 'string' ? id : '';
    if (!retryAudioStore || typeof transcribeAudioPath !== 'function') {
      return { status: 'error', message: 'Retrying is not available.' };
    }
    const result = await retryFailedDictation(safeId, {
      historyStore,
      retryAudioStore,
      transcribeAudioPath,
      finalizeTranscript,
    });
    return { ...snapshot(), status: result.status, message: result.message, entry: result.entry };
  });
}

module.exports = {
  registerDictationHistoryIpc,
  retryFailedDictation,
};
