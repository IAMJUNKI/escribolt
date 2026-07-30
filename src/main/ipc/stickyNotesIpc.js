function openStickyNote(note, {
  createStickyWindow,
} = {}) {
  createStickyWindow(note);
}

function handleStickyReady(event, {
  BrowserWindow,
  stickyWindows,
  getNotesData,
} = {}) {
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  if (!senderWindow) {
    return;
  }

  let senderNoteId = null;
  for (const [noteId, noteWindow] of stickyWindows.entries()) {
    if (noteWindow && !noteWindow.isDestroyed() && noteWindow.webContents.id === event.sender.id) {
      senderNoteId = noteId;
      break;
    }
  }

  if (!senderNoteId) {
    return;
  }

  const notesData = getNotesData();
  const note = notesData.notes.find((candidate) => candidate.id === senderNoteId);
  if (note) {
    senderWindow.webContents.send('load-note', note);
  }
}

function closeStickyNote(event, noteId, {
  BrowserWindow,
  stickyWindows,
} = {}) {
  const safeNoteId = typeof noteId === 'string' ? noteId : '';
  const win = safeNoteId ? stickyWindows.get(safeNoteId) : null;
  if (win && !win.isDestroyed()) {
    win.close();
    return;
  }

  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  if (senderWindow && !senderWindow.isDestroyed()) {
    senderWindow.close();
  }
}

function focusStickyNote(noteId, {
  setActiveNoteId = () => {},
} = {}) {
  setActiveNoteId(noteId);
}

function blurStickyNote(noteId, {
  getActiveNoteId = () => null,
  setActiveNoteId = () => {},
} = {}) {
  if (getActiveNoteId() === noteId) {
    setActiveNoteId(null);
  }
}

function registerStickyNotesIpc({
  ipcMain,
  BrowserWindow,
  stickyWindows,
  getNotesData,
  createStickyWindow,
  getActiveNoteId,
  setActiveNoteId,
} = {}) {
  ipcMain.on('open-sticky-note', (_event, note) => {
    openStickyNote(note, { createStickyWindow });
  });

  ipcMain.on('sticky-ready', (event) => {
    handleStickyReady(event, {
      BrowserWindow,
      stickyWindows,
      getNotesData,
    });
  });

  ipcMain.on('close-note', (event, noteId) => {
    closeStickyNote(event, noteId, {
      BrowserWindow,
      stickyWindows,
    });
  });

  ipcMain.on('focus-note', (_event, noteId) => {
    focusStickyNote(noteId, { setActiveNoteId });
  });

  ipcMain.on('blur-note', (_event, noteId) => {
    blurStickyNote(noteId, {
      getActiveNoteId,
      setActiveNoteId,
    });
  });
}

module.exports = {
  blurStickyNote,
  closeStickyNote,
  focusStickyNote,
  handleStickyReady,
  openStickyNote,
  registerStickyNotesIpc,
};
