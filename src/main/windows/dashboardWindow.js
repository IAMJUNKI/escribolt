const path = require('path');

function getDashboardWindowState(targetWindow = null) {
  const win = targetWindow;
  if (!win || win.isDestroyed()) {
    return { isFullScreen: false };
  }

  let isFullScreen = false;
  try {
    if (typeof win.isFullScreen === 'function') {
      isFullScreen = win.isFullScreen();
    }
  } catch (_error) {
    isFullScreen = false;
  }

  if (!isFullScreen) {
    try {
      if (typeof win.isSimpleFullScreen === 'function') {
        isFullScreen = win.isSimpleFullScreen();
      }
    } catch (_error) {
      // Ignore simple-full-screen probing failures.
    }
  }

  return { isFullScreen };
}

function normalizeDashboardNavigationDestination(destination = {}) {
  const type = typeof destination.type === 'string' ? destination.type.trim() : '';
  const id = typeof destination.id === 'string' ? destination.id.trim() : '';
  if ((type === 'note' || type === 'recording' || type === 'chat') && id) {
    return { type, id };
  }
  if (type === 'settings') {
    const settingsTab = typeof destination.settingsTab === 'string' && destination.settingsTab.trim()
      ? destination.settingsTab.trim()
      : 'general';
    return { type, settingsTab };
  }
  return null;
}

function buildDashboardWindowOptions({
  showWindow = true,
  platform = process.platform,
  isDev = false,
  preloadPath = path.join(__dirname, '..', 'preload', 'escriboltPreload.js'),
} = {}) {
  const options = {
    width: 1240,
    height: 820,
    minWidth: 588,
    minHeight: 448,
    titleBarStyle: 'hiddenInset',
    maximizable: true,
    fullscreenable: true,
    show: showWindow,
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: isDev,
      additionalArguments: ['--escribolt-surface=dashboard'],
      backgroundThrottling: false,
    },
  };

  if (platform === 'darwin') {
    options.trafficLightPosition = { x: 14, y: 12 };
  }

  return options;
}

function createDashboardBrowserWindow({
  BrowserWindow,
  app,
  platform = process.platform,
  isDev = false,
  buildIndexPath,
  showWindow = true,
  focusWindow = true,
  setDashboardWindow = () => {},
  setRecordModeCommandReady = () => {},
  flushPendingDashboardRecordModeCommand = () => {},
  emitDashboardWindowState = () => {},
  onClosed = () => {},
} = {}) {
  if (platform === 'darwin' && app.dock && showWindow) {
    app.dock.show();
  }

  const dashboardWindow = new BrowserWindow(buildDashboardWindowOptions({
    showWindow,
    platform,
    isDev,
  }));
  setDashboardWindow(dashboardWindow);
  setRecordModeCommandReady(false);
  dashboardWindow.setMaximizable(true);
  dashboardWindow.setFullScreenable(true);
  dashboardWindow.setAlwaysOnTop(false);
  dashboardWindow.setVisibleOnAllWorkspaces(false, {
    visibleOnFullScreen: false,
    skipTransformProcessType: true,
  });

  const startUrl = isDev
    ? 'http://localhost:3000#dashboard'
    : `file://${buildIndexPath()}#dashboard`;

  dashboardWindow.webContents.on('did-start-loading', () => {
    setRecordModeCommandReady(false);
  });
  dashboardWindow.webContents.on('did-finish-load', () => {
    setRecordModeCommandReady(true);
    flushPendingDashboardRecordModeCommand();
    emitDashboardWindowState(dashboardWindow);
  });
  dashboardWindow.webContents.on('before-input-event', (event, input = {}) => {
    const key = String(input.key || '').toLowerCase();
    const isMacCloseShortcut = platform === 'darwin' && input.meta && !input.control;
    const isNonMacCloseShortcut = platform !== 'darwin' && input.control && !input.meta;
    if (key !== 'w' || (!isMacCloseShortcut && !isNonMacCloseShortcut) || input.alt || input.shift) {
      return;
    }
    event.preventDefault();
    try {
      dashboardWindow.webContents.send('dashboard:menu-command', 'close-tab');
    } catch (_error) {
      // Ignore renderer teardown races.
    }
  });
  dashboardWindow.on('enter-full-screen', () => emitDashboardWindowState(dashboardWindow));
  dashboardWindow.on('leave-full-screen', () => emitDashboardWindowState(dashboardWindow));
  dashboardWindow.on('enter-html-full-screen', () => emitDashboardWindowState(dashboardWindow));
  dashboardWindow.on('leave-html-full-screen', () => emitDashboardWindowState(dashboardWindow));

  if (showWindow) {
    dashboardWindow.once('ready-to-show', () => {
      if (!dashboardWindow || dashboardWindow.isDestroyed()) {
        return;
      }
      dashboardWindow.show();
      if (focusWindow) {
        dashboardWindow.focus();
      }
    });
  }

  dashboardWindow.on('closed', onClosed);
  dashboardWindow.loadURL(startUrl);
  return dashboardWindow;
}

