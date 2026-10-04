const path = require('path');

function normalizeStickyBounds(bounds, {
  defaultWidth = 250,
  defaultHeight = 250,
  minWidth = 200,
  minHeight = 150,
} = {}) {
  const rawX = Math.round(Number(bounds && bounds.x));
  const rawY = Math.round(Number(bounds && bounds.y));
  return {
    x: Number.isFinite(rawX) ? rawX : 0,
    y: Number.isFinite(rawY) ? rawY : 0,
    width: Math.max(minWidth, Math.round(Number(bounds && bounds.width) || defaultWidth)),
    height: Math.max(minHeight, Math.round(Number(bounds && bounds.height) || defaultHeight)),
  };
}

function clampStickyBoundsToWorkArea(bounds, workArea, options = {}) {
  const {
    minWidth = 200,
    minHeight = 150,
  } = options;
  const normalized = normalizeStickyBounds(bounds, options);
  const safeWidth = Math.max(minWidth, Math.min(normalized.width, Math.max(minWidth, workArea.width)));
  const safeHeight = Math.max(minHeight, Math.min(normalized.height, Math.max(minHeight, workArea.height)));
  const minX = workArea.x;
  const minY = workArea.y;
  const maxX = Math.max(minX, workArea.x + workArea.width - safeWidth);
  const maxY = Math.max(minY, workArea.y + workArea.height - safeHeight);

  return {
    x: Math.min(Math.max(normalized.x, minX), maxX),
    y: Math.min(Math.max(normalized.y, minY), maxY),
    width: safeWidth,
    height: safeHeight,
  };
}

function getStickyCornerPosition({
  placement,
  defaultPlacement = 'top-right',
  allowedPlacements = [],
  workArea,
  defaultWidth = 250,
  defaultHeight = 250,
  margin = 24,
} = {}) {
  const placementSet = allowedPlacements instanceof Set
    ? allowedPlacements
    : new Set(Array.isArray(allowedPlacements) ? allowedPlacements : []);
  const normalizedPlacement = placementSet.has(placement)
    ? placement
    : defaultPlacement;
  const { x, y, width, height } = workArea || { x: 0, y: 0, width: 0, height: 0 };
  const safeWidth = Math.max(defaultWidth, 0);
  const safeHeight = Math.max(defaultHeight, 0);
  const alignRight = normalizedPlacement === 'top-right' || normalizedPlacement === 'bottom-right';
  const alignBottom = normalizedPlacement === 'bottom-left' || normalizedPlacement === 'bottom-right';
  const finalX = alignRight
    ? x + Math.max(0, width - safeWidth - margin)
    : x + Math.max(0, Math.min(margin, width - safeWidth));
  const finalY = alignBottom
    ? y + Math.max(0, height - safeHeight - margin)
    : y + Math.max(0, Math.min(margin, height - safeHeight));
  return { x: finalX, y: finalY };
}

function clampStickyBoundsToDisplayLayout(bounds, displays = [], options = {}) {
  if (!displays.length) {
    return normalizeStickyBounds(bounds, options);
  }

  const normalized = normalizeStickyBounds(bounds, options);
  let bestBounds = null;
  let bestScore = Infinity;

  displays.forEach((display) => {
    const candidate = clampStickyBoundsToWorkArea(normalized, display.workArea, options);
    const dx = candidate.x - normalized.x;
    const dy = candidate.y - normalized.y;
    const score = (dx * dx) + (dy * dy);
    if (!bestBounds || score < bestScore) {
      bestBounds = candidate;
      bestScore = score;
    }
  });

  return bestBounds || normalizeStickyBounds(bounds, options);
}

function getDefaultStickyNoteColorId({
  colorId = '',
  allowedColorIds = [],
  defaultColorId = 'yellow',
} = {}) {
  const colorSet = allowedColorIds instanceof Set
    ? allowedColorIds
    : new Set(Array.isArray(allowedColorIds) ? allowedColorIds : []);
  return colorSet.has(colorId) ? colorId : defaultColorId;
}

function getStickyNoteIdForWindow(win, {
  stickyWindows,
} = {}) {
  if (!win || win.isDestroyed()) {
    return '';
  }

  for (const [noteId, noteWindow] of stickyWindows.entries()) {
    if (noteWindow === win) {
      return noteId;
    }
  }
  return '';
}

