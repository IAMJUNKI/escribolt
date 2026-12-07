async function fetchProTemporaryDeepgramKey(options = {}, {
  fetchProTemporaryDeepgramCredential,
} = {}) {
  try {
    const credential = await fetchProTemporaryDeepgramCredential({
      purpose: options.purpose || 'transcription',
      forceRefresh: !!options.forceRefresh,
    });
    return {
      status: 'success',
      provider: credential.provider,
      expiresAt: credential.expiresAt,
    };
  } catch (e) {
    return {
      status: 'error',
      message: e.message,
    };
  }
}

async function startRecordModeSession(payload = {}, {
  isDictationBusy = () => false,
  showDictationConflictBanner = () => '',
  setRecordModeStartPending = () => {},
  platform = process.platform,
  enableExperimentalElectronMacLoopback = false,
  createNativeRecordModeSession,
  createElectronRecordModeSession,
} = {}) {
  try {
    if (isDictationBusy()) {
      const message = showDictationConflictBanner();
      return {
        status: 'conflict',
        message,
      };
    }
    setRecordModeStartPending(true);
    const requestedEngine = payload.captureEngine === 'native-helper'
      ? 'native-helper'
      : 'electron-mediarecorder';
    if (
      platform === 'darwin'
      && requestedEngine === 'electron-mediarecorder'
      && !enableExperimentalElectronMacLoopback
    ) {
      return {
        status: 'error',
        message: 'Electron screen-capture loopback is disabled in this build. Use the native system-audio helper.',
      };
    }

    const session = requestedEngine === 'native-helper'
      ? await createNativeRecordModeSession({
        captureMic: payload.captureMic !== false,
        recordingConsentAt: payload.recordingConsentAt,
        resumeRecordingId: typeof payload.resumeRecordingId === 'string' ? payload.resumeRecordingId : '',
      })
      : createElectronRecordModeSession({
        captureMic: payload.captureMic === true,
        recordingConsentAt: payload.recordingConsentAt,
        resumeRecordingId: typeof payload.resumeRecordingId === 'string' ? payload.resumeRecordingId : '',
      });

    return {
      status: 'success',
      sessionId: session.sessionId,
      startedAt: session.startedAt,
      captureEngine: session.captureEngine,
      liveTranscript: session.liveTranscript === true,
      liveRecordingId: session.liveRecordingId || '',
    };
  } catch (error) {
    setRecordModeStartPending(false);
    return {
      status: 'error',
      message: error.message,
      ...(error.code ? { code: error.code } : {}),
    };
  }
}

function appendRecordModeChunkHandler(payload = {}, {
  appendRecordModeChunk,
  logger = console,
} = {}) {
  try {
    appendRecordModeChunk(payload.sessionId, payload.chunk);
  } catch (error) {
    logger.error('[record-mode] Failed to append chunk:', error.message);
  }
}

async function stopRecordModeSessionHandler(payload = {}, {
  stopRecordModeSession,
} = {}) {
  try {
    const result = await stopRecordModeSession(payload.sessionId);
    return result;
  } catch (error) {
    return {
      status: 'error',
      message: error.message,
    };
  }
}

async function canStartRecordMode({
  isDictationBusy = () => false,
  showDictationConflictBanner = () => '',
  isRecordModeBusy = () => false,
  showRecordModeBusyBanner = () => '',
  setRecordModeStartPending = () => {},
  disarmDictationCapture = async () => {},
} = {}) {
  if (isDictationBusy()) {
    const message = showDictationConflictBanner();
    return {
      status: 'conflict',
      message,
    };
  }
  if (isRecordModeBusy()) {
    const message = showRecordModeBusyBanner();
    return {
      status: 'conflict',
      message,
    };
  }
  setRecordModeStartPending(true);
  await disarmDictationCapture();
  return { status: 'ok' };
}

function getRecordModeCapturePrereq({
  getRecordModeRuntimeDiagnostics,
  getScreenCapturePermissionStatus,
  getNativeMacSystemAudioPermissionStatus,
} = {}) {
  const diagnostics = getRecordModeRuntimeDiagnostics();
  const recommendedCaptureEngine = (
    diagnostics.platform === 'darwin'
    && diagnostics.nativeMacLoopbackHelperAvailable
  ) ? 'native-helper' : 'electron-mediarecorder';
  return {
    ...diagnostics,
    recommendedCaptureEngine,
    screenCapturePermission: getScreenCapturePermissionStatus(),
    systemAudioPermission: getNativeMacSystemAudioPermissionStatus(),
  };
}

function handleRecordModeCommandListenerReady(event, {
  getDashboardWindow = () => null,
  setDashboardRecordModeCommandReady = () => {},
  flushPendingDashboardRecordModeCommand = () => {},
} = {}) {
  const dashboardWindow = getDashboardWindow();
  if (!dashboardWindow || dashboardWindow.isDestroyed() || event.sender !== dashboardWindow.webContents) {
    return;
  }
  setDashboardRecordModeCommandReady(true);
  flushPendingDashboardRecordModeCommand();
}

function consumePendingDashboardRecordModeCommand(event, {
  getDashboardWindow = () => null,
  setDashboardRecordModeCommandReady = () => {},
  getPendingDashboardRecordModeCommand = () => null,
  setPendingDashboardRecordModeCommand = () => {},
  clearPendingDashboardRecordModeCommandTimer = () => {},
} = {}) {
  const dashboardWindow = getDashboardWindow();
  if (!dashboardWindow || dashboardWindow.isDestroyed() || event.sender !== dashboardWindow.webContents) {
    return {
      status: 'ignored',
      command: null,
    };
  }

  setDashboardRecordModeCommandReady(true);
  const command = getPendingDashboardRecordModeCommand();
  if (command) {
    setPendingDashboardRecordModeCommand(null);
    clearPendingDashboardRecordModeCommandTimer();
  }

  return {
    status: 'success',
    command: command || null,
  };
}

