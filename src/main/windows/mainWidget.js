const path = require('path');

function getCenteredMainWidgetPosition(windowBounds, workArea, { bottomMargin = 40 } = {}) {
  const { width, height } = windowBounds || {};
  const {
    x,
    y,
    width: displayWidth,
    height: displayHeight,
  } = workArea || { x: 0, y: 0, width: 0, height: 0 };
  return {
    x: x + Math.round((displayWidth - width) / 2),
    y: y + displayHeight - height - bottomMargin,
  };
}

function clampMainWidgetBoundsToWorkArea(bounds, workArea) {
  const minX = workArea.x;
  const minY = workArea.y;
  const maxX = Math.max(minX, workArea.x + workArea.width - bounds.width);
  const maxY = Math.max(minY, workArea.y + workArea.height - bounds.height);

  return {
    ...bounds,
    x: Math.min(Math.max(bounds.x, minX), maxX),
    y: Math.min(Math.max(bounds.y, minY), maxY),
  };
}

function createMainWidgetWindow({
  BrowserWindow,
  width = 400,
  height = 220,
  selectedTheme = 'system',
  startUrl,
  isDev = false,
  preloadPath = path.join(__dirname, '..', 'preload', 'escriboltPreload.js'),
  positionMainWidget = () => {},
} = {}) {
  const win = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    type: 'panel',
    alwaysOnTop: true,
    center: true,
    focusable: false,
    acceptFirstMouse: true,
    resizable: false,
    minimizable: false,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    fullscreenable: false,
    maximizable: false,
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: isDev,
      additionalArguments: ['--escribolt-surface=widget'],
      // The widget is hidden between dictations. With throttling on, Chromium
      // keeps treating the renderer as hidden for a moment after showInactive(),
      // so the mic meter's requestAnimationFrame loop starts late and the bars
      // stay flat while the user is already speaking.
      backgroundThrottling: false,
    },
  });

  win.setIgnoreMouseEvents(true, { forward: true });
  if (isDev) {
    // Surface the widget's mic-meter timing in the dev terminal.
    win.webContents.on('console-message', (_event, _level, message) => {
      if (typeof message === 'string' && message.startsWith('[widget-meter]')) {
        console.log(message);
      }
    });
  }
  win.webContents.on('did-finish-load', () => {
    win.webContents.send('set-theme', selectedTheme);
  });

  positionMainWidget(win);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  win.loadURL(startUrl);
  return win;
}

function createWindow({
  BrowserWindow,
  width = 400,
  height = 220,
  selectedTheme = 'system',
  startUrl,
  isDev = false,
  positionMainWidget = () => {},
  setMainWindow = () => {},
} = {}) {
  const win = createMainWidgetWindow({
    BrowserWindow,
    width,
    height,
    selectedTheme,
    startUrl,
    isDev,
    positionMainWidget,
  });
  setMainWindow(win);
  return win;
}

function createMainWidgetController({
  getMainWindow = () => null,
  getCursorScreenPoint = () => ({ x: 0, y: 0 }),
  getDisplayNearestPoint = () => ({ workArea: { x: 0, y: 0, width: 0, height: 0 } }),
  getMeetingPromptVisible = () => false,
  getRecordModeWidgetVisible = () => false,
  getDictationLifecycleState = () => '',
  idleLifecycleState = 'idle',
} = {}) {
  let promoBannerPending = false;
  let promoBannerVisible = false;

  function positionMainWidget(targetWindow = null) {
    const mainWindow = targetWindow || getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }

    const cursor = getCursorScreenPoint();
    const display = getDisplayNearestPoint(cursor);
    const position = getCenteredMainWidgetPosition(mainWindow.getBounds(), display.workArea);
    mainWindow.setPosition(position.x, position.y);
  }

  // The widget keeps wherever the user left it, so it can be sitting on a
  // display the user is not looking at. Bring it to the display with the cursor
  // before showing something there, but leave it alone if it is already in use.
  function moveMainWidgetToActiveDisplay() {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return false;
    }
    if (getRecordModeWidgetVisible() || getDictationLifecycleState() !== idleLifecycleState) {
      return false;
    }
    const bounds = mainWindow.getBounds();
    const widgetDisplay = getDisplayNearestPoint({
      x: Math.round(bounds.x + bounds.width / 2),
      y: Math.round(bounds.y + bounds.height / 2),
    });
    const cursorDisplay = getDisplayNearestPoint(getCursorScreenPoint());
    if (!widgetDisplay || !cursorDisplay || widgetDisplay.id === cursorDisplay.id) {
      return false;
    }
    positionMainWidget(mainWindow);
    return true;
  }

  function clampMainWidgetBoundsToVisibleWorkArea(bounds) {
    const cursor = getCursorScreenPoint();
    const { workArea } = getDisplayNearestPoint(cursor);
    return clampMainWidgetBoundsToWorkArea(bounds, workArea);
  }

  function shouldKeepMainWidgetWindowVisible() {
    return promoBannerPending
      || promoBannerVisible
      || getMeetingPromptVisible()
      || getRecordModeWidgetVisible()
      || getDictationLifecycleState() !== idleLifecycleState;
  }

  function hideMainWidgetWindowIfUnused() {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) {
      return;
    }
    if (shouldKeepMainWidgetWindowVisible()) {
      return;
    }
    mainWindow.hide();
  }

  function setPromoBannerPending(pending) {
    promoBannerPending = !!pending;
    if (!promoBannerPending && !promoBannerVisible) {
      hideMainWidgetWindowIfUnused();
    }
  }

  function setPromoBannerRenderedState(visible) {
    const mainWindow = getMainWindow();
    promoBannerPending = false;
    promoBannerVisible = !!visible;
    if (promoBannerVisible) {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        mainWindow.showInactive();
      }
      return;
    }
    hideMainWidgetWindowIfUnused();
  }

  function showMainWidgetErrorBanner(message, { dismissPill = true } = {}) {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    const cleanMessage = String(message || '').trim() || 'Dictation failed. Please try again.';
    setPromoBannerPending(true);
    mainWindow.webContents.send('record-mode:show-error-banner', {
      message: cleanMessage,
      dismissPill,
    });
  }

  return {
    clampMainWidgetBoundsToVisibleWorkArea,
    hideMainWidgetWindowIfUnused,
    moveMainWidgetToActiveDisplay,
    positionMainWidget,
    setPromoBannerPending,
    setPromoBannerRenderedState,
    shouldKeepMainWidgetWindowVisible,
    showMainWidgetErrorBanner,
  };
}

module.exports = {
  clampMainWidgetBoundsToWorkArea,
  createWindow,
  createMainWidgetController,
  createMainWidgetWindow,
  getCenteredMainWidgetPosition,
};
