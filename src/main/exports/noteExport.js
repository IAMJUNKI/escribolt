function escapeHtmlForNoteExport(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderInlineMarkdownForNoteExport(str) {
  return escapeHtmlForNoteExport(str)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function markdownToHtmlForNoteExport(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inList = false;
  let inQuote = false;
  for (const line of lines) {
    const quoteLine = line.match(/^>\s?(.*)$/);
    if (quoteLine) {
      if (inList) { out.push('</ul>'); inList = false; }
      if (!inQuote) { out.push('<blockquote>'); inQuote = true; }
      out.push(`<p>${renderInlineMarkdownForNoteExport(quoteLine[1])}</p>`);
      continue;
    }
    if (inQuote) { out.push('</blockquote>'); inQuote = false; }

    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      if (inList) { out.push('</ul>'); inList = false; }
      const level = Math.min(heading[1].length, 3);
      out.push(`<h${level}>${renderInlineMarkdownForNoteExport(heading[2])}</h${level}>`);
      continue;
    }
    const taskItem = line.match(/^[-*+]\s+\[( |x|X)\]\s+(.*)$/);
    if (taskItem) {
      if (!inList) { out.push('<ul>'); inList = true; }
      const checked = taskItem[1].toLowerCase() === 'x';
      out.push(`<li><input type="checkbox" ${checked ? 'checked ' : ''}disabled> ${renderInlineMarkdownForNoteExport(taskItem[2])}</li>`);
      continue;
    }
    const listItem = line.match(/^[-*+]\s+(.*)$/);
    if (listItem) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${renderInlineMarkdownForNoteExport(listItem[1])}</li>`);
      continue;
    }
    if (inList) { out.push('</ul>'); inList = false; }
    if (line.trim() === '') {
      out.push('<br/>');
      continue;
    }
    out.push(`<p>${renderInlineMarkdownForNoteExport(line)}</p>`);
  }
  if (inQuote) out.push('</blockquote>');
  if (inList) out.push('</ul>');
  return out.join('\n');
}

function buildNoteHtmlDocument(title, htmlBody) {
  const safeTitle = escapeHtmlForNoteExport(title || 'Untitled Note');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: light; }
    body {
      margin: 0;
      padding: 36px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #1f2937;
      background: #ffffff;
      line-height: 1.55;
      word-break: break-word;
    }
    article {
      max-width: 760px;
      margin: 0 auto;
    }
    h1, h2, h3 { line-height: 1.25; margin-top: 1.1em; margin-bottom: 0.35em; }
    h1 { margin-top: 0; font-size: 1.8rem; }
    p, ul, blockquote, pre { margin: 0.5em 0; }
    ul { padding-left: 1.35em; }
    blockquote {
      margin: 0.8em 0;
      padding-left: 0.8em;
      border-left: 3px solid #d1d5db;
      color: #4b5563;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
      font-size: 0.92em;
      background: #f3f4f6;
      padding: 0.1em 0.3em;
      border-radius: 4px;
    }
    input[type="checkbox"] {
      vertical-align: middle;
      margin-right: 0.35em;
    }
  </style>
</head>
<body>
  <article>
    <h1>${safeTitle}</h1>
${htmlBody}
  </article>
</body>
</html>`;
}

function getSafeExportName(title, fallback = 'note') {
  return String(title || '')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .slice(0, 80) || fallback;
}

function escapeAppleScriptString(str) {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

async function exportNoteMarkdown(payload = {}, {
  app,
  dialog,
  fs,
  path,
} = {}) {
  const title = String(payload.title || 'Untitled Note').trim();
  const text = String(payload.text || '');
  const safeName = getSafeExportName(title, 'note');

  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: path.join(app.getPath('documents'), `${safeName}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  });
  if (canceled || !filePath) return { success: false };

  const mdContent = `# ${title}\n\n${text}\n`;
  fs.writeFileSync(filePath, mdContent, 'utf-8');
  return { success: true, filePath };
}

async function exportNoteHtml(payload = {}, {
  app,
  dialog,
  fs,
  path,
} = {}) {
  const title = String(payload.title || 'Untitled Note').trim();
  const text = String(payload.text || '');
  const safeName = getSafeExportName(title, 'note');

  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: path.join(app.getPath('documents'), `${safeName}.html`),
    filters: [{ name: 'HTML', extensions: ['html'] }],
  });
  if (canceled || !filePath) return { success: false };

  const htmlBody = markdownToHtmlForNoteExport(text);
  const htmlDocument = buildNoteHtmlDocument(title, htmlBody);
  fs.writeFileSync(filePath, htmlDocument, 'utf-8');
  return { success: true, filePath };
}

async function exportNotePdf(payload = {}, {
  app,
  BrowserWindow,
  dialog,
  fs,
  path,
  logger = console,
} = {}) {
  const title = String(payload.title || 'Untitled Note').trim();
  const text = String(payload.text || '');
  const safeName = getSafeExportName(title, 'note');

  const { canceled, filePath } = await dialog.showSaveDialog({
    defaultPath: path.join(app.getPath('documents'), `${safeName}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return { success: false };

  let pdfWindow = null;
  try {
    const htmlBody = markdownToHtmlForNoteExport(text);
    const htmlDocument = buildNoteHtmlDocument(title, htmlBody);
    pdfWindow = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: {
        javascript: false,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    });

    await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlDocument)}`);
    const pdfBuffer = await pdfWindow.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
    });
    fs.writeFileSync(filePath, pdfBuffer);
    return { success: true, filePath };
  } catch (error) {
    logger.error('[export-note-pdf] failed:', error.message);
    return { success: false, error: error.message };
  } finally {
    if (pdfWindow && !pdfWindow.isDestroyed()) {
      pdfWindow.close();
    }
  }
}

async function exportNoteAppleNotes(payload = {}, {
  execFileSync,
  logger = console,
} = {}) {
  const title = String(payload.title || 'Untitled Note').trim();
  const text = String(payload.text || '');

  const htmlBody = markdownToHtmlForNoteExport(text);
  const script = [
    'tell application "Notes"',
    '  activate',
    `  set newNote to make new note at folder "Notes" with properties {name:"${escapeAppleScriptString(title)}", body:"${escapeAppleScriptString(htmlBody)}"}`,
    'end tell',
  ].join('\n');

  try {
    execFileSync('osascript', ['-e', script], { timeout: 10000 });
    return { success: true };
  } catch (err) {
    logger.error('[export-note-apple-notes] osascript error:', err.message);
    return { success: false, error: err.message };
  }
}

module.exports = {
  buildNoteHtmlDocument,
  escapeAppleScriptString,
  escapeHtmlForNoteExport,
  exportNoteAppleNotes,
  exportNoteHtml,
  exportNoteMarkdown,
  exportNotePdf,
  getSafeExportName,
  markdownToHtmlForNoteExport,
  renderInlineMarkdownForNoteExport,
};