function showRecordWidgetSpeechErrorBanner({
  showMainWidgetErrorBanner = () => {},
} = {}) {
  showMainWidgetErrorBanner('No speech content was detected in system or microphone tracks.');
}

function stopRecordingFromRecordWidget({
  getDashboardWindow = () => null,
  sendRecordModeCommandToDashboard = () => {},
} = {}) {
  const dashboardWindow = getDashboardWindow();
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    sendRecordModeCommandToDashboard({ action: 'stop' });
  }
}

function registerRecordModeIpc({
  ipcMain,
  fetchProTemporaryDeepgramCredential,
  isDictationBusy,
  showDictationConflictBanner,
  setRecordModeStartPending,
  platform = process.platform,
  enableExperimentalElectronMacLoopback = false,
  createNativeRecordModeSession,
  createElectronRecordModeSession,
  appendRecordModeChunk,
  stopRecordModeSession,
  abortRecordModeSession,
  getRecordModeRuntimeDiagnostics,
  isRecordModeBusy,
  showRecordModeBusyBanner,
  disarmDictationCapture,
  getScreenCapturePermissionStatus,
  getNativeMacSystemAudioPermissionStatus,
  getDashboardWindow,
  setDashboardRecordModeCommandReady,
  flushPendingDashboardRecordModeCommand,
  getPendingDashboardRecordModeCommand,
  setPendingDashboardRecordModeCommand,
  clearPendingDashboardRecordModeCommandTimer,
  syncRecordModeWidget,
  syncRecordModeWidgetAudio,
  syncRecordProcessingWidget,
  getTrayRecordModeStatus,
  showMainWidgetErrorBanner,
  sendRecordModeCommandToDashboard,
} = {}) {
  ipcMain.handle('fetch-pro-temp-deepgram-key', async (_event, options = {}) => {
    return fetchProTemporaryDeepgramKey(options, {
      fetchProTemporaryDeepgramCredential,
    });
  });
  ipcMain.handle('record-mode:start-session', async (_event, payload = {}) => {
    return startRecordModeSession(payload, {
      isDictationBusy,
      showDictationConflictBanner,
      setRecordModeStartPending,
      platform,
      enableExperimentalElectronMacLoopback,
      createNativeRecordModeSession,
      createElectronRecordModeSession,
    });
  });
  ipcMain.on('record-mode:append-chunk', (_event, payload = {}) => {
    appendRecordModeChunkHandler(payload, {
      appendRecordModeChunk,
    });
  });
  ipcMain.handle('record-mode:stop-session', async (_event, payload = {}) => {
    return stopRecordModeSessionHandler(payload, {
      stopRecordModeSession,
    });
  });
  ipcMain.handle('record-mode:abort-session', async (_event, payload = {}) => {
    return abortRecordModeSession(payload.sessionId);
  });
  ipcMain.handle('record-mode:get-runtime-diagnostics', () => getRecordModeRuntimeDiagnostics());
  ipcMain.handle('record-mode:can-start', async () => {
    return canStartRecordMode({
      isDictationBusy,
      showDictationConflictBanner,
      isRecordModeBusy,
      showRecordModeBusyBanner,
      setRecordModeStartPending,
      disarmDictationCapture,
    });
  });
  ipcMain.handle('record-mode:get-capture-prereq', () => {
    return getRecordModeCapturePrereq({
      getRecordModeRuntimeDiagnostics,
      getScreenCapturePermissionStatus,
      getNativeMacSystemAudioPermissionStatus,
    });
  });
  ipcMain.on('record-mode:command-listener-ready', (event) => {
    handleRecordModeCommandListenerReady(event, {
      getDashboardWindow,
      setDashboardRecordModeCommandReady,
      flushPendingDashboardRecordModeCommand,
    });
  });
  ipcMain.handle('record-mode:consume-pending-command', (event) => {
    return consumePendingDashboardRecordModeCommand(event, {
      getDashboardWindow,
      setDashboardRecordModeCommandReady,
      getPendingDashboardRecordModeCommand,
      setPendingDashboardRecordModeCommand,
      clearPendingDashboardRecordModeCommandTimer,
    });
  });
  ipcMain.on('record-widget:sync-status', (_event, payload = {}) => {
    syncRecordModeWidget(payload.status);
  });
  ipcMain.on('record-widget:sync-audio', (_event, payload = {}) => {
    syncRecordModeWidgetAudio(payload);
  });
  ipcMain.on('record-processing-widget:ready', () => {
    syncRecordProcessingWidget(getTrayRecordModeStatus());
  });
  ipcMain.on('record-widget:show-speech-error-banner', () => {
    showRecordWidgetSpeechErrorBanner({
      showMainWidgetErrorBanner,
    });
  });
  ipcMain.on('record-widget:stop-recording', () => {
    stopRecordingFromRecordWidget({
      getDashboardWindow,
      sendRecordModeCommandToDashboard,
    });
  });
}

module.exports = {
  appendRecordModeChunkHandler,
  canStartRecordMode,
  consumePendingDashboardRecordModeCommand,
  fetchProTemporaryDeepgramKey,
  getRecordModeCapturePrereq,
  handleRecordModeCommandListenerReady,
  registerRecordModeIpc,
  showRecordWidgetSpeechErrorBanner,
  startRecordModeSession,
  stopRecordingFromRecordWidget,
  stopRecordModeSessionHandler,
};
