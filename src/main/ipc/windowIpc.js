function consumePendingDashboardNavigation({
  getPendingDashboardNavigation = () => null,
  setPendingDashboardNavigation = () => {},
  normalizeDashboardNavigationDestination = (destination) => destination,
} = {}) {
  const destination = getPendingDashboardNavigation();
  setPendingDashboardNavigation(null);
  return normalizeDashboardNavigationDestination(destination || {}) || {};
}

function consumePendingNoteNavigation({
  getPendingDashboardNavigation = () => null,
  setPendingDashboardNavigation = () => {},
  normalizeDashboardNavigationDestination = (destination) => destination,
} = {}) {
  const destination = normalizeDashboardNavigationDestination(getPendingDashboardNavigation() || {});
  const noteId = destination && destination.type === 'note' ? destination.id : '';
  if (noteId) {
    setPendingDashboardNavigation(null);
  }
  return {
    noteId: typeof noteId === 'string' ? noteId : '',
  };
}

function consumePendingMenuCommands({
  getPendingDashboardMenuCommands = () => [],
  setPendingDashboardMenuCommands = () => {},
} = {}) {
  const commands = getPendingDashboardMenuCommands();
  setPendingDashboardMenuCommands([]);
  return commands;
}

function getDashboardWindowStateForSender(event, {
  BrowserWindow,
  getDashboardWindow = () => null,
  getDashboardWindowState,
} = {}) {
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  return getDashboardWindowState(senderWindow || getDashboardWindow());
}

function closeApp({ app } = {}) {
  app.quit();
  return { status: 'success' };
}

function setRecordWidgetIgnoreMouseEvents(ignore, options, {
  getMainWindow = () => null,
} = {}) {
  const mainWindow = getMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setIgnoreMouseEvents(ignore, options);
}

function moveWindow(event, { x, y } = {}, {
  BrowserWindow,
  getMainWindow = () => null,
  clampMainWidgetBoundsToVisibleWorkArea,
  getStickyNoteIdForWindow = () => '',
  clampStickyBoundsToDisplayLayout,
  rememberStickyWindowBounds = () => {},
} = {}) {
  const win = BrowserWindow.fromWebContents(event.sender);
  const roundedX = Math.round(Number(x));
  const roundedY = Math.round(Number(y));
  if (!win || !Number.isFinite(roundedX) || !Number.isFinite(roundedY)) {
    return;
  }

  if (win === getMainWindow()) {
    const clampedBounds = clampMainWidgetBoundsToVisibleWorkArea({
      ...win.getBounds(),
      x: roundedX,
      y: roundedY,
    });
    win.setPosition(clampedBounds.x, clampedBounds.y);
    return;
  }

  if (getStickyNoteIdForWindow(win)) {
    const clampedBounds = clampStickyBoundsToDisplayLayout({
      ...win.getBounds(),
      x: roundedX,
      y: roundedY,
    });
    win.setPosition(clampedBounds.x, clampedBounds.y);
    rememberStickyWindowBounds(win);
    return;
  }

  win.setPosition(roundedX, roundedY);
}

function handlePromoBannerIntent(payload = {}, {
  setPromoBannerPending = () => {},
} = {}) {
  setPromoBannerPending(payload.visible);
}

function handlePromoBannerRenderedState(payload = {}, {
  setPromoBannerRenderedState = () => {},
} = {}) {
  setPromoBannerRenderedState(payload.visible);
}

function registerWindowIpc({
  ipcMain,
  app,
  BrowserWindow,
  createDashboardWindow,
  getMainWindow,
  getDashboardWindow,
  getDashboardWindowState,
  normalizeDashboardNavigationDestination,
  getPendingDashboardNavigation,
  setPendingDashboardNavigation,
  getPendingDashboardMenuCommands,
  setPendingDashboardMenuCommands,
  clampMainWidgetBoundsToVisibleWorkArea,
  getStickyNoteIdForWindow,
  clampStickyBoundsToDisplayLayout,
  rememberStickyWindowBounds,
  setPromoBannerPending,
  setPromoBannerRenderedState,
} = {}) {
  ipcMain.on('record-widget:resize', () => {
    // Sizing is fixed and stabilized through click-through transparent bounds.
  });
  ipcMain.on('record-widget:set-ignore-mouse-events', (_event, ignore, options) => {
    setRecordWidgetIgnoreMouseEvents(ignore, options, { getMainWindow });
  });
  ipcMain.on('open-dashboard', () => createDashboardWindow());
  ipcMain.handle('dashboard:consume-pending-navigation', () => consumePendingDashboardNavigation({
    getPendingDashboardNavigation,
    setPendingDashboardNavigation,
    normalizeDashboardNavigationDestination,
  }));
  ipcMain.handle('dashboard:consume-pending-note-navigation', () => consumePendingNoteNavigation({
    getPendingDashboardNavigation,
    setPendingDashboardNavigation,
    normalizeDashboardNavigationDestination,
  }));
  ipcMain.handle('dashboard:consume-pending-menu-commands', () => consumePendingMenuCommands({
    getPendingDashboardMenuCommands,
    setPendingDashboardMenuCommands,
  }));
  ipcMain.handle('dashboard:get-window-state', (event) => getDashboardWindowStateForSender(event, {
    BrowserWindow,
    getDashboardWindow,
    getDashboardWindowState,
  }));
  ipcMain.handle('dashboard:close-app', () => closeApp({ app }));
  ipcMain.on('promo-banner:intent', (_event, payload = {}) => {
    handlePromoBannerIntent(payload, {
      setPromoBannerPending,
    });
  });
  ipcMain.on('promo-banner:rendered-state', (_event, payload = {}) => {
    handlePromoBannerRenderedState(payload, {
      setPromoBannerRenderedState,
    });
  });
  ipcMain.on('window-move', (event, payload = {}) => {
    moveWindow(event, payload, {
      BrowserWindow,
      getMainWindow,
      clampMainWidgetBoundsToVisibleWorkArea,
      getStickyNoteIdForWindow,
      clampStickyBoundsToDisplayLayout,
      rememberStickyWindowBounds,
    });
  });
}

module.exports = {
  closeApp,
  consumePendingDashboardNavigation,
  consumePendingMenuCommands,
  consumePendingNoteNavigation,
  getDashboardWindowStateForSender,
  handlePromoBannerIntent,
  handlePromoBannerRenderedState,
  moveWindow,
  registerWindowIpc,
  setRecordWidgetIgnoreMouseEvents,
};