function rememberStickyWindowBounds(win, {
  setLastStickyWindowBounds = () => {},
  defaultWidth = 250,
  defaultHeight = 250,
} = {}) {
  if (!win || win.isDestroyed()) {
    return;
  }

  try {
    const bounds = win.getBounds();
    const width = Math.max(200, Math.round(Number(bounds.width) || defaultWidth));
    const height = Math.max(150, Math.round(Number(bounds.height) || defaultHeight));
    const x = Math.round(Number(bounds.x));
    const y = Math.round(Number(bounds.y));
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    setLastStickyWindowBounds({ x, y, width, height });
  } catch (_error) {
    // The window may already be closing.
  }
}

function showStickyWindowInActiveSpace(win) {
  if (!win || win.isDestroyed()) {
    return;
  }

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });

  if (typeof win.moveTop === 'function') {
    try {
      win.moveTop();
    } catch (_error) {
      // Ignore platform-specific moveTop races.
    }
  }

  if (typeof win.showInactive === 'function') {
    win.showInactive();
  } else {
    win.show();
  }

  if (typeof win.moveTop === 'function') {
    try {
      win.moveTop();
    } catch (_error) {
      // Ignore platform-specific moveTop races.
    }
  }
}

function closeStickyWindowAfterFinalSave(noteId, win, {
  activeNoteId = null,
  setActiveNoteId = () => {},
  rememberStickyWindowBounds = () => {},
  crypto,
  ipcMain,
  pendingStickyWindowFinalSaveCloses,
  saveNoteDataFromInput = () => {},
  finalSaveTimeoutMs = 1200,
} = {}) {
  const safeNoteId = typeof noteId === 'string' ? noteId : '';
  if (!safeNoteId || !win || win.isDestroyed()) {
    return;
  }

  if (pendingStickyWindowFinalSaveCloses.has(safeNoteId)) {
    try {
      win.hide();
    } catch (_error) {
      // Window is already closing or hidden.
    }
    return;
  }

  if (activeNoteId === safeNoteId) {
    setActiveNoteId(null);
  }

  rememberStickyWindowBounds(win);

  try {
    win.hide();
  } catch (_error) {
    // Continue to the final-save request even if the window is already hiding.
  }

  const requestId = crypto.randomUUID();
  let didFinish = false;
  let timeoutHandle = null;

  function cleanup() {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
    ipcMain.removeListener('sticky:save-now-complete', handleSaveNowComplete);
    pendingStickyWindowFinalSaveCloses.delete(safeNoteId);
  }

  function finish() {
    if (didFinish) {
      return;
    }
    didFinish = true;
    cleanup();
    if (!win.isDestroyed()) {
      win.close();
    }
  }

  function cancel() {
    if (didFinish) {
      return;
    }
    didFinish = true;
    cleanup();
  }

  function handleSaveNowComplete(_event, payload = {}) {
    if (!payload || payload.requestId !== requestId) {
      return;
    }
    const notePayload = payload.note;
    if (notePayload && typeof notePayload === 'object' && notePayload.id === safeNoteId) {
      saveNoteDataFromInput(notePayload);
    }
    finish();
  }

  pendingStickyWindowFinalSaveCloses.set(safeNoteId, { cancel });
  ipcMain.on('sticky:save-now-complete', handleSaveNowComplete);
  timeoutHandle = setTimeout(finish, finalSaveTimeoutMs);
  if (timeoutHandle && typeof timeoutHandle.unref === 'function') {
    timeoutHandle.unref();
  }

  try {
    win.webContents.send('sticky:save-now', { requestId });
  } catch (_error) {
    finish();
  }
}

function cancelPendingStickyWindowClose(noteId, {
  pendingStickyWindowFinalSaveCloses,
} = {}) {
  const safeNoteId = typeof noteId === 'string' ? noteId : '';
  if (!safeNoteId) {
    return;
  }

  const pendingClose = pendingStickyWindowFinalSaveCloses.get(safeNoteId);
  if (pendingClose && typeof pendingClose.cancel === 'function') {
    pendingClose.cancel();
  }
}

function closeOtherStickyWindowsExcept(noteId, {
  stickyWindows,
  closeStickyWindowAfterFinalSave = () => {},
} = {}) {
  const safeNoteId = typeof noteId === 'string' ? noteId : '';
  for (const [otherNoteId, noteWindow] of stickyWindows.entries()) {
    if (otherNoteId === safeNoteId) {
      continue;
    }
    if (!noteWindow || noteWindow.isDestroyed()) {
      stickyWindows.delete(otherNoteId);
      continue;
    }
    closeStickyWindowAfterFinalSave(otherNoteId, noteWindow);
  }
}

