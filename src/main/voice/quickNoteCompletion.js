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
    const existingText = typeof activeNote.text === 'string' ? activeNote.text : '';
    const separator = existingText && !existingText.endsWith('\n') ? ' ' : '';
    activeNote.text = `${existingText}${separator}${cleanText}`;
    activeNote.lastModified = Date.now();
    persistNotesData();

    const existingWin = getStickyWindow(activeNote.id);
    if (shouldShowQuickNotePopup) {
      if (existingWin && !existingWin.isDestroyed()) {
        closeOtherStickyWindowsExcept(activeNote.id);
        existingWin.webContents.send('append-text', cleanText);
        showStickyWindowInActiveSpace(existingWin);
      } else {
        createStickyWindow(activeNote);
      }
    } else if (existingWin && !existingWin.isDestroyed()) {
      existingWin.webContents.send('load-note', activeNote);
    }
    return undefined;
  }

  const now = Date.now();
  const newNote = {
    id: crypto.randomUUID(),
    text: cleanText,
    isCloudSynced: !isStrictPrivacyModeEnabled(),
    colorId: getDefaultStickyNoteColorId(),
    folderId: '',
    createdAt: now,
    lastModified: now,
  };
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
