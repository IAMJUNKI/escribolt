const TRAY_RECENT_TITLE_MAX_LENGTH = 48;
const TRAY_RECENT_LIMIT = 3;

function getTrayTimestamp(entry = {}, preferredKeys = []) {
  for (const key of preferredKeys) {
    const value = Number(entry[key] || 0);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return 0;
}

function getChatTrayTimestamp(chat = {}) {
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
  return Math.max(
    getTrayTimestamp(lastMessage || {}, ['createdAt', 'updatedAt']),
    getTrayTimestamp(chat, ['updatedAt', 'createdAt']),
  );
}

function getTrayTitle(value, fallback) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  return normalized || fallback;
}

function truncateTrayTitle(title) {
  const normalizedTitle = String(title || '').trim();
  if (normalizedTitle.length <= TRAY_RECENT_TITLE_MAX_LENGTH) {
    return normalizedTitle;
  }
  return `${normalizedTitle.slice(0, TRAY_RECENT_TITLE_MAX_LENGTH - 3).trimEnd()}...`;
}

function getRecentTrayEntries({
  notes = [],
  chats = [],
  recordings = [],
  limit = TRAY_RECENT_LIMIT,
} = {}) {
  const noteEntries = (Array.isArray(notes) ? notes : [])
    .filter((note) => note && !note.deletedAt && note.id)
    .map((note) => ({
      type: 'note',
      id: note.id,
      kindLabel: 'Note',
      title: getTrayTitle(note.title || note.text, 'Untitled note'),
      timestamp: getTrayTimestamp(note, ['lastModified', 'updatedAt', 'createdAt']),
    }));
  const chatEntries = (Array.isArray(chats) ? chats : [])
    .filter((chat) => chat && !chat.deletedAt && chat.id)
    .map((chat) => ({
      type: 'chat',
      id: chat.id,
      kindLabel: 'Chat',
      title: getTrayTitle(chat.title, 'Untitled chat'),
      timestamp: getChatTrayTimestamp(chat),
    }));
  const recordingEntries = (Array.isArray(recordings) ? recordings : [])
    .filter((recording) => recording && !recording.deletedAt && recording.id)
    .map((recording) => ({
      type: 'recording',
      id: recording.id,
      kindLabel: 'Recording',
      title: getTrayTitle(recording.title || recording.transcript, 'Untitled meeting'),
      timestamp: getTrayTimestamp(recording, ['updatedAt', 'createdAt']),
    }));

  return [...noteEntries, ...chatEntries, ...recordingEntries]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit);
}

function buildRecentTrayMenuItems({
  recentEntries = [],
  truncateTitle = truncateTrayTitle,
  openDashboardDestination = () => {},
} = {}) {
  const items = [
    { label: 'Recent', enabled: false },
  ];

  if (!recentEntries.length) {
    items.push({ label: 'No recent items', enabled: false });
    return items;
  }

  return [
    ...items,
    ...recentEntries.map((entry) => ({
      label: `${entry.kindLabel}: ${truncateTitle(entry.title)}`,
      click: () => openDashboardDestination({ type: entry.type, id: entry.id }),
    })),
  ];
}

