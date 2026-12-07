/**
 * A compact window that shows a live meeting while it happens: title, timer, the
 * live transcript and a Stop button. It opens when a live meeting starts, can be
 * closed and reopened from the recording widget, and keeps the latest state so a
 * reopened window is up to date immediately.
 */

const path = require('path');

const LIVE_MEETING_STATE_EVENT = 'live-meeting:state';
const LIVE_TRANSCRIPT_EVENT = 'record-mode:live-transcript';
const WINDOW_WIDTH = 400;
const WINDOW_HEIGHT = 640;
// Height follows the screen: most of it, within these limits.
const WINDOW_HEIGHT_SHARE = 0.8;
const MIN_WINDOW_HEIGHT = 480;
const MAX_WINDOW_HEIGHT = 1000;
const SCREEN_MARGIN = 24;
// A drag counts as finished once the window stops moving for this long.
const USER_MOVE_SETTLE_MS = 400;
// How often to check whether the user moved to another screen.
const FOLLOW_INTERVAL_MS = 1000;

function buildLiveMeetingWindowOptions({
  platform = process.platform,
  isDev = false,
  preloadPath = path.join(__dirname, '..', 'preload', 'escriboltPreload.js'),
  bounds = null,
} = {}) {
  return {
    width: (bounds && bounds.width) || WINDOW_WIDTH,
    height: (bounds && bounds.height) || WINDOW_HEIGHT,
    ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 320,
    minHeight: 360,
    show: false,
    // Like the widget and sticky notes: a panel shows on every desktop and over full-screen apps.
    frame: false,
    ...(platform === 'darwin' ? { type: 'panel' } : {}),
    hasShadow: true,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: isDev,
      additionalArguments: ['--escribolt-surface=meeting'],
      backgroundThrottling: false,
    },
  };
}

/**
 * Where the window goes on another screen: the same distance from that screen's
 * top-right corner as it had on the screen it is leaving.
 */
function resolveFollowPosition(bounds, fromArea, toArea) {
  if (!bounds || !fromArea || !toArea) return null;
  const rightGap = Math.max(0, (fromArea.x + fromArea.width) - (bounds.x + bounds.width));
  const topGap = Math.max(0, bounds.y - fromArea.y);
  const x = toArea.x + toArea.width - bounds.width - rightGap;
  const y = toArea.y + topGap;
  return {
    x: Math.round(Math.max(toArea.x, Math.min(x, toArea.x + toArea.width - bounds.width))),
    y: Math.round(Math.max(toArea.y, Math.min(y, toArea.y + toArea.height - Math.min(bounds.height, toArea.height)))),
  };
}

/** Right edge of the screen, vertically centred, about 80% of the screen tall. */
function resolveLiveMeetingWindowBounds(workArea) {
  if (!workArea) return null;
  const available = Math.max(360, workArea.height - SCREEN_MARGIN * 2);
  const height = Math.round(Math.min(
    available,
    MAX_WINDOW_HEIGHT,
    Math.max(MIN_WINDOW_HEIGHT, workArea.height * WINDOW_HEIGHT_SHARE),
  ));
  return {
    x: Math.round(workArea.x + workArea.width - WINDOW_WIDTH - SCREEN_MARGIN),
    y: Math.round(workArea.y + Math.max(SCREEN_MARGIN, (workArea.height - height) / 2)),
    width: WINDOW_WIDTH,
    height,
  };
}

