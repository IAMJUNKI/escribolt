const http = require('http');
const { randomUUID } = require('crypto');
const { createLocalRagTools } = require('./localRagTools');

function compressChatHistory(messages) {
  if (!Array.isArray(messages)) return '';
  const qaPairs = [];
  let currentQ = '';

  for (const msg of messages) {
    if (msg.role === 'user') {
      currentQ = String(msg.content || '').trim();
    } else if (msg.role === 'assistant' && currentQ) {
      const cleanAnswer = String(msg.content || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<think>[\s\S]*$/gi, '')
        .trim();
      const shortAnswer = cleanAnswer.length > 400
        ? `${cleanAnswer.slice(0, 400)}... (truncated)`
        : cleanAnswer;
      qaPairs.push(`Q: ${currentQ}\nA: ${shortAnswer}`);
      currentQ = '';
    }
  }
  return qaPairs.join('\n\n');
}

function localSearchSpace(folderId, query, notes, recordings) {
  const spaceNotes = (notes || []).filter((note) => note.folderId === folderId && !note.deletedAt);
  const spaceRecordings = (recordings || []).filter((recording) => recording.folderId === folderId && !recording.deletedAt);

  const terms = String(query || '').toLowerCase().split(/\s+/).filter((term) => term.length > 1);
  if (terms.length === 0) {
    return {
      notes: spaceNotes.slice(0, 3),
      recordings: spaceRecordings.slice(0, 3),
    };
  }

  const scoreText = (text) => {
    const lower = String(text || '').toLowerCase();
    let score = 0;
    for (const term of terms) {
      const matches = lower.split(term).length - 1;
      score += matches;
    }
    return score;
  };

  const scoredNotes = spaceNotes.map((note) => ({
    note,
    score: scoreText(note.title) * 3 + scoreText(note.text || note.content),
  })).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score);

  const scoredRecordings = spaceRecordings.map((recording) => ({
    recording,
    score: scoreText(recording.title) * 3 + scoreText(recording.transcript || recording.transcription),
  })).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score);

  return {
    notes: scoredNotes.length > 0 ? scoredNotes.slice(0, 3).map((entry) => entry.note) : spaceNotes.slice(0, 3),
    recordings: scoredRecordings.length > 0 ? scoredRecordings.slice(0, 3).map((entry) => entry.recording) : spaceRecordings.slice(0, 3),
  };
}

function resolveChatWorkingMessage() {
  return 'Thinking...';
}

