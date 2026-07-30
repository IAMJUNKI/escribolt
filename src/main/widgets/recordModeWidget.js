function getRecordModeProcessingWidgetState({
  location = 'local',
  effectiveMode = 'local',
  cloudAvailable = false,
} = {}) {
  return {
    feature: 'meetingTranscription',
    location,
    effectiveMode,
    cloudAvailable: !!cloudAvailable,
  };
}

function normalizeRecordModeWidgetAudioPayload(payload = {}) {
  let level = 0;
  if (typeof payload.level === 'number' && Number.isFinite(payload.level)) {
    level = Math.max(0, Math.min(1, payload.level));
  }

  let bars;
  if (Array.isArray(payload.bars)) {
    bars = payload.bars
      .slice(0, 9)
      .map((value) => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) {
          return 0.08;
        }
        return Math.max(0, Math.min(1, numeric));
      });
    while (bars.length < 9) {
      bars.push(0.08);
    }
  }

  return {
    level,
    bars,
  };
}

function clearPendingDashboardRecordModeCommandTimer({
  getPendingDashboardRecordModeCommandTimer = () => null,
  setPendingDashboardRecordModeCommandTimer = () => {},
} = {}) {
  const timer = getPendingDashboardRecordModeCommandTimer();
  if (timer) {
    clearTimeout(timer);
    setPendingDashboardRecordModeCommandTimer(null);
  }
}

function dispatchRecordModeCommandToDashboard(payload, {
  getDashboardWindow = () => null,
} = {}) {
  const dashboardWindow = getDashboardWindow();
  if (!dashboardWindow || dashboardWindow.isDestroyed()) {
    return false;
  }
  dashboardWindow.webContents.send('record-mode:command-from-tray', payload);
  return true;
}

function isDashboardWindowReadyForRecordModeCommand(dashboardWindow, {
  getDashboardRecordModeCommandReady = () => false,
} = {}) {
  if (!dashboardWindow || dashboardWindow.isDestroyed()) {
    return false;
  }
  if (getDashboardRecordModeCommandReady()) {
    return true;
  }
  const webContents = dashboardWindow.webContents;
  if (!webContents || typeof webContents.isLoading !== 'function') {
    return false;
  }
  return !webContents.isLoading();
}

function flushPendingDashboardRecordModeCommand({
  getPendingDashboardRecordModeCommand = () => null,
  setPendingDashboardRecordModeCommand = () => {},
  getDashboardWindow = () => null,
  getDashboardRecordModeCommandReady = () => false,
  clearPendingDashboardRecordModeCommandTimer = () => {},
  dispatchRecordModeCommandToDashboard = () => false,
} = {}) {
  const pendingCommand = getPendingDashboardRecordModeCommand();
  if (!pendingCommand) {
    return false;
  }
  const dashboardWindow = getDashboardWindow();
  if (!isDashboardWindowReadyForRecordModeCommand(dashboardWindow, {
    getDashboardRecordModeCommandReady,
  })) {
    return false;
  }
  setPendingDashboardRecordModeCommand(null);
  clearPendingDashboardRecordModeCommandTimer();
  return dispatchRecordModeCommandToDashboard(pendingCommand);
}

function queueRecordModeCommandForDashboard(payload, {
  setPendingDashboardRecordModeCommand = () => {},
  getPendingDashboardRecordModeCommand = () => null,
  setPendingDashboardRecordModeCommandTimer = () => {},
  clearPendingDashboardRecordModeCommandTimer = () => {},
  setRecordModeStartPending = () => {},
  showMainWidgetErrorBanner = () => {},
  timeoutMs = 10000,
} = {}) {
  setPendingDashboardRecordModeCommand(payload);
  clearPendingDashboardRecordModeCommandTimer();
  const timer = setTimeout(() => {
    const timedOutCommand = getPendingDashboardRecordModeCommand();
    setPendingDashboardRecordModeCommand(null);
    setPendingDashboardRecordModeCommandTimer(null);
    if (timedOutCommand && timedOutCommand.action === 'start') {
      setRecordModeStartPending(false);
      showMainWidgetErrorBanner('Recording mode could not start because the dashboard is still loading.', { dismissPill: false });
    }
  }, timeoutMs);
  setPendingDashboardRecordModeCommandTimer(timer);
  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }
}