function createLiveMeetingWindowController({
  BrowserWindow,
  platform = process.platform,
  isDev = false,
  buildIndexPath = () => '',
  getCursorWorkArea = () => null,
  // { id, workArea } of the screen the cursor is on / the window is on.
  getCursorDisplay = () => null,
  getDisplayForBounds = () => null,
  // Bounds of the recording widget while it shows the meeting, else null. The
  // window stays on the widget's screen and closes with it once the meeting ended.
  getWidgetBounds = () => null,
  // Dragging this window to another screen takes the widget along: (display) => void.
  moveWidgetToDisplay = () => {},
  // The window opened or closed (e.g. so the widget can show what it would have).
  onOpenChange = () => {},
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  logger = console,
} = {}) {
  let win = null;
  let state = null;
  let followTimer = null;
  // Where we last put the window ourselves, so our own moves aren't taken for a drag.
  let placedAt = null;
  let userMoving = false;
  let settleTimer = null;

  /** The screen the window belongs on: the widget's, or the cursor's without a widget. */
  function resolveAnchorDisplay() {
    const widgetBounds = getWidgetBounds();
    return widgetBounds ? getDisplayForBounds(widgetBounds) : getCursorDisplay();
  }

  /** Keep the window on the widget's screen (it only moves when the widget does). */
  function followCursorDisplay() {
    // Never pull the window back while the user is dragging it.
    if (!win || win.isDestroyed() || !win.isVisible() || userMoving) return;
    const anchorDisplay = resolveAnchorDisplay();
    const bounds = win.getBounds();
    const windowDisplay = getDisplayForBounds(bounds);
    if (!anchorDisplay || !windowDisplay || anchorDisplay.id === windowDisplay.id) return;
    const next = resolveFollowPosition(bounds, windowDisplay.workArea, anchorDisplay.workArea);
    if (next) {
      placedAt = next;
      win.setPosition(next.x, next.y);
    }
  }

  /** The user dropped the window on another screen: bring the widget there too. */
  function handleUserMoveEnd() {
    settleTimer = null;
    userMoving = false;
    if (!win || win.isDestroyed()) return;
    const windowDisplay = getDisplayForBounds(win.getBounds());
    const widgetBounds = getWidgetBounds();
    if (!windowDisplay || !widgetBounds) return;
    const widgetDisplay = getDisplayForBounds(widgetBounds);
    if (widgetDisplay && widgetDisplay.id === windowDisplay.id) return;
    try {
      moveWidgetToDisplay(windowDisplay);
    } catch (error) {
      logger.warn(`[live-meeting-window] Could not move the widget: ${error && error.message}`);
    }
  }

  function handleMove() {
    if (!win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    if (placedAt && bounds.x === placedAt.x && bounds.y === placedAt.y) return;
    placedAt = null;
    userMoving = true;
    if (settleTimer) clearTimeoutFn(settleTimer);
    settleTimer = setTimeoutFn(handleUserMoveEnd, USER_MOVE_SETTLE_MS);
  }

  /** Once the meeting ended, closing the widget closes this window too. */
  function closeIfWidgetGone() {
    if (!state || state.phase === 'live' || getWidgetBounds()) return false;
    state = null;
    close();
    return true;
  }

  function tick() {
    if (closeIfWidgetGone()) return;
    followCursorDisplay();
  }

  function startFollowing() {
    if (followTimer) return;
    followTimer = setIntervalFn(tick, FOLLOW_INTERVAL_MS);
  }

  function stopFollowing() {
    if (followTimer) clearIntervalFn(followTimer);
    followTimer = null;
  }

  function send(channel, payload) {
    if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
      win.webContents.send(channel, payload);
    }
  }

  function getState() {
    return state ? { ...state } : null;
  }

  function open({ focus = true } = {}) {
    if (!state) return false;
    if (win && !win.isDestroyed()) {
      if (focus) win.show(); else win.showInactive();
      return true;
    }
    win = new BrowserWindow(buildLiveMeetingWindowOptions({
      platform,
      isDev,
      bounds: resolveLiveMeetingWindowBounds((resolveAnchorDisplay() || {}).workArea || getCursorWorkArea()),
    }));
    // Stays above the call app (even full screen) on every desktop, like the widget.
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    const startUrl = isDev
      ? 'http://localhost:3000#live-meeting'
      : `file://${buildIndexPath()}#live-meeting`;
    win.webContents.once('did-finish-load', () => {
      if (!win || win.isDestroyed()) return;
      send(LIVE_MEETING_STATE_EVENT, getState());
      if (focus) win.show(); else win.showInactive();
    });
    onOpenChange(true);
    win.on('move', handleMove);
    const created = win;
    win.on('closed', () => {
      // A window reopened in the meantime is not this one: leave it alone.
      if (win && win !== created) return;
      win = null;
      onOpenChange(false);
      stopFollowing();
      if (settleTimer) clearTimeoutFn(settleTimer);
      settleTimer = null;
      userMoving = false;
    });
    startFollowing();
    win.loadURL(startUrl).catch((error) => {
      logger.warn(`[live-meeting-window] Failed to load: ${error && error.message}`);
    });
    return true;
  }

  function close() {
    stopFollowing();
    const closing = win;
    win = null;
    if (closing && !closing.isDestroyed()) closing.close();
  }

  return {
    /** A live meeting started: remember it and open the window without stealing focus from the call. */
    start({ recordingId, title = '', startedAt = Date.now(), resumed = false } = {}) {
      // A resumed meeting keeps its chat in the window.
      const chat = state && state.recordingId === recordingId ? state.chat : null;
      state = { recordingId, title, startedAt, resumed: resumed === true, phase: 'live', update: null, chat: chat || null };
      send(LIVE_MEETING_STATE_EVENT, getState());
      open({ focus: false });
    },
    /** The meeting's chat thread, mirrored by the dashboard: [{ role, content }] + isLoading. */
    pushChat(chat = {}) {
      if (!state || !chat || chat.recordingId !== state.recordingId) return;
      const messages = Array.isArray(chat.messages)
        ? chat.messages.slice(-20).map((message) => ({
          role: message && message.role === 'user' ? 'user' : 'assistant',
          content: String((message && message.content) || '').slice(0, 20000),
        }))
        : [];
      state = { ...state, chat: { messages, isLoading: chat.isLoading === true } };
      send(LIVE_MEETING_STATE_EVENT, getState());
    },
    pushUpdate(update) {
      if (!state || !update || (update.recordingId && update.recordingId !== state.recordingId)) return;
      state = { ...state, update };
      send(LIVE_TRANSCRIPT_EVENT, update);
    },
    /** The meeting ended: 'saved' offers to open it, 'discarded' closes the window. */
    finish({ recordingId, outcome = 'saved' } = {}) {
      if (!state || (recordingId && recordingId !== state.recordingId)) return;
      if (outcome === 'discarded') {
        state = null;
        close();
        return;
      }
      state = { ...state, phase: outcome === 'interrupted' ? 'interrupted' : 'saved' };
      send(LIVE_MEETING_STATE_EVENT, getState());
    },
    open,
    close,
    getState,
    hasLiveMeeting: () => !!(state && state.phase === 'live'),
    followCursorDisplay,
    handleMove,
    tick,
    isOpen: () => !!(win && !win.isDestroyed()),
  };
}

module.exports = {
  LIVE_MEETING_STATE_EVENT,
  buildLiveMeetingWindowOptions,
  createLiveMeetingWindowController,
  resolveFollowPosition,
  resolveLiveMeetingWindowBounds,
};
