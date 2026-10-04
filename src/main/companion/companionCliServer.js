const net = require('net');
const readline = require('readline');
const os = require('os');

const COMPANION_PROTOCOL_VERSION = 2;
const MAX_LINE_BYTES = 1024 * 1024;
const MAX_LIST_LIMIT = 500;
const CAPABILITIES = Object.freeze([
  'status',
  'notes.list',
  'notes.get',
  'recordings.list',
  'recordings.get',
  'recordings.transcript',
  'chats.list',
  'chats.get',
  'space.search',
]);

function writeJsonLine(socket, payload) {
  socket.write(`${JSON.stringify(payload)}\n`);
}

function boundedLimit(value, fallback = 100) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(MAX_LIST_LIMIT, parsed);
}

function handleCompanionCommand(command, payload = {}, {
  notesData = {},
  recordingsData = {},
  chatsData = {},
  compressChatHistory = () => '',
  localSearchSpace = () => ({ notes: [], recordings: [] }),
} = {}) {
  if (command === 'status') {
    return {
      status: 'ok',
      protocolVersion: COMPANION_PROTOCOL_VERSION,
      capabilities: CAPABILITIES,
      counts: {
        notes: (notesData.notes || []).filter((entry) => !entry.deletedAt).length,
        recordings: (recordingsData.recordings || []).filter((entry) => !entry.deletedAt).length,
        chats: (chatsData.chats || []).filter((entry) => !entry.deletedAt && entry.id !== 'global').length,
      },
    };
  }
  if (command === 'notes.list') {
    const notes = (notesData.notes || [])
      .filter((note) => !note.deletedAt)
      .slice(0, boundedLimit(payload.limit))
      .map((note) => ({
        id: note.id,
        title: note.title,
        createdAt: note.createdAt,
        lastModified: note.lastModified,
        folderId: note.folderId,
      }));
    return { status: 'ok', notes };
  }
  if (command === 'notes.get') {
    const note = (notesData.notes || []).find((entry) => entry.id === payload.id && !entry.deletedAt);
    return note
      ? { status: 'ok', note }
      : { error: 'not_found', message: 'Note not found' };
  }
  if (command === 'notes.transcript.get' || command === 'recordings.transcript') {
    const recording = (recordingsData.recordings || [])
      .find((entry) => (entry.id === payload.id || entry.noteId === payload.id) && !entry.deletedAt);
    return recording
      ? {
        status: 'ok',
        id: recording.id,
        transcript: recording.transcription || recording.transcript || '',
      }
      : { error: 'not_found', message: 'Transcript not found' };
  }
  if (command === 'recordings.list') {
    const recordings = (recordingsData.recordings || [])
      .filter((recording) => !recording.deletedAt)
      .slice(0, boundedLimit(payload.limit))
      .map((recording) => ({
        id: recording.id,
        title: recording.title || 'Untitled Recording',
        createdAt: recording.createdAt,
        updatedAt: recording.updatedAt,
        folderId: recording.folderId,
      }));
    return { status: 'ok', recordings };
  }
  if (command === 'recordings.get') {
    const recording = (recordingsData.recordings || [])
      .find((entry) => entry.id === payload.id && !entry.deletedAt);
    return recording
      ? { status: 'ok', recording }
      : { error: 'not_found', message: 'Recording not found' };
  }
  if (command === 'chats.list') {
    const chats = (chatsData.chats || [])
      .filter((chat) => !chat.deletedAt && chat.messages && chat.messages.length > 0 && chat.id !== 'global')
      .slice(0, boundedLimit(payload.limit))
      .map((chat) => ({
        id: chat.id,
        title: chat.title || 'Untitled Chat',
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        messagesCount: chat.messages ? chat.messages.length : 0,
        folderId: chat.folderId || '',
      }));
    return { status: 'ok', chats };
  }
  if (command === 'chats.get') {
    const chat = (chatsData.chats || []).find((entry) => entry.id === payload.id && !entry.deletedAt);
    if (!chat) return { error: 'not_found', message: 'Chat not found' };
    return payload.full === true
      ? { status: 'ok', chat }
      : {
        status: 'ok',
        id: chat.id,
        title: chat.title || 'Untitled Chat',
        compressedHistory: compressChatHistory(chat.messages),
      };
  }
  if (command === 'space.search') {
    const folderId = typeof payload.folderId === 'string' ? payload.folderId.trim() : '';
    const query = typeof payload.query === 'string' ? payload.query.slice(0, 10_000) : '';
    if (!folderId) return { error: 'invalid_payload', message: 'folderId is required' };
    const results = localSearchSpace(folderId, query, notesData.notes, recordingsData.recordings);
    return {
      status: 'ok',
      notes: (results.notes || []).map((note) => ({
        id: note.id,
        title: note.title,
        text: note.text || note.content || '',
      })),
      recordings: (results.recordings || []).map((recording) => ({
        id: recording.id,
        title: recording.title || 'Untitled Recording',
        transcript: recording.transcription || recording.transcript || '',
      })),
    };
  }
  return { error: 'unknown_command', message: `Command ${command} not supported` };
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
  companionHome = process.env.ESCRIBOLT_COMPANION_HOME || path.join(os.homedir(), '.escribolt'),
} = {}) {
  try {
    const socketDir = path.resolve(companionHome);
    if (!fs.existsSync(socketDir)) fs.mkdirSync(socketDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(socketDir, 0o700);

    const socketPath = path.join(socketDir, 'escribolt-companion-cli.sock');
    const tokenPath = path.join(socketDir, 'companion-cli.token');
    if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);

    const token = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(tokenPath, token, { mode: 0o600 });
    fs.chmodSync(tokenPath, 0o600);

    const dependencies = {
      notesData,
      recordingsData,
      chatsData,
      compressChatHistory,
      localSearchSpace,
    };
    const server = net.createServer((socket) => {
      let authenticated = false;
      const rl = readline.createInterface({ input: socket, terminal: false });

      rl.on('line', (line) => {
        if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
          writeJsonLine(socket, { error: 'payload_too_large', message: 'Request exceeds the 1 MiB limit' });
          socket.end();
          return;
        }
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const msg = JSON.parse(trimmed);
          const requestId = typeof msg.requestId === 'string' ? msg.requestId.slice(0, 256) : undefined;
          const reply = (payload) => writeJsonLine(socket, requestId ? { ...payload, requestId } : payload);
          if (!authenticated) {
            const supplied = Buffer.from(String(msg.token || ''));
            const expected = Buffer.from(token);
            if (supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected)) {
              authenticated = true;
              reply({
                status: 'authenticated',
                protocolVersion: COMPANION_PROTOCOL_VERSION,
                capabilities: CAPABILITIES,
              });
            } else {
              reply({ error: 'unauthorized', message: 'Invalid token' });
              socket.end();
            }
            return;
          }
          reply(handleCompanionCommand(msg.command, msg.payload, dependencies));
        } catch (error) {
          writeJsonLine(socket, { error: 'invalid_json', message: error.message });
        }
      });
      socket.on('error', () => {});
    });

    server.listen(socketPath, () => {
      try { fs.chmodSync(socketPath, 0o600); } catch (_error) {}
      logger.log(`[cli-server] Secure protocol v${COMPANION_PROTOCOL_VERSION} server listening.`);
    });
    return { token, tokenPath, socketPath, server };
  } catch (error) {
    logger.error('[cli-server] Failed to start Unix socket server:', error.message);
    return { token: '', tokenPath: '', socketPath: '', server: null };
  }
}

