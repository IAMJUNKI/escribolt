const fs = require('fs');
const path = require('path');
const readline = require('readline');

const { sendCompanionRequest } = require('./companion-socket-client');

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

const READ_ONLY_ANNOTATIONS = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const MCP_INSTRUCTIONS = [
  'Read-only access to the user\'s local Escribolt notes, spaces (folders), meeting recordings, transcripts, and past chats.',
  'Use get_recent_activity for time-based catch-ups ("today", "this week"), or search_escribolt / list_* with optional ISO-8601 since/until date filters to locate item IDs before fetching full items.',
  'For long meeting recordings, read the summary via get_recording first and paginate the transcript with get_recording_transcript using offset and max_chars.',
].join(' ');

const DATE_FILTER_PROPERTIES = {
  since: {
    type: 'string',
    description: 'Optional inclusive lower bound date/time in ISO-8601 format (e.g. "2026-12-15" or "2026-12-15T09:00:00Z").',
  },
  until: {
    type: 'string',
    description: 'Optional inclusive upper bound date/time in ISO-8601 format (e.g. "2026-12-18"). Date-only values include the entire day.',
  },
};

const MCP_TOOLS = Object.freeze([
  {
    name: 'escribolt_status',
    description: 'Check connection to the running Escribolt desktop app and return counts of local notes, spaces, recordings, and chats.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_recent_activity',
    description: 'Get a unified chronological feed of recent Escribolt activity across notes, meeting recordings, and chats in a single call. Ideal for "what did I work on today / this week?".',
    inputSchema: {
      type: 'object',
      properties: {
        ...DATE_FILTER_PROPERTIES,
        folder_id: {
          type: 'string',
          description: 'Optional space/folder ID to filter activity.',
        },
        types: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['note', 'recording', 'chat'],
          },
          description: 'Optional item types to include. Defaults to all types.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'Maximum items to return (default 20, max 100).',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'search_escribolt',
    description: 'Search across the user\'s local Escribolt notes, meeting recordings (summaries & transcripts), and past chats by keyword, with optional space, type, and date filters.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search keywords or phrase.',
        },
        folder_id: {
          type: 'string',
          description: 'Optional space/folder ID to restrict results to.',
        },
        types: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['note', 'recording', 'chat'],
          },
          description: 'Optional item types to include. Defaults to all types.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 25,
          description: 'Maximum results to return (default 10, max 25).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_spaces',
    description: 'List all spaces (folders) in Escribolt along with note, recording, and chat counts for each space.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_notes',
    description: 'List local notes sorted newest-first with IDs, titles, space names, linked source recordings, and ISO-8601 timestamps.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_id: {
          type: 'string',
          description: 'Optional space/folder ID to filter notes.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Maximum notes to return (default 100, max 500).',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_note',
    description: 'Read the full text, space name, linked source recordings, and timestamps of one Escribolt note by its ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Note UUID.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_recordings',
    description: 'List meeting and voice recordings sorted newest-first with IDs, titles, space names, durations, summary availability, linked note IDs, live status, and ISO-8601 timestamps.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_id: {
          type: 'string',
          description: 'Optional space/folder ID to filter recordings.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Maximum recordings to return (default 100, max 500).',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_recording',
    description: 'Read one meeting or voice recording by ID, including metadata, duration, linked note ID, AI summary, and (optionally truncated) transcript.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Recording UUID.',
        },
        include_transcript: {
          type: 'boolean',
          description: 'Whether to include the transcript in the response (default true). Set false to read only metadata and summary.',
        },
        transcript_max_chars: {
          type: 'integer',
          minimum: 1,
          maximum: 200000,
          description: 'Maximum transcript characters to include (default 40000). Use get_recording_transcript with offset to read more.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_recording_transcript',
    description: 'Read or paginate through the transcript of a recording by recording ID or linked note ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Recording UUID (or linked note UUID).',
        },
        offset: {
          type: 'integer',
          minimum: 0,
          description: 'Character offset to start reading from (default 0).',
        },
        max_chars: {
          type: 'integer',
          minimum: 1,
          maximum: 200000,
          description: 'Maximum characters to return per call (default 40000, max 200000).',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_chats',
    description: 'List past Escribolt AI chats sorted newest-first with IDs, titles, space names, message counts, and ISO-8601 timestamps.',
    inputSchema: {
      type: 'object',
      properties: {
        folder_id: {
          type: 'string',
          description: 'Optional space/folder ID to filter chats.',
        },
        ...DATE_FILTER_PROPERTIES,
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 500,
          description: 'Maximum chats to return (default 100, max 500).',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_chat',
    description: 'Read a past Escribolt chat by ID. Returns a compressed Q&A history by default; pass full=true for raw messages.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Chat UUID.',
        },
        full: {
          type: 'boolean',
          description: 'Set true to return all raw messages instead of the compressed Q&A summary.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
]);

const UNAVAILABLE_ERRORS = new Set([
  'no_socket',
  'no_token',
  'socket_error',
  'socket_closed',
  'timeout',
]);

function readServerVersion() {
  const candidates = [
    path.join(__dirname, '..', 'package.json'),
    path.join(__dirname, '..', 'app.asar', 'package.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
        return pkg.version.trim();
      }
    } catch (_error) {
      // Ignore and try next candidate.
    }
  }
  return '1.0.0';
}

function formatToolError(message) {
  return {
    content: [{ type: 'text', text: String(message || 'Unknown error') }],
    isError: true,
  };
}

function formatToolSuccess(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

function requireNonEmptyString(value, fieldName) {
  if (typeof value !== 'string' || !value.trim()) {
    return { error: `Missing or invalid "${fieldName}": expected a non-empty string.` };
  }
  return { value: value.trim() };
}

function pickOptionalDateFilters(args) {
  return {
    ...(typeof args.since === 'string' && args.since.trim() ? { since: args.since.trim() } : {}),
    ...(typeof args.until === 'string' && args.until.trim() ? { until: args.until.trim() } : {}),
  };
}

function mapToolCallToCompanionCommand(name, rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};

  switch (name) {
    case 'escribolt_status':
      return { command: 'status', payload: {} };
    case 'get_recent_activity':
      return {
        command: 'activity.recent',
        payload: {
          ...(typeof args.folder_id === 'string' && args.folder_id.trim() ? { folderId: args.folder_id.trim() } : {}),
          ...(Array.isArray(args.types) ? { types: args.types } : {}),
          ...pickOptionalDateFilters(args),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
      };
    case 'list_spaces':
      return { command: 'folders.list', payload: {} };
    case 'search_escribolt': {
      const q = requireNonEmptyString(args.query, 'query');
      if (q.error) return { validationError: q.error };
      return {
        command: 'search',
        payload: {
          query: q.value,
          ...(typeof args.folder_id === 'string' && args.folder_id.trim() ? { folderId: args.folder_id.trim() } : {}),
          ...(Array.isArray(args.types) ? { types: args.types } : {}),
          ...pickOptionalDateFilters(args),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
      };
    }
    case 'list_notes':
      return {
        command: 'notes.list',
        payload: {
          ...(typeof args.folder_id === 'string' && args.folder_id.trim() ? { folderId: args.folder_id.trim() } : {}),
          ...pickOptionalDateFilters(args),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
      };
    case 'get_note': {
      const id = requireNonEmptyString(args.id, 'id');
      if (id.error) return { validationError: id.error };
      return { command: 'notes.get', payload: { id: id.value } };
    }
    case 'list_recordings':
      return {
        command: 'recordings.list',
        payload: {
          ...(typeof args.folder_id === 'string' && args.folder_id.trim() ? { folderId: args.folder_id.trim() } : {}),
          ...pickOptionalDateFilters(args),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
      };
    case 'get_recording': {
      const id = requireNonEmptyString(args.id, 'id');
      if (id.error) return { validationError: id.error };
      return {
        command: 'recordings.get',
        payload: {
          id: id.value,
          ...(typeof args.include_transcript === 'boolean' ? { includeTranscript: args.include_transcript } : {}),
          transcriptMaxChars: args.transcript_max_chars !== undefined ? args.transcript_max_chars : 40_000,
        },
      };
    }
    case 'get_recording_transcript': {
      const id = requireNonEmptyString(args.id, 'id');
      if (id.error) return { validationError: id.error };
      return {
        command: 'recordings.transcript',
        payload: {
          id: id.value,
          ...(args.offset !== undefined ? { offset: args.offset } : {}),
          ...(args.max_chars !== undefined ? { maxChars: args.max_chars } : {}),
        },
      };
    }
    case 'list_chats':
      return {
        command: 'chats.list',
        payload: {
          ...(typeof args.folder_id === 'string' && args.folder_id.trim() ? { folderId: args.folder_id.trim() } : {}),
          ...pickOptionalDateFilters(args),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        },
      };
    case 'get_chat': {
      const id = requireNonEmptyString(args.id, 'id');
      if (id.error) return { validationError: id.error };
      return {
        command: 'chats.get',
        payload: {
          id: id.value,
          full: args.full === true,
        },
      };
    }
    default:
      return { unknownTool: true };
  }
}

function createMcpRequestHandler({
  requestCompanion = (command, payload) => sendCompanionRequest(command, payload),
  serverVersion = readServerVersion(),
} = {}) {
  return async function handleJsonRpcMessage(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }

    const hasId = Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== undefined;
    const id = hasId ? message.id : null;
    const method = typeof message.method === 'string' ? message.method : '';

    // Notifications (no id) must never receive a JSON-RPC response.
    if (!hasId) {
      return null;
    }

    if (message.jsonrpc !== '2.0' || !method) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }

    if (method === 'initialize') {
      const requestedVersion = message.params && typeof message.params.protocolVersion === 'string'
        ? message.params.protocolVersion
        : '';
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: 'escribolt',
            version: serverVersion,
          },
          instructions: MCP_INSTRUCTIONS,
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };
    }

    if (method === 'tools/call') {
      const params = message.params && typeof message.params === 'object' ? message.params : {};
      const toolName = typeof params.name === 'string' ? params.name : '';
      if (!toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing tool name' },
        };
      }

      const mapped = mapToolCallToCompanionCommand(toolName, params.arguments);
      if (mapped.unknownTool) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }
      if (mapped.validationError) {
        return {
          jsonrpc: '2.0',
          id,
          result: formatToolError(mapped.validationError),
        };
      }

      const response = await requestCompanion(mapped.command, mapped.payload);
      if (!response || typeof response !== 'object') {
        return {
          jsonrpc: '2.0',
          id,
          result: formatToolError('Unexpected empty response from Escribolt.'),
        };
      }

      if (response.error) {
        if (UNAVAILABLE_ERRORS.has(response.error)) {
          return {
            jsonrpc: '2.0',
            id,
            result: formatToolError(
              'Escribolt is not running or local MCP access is disabled. Open Escribolt and verify MCP is enabled in Settings → MCP & AI Tools.',
            ),
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: formatToolError(response.message || response.error),
        };
      }

      const { requestId: _reqId, status: _status, ...cleanPayload } = response;
      return {
        jsonrpc: '2.0',
        id,
        result: formatToolSuccess(cleanPayload),
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  };
}

function runMcpStdioServer({
  input = process.stdin,
  output = process.stdout,
  errorStream = process.stderr,
  companionHome,
  serverVersion = readServerVersion(),
} = {}) {
  const handleMessage = createMcpRequestHandler({
    requestCompanion: (command, payload) => sendCompanionRequest(command, payload, { companionHome }),
    serverVersion,
  });

  const writeResponse = (response) => {
    if (!response) return;
    output.write(`${JSON.stringify(response)}\n`);
  };

  const rl = readline.createInterface({ input, terminal: false });

  // Serialize handling to preserve deterministic response ordering.
  let queue = Promise.resolve();
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    queue = queue
      .then(async () => {
        let parsed;
        try {
          parsed = JSON.parse(trimmed);
        } catch (_error) {
          writeResponse({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          });
          return;
        }
        const response = await handleMessage(parsed);
        writeResponse(response);
      })
      .catch((error) => {
        try {
          errorStream.write(`[escribolt-mcp] Unhandled error: ${error && error.message ? error.message : String(error)}\n`);
        } catch (_err) {}
      });
  });

  return rl;
}

if (require.main === module) {
  runMcpStdioServer();
}

module.exports = {
  DEFAULT_PROTOCOL_VERSION,
  MCP_INSTRUCTIONS,
  MCP_TOOLS,
  SUPPORTED_PROTOCOL_VERSIONS,
  createMcpRequestHandler,
  mapToolCallToCompanionCommand,
  readServerVersion,
  runMcpStdioServer,
};