function createStickyNoteWindow(note, {
  BrowserWindow,
  platform = process.platform,
  isDev = false,
  buildIndexPath,
  preloadPath = path.join(__dirname, '..', 'preload', 'escriboltPreload.js'),
  stickyWindows,
  getInitialStickyWindowBounds,
  cancelPendingStickyWindowClose = () => {},
  closeOtherStickyWindowsExcept = () => {},
  showStickyWindowInActiveSpace = () => {},
  rememberStickyWindowBounds = () => {},
  getActiveNoteId = () => null,
  setActiveNoteId = () => {},
} = {}) {
  const noteId = note && typeof note.id === 'string' ? note.id : '';
  if (!noteId) {
    return null;
  }

  cancelPendingStickyWindowClose(noteId);
  closeOtherStickyWindowsExcept(noteId);

  if (stickyWindows.has(noteId)) {
    const existingWindow = stickyWindows.get(noteId);
    if (!existingWindow.isDestroyed()) {
      existingWindow.webContents.send('load-note', note);
      showStickyWindowInActiveSpace(existingWindow);
      return existingWindow;
    }
    stickyWindows.delete(noteId);
  }

  const initialBounds = getInitialStickyWindowBounds();
  const win = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    x: initialBounds.x,
    y: initialBounds.y,
    minWidth: 200,
    minHeight: 150,
    show: false,
    frame: false,
    transparent: false,
    hasShadow: true,
    ...(platform === 'darwin' ? { type: 'panel' } : {}),
    alwaysOnTop: true,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    fullscreenable: false,
    maximizable: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: isDev,
      additionalArguments: ['--escribolt-surface=sticky'],
    },
  });

  const startUrl = isDev
    ? 'http://localhost:3000#sticky'
    : `file://${buildIndexPath()}#sticky`;

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });

  stickyWindows.set(noteId, win);
  win.loadURL(startUrl);
  win.webContents.once('did-finish-load', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('load-note', note);
      showStickyWindowInActiveSpace(win);
    }
  });

  win.on('focus', () => { setActiveNoteId(noteId); });
  win.on('blur', () => {
    if (getActiveNoteId() === noteId) setActiveNoteId(null);
  });
  win.on('move', () => { rememberStickyWindowBounds(win); });
  win.on('moved', () => { rememberStickyWindowBounds(win); });
  win.on('resize', () => { rememberStickyWindowBounds(win); });
  win.on('resized', () => { rememberStickyWindowBounds(win); });
  win.on('close', () => { rememberStickyWindowBounds(win); });
  win.on('closed', () => {
    stickyWindows.delete(noteId);
    if (getActiveNoteId() === noteId) setActiveNoteId(null);
  });

  return win;
}

