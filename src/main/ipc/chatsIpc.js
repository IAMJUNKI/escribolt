function saveChatSession(chatSessionInput, {
  chatsData,
  notesData,
  normalizeChatEntry,
  normalizeNoteFolderId,
  hasStoredAuthJwt,
  getActiveAccountId = () => '',
  persistChatsData,
} = {}) {
  if (!chatSessionInput || !chatSessionInput.id) return null;
  const idx = chatsData.chats.findIndex((chat) => chat.id === chatSessionInput.id);
  const now = Date.now();
  const existingChat = idx !== -1 ? chatsData.chats[idx] : null;
  const hasInputField = (field) => Object.prototype.hasOwnProperty.call(chatSessionInput, field);
  const availableFolderIds = new Set((notesData.folders || []).map((folder) => folder.id));
  const folderCandidate = hasInputField('folderId')
    ? chatSessionInput.folderId
    : (existingChat ? existingChat.folderId : '');
  const normalizedFolderId = normalizeNoteFolderId(folderCandidate, availableFolderIds);
  const hasCloudPreference = typeof chatSessionInput.isCloudSynced === 'boolean';
  const activeAccountId = String(getActiveAccountId() || '').trim();
  const requestedCloudSync = hasCloudPreference
    ? chatSessionInput.isCloudSynced
    : Boolean(existingChat && existingChat.isCloudSynced);
  if (
    hasCloudPreference
    && requestedCloudSync
    && existingChat
    && existingChat.syncAccountId
    && existingChat.syncAccountId !== activeAccountId
  ) {
    return null;
  }
  const isCloudSynced = hasCloudPreference
    ? (hasStoredAuthJwt() && Boolean(activeAccountId) && requestedCloudSync)
    : Boolean(existingChat && existingChat.isCloudSynced);
  const syncAccountId = hasCloudPreference && requestedCloudSync
    ? activeAccountId
    : String((existingChat && existingChat.syncAccountId) || '').trim();
  const cloudRemoteId = (
    hasCloudPreference
    && requestedCloudSync
    && existingChat
    && existingChat.syncAccountId !== syncAccountId
  ) ? '' : String((existingChat && existingChat.cloudRemoteId) || '').trim();
  const cloudPolicy = isCloudSynced ? 'enabled' : 'paused';
  const cloudState = isCloudSynced ? 'pending' : (syncAccountId ? 'paused' : 'local-only');
  const existingVersion = Number.parseInt(existingChat && existingChat.version, 10) || 1;
  const chatSession = normalizeChatEntry({
    id: chatSessionInput.id,
    title: hasInputField('title')
      ? (chatSessionInput.title || 'Untitled Chat')
      : ((existingChat && existingChat.title) || 'Untitled Chat'),
    messages: hasInputField('messages') && Array.isArray(chatSessionInput.messages)
      ? chatSessionInput.messages
      : ((existingChat && existingChat.messages) || []),
    isCloudSynced,
    syncStatus: isCloudSynced ? 'pending' : 'synced',
    createdAt: (existingChat && existingChat.createdAt) || chatSessionInput.createdAt || now,
    updatedAt: now,
    version: idx !== -1 ? existingVersion + 1 : 1,
    folderId: normalizedFolderId,
    contextOptionIds: hasInputField('contextOptionIds') && Array.isArray(chatSessionInput.contextOptionIds)
      ? chatSessionInput.contextOptionIds
      : ((existingChat && existingChat.contextOptionIds) || []),
    cloudPolicy,
    cloudState,
    syncAccountId,
    cloudRemoteId,
    localRevision: existingChat
      ? (Number.parseInt(existingChat.localRevision, 10) || 1) + 1
      : 1,
  });
  if (idx !== -1) {
    chatsData.chats[idx] = chatSession;
  } else {
    chatsData.chats.push(chatSession);
  }
  persistChatsData();
  return chatSession;
}

function updateChatMetadata(metadataInput, dependencies = {}) {
  if (!metadataInput || !metadataInput.id) {
    return { ok: false, reason: 'invalid-input', chat: null };
  }
  const chatsData = dependencies.chatsData;
  const existingChat = chatsData.chats.find((chat) => chat.id === metadataInput.id);
  if (!existingChat) {
    return { ok: false, reason: 'not-found', chat: null };
  }
  if (
    metadataInput.isCloudSynced === true
    && existingChat.syncAccountId
    && existingChat.syncAccountId !== String(dependencies.getActiveAccountId?.() || '')
  ) {
    return { ok: false, reason: 'account-mismatch', chat: existingChat };
  }
  if (
    Object.prototype.hasOwnProperty.call(metadataInput, 'expectedTitle')
    && String(existingChat.title || '') !== String(metadataInput.expectedTitle || '')
  ) {
    return { ok: false, reason: 'conflict', chat: existingChat };
  }

  const patch = { id: metadataInput.id };
  for (const field of ['title', 'folderId', 'isCloudSynced']) {
    if (Object.prototype.hasOwnProperty.call(metadataInput, field)) {
      patch[field] = metadataInput[field];
    }
  }
  if (Object.keys(patch).length === 1) {
    return { ok: true, reason: 'no-change', chat: existingChat };
  }
  const chat = saveChatSession(patch, dependencies);
  return { ok: true, chat };
}

function deleteChatSession(chatId, {
  chatsData,
  addPendingDelete,
  persistChatsData,
} = {}) {
  if (!chatId) return;
  const existing = chatsData.chats.find((chat) => chat.id === chatId);
  const deletedAt = Date.now();
  chatsData.chats = chatsData.chats.filter((chat) => chat.id !== chatId);
  persistChatsData({
    cloudDeletions: existing
      ? [{ entityType: 'chats', item: existing, deletedAt }]
      : [],
  });
}

function registerChatsIpc({
  ipcMain,
  getChatsData,
  getNotesData,
  normalizeChatEntry,
  normalizeNoteFolderId,
  hasStoredAuthJwt,
  getActiveAccountId = () => '',
  addPendingDelete,
  persistChatsData,
} = {}) {
  ipcMain.removeHandler('get-chats-data');
  ipcMain.handle('get-chats-data', () => getChatsData());

  ipcMain.on('save-chat', (_event, chatSessionInput) => {
    saveChatSession(chatSessionInput, {
      chatsData: getChatsData(),
      notesData: getNotesData(),
      normalizeChatEntry,
      normalizeNoteFolderId,
      hasStoredAuthJwt,
      getActiveAccountId,
      persistChatsData,
    });
  });

  ipcMain.removeHandler('chats:update-metadata');
  ipcMain.handle('chats:update-metadata', (_event, metadataInput) => updateChatMetadata(metadataInput, {
    chatsData: getChatsData(),
    notesData: getNotesData(),
    normalizeChatEntry,
    normalizeNoteFolderId,
    hasStoredAuthJwt,
    getActiveAccountId,
    persistChatsData,
  }));

  ipcMain.on('delete-chat', (_event, chatId) => {
    deleteChatSession(chatId, {
      chatsData: getChatsData(),
      addPendingDelete,
      persistChatsData,
    });
  });
}

module.exports = {
  deleteChatSession,
  registerChatsIpc,
  saveChatSession,
  updateChatMetadata,
};