function buildTrayMenu({
  Menu,
  tray,
  authState = {},
  settings = {},
  recentEntries = [],
  pasteLastTranscriptionAccelerator,
  openDashboardDestination = () => {},
  setStorageDefaultFromTray = () => {},
  revealDashboardWindow = () => {},
  quitApp = () => {},
} = {}) {
  if (!tray || typeof tray.setContextMenu !== 'function') {
    return null;
  }
  const cloudStorageAvailable = authState.isLoggedIn === true;
  const cloudStorageSelected = cloudStorageAvailable && settings?.syncSettings?.strictPrivacyMode !== true;
  const localStorageSelected = !cloudStorageSelected;

  const contextMenu = Menu.buildFromTemplate([
    ...buildRecentTrayMenuItems({
      recentEntries,
      openDashboardDestination,
    }),
    { type: 'separator' },
    {
      label: 'Paste last dictation',
      accelerator: pasteLastTranscriptionAccelerator,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'Shortcuts',
      click: () => openDashboardDestination({ type: 'settings', settingsTab: 'shortcuts' }),
    },
    {
      label: 'Storage Default',
      submenu: [
        {
          label: 'Local',
          type: 'radio',
          checked: localStorageSelected,
          click: () => setStorageDefaultFromTray('local'),
        },
        {
          label: cloudStorageAvailable ? 'Cloud' : 'Cloud (Sign in required)',
          type: 'radio',
          checked: cloudStorageSelected,
          click: () => setStorageDefaultFromTray('cloud'),
        },
      ],
    },
    { type: 'separator' },
    { label: 'Open Escribolt', click: () => revealDashboardWindow({ focus: true }) },
    { type: 'separator' },
    { label: 'Quit Escribolt', click: quitApp },
  ]);
  tray.setContextMenu(contextMenu);
  return contextMenu;
}

function createTray({
  Tray,
  iconPath,
  updateTrayTooltip = () => {},
  buildTrayMenu: buildTrayMenuFn = () => {},
  setTray = () => {},
} = {}) {
  const tray = new Tray(iconPath);
  setTray(tray);
  updateTrayTooltip();
  buildTrayMenuFn();
  return tray;
}

function startRecordModeFromTray({
  getTrayRecordModeStatus = () => 'idle',
  isDictationBusy = () => false,
  showDictationConflictBanner = () => {},
  isRecordModeBusy = () => false,
  showRecordModeBusyBanner = () => {},
  setRecordModeStartPending = () => {},
  disarmDictationCapture = () => {},
  createDashboardWindow = () => {},
  getDashboardWindow = () => null,
  sendRecordModeCommandToDashboard = () => {},
} = {}) {
  const isCapturing = getTrayRecordModeStatus() === 'capturing';
  const command = isCapturing ? 'stop' : 'start';

  if (command === 'start') {
    if (isDictationBusy()) {
      showDictationConflictBanner();
      return;
    }
    if (isRecordModeBusy()) {
      showRecordModeBusyBanner();
      return;
    }
    setRecordModeStartPending(true);
    disarmDictationCapture();
  }

  createDashboardWindow({ show: false, focus: false });
  const dashboardWindow = getDashboardWindow();
  if (!dashboardWindow || dashboardWindow.isDestroyed()) {
    setRecordModeStartPending(false);
    return;
  }

  sendRecordModeCommandToDashboard({
    action: command,
    preapproved: command === 'start',
  });
}

