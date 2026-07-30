const { escapeAppleScriptString, getSafeExportName } = require('./noteExport');

function getRecordingForExport(recordingsData, recordingId) {
  const recId = String(recordingId || '');
  return Array.isArray(recordingsData) ? recordingsData.find((recording) => recording.id === recId) : null;
}

function buildRecordingMarkdownContent(recording = {}) {
  const title = String(recording.title || 'Untitled Recording').trim();
  const transcript = String(recording.transcript || '');
  const summary = String(recording.summary || '');
  const createdAt = recording.createdAt ? new Date(recording.createdAt).toLocaleString() : 'Unknown';
  const parts = [`# ${title}`, `*${createdAt}*`, ''];
  if (summary) {
    parts.push('## Summary', '', summary, '');
  }
  if (transcript) {
    parts.push('## Transcript', '', transcript, '');
  }
  return parts.join('\n');
}

function buildRecordingAppleNotesBody(recording = {}) {
  const transcript = String(recording.transcript || '');
  const summary = String(recording.summary || '');
  const createdAt = recording.createdAt ? new Date(recording.createdAt).toLocaleString() : 'Unknown';

  let body = `${createdAt}\n\n`;
  if (summary) body += `Summary:\n${summary}\n\n`;
  if (transcript) body += `Transcript:\n${transcript}\n`;
  return body;
}

async function exportRecordingMarkdown(payload = {}, {
  app,
  dialog,
  fs,
  path,
  getRecordingsData = () => [],
} = {}) {
  const rec = getRecordingForExport(getRecordingsData(), payload.id);
  if (!rec) return { success: false, error: 'Recording not found' };

  const title = String(rec.title || 'Untitled Recording').trim();
  const safeName = getSafeExportName(title, 'recording');

  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: path.join(app.getPath('documents'), `${safeName}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  });
  if (canceled || !filePath) return { success: false };

  fs.writeFileSync(filePath, buildRecordingMarkdownContent(rec), 'utf-8');
  return { success: true, filePath };
}

async function exportRecordingAppleNotes(payload = {}, {
  execFileSync,
  getRecordingsData = () => [],
  logger = console,
} = {}) {
  const rec = getRecordingForExport(getRecordingsData(), payload.id);
  if (!rec) return { success: false, error: 'Recording not found' };

  const title = String(rec.title || 'Untitled Recording').trim();
  const body = buildRecordingAppleNotesBody(rec);
  const script = [
    'tell application "Notes"',
    '  activate',
    `  set newNote to make new note at folder "Notes" with properties {name:"${escapeAppleScriptString(title)}", body:"${escapeAppleScriptString(body)}"}`,
    'end tell',
  ].join('\n');

  try {
    execFileSync('osascript', ['-e', script], { timeout: 10000 });
    return { success: true };
  } catch (err) {
    logger.error('[export-recording-apple-notes] osascript error:', err.message);
    return { success: false, error: err.message };
  }
}

module.exports = {
  buildRecordingAppleNotesBody,
  buildRecordingMarkdownContent,
  exportRecordingAppleNotes,
  exportRecordingMarkdown,
  getRecordingForExport,
};
