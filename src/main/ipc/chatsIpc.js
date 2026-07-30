function saveChatSession(chatSessionInput, {
  chatsData,
  notesData,
  normalizeChatEntry,
  normalizeNoteFolderId,
  hasStoredAuthJwt,
  persistChatsData,
} = {}) {
  if (!chatSessionInput || !chatSessionInput.id) return;
  const idx = chatsData.chats.findIndex((chat) => chat.id === chatSessionInput.id);
  const now = Date.now();
  const existingChat = idx !== -1 ? chatsData.chats[idx] : null;
  const availableFolderIds = new Set((notesData.folders || []).map((folder) => folder.id));
  const folderCandidate = Object.prototype.hasOwnProperty.call(chatSessionInput, 'folderId')
    ? chatSessionInput.folderId
    : (existingChat ? existingChat.folderId : '');
  const normalizedFolderId = normalizeNoteFolderId(folderCandidate, availableFolderIds);
  const requestedCloudSync = typeof chatSessionInput.isCloudSynced === 'boolean'
    ? chatSessionInput.isCloudSynced
    : Boolean(existingChat && existingChat.isCloudSynced);
  const isCloudSynced = hasStoredAuthJwt() && requestedCloudSync;
  const existingVersion = Number.parseInt(existingChat && existingChat.version, 10) || 1;
  const chatSession = normalizeChatEntry({
    id: chatSessionInput.id,
    title: chatSessionInput.title || 'Untitled Chat',
    messages: chatSessionInput.messages || [],
    isCloudSynced,
    syncStatus: isCloudSynced ? 'pending' : 'synced',
    createdAt: (existingChat && existingChat.createdAt) || chatSessionInput.createdAt || now,
    updatedAt: now,
    version: idx !== -1 ? existingVersion + 1 : 1,
    folderId: normalizedFolderId,
    contextOptionIds: chatSessionInput.contextOptionIds || [],
  });
  if (idx !== -1) {
    chatsData.chats[idx] = chatSession;
  } else {
    chatsData.chats.push(chatSession);
  }
  persistChatsData();
}

function deleteChatSession(chatId, {
  chatsData,
  addPendingDelete,
  persistChatsData,
} = {}) {
  if (!chatId) return;
  const existing = chatsData.chats.find((chat) => chat.id === chatId);
  if (existing && existing.isCloudSynced) {
    addPendingDelete('chats', {
      id: existing.id,
      updatedAt: Date.now(),
      version: (Number.parseInt(existing.version, 10) || 1) + 1,
    });
  }
  chatsData.chats = chatsData.chats.filter((chat) => chat.id !== chatId);
  persistChatsData();
}

function registerChatsIpc({
  ipcMain,
  getChatsData,
  getNotesData,
  normalizeChatEntry,
  normalizeNoteFolderId,
  hasStoredAuthJwt,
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
      persistChatsData,
    });
  });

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
};
