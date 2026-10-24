const MAX_TOOL_RESULT_CHARS = 12000;

function clean(value, limit = MAX_TOOL_RESULT_CHARS) {
  return String(value || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, limit);
}

function createLocalRagTools({ notesData = {}, recordingsData = {}, chatsData = {}, contextSelection = [] } = {}) {
  const notes = (notesData.notes || []).filter((entry) => !entry.deletedAt);
  const recordings = (recordingsData.recordings || []).filter((entry) => !entry.deletedAt);
  const chats = (chatsData.chats || []).filter((entry) => entry.messages && entry.messages.length > 0 && entry.id !== 'global');
  const selections = Array.isArray(contextSelection) ? contextSelection : [];
  const explicit = selections.length > 0;
  const includeAllRecordings = selections.some((entry) => entry.kind === 'all_recordings');
  const selectedIds = {
    note: new Set(selections.filter((entry) => entry.kind === 'note').map((entry) => entry.id)),
    recording: new Set(selections.filter((entry) => entry.kind === 'recording').map((entry) => entry.id)),
    chat: new Set(selections.filter((entry) => entry.kind === 'chat').map((entry) => entry.id)),
    folder: new Set(selections.filter((entry) => entry.kind === 'folder').map((entry) => entry.id)),
  };
  const hasFolder = (entry) => selectedIds.folder.has(entry.folderId);
  const inScope = (kind, entry) => {
    if (!explicit) return true;
    if (kind === 'recording' && includeAllRecordings) return true;
    if (selectedIds[kind].has(entry.id)) return true;
    return hasFolder(entry);
  };
  const scoped = {
    notes: notes.filter((entry) => inScope('note', entry)),
    recordings: recordings.filter((entry) => inScope('recording', entry)),
    chats: chats.filter((entry) => inScope('chat', entry)),
  };

  const tools = [
    {
      type: 'function',
      function: {
        name: 'search_local_context',
        description: 'Search the selected local notes, recordings, and chats. Use this before requesting a specific item when the user asks about their material.',
        parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_note',
        description: 'Read one selected note by ID.',
        parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_recording',
        description: 'Read one selected recording transcript by ID.',
        parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_chat',
        description: 'Read one selected past chat by ID.',
        parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
      },
    },
  ];

  function search(query = '') {
    const terms = clean(query, 200).toLowerCase().split(/\s+/).filter((term) => term.length > 1);
    const score = (text) => terms.reduce((total, term) => total + (String(text || '').toLowerCase().split(term).length - 1), 0);
    const results = [
      ...scoped.notes.map((entry) => ({ kind: 'note', id: entry.id, title: entry.title, score: score(`${entry.title}\n${entry.text || entry.content}`), text: entry.text || entry.content })),
      ...scoped.recordings.map((entry) => ({ kind: 'recording', id: entry.id, title: entry.title, score: score(`${entry.title}\n${entry.transcript || entry.transcription}`), text: entry.transcript || entry.transcription })),
      ...scoped.chats.map((entry) => ({ kind: 'chat', id: entry.id, title: entry.title, score: score(`${entry.title}\n${JSON.stringify(entry.messages)}`), text: entry.messages?.map((message) => `${message.role}: ${message.content}`).join('\n') })),
    ].filter((entry) => !terms.length || entry.score > 0).sort((a, b) => b.score - a.score).slice(0, 8);
    return results.map((entry) => ({ kind: entry.kind, id: entry.id, title: clean(entry.title, 200), content: clean(entry.text) }));
  }

  async function executeTool({ name, arguments: args = {} } = {}) {
    const id = clean(args.id, 200);
    if (name === 'search_local_context') return { results: search(args.query) };
    if (name === 'get_note') {
      const entry = scoped.notes.find((candidate) => candidate.id === id);
      return entry ? { kind: 'note', id: entry.id, title: clean(entry.title, 200), content: clean(entry.text || entry.content) } : { error: 'That note is outside the selected context.' };
    }
    if (name === 'get_recording') {
      const entry = scoped.recordings.find((candidate) => candidate.id === id);
      return entry ? { kind: 'recording', id: entry.id, title: clean(entry.title, 200), content: clean(entry.transcript || entry.transcription) } : { error: 'That recording is outside the selected context.' };
    }
    if (name === 'get_chat') {
      const entry = scoped.chats.find((candidate) => candidate.id === id);
      return entry ? { kind: 'chat', id: entry.id, title: clean(entry.title, 200), content: clean(entry.messages?.map((message) => `${message.role}: ${message.content}`).join('\n')) } : { error: 'That chat is outside the selected context.' };
    }
    return { error: 'Unknown local tool.' };
  }

  return { tools, executeTool, scope: { notes: scoped.notes.map((entry) => entry.id), recordings: scoped.recordings.map((entry) => entry.id), chats: scoped.chats.map((entry) => entry.id) } };
}

module.exports = { MAX_TOOL_RESULT_CHARS, createLocalRagTools };
