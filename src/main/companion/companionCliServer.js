const net = require('net');
const readline = require('readline');
const os = require('os');

function writeJsonLine(socket, payload) {
  socket.write(`${JSON.stringify(payload)}\n`);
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
} = {}) {
  try {
    const socketDir = path.join(os.homedir(), '.escribolt');
    if (!fs.existsSync(socketDir)) {
      fs.mkdirSync(socketDir, { recursive: true });
    }

    const socketPath = path.join(socketDir, 'escribolt-companion-cli.sock');
    const tokenPath = path.join(socketDir, 'companion-cli.token');

    if (fs.existsSync(socketPath)) {
      try {
        fs.unlinkSync(socketPath);
      } catch (err) {
        logger.error('[cli-server] Failed to delete existing socket file:', err.message);
      }
    }

    const token = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(tokenPath, token, { mode: 0o600 });
    logger.log(`[cli-server] Wrote secure auth token to: ${tokenPath}`);

    const server = net.createServer((socket) => {
      let authenticated = false;
      const rl = readline.createInterface({
        input: socket,
        terminal: false,
      });

      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;

        try {
          const msg = JSON.parse(trimmed);

          if (!authenticated) {
            if (msg.token === token) {
              authenticated = true;
              writeJsonLine(socket, { status: 'authenticated' });
            } else {
              writeJsonLine(socket, { error: 'unauthorized', message: 'Invalid token' });
              socket.end();
            }
            return;
          }

          const { command, payload } = msg;

          if (command === 'notes.list') {
            const limit = Number(payload?.limit) || 100;
            const notes = (notesData.notes || [])
              .filter((note) => !note.deletedAt)
              .slice(0, limit)
              .map((note) => ({
                id: note.id,
                title: note.title,
                createdAt: note.createdAt,
                lastModified: note.lastModified,
                folderId: note.folderId,
              }));
            writeJsonLine(socket, { status: 'ok', notes });
          } else if (command === 'notes.get') {
            const id = payload?.id;
            const note = (notesData.notes || []).find((entry) => entry.id === id && !entry.deletedAt);
            if (note) {
              writeJsonLine(socket, { status: 'ok', note });
            } else {
              writeJsonLine(socket, { error: 'not_found', message: 'Note not found' });
            }
          } else if (command === 'notes.transcript.get') {
            const id = payload?.id;
            const recording = (recordingsData.recordings || [])
              .find((entry) => (entry.id === id || entry.noteId === id) && !entry.deletedAt);

            if (recording) {
              writeJsonLine(socket, {
                status: 'ok',
                transcript: recording.transcription || recording.transcript || '',
              });
            } else {
              writeJsonLine(socket, { error: 'not_found', message: 'Transcript not found' });
            }
          } else if (command === 'recordings.list') {
            const limit = Number(payload?.limit) || 100;
            const recordings = (recordingsData.recordings || [])
              .filter((recording) => !recording.deletedAt)
              .slice(0, limit)
              .map((recording) => ({
                id: recording.id,
                title: recording.title || 'Untitled Recording',
                createdAt: recording.createdAt,
                folderId: recording.folderId,
              }));
            writeJsonLine(socket, { status: 'ok', recordings });
          } else if (command === 'chats.list') {
            const limit = Number(payload?.limit) || 100;
            const chats = (chatsData.chats || [])
              .filter((chat) => chat.messages && chat.messages.length > 0 && chat.id !== 'global')
              .slice(0, limit)
              .map((chat) => ({
                id: chat.id,
                title: chat.title || 'Untitled Chat',
                createdAt: chat.createdAt,
                updatedAt: chat.updatedAt,
                messagesCount: chat.messages ? chat.messages.length : 0,
              }));
            writeJsonLine(socket, { status: 'ok', chats });
          } else if (command === 'chats.get') {
            const id = payload?.id;
            const chatSession = (chatsData.chats || []).find((chat) => chat.id === id);
            if (chatSession) {
              const compressed = compressChatHistory(chatSession.messages);
              writeJsonLine(socket, {
                status: 'ok',
                id: chatSession.id,
                title: chatSession.title || 'Untitled Chat',
                compressedHistory: compressed,
              });
            } else {
              writeJsonLine(socket, { error: 'not_found', message: 'Chat not found' });
            }
          } else if (command === 'space.search') {
            const folderId = payload?.folderId;
            const query = payload?.query || '';
            if (!folderId) {
              writeJsonLine(socket, { error: 'invalid_payload', message: 'folderId is required' });
            } else {
              const results = localSearchSpace(folderId, query, notesData.notes, recordingsData.recordings);
              const mappedNotes = results.notes.map((note) => ({
                id: note.id,
                title: note.title,
                text: note.text || note.content || '',
              }));
              const mappedRecordings = results.recordings.map((recording) => ({
                id: recording.id,
                title: recording.title || 'Untitled Recording',
                transcript: recording.transcription || recording.transcript || '',
              }));
              writeJsonLine(socket, { status: 'ok', notes: mappedNotes, recordings: mappedRecordings });
            }
          } else {
            writeJsonLine(socket, { error: 'unknown_command', message: `Command ${command} not supported` });
          }
        } catch (err) {
          writeJsonLine(socket, { error: 'invalid_json', message: err.message });
        }
      });

      socket.on('error', () => {
        // Suppress reset errors or standard connection closes from terminal CLI exits.
      });
    });

    server.listen(socketPath, () => {
      logger.log(`[cli-server] Secure JSON-line server listening on Unix socket: ${socketPath}`);
    });

    return { token, socketPath };
  } catch (error) {
    logger.error('[cli-server] Failed to start Unix socket server:', error.message);
    return { token: '', socketPath: '' };
  }
}

function createCompanionCliServerController({
  fs,
  path,
  crypto,
  notesData = {},
  recordingsData = {},
  chatsData = {},
  compressChatHistory,
  localSearchSpace,
  logger = console,
} = {}) {
  let companionCliServerToken = '';
  let companionCliServerSocketPath = '';

  function controllerInitializeCompanionCliServer() {
    const result = initializeCompanionCliServer({
      fs,
      path,
      crypto,
      notesData,
      recordingsData,
      chatsData,
      compressChatHistory,
      localSearchSpace,
      logger,
    });
    companionCliServerToken = result.token;
    companionCliServerSocketPath = result.socketPath;
    return result;
  }

  function cleanupCompanionCliServer() {
    if (companionCliServerSocketPath && fs.existsSync(companionCliServerSocketPath)) {
      try {
        fs.unlinkSync(companionCliServerSocketPath);
      } catch (_err) {}
    }
  }

  return {
    cleanupCompanionCliServer,
    getCompanionCliServerSocketPath: () => companionCliServerSocketPath,
    getCompanionCliServerToken: () => companionCliServerToken,
    initializeCompanionCliServer: controllerInitializeCompanionCliServer,
  };
}

module.exports = {
  createCompanionCliServerController,
  initializeCompanionCliServer,
  writeJsonLine,
};
