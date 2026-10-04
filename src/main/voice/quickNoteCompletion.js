function handleQuickNoteCompletion(transcribedText, {
  sanitizeVoiceActionTranscript = (text) => ({ text: String(text || '').trim() }),
  showMainWidgetErrorBanner = () => {},
  getSettings = () => ({}),
  getActiveNoteId = () => null,
  getNotesData = () => ({ notes: [] }),
  persistNotesData = () => {},
  getStickyWindow = () => null,
  closeOtherStickyWindowsExcept = () => {},
  showStickyWindowInActiveSpace = () => {},
  createStickyWindow = () => {},
  showQuickNoteCreatedNotification = () => {},
  crypto,
  normalizeNoteEntry = (note) => note,
  getActiveAccountId = () => '',
  isStrictPrivacyModeEnabled = () => false,
  getDefaultStickyNoteColorId = () => 'yellow',
} = {}) {
  const sanitized = sanitizeVoiceActionTranscript(transcribedText, { context: 'quick-note' });
  if (!sanitized.text) {
    if (sanitized.message) {
      showMainWidgetErrorBanner(sanitized.message, { dismissPill: false });
    }
    return false;
  }
  const cleanText = sanitized.text;
  const settings = getSettings() || {};
  const shouldShowQuickNotePopup = settings.quickNotePopupEnabled !== false;
  const notesData = getNotesData() || { notes: [] };

  const activeNoteId = getActiveNoteId();
  const activeNote = activeNoteId
    ? notesData.notes.find((note) => note.id === activeNoteId)
    : null;

  if (activeNote) {
    const normalizedActiveNote = normalizeNoteEntry(activeNote);
    const existingText = typeof normalizedActiveNote.text === 'string' ? normalizedActiveNote.text : '';
    const separator = existingText && !existingText.endsWith('\n') ? ' ' : '';
    const now = Date.now();
    const activeNoteIndex = notesData.notes.findIndex((note) => note.id === activeNote.id);
    const updatedNote = normalizeNoteEntry({
      ...normalizedActiveNote,
      text: `${existingText}${separator}${cleanText}`,
      lastModified: now,
      updatedAt: now,
      version: normalizedActiveNote.isCloudSynced
        ? (Number.parseInt(normalizedActiveNote.version, 10) || 1) + 1
        : (Number.parseInt(normalizedActiveNote.version, 10) || 1),
      syncStatus: normalizedActiveNote.isCloudSynced ? 'pending' : 'synced',
      localRevision: (Number.parseInt(normalizedActiveNote.localRevision, 10) || 1) + 1,
    });
    notesData.notes[activeNoteIndex] = updatedNote;
    persistNotesData();

    const existingWin = getStickyWindow(updatedNote.id);
    if (shouldShowQuickNotePopup) {
      if (existingWin && !existingWin.isDestroyed()) {
        closeOtherStickyWindowsExcept(updatedNote.id);
        existingWin.webContents.send('append-text', cleanText);
        showStickyWindowInActiveSpace(existingWin);
      } else {
        createStickyWindow(updatedNote);
      }
    } else if (existingWin && !existingWin.isDestroyed()) {
      existingWin.webContents.send('load-note', updatedNote);
    }
    return undefined;
  }

  const now = Date.now();
  const syncAccountId = String(getActiveAccountId() || '').trim();
  const isCloudSynced = Boolean(syncAccountId) && !isStrictPrivacyModeEnabled();
  const newNote = normalizeNoteEntry({
    id: crypto.randomUUID(),
    title: '',
    text: cleanText,
    isCloudSynced,
    syncStatus: isCloudSynced ? 'pending' : 'synced',
    cloudPolicy: isCloudSynced ? 'enabled' : 'paused',
    cloudState: isCloudSynced ? 'pending' : 'local-only',
    syncAccountId: isCloudSynced ? syncAccountId : '',
    cloudRemoteId: '',
    localRevision: 1,
    version: 1,
    colorId: getDefaultStickyNoteColorId(),
    folderId: '',
    createdAt: now,
    lastModified: now,
    updatedAt: now,
    sourceRecordingIds: [],
  });
  notesData.notes.push(newNote);
  persistNotesData();
  if (shouldShowQuickNotePopup) {
    createStickyWindow(newNote);
  } else {
    showQuickNoteCreatedNotification(newNote);
  }
  return true;
}

function createQuickNoteCompletionController(options = {}) {
  return {
    handleQuickNoteCompletion: (transcribedText) => handleQuickNoteCompletion(transcribedText, options),
  };
}

module.exports = {
  createQuickNoteCompletionController,
  handleQuickNoteCompletion,
};