function sanitizeChatHistoryContent(raw) {
  const text = typeof raw === 'string' ? raw : '';
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

function formatSelectedContextForPrompt(contextSelection) {
  const items = Array.isArray(contextSelection) ? contextSelection : [];
  if (!items.length) {
    return '';
  }
  return items.map((item) => {
    const label = item.label || item.id || 'Untitled';
    if (item.kind === 'folder') {
      const parts = [];
      if (item.notes_count > 0) parts.push(`${item.notes_count} note${item.notes_count === 1 ? '' : 's'}`);
      if (item.recordings_count > 0) parts.push(`${item.recordings_count} recording${item.recordings_count === 1 ? '' : 's'}`);
      if (item.chats_count > 0) parts.push(`${item.chats_count} chat${item.chats_count === 1 ? '' : 's'}`);
      return `- Space: ${label} (ID: ${item.id || 'unknown'}; ${parts.join(', ') || 'empty'})`;
    }
    return `- ${item.kind}: ${label} (ID: ${item.id || 'unknown'})`;
  }).join('\n');
}

function buildFlatChatContextMarkdown({
  selectedContext,
  notesMarkdown,
  transcript,
  pastChats,
  spaceSearchResults,
}) {
  const sections = [];
  const addSection = (title, body) => {
    const cleanBody = String(body || '').trim();
    if (!cleanBody) return;
    sections.push(`${title}:\n${cleanBody}`);
  };

  addSection('Selected context', selectedContext);
  addSection('Notes', notesMarkdown);
  addSection('Recordings/transcripts', transcript);
  addSection('Past chats', Array.isArray(pastChats) ? pastChats.join('\n\n') : pastChats);
  addSection('Space search results', Array.isArray(spaceSearchResults) ? spaceSearchResults.join('\n\n') : spaceSearchResults);

  return sections.join('\n\n') || 'No Escribolt context was provided.';
}

function formatSpaceSearchSummary({ folderId, folderName, query, results }) {
  const noteLines = (results.notes || []).map((note) => `  - Note: ${note.title || 'Untitled Note'} (ID: ${note.id})`);
  const recordingLines = (results.recordings || []).map((recording) => `  - Recording: ${recording.title || 'Untitled Recording'} (ID: ${recording.id})`);
  const lines = [
    `--- Space Search: ${folderName || 'Untitled Space'} (ID: ${folderId}) ---`,
    `Query: ${query || '(empty query)'}`,
    'Matched notes:',
    ...(noteLines.length ? noteLines : ['  - None']),
    'Matched recordings:',
    ...(recordingLines.length ? recordingLines : ['  - None']),
  ];
  return lines.join('\n');
}

/** Seconds without any data from the backend before a chat request is given up. */
const CHAT_STREAM_IDLE_TIMEOUT_MS = 120000;

/** The message for a chat request the backend answered with an HTTP error. */
function describeChatHttpError(statusCode, body = '') {
  let detail = '';
  try {
    const parsed = JSON.parse(body);
    const raw = parsed && (parsed.detail || parsed.message || parsed.error);
    detail = typeof raw === 'string' ? raw : (raw && typeof raw.message === 'string' ? raw.message : '');
  } catch (_error) {
    detail = '';
  }
  if (Number(statusCode) === 401 || Number(statusCode) === 403) {
    return 'The assistant could not verify this app. Restart Escribolt and try again.';
  }
  return detail
    ? `The assistant failed (${statusCode}): ${detail.slice(0, 300)}`
    : `The assistant failed (HTTP ${statusCode}). Please try again.`;
}

function getFallbackChatTitle(firstMessage) {
  return firstMessage.trim().split('\n')[0].slice(0, 40);
}

function buildChatTitlePrompt(firstMessage) {
  return `Generate a concise, 2-to-4 word title for a chat session starting with this user message. Do not include quotes, markdown, punctuation, or any introductory phrases. Return ONLY the title itself.\n\nUser message: ${firstMessage}`;
}

async function generateChatTitle({ firstMessage }, {
  userSettingsStore,
  getByokApiKey,
  readAuthJwtWithAutoRefresh,
  getDeviceIdHash,
  proLlmProviderId,
  llmRouter,
  byokController,
  ensureBackendReady,
  getBackendAuthToken = () => '',
  backendHost,
  getBackendPort,
  httpModule = http,
  logger = console,
} = {}) {
  try {
    const settings = userSettingsStore.store || {};
    const aiEngine = settings.aiEngine || {};

    const provider = aiEngine.llmProvider || 'openai';
    const modelName = aiEngine.llmModel || 'gpt-4o-mini';
    const apiMode = settings.mode || 'local';

    let requestModel = 'local';
    let requestModelName = '';
    let requestApiKey = '';

    if (apiMode === 'byok' || apiMode === 'pro') {
      requestModel = provider;
      requestModelName = modelName;
      // BYOK titles are handled by the Electron adapter below. The legacy
      // Python payload is intentionally credential-free.
      requestApiKey = '';
    }

    const promptText = buildChatTitlePrompt(firstMessage);

    if (apiMode === 'byok') {
      const result = await byokController.complete({
        provider,
        model: modelName,
        messages: [{ role: 'user', content: promptText }],
        maxTokens: 50,
      });
      const cleanTitle = String(result.text || '').trim().replace(/^['"]|['"]$/g, '').replace(/[.!?,:;]+$/g, '').trim();
      return cleanTitle || getFallbackChatTitle(firstMessage);
    }

    if (apiMode === 'pro') {
      const jwt = await readAuthJwtWithAutoRefresh();
      if (!jwt) {
        return getFallbackChatTitle(firstMessage);
      }

      let fullText = '';
      await llmRouter.proAdapter.executeStream({
        actionType: 'chat',
        question: promptText,
        notes: [],
        recordings: [],
        chatHistory: [],
        jwt,
        provider: proLlmProviderId,
        model: modelName,
        modelAlias: modelName,
        aiActionType: 'chat',
        maxTokens: 50,
        deviceIdHash: getDeviceIdHash(),
      }, (text) => {
        fullText += text;
      });
      const cleanTitle = fullText.trim().replace(/^["']|["']$/g, '').trim();
      return cleanTitle || getFallbackChatTitle(firstMessage);
    }

    await ensureBackendReady();
    const bodyStr = JSON.stringify({
      first_message: firstMessage,
      model: requestModel,
      model_name: requestModelName,
      api_key: requestApiKey,
    });

    return new Promise((resolve) => {
      const chatTitleHeaders = {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
      };
      const backendAuthToken = getBackendAuthToken();
      if (backendAuthToken) {
        chatTitleHeaders['X-Escribolt-Token'] = backendAuthToken;
      }
      const req = httpModule.request({
        hostname: backendHost,
        port: getBackendPort(),
        path: '/v1/chat/title',
        method: 'POST',
        headers: chatTitleHeaders,
      }, (res) => {
        let buffer = '';
        res.on('data', (chunk) => {
          buffer += chunk.toString();
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(buffer);
            resolve(parsed.title || getFallbackChatTitle(firstMessage));
          } catch (err) {
            resolve(getFallbackChatTitle(firstMessage));
          }
        });
      });

      req.on('error', (err) => {
        logger.error('[chat:generate-title] API request error:', err);
        resolve(getFallbackChatTitle(firstMessage));
      });

      req.write(bodyStr);
      req.end();
    });
  } catch (error) {
    logger.error('[chat:generate-title] Error:', error);
    return getFallbackChatTitle(firstMessage);
  }
}

function registerChatStreamIpc({
  ipcMain,
  userSettingsStore,
  getNotesData,
  getRecordingsData,
  getChatsData,
  getByokApiKey,
  readAuthJwtWithAutoRefresh,
  getDeviceIdHash,
  backendBaseUrl,
  proLlmProviderId,
  llmRouter,
  byokController,
  ensureBackendReady,
  getBackendAuthToken = () => '',
  backendHost,
  getBackendPort,
  httpModule = http,
  chatStreamIdleTimeoutMs = CHAT_STREAM_IDLE_TIMEOUT_MS,
  logger = console,
} = {}) {
  const correlatedRuns = new Map();
  const terminalRunRetentionMs = 5 * 60 * 1000;

  const sendToRunRenderer = (run, payload) => {
    const sender = run.sender;
    if (!sender || (typeof sender.isDestroyed === 'function' && sender.isDestroyed())) return;
    sender.send('chat:v2:event', payload);
  };

  const snapshotRun = (run) => ({
    version: 2,
    requestId: run.requestId,
    chatId: run.chatId,
    assistantMessageId: run.assistantMessageId,
    sequence: run.sequence,
    status: run.status,
    assistantContent: run.assistantContent,
    progressSteps: run.progressSteps,
    clientMessages: run.clientMessages,
    contextOptionIds: run.contextOptionIds,
    isNewChat: run.isNewChat,
    initialTitle: run.initialTitle,
    error: run.error || '',
  });

  const scheduleRunExpiry = (run) => {
    if (run.expiryTimer) clearTimeout(run.expiryTimer);
    run.expiryTimer = setTimeout(() => {
      if (correlatedRuns.get(run.requestId) === run) {
        correlatedRuns.delete(run.requestId);
      }
    }, terminalRunRetentionMs);
    if (typeof run.expiryTimer.unref === 'function') run.expiryTimer.unref();
  };

  const emitRunEvent = (run, type, detail = {}) => {
    if (run.terminal) return;
    run.sequence += 1;
    if (type === 'progress') {
      const step = String(detail.step || '').trim();
      const message = String(detail.message || '').trim();
      if (Number(detail.estimatedMs) > 0) {
        detail = { ...detail, estimatedMs: Number(detail.estimatedMs), startedAt: Date.now() };
      }
      if (step && message) {
        const next = [...run.progressSteps];
        const entry = detail.estimatedMs ? { step, message, estimatedMs: detail.estimatedMs, startedAt: detail.startedAt } : { step, message };
        const existingIndex = next.findIndex((existing) => existing.step === step);
        if (existingIndex >= 0) next[existingIndex] = entry;
        else next.push(entry);
        run.progressSteps = next;
      }
    } else if (type === 'delta') {
      run.assistantContent += String(detail.text || '');
    } else if (type === 'completed' || type === 'failed' || type === 'cancelled') {
      run.terminal = true;
      run.status = type;
      run.error = type === 'failed' ? String(detail.message || 'Chat request failed.') : '';
      scheduleRunExpiry(run);
    }

    sendToRunRenderer(run, {
      version: 2,
      requestId: run.requestId,
      chatId: run.chatId,
      assistantMessageId: run.assistantMessageId,
      sequence: run.sequence,
      type,
      ...detail,
    });
  };

  const handleChatSend = (event, input = {}, streamOptions = {}) => {
    const {
      prompt,
      chatHistory,
      modelOverride,
      providerOverride,
      contextSelection,
      chatId,
    } = input;
    (async () => {
      try {
        const notesData = getNotesData();
        const recordingsData = getRecordingsData();
        const chatsData = getChatsData();
        const settings = userSettingsStore.store || {};
        const aiEngine = settings.aiEngine || {};

        const provider = providerOverride || aiEngine.llmProvider || 'openai';
        const modelName = modelOverride || aiEngine.llmModel || 'gpt-4o-mini';
        const apiMode = settings.mode || 'local';

        let requestModel = 'local';
        let requestModelName = '';
        let requestApiKey = '';
        const isByokRequest = apiMode === 'byok' || !!providerOverride;

        if (isByokRequest) {
          requestModel = provider;
          requestModelName = modelName;
        } else if (apiMode === 'pro') {
          requestModel = 'pro';
          requestModelName = modelName;
          requestApiKey = '';
        }

        const selections = Array.isArray(contextSelection) ? contextSelection : (contextSelection ? [contextSelection] : []);
        const hasExplicitContextSelection = selections.length > 0;

        let selectedNotes = [];
        let selectedRecordings = [];
        let selectedChatIds = [];
        const selectedPastChats = [];
        const spaceSearchResults = [];

        if (selections.length > 0) {
          const noteIds = new Set();
          const recordingIds = new Set();
          let includeAllRecordings = false;

          for (const sel of selections) {
            if (sel.kind === 'note' && sel.id) {
              noteIds.add(sel.id);
            } else if (sel.kind === 'recording' && sel.id) {
              recordingIds.add(sel.id);
            } else if (sel.kind === 'chat' && sel.id) {
              selectedChatIds.push(sel.id);
              const chatSession = (chatsData.chats || []).find((chat) => chat.id === sel.id);
              if (chatSession && chatSession.messages) {
                const compressed = compressChatHistory(chatSession.messages);
                selectedPastChats.push(`--- Past Chat: ${chatSession.title || 'Untitled Chat'} (ID: ${chatSession.id}) ---\n${compressed || 'No summarized chat history available.'}`);
              }
            } else if (sel.kind === 'folder' && sel.id) {
              const searchResults = localSearchSpace(sel.id, prompt, notesData.notes, recordingsData.recordings);
              searchResults.notes.forEach((note) => noteIds.add(note.id));
              searchResults.recordings.forEach((recording) => recordingIds.add(recording.id));
              const folder = (notesData.folders || []).find((entry) => entry.id === sel.id);
              spaceSearchResults.push(formatSpaceSearchSummary({
                folderId: sel.id,
                folderName: folder ? folder.name : 'Untitled Space',
                query: prompt,
                results: searchResults,
              }));
            } else if (sel.kind === 'recording' || sel.kind === 'all_recordings') {
              includeAllRecordings = true;
            }
          }

          if (includeAllRecordings) {
            selectedRecordings = (recordingsData.recordings || []).filter((recording) => !recording.deletedAt);
          } else {
            selectedRecordings = (recordingsData.recordings || []).filter((recording) => recordingIds.has(recording.id) && !recording.deletedAt);
          }

          selectedNotes = (notesData.notes || []).filter((note) => noteIds.has(note.id) && !note.deletedAt);
        } else {
          selectedNotes = (notesData.notes || []).filter((note) => !note.deletedAt);
          selectedRecordings = (recordingsData.recordings || []).filter((recording) => !recording.deletedAt);
          selectedChatIds = (chatsData.chats || [])
            .filter((chat) => chat.messages && chat.messages.length > 0 && chat.id !== 'global')
            .map((chat) => chat.id);
        }

        const activeNoteIds = selectedNotes.map((note) => note.id);
        const activeRecordingIds = selectedRecordings.map((recording) => recording.id);
        const activeChatIds = selectedChatIds;

        const activeNotes = hasExplicitContextSelection ? selectedNotes.filter((note) => !note.deletedAt) : [];
        const activeRecordings = hasExplicitContextSelection ? selectedRecordings.filter((recording) => !recording.deletedAt) : [];
        const activeChats = hasExplicitContextSelection ? selectedChatIds : [];
        const contextParts = [];
        if (activeNotes.length > 0) contextParts.push(`${activeNotes.length} note${activeNotes.length === 1 ? '' : 's'}`);
        if (activeRecordings.length > 0) contextParts.push(`${activeRecordings.length} recording${activeRecordings.length === 1 ? '' : 's'}`);
        if (activeChats.length > 0) contextParts.push(`${activeChats.length} chat${activeChats.length === 1 ? '' : 's'}`);
        event.sender.send('chat:progress', { step: 'context', message: contextParts.length > 0 ? `Reading ${contextParts.join(' and ')}` : 'No context selected' });

        const notesMarkdown = selectedNotes
          .filter((note) => !note.deletedAt)
          .map((note) => `--- Note: ${note.title} (ID: ${note.id}) ---\n${note.text || note.content || ''}`)
          .join('\n\n');

        const transcript = selectedRecordings
          .filter((recording) => !recording.deletedAt)
          .map((recording) => `--- Recording: ${recording.title || 'Untitled Recording'} (ID: ${recording.id}) ---\n`
            + (recording.liveStatus === 'live' ? '(This meeting is still in progress; this is the transcript so far.)\n' : '')
            + `${recording.transcription || recording.transcript || ''}`)
          .join('\n\n');

        const chatHistoryStr = (chatHistory || [])
          .map((message) => {
            const role = message.role === 'user' ? 'User' : 'Assistant';
            const content = sanitizeChatHistoryContent(message.content);
            return content ? `${role}: ${content}` : '';
          })
          .filter(Boolean)
          .join('\n');

        const sanitizedHistoryMessages = (chatHistory || [])
          .map((message) => {
            const content = sanitizeChatHistoryContent(message.content);
            return { role: message.role === 'user' ? 'user' : 'assistant', content };
          })
          .filter((message) => message.content);

        let jwt = null;
        let deviceIdHash = null;
        let serverUrl = null;

        if (apiMode === 'pro') {
          jwt = await readAuthJwtWithAutoRefresh();
          if (!jwt) {
            event.sender.send('chat:error', 'Please log in to use Escribolt Pro.');
            return;
          }
          deviceIdHash = getDeviceIdHash();
          serverUrl = backendBaseUrl;
        }

        const enrichedContextSelection = selections.map((selection) => {
          const entry = { kind: selection.kind, id: selection.id };
          if (selection.kind === 'folder' && selection.id) {
            const folder = (notesData.folders || []).find((candidate) => candidate.id === selection.id);
            if (folder) {
              entry.label = folder.name || 'Untitled folder';
              const spaceNotes = (notesData.notes || []).filter((note) => note.folderId === selection.id && !note.deletedAt);
              const spaceRecordings = (recordingsData.recordings || []).filter((recording) => recording.folderId === selection.id && !recording.deletedAt);
              const spaceChats = (chatsData.chats || []).filter((chat) => chat.folderId === selection.id && chat.messages && chat.messages.length > 0);
              entry.notes_count = spaceNotes.length;
              entry.recordings_count = spaceRecordings.length;
              entry.chats_count = spaceChats.length;
            }
          } else if (selection.kind === 'note' && selection.id) {
            const note = (notesData.notes || []).find((candidate) => candidate.id === selection.id);
            if (note) entry.label = note.title || 'Untitled note';
          } else if (selection.kind === 'recording' && selection.id) {
            const rec = (recordingsData.recordings || []).find((candidate) => candidate.id === selection.id);
            if (rec) entry.label = rec.title || 'Untitled meeting';
          } else if (selection.kind === 'chat' && selection.id) {
            const chat = (chatsData.chats || []).find((candidate) => candidate.id === selection.id);
            if (chat) entry.label = chat.title || 'Untitled chat';
          }
          return entry;
        });

        const payload = {
          prompt_variables: {
            context_markdown: buildFlatChatContextMarkdown({
              selectedContext: formatSelectedContextForPrompt(enrichedContextSelection),
              notesMarkdown,
              transcript,
              pastChats: selectedPastChats,
              spaceSearchResults,
            }),
            chat_history: chatHistoryStr,
            question: prompt,
          },
          messages: sanitizedHistoryMessages,
          model: requestModel,
          model_name: requestModelName,
          api_key: requestApiKey,
          max_tokens: 2048,
          context_active_ids: {
            notes: activeNoteIds,
            recordings: activeRecordingIds,
            chats: activeChatIds,
          },
          is_global_context: selections.length === 0,
          context_selection: enrichedContextSelection,
          jwt,
          device_id_hash: deviceIdHash,
          server_url: serverUrl,
          chat_id: chatId,
        };

        event.sender.send('chat:progress', { step: 'llm', message: resolveChatWorkingMessage(prompt) });

        if (isByokRequest) {
          if (!byokController || typeof byokController.stream !== 'function') {
            throw new Error('BYOK chat is unavailable in this Electron session.');
          }
          // Stop (chat:v2:cancel) aborts the provider request through this.
          const abortController = new AbortController();
          if (typeof streamOptions.onRequest === 'function') {
            streamOptions.onRequest({ destroy: () => abortController.abort() });
          }
          const ragTools = createLocalRagTools({
            notesData,
            recordingsData,
            chatsData,
            contextSelection: selections,
          });
          const contextText = buildFlatChatContextMarkdown({
            selectedContext: formatSelectedContextForPrompt(enrichedContextSelection),
            notesMarkdown,
            transcript,
            pastChats: selectedPastChats,
            spaceSearchResults,
          });
          const directMessages = [
            {
              role: 'system',
              content: 'You are Escribolt\'s private AI companion. Use only the selected local context. Never claim to have accessed data outside it. If context is insufficient, say so. When using local tools, cite the item title and ID in the answer.',
            },
            ...sanitizedHistoryMessages,
            {
              role: 'user',
              content: `${String(prompt || '').trim()}\n\nSelected local context:\n${contextText}`,
            },
          ];
          await byokController.stream({
            provider,
            model: modelName,
            messages: directMessages,
            tools: ragTools.tools,
            executeTool: async (toolCall) => {
              event.sender.send('chat:progress', { step: 'tool', message: `Reading local context with ${toolCall.name}` });
              return ragTools.executeTool(toolCall);
            },
            maxTokens: 2048,
            signal: abortController.signal,
          }, (streamEvent) => {
            if (streamEvent.type === 'text_delta' && streamEvent.text) event.sender.send('chat:chunk', streamEvent.text);
            if (streamEvent.type === 'tool_call' && streamEvent.toolCalls) event.sender.send('chat:progress', { step: 'tool', message: 'Reading selected local context' });
          });
          event.sender.send('chat:done');
          return;
        }

        await ensureBackendReady();
        let doneSent = false;
        const chatStreamHeaders = { 'Content-Type': 'application/json' };
        const backendAuthToken = getBackendAuthToken();
        if (backendAuthToken) {
          chatStreamHeaders['X-Escribolt-Token'] = backendAuthToken;
        }
        const req = httpModule.request({
          hostname: backendHost,
          port: getBackendPort(),
          path: '/v1/chat/stream',
          method: 'POST',
          headers: chatStreamHeaders,
        }, (res) => {
          res.setEncoding('utf8');
          // An HTTP error (token mismatch after a backend restart, validation,
          // server error) is a failed answer, not an empty one.
          if (Number(res.statusCode) >= 400) {
            let errorBody = '';
            res.on('data', (chunk) => {
              if (errorBody.length < 4000) errorBody += chunk;
            });
            res.on('end', () => {
              if (!doneSent) {
                doneSent = true;
                event.sender.send('chat:error', describeChatHttpError(res.statusCode, errorBody));
              }
            });
            return;
          }
          let buffer = '';
          let receivedText = false;
          res.on('data', (chunk) => {
            buffer += chunk;
            const lines = buffer.split('\n');
            buffer = lines.pop();

            for (const line of lines) {
              const trimmed = line.trim();
              if (trimmed.startsWith('data: ')) {
                const dataStr = trimmed.slice(6);
                try {
                  const parsed = JSON.parse(dataStr);
                  if (parsed.event === 'chunk') {
                    if (parsed.text) receivedText = true;
                    event.sender.send('chat:chunk', parsed.text);
                  } else if (parsed.event === 'progress') {
                    event.sender.send('chat:progress', {
                      step: parsed.step || 'llm',
                      message: parsed.message || '',
                      // Set while the local model loads after an idle unload: drives a countdown.
                      ...(Number(parsed.estimatedMs) > 0 ? { estimatedMs: Number(parsed.estimatedMs) } : {}),
                    });
                  } else if (parsed.event === 'done') {
                    if (!doneSent) {
                      doneSent = true;
                      event.sender.send('chat:done');
                    }
                  } else if (parsed.event === 'error') {
                    if (!doneSent) {
                      doneSent = true;
                      event.sender.send('chat:error', parsed.message);
                    }
                  }
                } catch (err) {
                  // Ignore parse errors.
                }
              }
            }
          });

          res.on('end', () => {
            if (!doneSent) {
              doneSent = true;
              // Ended without a done event: keep what came, but never save an empty answer.
              if (receivedText) event.sender.send('chat:done');
              else event.sender.send('chat:error', 'The assistant ended without an answer. Please try again.');
            }
          });
        });

        // A stalled backend (busy loading a model, stuck) must not leave the chat spinning forever.
        if (typeof req.setTimeout === 'function') {
          req.setTimeout(chatStreamIdleTimeoutMs, () => {
            req.destroy(new Error('The assistant stopped responding.'));
          });
        }

        if (typeof streamOptions.onRequest === 'function') {
          streamOptions.onRequest(req);
        }

        req.on('error', (err) => {
          if (doneSent) return;
          doneSent = true;
          event.sender.send('chat:error', err && err.message === 'The assistant stopped responding.'
            ? 'The assistant stopped responding. Please try again.'
            : `FastAPI connection error: ${err.message}`);
        });

        req.write(JSON.stringify(payload));
        req.end();
      } catch (error) {
        event.sender.send('chat:error', `Failed to initialize chat stream: ${error.message}`);
      }
    })();
  };

  ipcMain.on('chat:send', handleChatSend);

  if (typeof ipcMain.removeHandler === 'function') {
    ipcMain.removeHandler('chat:v2:start');
    ipcMain.removeHandler('chat:v2:cancel');
    ipcMain.removeHandler('chat:v2:active');
    ipcMain.removeHandler('chat:v2:acknowledge');
  }

  ipcMain.handle('chat:v2:start', (event, input = {}) => {
    const prompt = String(input.prompt || '').trim();
    const chatId = String(input.chatId || '').trim();
    const requestedId = String(input.requestId || '').trim();
    const requestId = requestedId || randomUUID();
    const assistantMessageId = String(input.assistantMessageId || '').trim() || `a-${requestId}`;

    if (!prompt || !chatId) {
      return { accepted: false, error: 'A prompt and persistent chat ID are required.' };
    }
    if (correlatedRuns.has(requestId)) {
      return { accepted: false, error: 'That chat request is already running.' };
    }

    const run = {
      requestId,
      chatId,
      assistantMessageId,
      sender: event.sender,
      request: null,
      sequence: 0,
      status: 'running',
      terminal: false,
      assistantContent: '',
      progressSteps: [],
      clientMessages: Array.isArray(input.clientMessages) ? input.clientMessages : [],
      contextOptionIds: Array.isArray(input.contextOptionIds) ? input.contextOptionIds : [],
      isNewChat: input.isNewChat === true,
      initialTitle: typeof input.initialTitle === 'string' ? input.initialTitle : '',
      error: '',
      expiryTimer: null,
    };
    correlatedRuns.set(requestId, run);

    const proxyEvent = {
      sender: {
        send(channel, detail) {
          if (channel === 'chat:progress') {
            emitRunEvent(run, 'progress', detail || {});
          } else if (channel === 'chat:chunk') {
            emitRunEvent(run, 'delta', { text: String(detail || '') });
          } else if (channel === 'chat:done') {
            emitRunEvent(run, 'completed');
          } else if (channel === 'chat:error') {
            emitRunEvent(run, run.cancelRequested ? 'cancelled' : 'failed', {
              message: String(detail || 'Chat request failed.'),
            });
          }
        },
      },
    };

    setImmediate(() => {
      handleChatSend(proxyEvent, input, {
        onRequest: (request) => {
          run.request = request;
          if (run.cancelRequested && typeof request.destroy === 'function') {
            request.destroy();
          }
        },
      });
    });

    return { accepted: true, requestId, chatId, assistantMessageId };
  });

  ipcMain.handle('chat:v2:cancel', (_event, input = {}) => {
    const requestId = String(input.requestId || '').trim();
    const run = correlatedRuns.get(requestId);
    if (!run || run.terminal) return { cancelled: false };
    run.cancelRequested = true;
    emitRunEvent(run, 'cancelled');
    if (run.request && typeof run.request.destroy === 'function') {
      run.request.destroy();
    }
    return { cancelled: true };
  });

  ipcMain.handle('chat:v2:active', (event) => {
    const snapshots = [];
    for (const run of correlatedRuns.values()) {
      run.sender = event.sender;
      snapshots.push(snapshotRun(run));
    }
    return snapshots;
  });

  ipcMain.handle('chat:v2:acknowledge', (_event, input = {}) => {
    const requestId = String(input.requestId || '').trim();
    const run = correlatedRuns.get(requestId);
    if (!run || !run.terminal) return { acknowledged: false };
    if (run.expiryTimer) clearTimeout(run.expiryTimer);
    correlatedRuns.delete(requestId);
    return { acknowledged: true };
  });

  ipcMain.handle('chat:generate-title', async (_event, { firstMessage }) => generateChatTitle({ firstMessage }, {
    userSettingsStore,
    getByokApiKey,
    readAuthJwtWithAutoRefresh,
    getDeviceIdHash,
    proLlmProviderId,
    llmRouter,
    byokController,
    ensureBackendReady,
    getBackendAuthToken,
    backendHost,
    getBackendPort,
    httpModule,
    logger,
  }));
}

module.exports = {
  buildChatTitlePrompt,
  buildFlatChatContextMarkdown,
  compressChatHistory,
  describeChatHttpError,
  formatSelectedContextForPrompt,
  formatSpaceSearchSummary,
  generateChatTitle,
  getFallbackChatTitle,
  localSearchSpace,
  registerChatStreamIpc,
  resolveChatWorkingMessage,
  sanitizeChatHistoryContent,
};