function showMacOsNotificationFallback(body = '', {
  platform = process.platform,
  spawn,
  escapeAppleScriptString,
  logger = console,
} = {}) {
  if (platform !== 'darwin') {
    return;
  }

  const safeBody = escapeAppleScriptString(body || 'Quick note created.');
  const safeTitle = escapeAppleScriptString('Escribolt');
  try {
    const child = spawn('osascript', [
      '-e',
      `display notification "${safeBody}" with title "${safeTitle}"`,
    ], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch (error) {
    logger.warn('[quick-note] macOS notification fallback failed:', error.message);
  }
}

function showQuickNoteCreatedNotification(note = {}, {
  platform = process.platform,
  Notification,
  activeQuickNoteNotifications,
  openNoteInDashboard = () => {},
  showMacOsNotificationFallback = () => {},
  logger = console,
} = {}) {
  if (platform !== 'darwin') {
    return;
  }

  const safeNoteId = typeof note.id === 'string' ? note.id.trim() : '';
  if (!safeNoteId) {
    return;
  }

  const previewRaw = String(note.text || '').replace(/\s+/g, ' ').trim();
  const preview = previewRaw
    ? `${previewRaw.slice(0, 110)}${previewRaw.length > 110 ? '...' : ''}`
    : '';
  const body = preview
    ? `Quick note created: ${preview}`
    : 'Quick note created.';

  if (!(Notification && Notification.isSupported && Notification.isSupported())) {
    logger.warn('[quick-note] Electron notifications are unsupported; using macOS fallback.');
    showMacOsNotificationFallback(body);
    return;
  }

  try {
    const notification = new Notification({
      title: 'Escribolt',
      body,
    });
    activeQuickNoteNotifications.add(notification);
    const releaseNotification = () => {
      activeQuickNoteNotifications.delete(notification);
    };
    notification.on('show', () => {
      logger.log('[quick-note] macOS notification shown.');
    });
    notification.on('click', () => {
      releaseNotification();
      openNoteInDashboard(safeNoteId, { focus: true });
    });
    notification.on('close', releaseNotification);
    notification.on('failed', (_event, error) => {
      releaseNotification();
      logger.warn('[quick-note] Electron notification failed; using macOS fallback:', error || 'unknown error');
      showMacOsNotificationFallback(body);
    });
    notification.show();
  } catch (error) {
    logger.warn('[quick-note] Electron notification failed; using macOS fallback:', error.message);
    showMacOsNotificationFallback(body);
  }
}

function createTrayController({
  Tray,
  Menu,
  Notification,
  spawn,
  path,
  appDir = __dirname,
  platform = process.platform,
  getTray = () => null,
  setTray = () => {},
  getSettings = () => ({}),
  getNotesData = () => ({}),
  getChatsData = () => ({}),
  getRecordingsData = () => ({}),
  getShortcutsRuntimeState = () => ({}),
  getAuthState = () => ({}),
  getDeviceIdHash = () => '',
  buildLoginUrl = () => '',
  shell,
  persistSettings = () => {},
  scheduleSyncRun = () => {},
  pasteLastTranscriptionAccelerator = '',
  openDashboardDestination = () => {},
  revealDashboardWindow = () => {},
  quitApp = () => {},
  openNoteInDashboard = () => {},
  activeQuickNoteNotifications = new Set(),
  escapeAppleScriptString = (value) => String(value || ''),
  isDictationBusy = () => false,
  showDictationConflictBanner = () => {},
  isRecordModeBusy = () => false,
  showRecordModeBusyBanner = () => {},
  setRecordModeStartPending = () => {},
  disarmDictationCapture = () => {},
  createDashboardWindow = () => {},
  getDashboardWindow = () => null,
  sendRecordModeCommandToDashboard = () => {},
  getTrayRecordModeStatus = () => 'idle',
  logger = console,
} = {}) {
  function controllerUpdateTrayTooltip() {
    const tray = getTray();
    if (!tray || tray.isDestroyed()) {
      return;
    }
    const shortcutsRuntimeState = getShortcutsRuntimeState() || {};
    const dictationHoldLabel = shortcutsRuntimeState.active?.dictationHold?.display || 'Unavailable';
    const dictationHandsFreeLabel = shortcutsRuntimeState.active?.dictationHandsFree?.display || 'Unavailable';
    const quickNoteLabel = shortcutsRuntimeState.active?.quickNote?.display || 'Unavailable';
    const recordLabel = shortcutsRuntimeState.active?.recordMode?.display || 'Unavailable';
    tray.setToolTip(`Escribolt — Record: ${recordLabel}, Quick Notes: ${quickNoteLabel}, Dictation: Hold ${dictationHoldLabel}, Hands-free ${dictationHandsFreeLabel}`);
  }

  function controllerGetRecentTrayEntries() {
    const notesData = getNotesData() || {};
    const chatsData = getChatsData() || {};
    const recordingsData = getRecordingsData() || {};
    return getRecentTrayEntries({
      notes: Array.isArray(notesData.notes) ? notesData.notes : [],
      chats: Array.isArray(chatsData.chats) ? chatsData.chats : [],
      recordings: Array.isArray(recordingsData.recordings) ? recordingsData.recordings : [],
      limit: TRAY_RECENT_LIMIT,
    });
  }

  function controllerSetStorageDefaultFromTray(nextStorage = 'local') {
    const targetStorage = nextStorage === 'cloud' ? 'cloud' : 'local';
    const authState = getAuthState();

    if (targetStorage === 'cloud' && !authState.isLoggedIn) {
      shell.openExternal(buildLoginUrl(getDeviceIdHash()));
      return;
    }

    const settings = getSettings();
    settings.syncSettings = {
      ...(settings.syncSettings || {}),
      autoSyncEnabled: true,
      // Only where new content is stored; where workflows run is chosen in AI Engine.
      strictPrivacyMode: targetStorage === 'local',
    };
    persistSettings();
    scheduleSyncRun(500);
  }

  function controllerBuildTrayMenu() {
    return buildTrayMenu({
      Menu,
      tray: getTray(),
      authState: getAuthState(),
      settings: getSettings(),
      recentEntries: controllerGetRecentTrayEntries(),
      pasteLastTranscriptionAccelerator,
      openDashboardDestination,
      setStorageDefaultFromTray: controllerSetStorageDefaultFromTray,
      revealDashboardWindow,
      quitApp,
    });
  }

  function controllerCreateTray() {
    const iconPath = path.join(appDir, 'iconTemplate.png');
    const nextTray = createTray({
      Tray,
      iconPath,
      updateTrayTooltip: controllerUpdateTrayTooltip,
      buildTrayMenu: controllerBuildTrayMenu,
      setTray,
    });
    return nextTray;
  }

  function controllerRebuildTrayMenuIfReady() {
    const tray = getTray();
    if (tray && !tray.isDestroyed()) {
      controllerBuildTrayMenu();
    }
  }

  function controllerShowMacOsNotificationFallback(body = '') {
    showMacOsNotificationFallback(body, {
      platform,
      spawn,
      escapeAppleScriptString,
      logger,
    });
  }

  function controllerShowQuickNoteCreatedNotification(note = {}) {
    showQuickNoteCreatedNotification(note, {
      platform,
      Notification,
      activeQuickNoteNotifications,
      openNoteInDashboard,
      showMacOsNotificationFallback: controllerShowMacOsNotificationFallback,
      logger,
    });
  }

  function controllerStartRecordModeFromTray() {
    return startRecordModeFromTray({
      getTrayRecordModeStatus,
      isDictationBusy,
      showDictationConflictBanner,
      isRecordModeBusy,
      showRecordModeBusyBanner,
      setRecordModeStartPending,
      disarmDictationCapture,
      createDashboardWindow,
      getDashboardWindow,
      sendRecordModeCommandToDashboard,
    });
  }

  return {
    buildTrayMenu: controllerBuildTrayMenu,
    createTray: controllerCreateTray,
    getRecentTrayEntries: controllerGetRecentTrayEntries,
    rebuildTrayMenuIfReady: controllerRebuildTrayMenuIfReady,
    setStorageDefaultFromTray: controllerSetStorageDefaultFromTray,
    showMacOsNotificationFallback: controllerShowMacOsNotificationFallback,
    showQuickNoteCreatedNotification: controllerShowQuickNoteCreatedNotification,
    startRecordModeFromTray: controllerStartRecordModeFromTray,
    updateTrayTooltip: controllerUpdateTrayTooltip,
  };
}

module.exports = {
  buildRecentTrayMenuItems,
  buildTrayMenu,
  createTrayController,
  createTray,
  getChatTrayTimestamp,
  getRecentTrayEntries,
  getTrayTimestamp,
  getTrayTitle,
  showMacOsNotificationFallback,
  showQuickNoteCreatedNotification,
  startRecordModeFromTray,
  truncateTrayTitle,
};