function sendRecordModeCommandToDashboard(payload, {
  getDashboardWindow = () => null,
  getDashboardRecordModeCommandReady = () => false,
  dispatchRecordModeCommandToDashboard = () => false,
  queueRecordModeCommandForDashboard = () => {},
} = {}) {
  const dashboardWindow = getDashboardWindow();
  if (!dashboardWindow || dashboardWindow.isDestroyed()) {
    return false;
  }
  if (isDashboardWindowReadyForRecordModeCommand(dashboardWindow, {
    getDashboardRecordModeCommandReady,
  })) {
    return dispatchRecordModeCommandToDashboard(payload);
  }
  queueRecordModeCommandForDashboard(payload);
  return false;
}

function syncRecordProcessingWidget(status, {
  getMainWindow = () => null,
  getRecordModeProcessingWidgetState = () => ({}),
} = {}) {
  const mainWindow = getMainWindow();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('record-processing-widget:state', getRecordModeProcessingWidgetState());
  }
}

function syncRecordModeWidget(status = 'idle', {
  getMainWindow = () => null,
  getActiveMeetingPrompt = () => null,
  meetingPromptState = null,
  setMeetingPromptVisible = () => {},
  setRecordModeStartPending = () => {},
  getTrayRecordModeStatus = () => 'idle',
  setTrayRecordModeStatus = () => {},
  getTray = () => null,
  buildTrayMenu = () => {},
  getRecordModeWidgetVisible = () => false,
  setRecordModeWidgetVisible = () => {},
  mainWidgetWidth = 400,
  mainWidgetHeight = 220,
  mainWidgetRecordHeight = 320,
  positionMainWidget = () => {},
  syncRecordProcessingWidget = () => {},
  syncRecordModeWidgetAudio = () => {},
  hideMainWidgetWindowIfUnused = () => {},
} = {}) {
  const mainWindow = getMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  const normalized = typeof status === 'string' ? status : 'idle';
  if (normalized !== 'idle') {
    const activePrompt = getActiveMeetingPrompt();
    const activePromptKey = activePrompt && activePrompt.key;
    if (activePromptKey) {
      meetingPromptState.suppress(activePromptKey);
    } else {
      meetingPromptState.hide();
    }
    setMeetingPromptVisible(null);
  }
  setRecordModeStartPending(false);
  if (getTrayRecordModeStatus() !== normalized) {
    setTrayRecordModeStatus(normalized);
    const tray = getTray();
    if (tray && !tray.isDestroyed()) {
      buildTrayMenu();
    }
  }

  if (normalized === 'capturing') {
    const wasAlreadyCapturing = getRecordModeWidgetVisible();
    setRecordModeWidgetVisible(true);
    if (!wasAlreadyCapturing) {
      if (mainWindow.getBounds().height !== mainWidgetRecordHeight || mainWindow.getBounds().width !== mainWidgetWidth) {
        mainWindow.setSize(mainWidgetWidth, mainWidgetRecordHeight);
        positionMainWidget();
      }
    }
    mainWindow.showInactive();
    mainWindow.webContents.send('record-mode:status', { status: normalized });
    syncRecordProcessingWidget(normalized);
    return;
  }

  if (!getRecordModeWidgetVisible()) {
    syncRecordProcessingWidget(normalized);
    return;
  }

  setRecordModeWidgetVisible(false);
  syncRecordProcessingWidget(normalized);
  if (mainWindow.getBounds().height !== mainWidgetHeight || mainWindow.getBounds().width !== mainWidgetWidth) {
    mainWindow.setSize(mainWidgetWidth, mainWidgetHeight);
    positionMainWidget();
  }
  syncRecordModeWidgetAudio({
    level: 0,
    bars: Array.from({ length: 9 }, () => 0.08),
  });
  mainWindow.webContents.send('record-mode:status', { status: 'idle' });
  mainWindow.webContents.send('reset');
  hideMainWidgetWindowIfUnused();
}