function createDashboardWindowController({
  BrowserWindow,
  app,
  platform = process.platform,
  isDev = false,
  buildIndexPath,
  getDashboardWindow = () => null,
  setDashboardWindow = () => {},
  getPendingDashboardRecordModeCommand = () => null,
  setPendingDashboardRecordModeCommand = () => {},
  setDashboardRecordModeCommandReady = () => {},
  flushPendingDashboardRecordModeCommand = () => {},
  setRecordModeStartPending = () => {},
  clearPendingDashboardRecordModeCommandTimer = () => {},
} = {}) {
  let pendingDashboardNavigation = null;
  let pendingDashboardMenuCommands = [];

  function controllerGetDashboardWindowState(targetWindow = getDashboardWindow()) {
    return getDashboardWindowState(targetWindow);
  }

  function emitDashboardWindowState(targetWindow = getDashboardWindow()) {
    const win = targetWindow;
    if (!win || win.isDestroyed()) return;
    try {
      win.webContents.send('dashboard:window-state', controllerGetDashboardWindowState(win));
    } catch (_error) {
      // Ignore transient renderer disposal races.
    }
  }

  function createDashboardWindow(options = {}) {
    const showWindow = options.show !== false;
    const focusWindow = options.focus !== false;
    const dashboardWindow = getDashboardWindow();

    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      if (showWindow) {
        if (platform === 'darwin' && app.dock) {
          app.dock.show();
        }
        if (dashboardWindow.isMinimized()) {
          dashboardWindow.restore();
        }
        dashboardWindow.show();
        if (focusWindow) {
          dashboardWindow.focus();
        }
      }
      return;
    }

    createDashboardBrowserWindow({
      BrowserWindow,
      app,
      platform,
      isDev,
      buildIndexPath,
      showWindow,
      focusWindow,
      setDashboardWindow,
      setRecordModeCommandReady: setDashboardRecordModeCommandReady,
      flushPendingDashboardRecordModeCommand,
      emitDashboardWindowState,
      onClosed: () => {
        setDashboardWindow(null);
        setDashboardRecordModeCommandReady(false);
        const pendingRecordModeCommand = getPendingDashboardRecordModeCommand();
        if (pendingRecordModeCommand && pendingRecordModeCommand.action === 'start') {
          setRecordModeStartPending(false);
        }
        setPendingDashboardRecordModeCommand(null);
        clearPendingDashboardRecordModeCommandTimer();
        if (platform === 'darwin' && app.dock) {
          app.dock.hide();
        }
      },
    });
  }

  function revealDashboardWindow(options = {}) {
    const focusWindow = options.focus !== false;
    if (platform === 'darwin' && app.dock) {
      app.dock.show();
    }
    createDashboardWindow({ show: true, focus: focusWindow });
    const dashboardWindow = getDashboardWindow();
    if (!dashboardWindow || dashboardWindow.isDestroyed()) {
      return;
    }
    if (dashboardWindow.isMinimized()) {
      dashboardWindow.restore();
    }
    dashboardWindow.show();
    if (focusWindow) {
      dashboardWindow.focus();
    }
  }

  function openDashboardDestination(destination = {}, options = {}) {
    const normalizedDestination = normalizeDashboardNavigationDestination(destination);
    if (!normalizedDestination) return;

    const shouldFocus = options && options.focus !== false;
    pendingDashboardNavigation = normalizedDestination;

    createDashboardWindow({ show: true, focus: shouldFocus });
    const dashboardWindow = getDashboardWindow();
    if (!dashboardWindow || dashboardWindow.isDestroyed()) {
      return;
    }

    if (dashboardWindow.webContents.isLoading()) {
      return;
    }

    dashboardWindow.webContents.send('dashboard:navigate', normalizedDestination);
    pendingDashboardNavigation = null;
  }

  function openNoteInDashboard(noteId, options = {}) {
    const safeNoteId = typeof noteId === 'string' ? noteId.trim() : '';
    if (!safeNoteId) return;
    openDashboardDestination({ type: 'note', id: safeNoteId }, options);
  }

  function sendDashboardMenuCommand(command) {
    const safeCommand = typeof command === 'string' ? command.trim() : '';
    if (!safeCommand) return;
    createDashboardWindow({ show: true, focus: true });
    const dashboardWindow = getDashboardWindow();
    if (!dashboardWindow || dashboardWindow.isDestroyed() || dashboardWindow.webContents.isLoading()) {
      pendingDashboardMenuCommands.push(safeCommand);
      return;
    }

    try {
      dashboardWindow.webContents.send('dashboard:menu-command', safeCommand);
    } catch (_error) {
      pendingDashboardMenuCommands.push(safeCommand);
    }
  }

  return {
    createDashboardWindow,
    emitDashboardWindowState,
    getDashboardWindowState: controllerGetDashboardWindowState,
    getPendingDashboardMenuCommands: () => pendingDashboardMenuCommands,
    getPendingDashboardNavigation: () => pendingDashboardNavigation,
    normalizeDashboardNavigationDestination,
    openDashboardDestination,
    openNoteInDashboard,
    revealDashboardWindow,
    sendDashboardMenuCommand,
    setPendingDashboardMenuCommands: (commands) => {
      pendingDashboardMenuCommands = commands;
    },
    setPendingDashboardNavigation: (destination) => {
      pendingDashboardNavigation = destination;
    },
  };
}

module.exports = {
  buildDashboardWindowOptions,
  createDashboardBrowserWindow,
  createDashboardWindowController,
  getDashboardWindowState,
  normalizeDashboardNavigationDestination,
};