function createCompanionCliServerController(options = {}) {
  const { fs } = options;
  let current = { token: '', tokenPath: '', socketPath: '', server: null };
  function controllerInitializeCompanionCliServer() {
    current = initializeCompanionCliServer(options);
    return current;
  }
  function cleanupCompanionCliServer() {
    if (current.server) {
      try { current.server.close(); } catch (_error) {}
    }
    for (const target of [current.socketPath, current.tokenPath]) {
      if (!target || !fs.existsSync(target)) continue;
      try {
        if (target === current.tokenPath && fs.readFileSync(target, 'utf8').trim() !== current.token) continue;
        fs.unlinkSync(target);
      } catch (_error) {}
    }
    current = { token: '', tokenPath: '', socketPath: '', server: null };
  }
  return {
    cleanupCompanionCliServer,
    getCompanionCliServerSocketPath: () => current.socketPath,
    getCompanionCliServerToken: () => current.token,
    initializeCompanionCliServer: controllerInitializeCompanionCliServer,
  };
}

module.exports = {
  CAPABILITIES,
  COMPANION_PROTOCOL_VERSION,
  MAX_LINE_BYTES,
  MAX_LIST_LIMIT,
  boundedLimit,
  createCompanionCliServerController,
  handleCompanionCommand,
  initializeCompanionCliServer,
  writeJsonLine,
};