function syncRecordModeWidgetAudio(payload = {}, {
  getMainWindow = () => null,
  normalizeRecordModeWidgetAudioPayload: normalizeAudioPayload = normalizeRecordModeWidgetAudioPayload,
} = {}) {
  const mainWindow = getMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send('record-mode:system-audio', normalizeAudioPayload(payload));
}

function createRecordModeWidgetController({
  getDashboardWindow = () => null,
  getMainWindow = () => null,
  getActiveMeetingPrompt = () => null,
  getMeetingPromptState = () => null,
  setMeetingPromptVisible = () => {},
  getProcessingLocation = () => 'local',
  getEffectiveProcessingMode = () => 'local',
  getSettings = () => ({}),
  getAuthState = () => ({}),
  getTray = () => null,
  buildTrayMenu = () => {},
  mainWidgetWidth = 400,
  mainWidgetHeight = 220,
  mainWidgetRecordHeight = 220,
  positionMainWidget = () => {},
  hideMainWidgetWindowIfUnused = () => {},
  showMainWidgetErrorBanner = () => {},
} = {}) {
  let dashboardRecordModeCommandReady = false;
  let pendingDashboardRecordModeCommand = null;
  let pendingDashboardRecordModeCommandTimer = null;
  let recordModeStartPending = false;
  let recordModeWidgetVisible = false;
  let trayRecordModeStatus = 'idle';

  function getDashboardRecordModeCommandReady() {
    return dashboardRecordModeCommandReady;
  }

  function setDashboardRecordModeCommandReady(ready) {
    dashboardRecordModeCommandReady = !!ready;
  }

  function getRecordModeStartPending() {
    return recordModeStartPending;
  }

  function setRecordModeStartPending(pending) {
    recordModeStartPending = !!pending;
  }

  function getRecordModeWidgetVisible() {
    return recordModeWidgetVisible;
  }

  function setRecordModeWidgetVisible(visible) {
    recordModeWidgetVisible = !!visible;
  }

  function getTrayRecordModeStatus() {
    return trayRecordModeStatus;
  }

  function getPendingDashboardRecordModeCommand() {
    return pendingDashboardRecordModeCommand;
  }

  function setPendingDashboardRecordModeCommand(command) {
    pendingDashboardRecordModeCommand = command;
  }

  function setTrayRecordModeStatus(status) {
    trayRecordModeStatus = typeof status === 'string' ? status : 'idle';
  }

  function controllerClearPendingDashboardRecordModeCommandTimer() {
    return clearPendingDashboardRecordModeCommandTimer({
      getPendingDashboardRecordModeCommandTimer: () => pendingDashboardRecordModeCommandTimer,
      setPendingDashboardRecordModeCommandTimer: (timer) => {
        pendingDashboardRecordModeCommandTimer = timer;
      },
    });
  }

  function controllerDispatchRecordModeCommandToDashboard(payload) {
    return dispatchRecordModeCommandToDashboard(payload, {
      getDashboardWindow,
    });
  }

  function controllerFlushPendingDashboardRecordModeCommand() {
    return flushPendingDashboardRecordModeCommand({
      getPendingDashboardRecordModeCommand: () => pendingDashboardRecordModeCommand,
      setPendingDashboardRecordModeCommand: (command) => {
        pendingDashboardRecordModeCommand = command;
      },
      getDashboardWindow,
      getDashboardRecordModeCommandReady,
      clearPendingDashboardRecordModeCommandTimer: controllerClearPendingDashboardRecordModeCommandTimer,
      dispatchRecordModeCommandToDashboard: controllerDispatchRecordModeCommandToDashboard,
    });
  }

  function controllerQueueRecordModeCommandForDashboard(payload) {
    return queueRecordModeCommandForDashboard(payload, {
      setPendingDashboardRecordModeCommand: (command) => {
        pendingDashboardRecordModeCommand = command;
      },
      getPendingDashboardRecordModeCommand: () => pendingDashboardRecordModeCommand,
      setPendingDashboardRecordModeCommandTimer: (timer) => {
        pendingDashboardRecordModeCommandTimer = timer;
      },
      clearPendingDashboardRecordModeCommandTimer: controllerClearPendingDashboardRecordModeCommandTimer,
      setRecordModeStartPending,
      showMainWidgetErrorBanner,
    });
  }

  function controllerSendRecordModeCommandToDashboard(payload) {
    return sendRecordModeCommandToDashboard(payload, {
      getDashboardWindow,
      getDashboardRecordModeCommandReady,
      dispatchRecordModeCommandToDashboard: controllerDispatchRecordModeCommandToDashboard,
      queueRecordModeCommandForDashboard: controllerQueueRecordModeCommandForDashboard,
    });
  }

  function controllerGetRecordModeProcessingWidgetState() {
    const location = getProcessingLocation('meetingTranscription');
    const effectiveMode = getEffectiveProcessingMode('meetingTranscription');
    const settings = getSettings() || {};
    const authState = getAuthState() || {};
    return getRecordModeProcessingWidgetState({
      location,
      effectiveMode,
      cloudAvailable: settings.mode === 'pro' || settings.mode === 'byok' || authState.isLoggedIn,
    });
  }

  function controllerSyncRecordProcessingWidget(status = trayRecordModeStatus) {
    return syncRecordProcessingWidget(status, {
      getMainWindow,
      getRecordModeProcessingWidgetState: controllerGetRecordModeProcessingWidgetState,
    });
  }

  function controllerSyncRecordModeWidget(status = 'idle') {
    return syncRecordModeWidget(status, {
      getMainWindow,
      getActiveMeetingPrompt,
      meetingPromptState: getMeetingPromptState(),
      setMeetingPromptVisible,
      setRecordModeStartPending,
      getTrayRecordModeStatus,
      setTrayRecordModeStatus,
      getTray,
      buildTrayMenu,
      getRecordModeWidgetVisible,
      setRecordModeWidgetVisible,
      mainWidgetWidth,
      mainWidgetHeight,
      mainWidgetRecordHeight,
      positionMainWidget,
      syncRecordProcessingWidget: controllerSyncRecordProcessingWidget,
      syncRecordModeWidgetAudio: controllerSyncRecordModeWidgetAudio,
      hideMainWidgetWindowIfUnused,
    });
  }

  function controllerSyncRecordModeWidgetAudio(payload = {}) {
    return syncRecordModeWidgetAudio(payload, {
      getMainWindow,
      normalizeRecordModeWidgetAudioPayload,
    });
  }

  return {
    clearPendingDashboardRecordModeCommandTimer: controllerClearPendingDashboardRecordModeCommandTimer,
    dispatchRecordModeCommandToDashboard: controllerDispatchRecordModeCommandToDashboard,
    flushPendingDashboardRecordModeCommand: controllerFlushPendingDashboardRecordModeCommand,
    getDashboardRecordModeCommandReady,
    getPendingDashboardRecordModeCommand,
    getRecordModeProcessingWidgetState: controllerGetRecordModeProcessingWidgetState,
    getRecordModeStartPending,
    getRecordModeWidgetVisible,
    getTrayRecordModeStatus,
    queueRecordModeCommandForDashboard: controllerQueueRecordModeCommandForDashboard,
    sendRecordModeCommandToDashboard: controllerSendRecordModeCommandToDashboard,
    setDashboardRecordModeCommandReady,
    setPendingDashboardRecordModeCommand,
    setRecordModeStartPending,
    setTrayRecordModeStatus,
    syncRecordModeWidget: controllerSyncRecordModeWidget,
    syncRecordModeWidgetAudio: controllerSyncRecordModeWidgetAudio,
    syncRecordProcessingWidget: controllerSyncRecordProcessingWidget,
  };
}

module.exports = {
  clearPendingDashboardRecordModeCommandTimer,
  createRecordModeWidgetController,
  dispatchRecordModeCommandToDashboard,
  flushPendingDashboardRecordModeCommand,
  getRecordModeProcessingWidgetState,
  normalizeRecordModeWidgetAudioPayload,
  queueRecordModeCommandForDashboard,
  sendRecordModeCommandToDashboard,
  syncRecordModeWidget,
  syncRecordModeWidgetAudio,
  syncRecordProcessingWidget,
};