function createStickyWindowsController({
  BrowserWindow,
  platform = process.platform,
  isDev = false,
  buildIndexPath,
  getCursorScreenPoint = () => ({ x: 0, y: 0 }),
  getDisplayNearestPoint = () => ({ workArea: { x: 0, y: 0, width: 0, height: 0 } }),
  getAllDisplays = () => [],
  getDefaultPlacement = () => 'top-right',
  getDefaultColorId = () => 'yellow',
  defaultPlacement = 'top-right',
  allowedPlacements = [],
  allowedColorIds = [],
  defaultColorId = 'yellow',
  defaultWidth = 250,
  defaultHeight = 250,
  finalSaveTimeoutMs = 800,
  crypto,
  ipcMain,
  saveNoteDataFromInput = () => {},
} = {}) {
  let activeNoteId = null;
  let lastStickyWindowBounds = null;
  const stickyWindows = new Map();
  const pendingStickyWindowFinalSaveCloses = new Map();

  function getStickyWindows() {
    return stickyWindows;
  }

  function getActiveNoteId() {
    return activeNoteId;
  }

  function setActiveNoteId(noteId) {
    activeNoteId = noteId;
  }

  function clearLastStickyWindowBounds() {
    lastStickyWindowBounds = null;
  }

  function controllerGetStickyNoteIdForWindow(win) {
    return getStickyNoteIdForWindow(win, {
      stickyWindows,
    });
  }

  function controllerRememberStickyWindowBounds(win) {
    return rememberStickyWindowBounds(win, {
      setLastStickyWindowBounds: (bounds) => {
        lastStickyWindowBounds = bounds;
      },
      defaultWidth,
      defaultHeight,
    });
  }

  function controllerGetStickyCornerPosition(placement = getDefaultPlacement()) {
    const cursor = getCursorScreenPoint();
    const currentDisplay = getDisplayNearestPoint(cursor);
    return getStickyCornerPosition({
      placement,
      defaultPlacement,
      allowedPlacements,
      workArea: currentDisplay.workArea,
      defaultWidth,
      defaultHeight,
    });
  }

  function controllerNormalizeStickyBounds(bounds) {
    return normalizeStickyBounds(bounds, {
      defaultWidth,
      defaultHeight,
    });
  }

  function controllerClampStickyBoundsToWorkArea(bounds, workArea) {
    return clampStickyBoundsToWorkArea(bounds, workArea, {
      defaultWidth,
      defaultHeight,
    });
  }

  function controllerClampStickyBoundsToDisplayLayout(bounds) {
    return clampStickyBoundsToDisplayLayout(bounds, getAllDisplays(), {
      defaultWidth,
      defaultHeight,
    });
  }

  function getInitialStickyWindowBounds() {
    if (lastStickyWindowBounds) {
      return controllerClampStickyBoundsToDisplayLayout(lastStickyWindowBounds);
    }

    const position = controllerGetStickyCornerPosition(getDefaultPlacement());
    return {
      x: position.x,
      y: position.y,
      width: defaultWidth,
      height: defaultHeight,
    };
  }

  function controllerGetDefaultStickyNoteColorId() {
    return getDefaultStickyNoteColorId({
      colorId: getDefaultColorId(),
      allowedColorIds,
      defaultColorId,
    });
  }

  function controllerShowStickyWindowInActiveSpace(win) {
    showStickyWindowInActiveSpace(win);
  }

  function controllerCloseStickyWindowAfterFinalSave(noteId, win) {
    closeStickyWindowAfterFinalSave(noteId, win, {
      activeNoteId,
      setActiveNoteId,
      rememberStickyWindowBounds: controllerRememberStickyWindowBounds,
      crypto,
      ipcMain,
      pendingStickyWindowFinalSaveCloses,
      saveNoteDataFromInput,
      finalSaveTimeoutMs,
    });
  }

  function controllerCancelPendingStickyWindowClose(noteId) {
    cancelPendingStickyWindowClose(noteId, {
      pendingStickyWindowFinalSaveCloses,
    });
  }

  function controllerCloseOtherStickyWindowsExcept(noteId) {
    closeOtherStickyWindowsExcept(noteId, {
      stickyWindows,
      closeStickyWindowAfterFinalSave: controllerCloseStickyWindowAfterFinalSave,
    });
  }

  function controllerCreateStickyWindow(note) {
    return createStickyNoteWindow(note, {
      BrowserWindow,
      platform,
      isDev,
      buildIndexPath,
      stickyWindows,
      getInitialStickyWindowBounds,
      cancelPendingStickyWindowClose: controllerCancelPendingStickyWindowClose,
      closeOtherStickyWindowsExcept: controllerCloseOtherStickyWindowsExcept,
      showStickyWindowInActiveSpace: controllerShowStickyWindowInActiveSpace,
      rememberStickyWindowBounds: controllerRememberStickyWindowBounds,
      getActiveNoteId,
      setActiveNoteId,
    });
  }

  return {
    cancelPendingStickyWindowClose: controllerCancelPendingStickyWindowClose,
    clampStickyBoundsToDisplayLayout: controllerClampStickyBoundsToDisplayLayout,
    clampStickyBoundsToWorkArea: controllerClampStickyBoundsToWorkArea,
    clearLastStickyWindowBounds,
    closeOtherStickyWindowsExcept: controllerCloseOtherStickyWindowsExcept,
    closeStickyWindowAfterFinalSave: controllerCloseStickyWindowAfterFinalSave,
    createStickyWindow: controllerCreateStickyWindow,
    getActiveNoteId,
    getDefaultStickyNoteColorId: controllerGetDefaultStickyNoteColorId,
    getInitialStickyWindowBounds,
    getStickyNoteIdForWindow: controllerGetStickyNoteIdForWindow,
    getStickyWindows,
    normalizeStickyBounds: controllerNormalizeStickyBounds,
    rememberStickyWindowBounds: controllerRememberStickyWindowBounds,
    setActiveNoteId,
    showStickyWindowInActiveSpace: controllerShowStickyWindowInActiveSpace,
    stickyWindows,
  };
}

module.exports = {
  clampStickyBoundsToDisplayLayout,
  clampStickyBoundsToWorkArea,
  cancelPendingStickyWindowClose,
  closeOtherStickyWindowsExcept,
  closeStickyWindowAfterFinalSave,
  createStickyWindowsController,
  createStickyNoteWindow,
  getDefaultStickyNoteColorId,
  getStickyNoteIdForWindow,
  getStickyCornerPosition,
  normalizeStickyBounds,
  rememberStickyWindowBounds,
  showStickyWindowInActiveSpace,
};
