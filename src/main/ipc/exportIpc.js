function registerExportIpc({
  ipcMain,
  app,
  BrowserWindow,
  dialog,
  execFileSync,
  fs,
  path,
  getRecordingsData,
  exportNoteMarkdown,
  exportNoteHtml,
  exportNotePdf,
  exportNoteAppleNotes,
  exportRecordingMarkdown,
  exportRecordingAppleNotes,
} = {}) {
  ipcMain.handle('export-note-markdown', async (_event, payload = {}) => exportNoteMarkdown(payload, {
    app,
    dialog,
    fs,
    path,
  }));
  ipcMain.handle('export-note-html', async (_event, payload = {}) => exportNoteHtml(payload, {
    app,
    dialog,
    fs,
    path,
  }));
  ipcMain.handle('export-note-pdf', async (_event, payload = {}) => exportNotePdf(payload, {
    app,
    BrowserWindow,
    dialog,
    fs,
    path,
  }));
  ipcMain.handle('export-note-apple-notes', async (_event, payload = {}) => exportNoteAppleNotes(payload, {
    execFileSync,
  }));
  ipcMain.handle('export-recording-markdown', async (_event, payload = {}) => exportRecordingMarkdown(payload, {
    app,
    dialog,
    fs,
    path,
    getRecordingsData,
  }));
  ipcMain.handle('export-recording-apple-notes', async (_event, payload = {}) => exportRecordingAppleNotes(payload, {
    execFileSync,
    getRecordingsData,
  }));
}

module.exports = {
  registerExportIpc,
};
