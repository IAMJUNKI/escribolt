function normalizeVoiceActionSource(source = 'shortcut') {
  const normalized = String(source || '').trim();
  if (normalized === 'fn-hold' || normalized === 'hands-free-toggle' || normalized === 'quick-note-shortcut') {
    return normalized;
  }
  return 'shortcut';
}

function normalizeActivationStartedAtMs(value, nowMs = Date.now()) {
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.floor(parsed);
  }
  return nowMs;
}

function getVoiceActionElapsedMs(context, nowMs = Date.now()) {
  if (!context || !Number.isFinite(Number(context.activationStartedAtMs))) {
    return 0;
  }
  return Math.max(0, nowMs - Number(context.activationStartedAtMs));
}

function clearFnHoldTimer({
  getFnHoldTimer = () => null,
  setFnHoldTimer = () => {},
} = {}) {
  const timer = getFnHoldTimer();
  if (timer) {
    clearTimeout(timer);
    setFnHoldTimer(null);
  }
}

function clearPendingVoiceActionStart({
  getPendingVoiceActionStartTimer = () => null,
  setPendingVoiceActionStartTimer = () => {},
  setPendingVoiceActionStartContext = () => {},
} = {}) {
  const timer = getPendingVoiceActionStartTimer();
  if (timer) {
    clearTimeout(timer);
    setPendingVoiceActionStartTimer(null);
  }
  setPendingVoiceActionStartContext(null);
}

function resetFnShortcutState({
  clearFnHoldTimer = () => {},
  clearPendingVoiceActionStart = () => {},
  setActiveVoiceActionContext = () => {},
  fnShortcutState,
} = {}) {
  clearFnHoldTimer();
  clearPendingVoiceActionStart();
  setActiveVoiceActionContext(null);
  fnShortcutState.isFnDown = false;
  fnShortcutState.holdStarted = false;
  fnShortcutState.spaceUsedInPress = false;
  fnShortcutState.ignoreFnUpTap = false;
  fnShortcutState.toggleActive = false;
  fnShortcutState.fnDownStartedAtMs = 0;
  fnShortcutState.capturePrearmed = false;
  fnShortcutState.localSttBlockedOnFnDown = false;
}

function startVoiceActionPipelineFromContext(context, reason = 'arming complete', {
  getActiveVoiceActionContext = () => null,
  getIsRecording = () => false,
  getDictationLifecycleState = () => '',
  dictationLifecycleStates = {},
  clearPendingVoiceActionStart = () => {},
  setDictationLifecycleState = () => {},
  runVoiceActionPipeline = async () => {},
  getActiveSessionId = () => '',
  setIsRecording = () => {},
  fnShortcutState,
  clearFnHoldTimer = () => {},
  setActiveVoiceActionContext = () => {},
  getMainWindow = () => null,
  showMainWidgetErrorBanner = () => {},
  getDictationFailureBannerMessage = () => 'Dictation failed. Please try again.',
} = {}) {
  if (!context || getActiveVoiceActionContext() !== context || context.pipelineStarted) {
    return false;
  }
  if (!getIsRecording()) {
    return false;
  }
  const lifecycleState = getDictationLifecycleState();
  if (lifecycleState !== dictationLifecycleStates.ARMING
    && lifecycleState !== dictationLifecycleStates.RECORDING) {
    return false;
  }

  context.pipelineStarted = true;
  clearPendingVoiceActionStart();

  if (lifecycleState === dictationLifecycleStates.ARMING) {
    setDictationLifecycleState(dictationLifecycleStates.RECORDING, reason);
  }

  runVoiceActionPipeline({
    sessionId: context.sessionId,
    actionMode: context.actionMode,
    dashboardWasFocused: context.dashboardWasFocused,
  }).catch((error) => {
    console.error('[dictation] Unhandled pipeline rejection:', error);
    if (context.sessionId === getActiveSessionId()) {
      setIsRecording(false);
      setDictationLifecycleState(dictationLifecycleStates.IDLE, 'unhandled pipeline rejection');
      if (fnShortcutState) {
        fnShortcutState.toggleActive = false;
        fnShortcutState.holdStarted = false;
      }
      clearFnHoldTimer();
      clearPendingVoiceActionStart();
      setActiveVoiceActionContext(null);
      const mainWindow = getMainWindow();
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('reset');
      }
      showMainWidgetErrorBanner(getDictationFailureBannerMessage(error));
    }
  });
  return true;
}

function startVoiceAction(actionMode = 'transcription', options = {}, {
  isRecordModeBusy = () => false,
  showRecordModeConflictBanner = () => {},
  getDictationLifecycleState = () => '',
  dictationLifecycleStates = {},
  showDictationBusyBanner = () => {},
  getIsRecording = () => false,
  createSessionId = () => '',
  setActiveSessionId = () => {},
  getActiveSessionId = () => '',
  getSpeculativeStreamingSession = () => null,
  setSpeculativeStreamingSession = () => {},
  dictationMinActiveMs = 0,
  getActiveNoteId = () => null,
  getSttRoutingPreview = () => ({
    adapter: { id: 'unknown' },
    route: {
      transport: 'unknown',
      mode: 'unknown',
      provider: 'unknown',
      prefersBatch: null,
    },
  }),
  checkLocalSttBlockForVoiceAction = () => false,
  setActiveVoiceActionMode = () => {},
  armDictationCapture = async () => {},
  getDashboardWindow = () => null,
  clearPendingVoiceActionStart = () => {},
  setActiveVoiceActionContext = () => {},
  getActiveVoiceActionContext = () => null,
  getPendingVoiceActionStartContext = getActiveVoiceActionContext,
  startSpeculativeSession = () => {},
  getCurrentSpeculativeStreamingSession = getSpeculativeStreamingSession,
  setIsRecording = () => {},
  setDictationLifecycleState = () => {},
  getMainWindow = () => null,
  setPendingVoiceActionStartContext = () => {},
  setPendingVoiceActionStartTimer = () => {},
  setTimeoutFn = setTimeout,
  startVoiceActionPipelineFromContext: startPipelineFromContext = startVoiceActionPipelineFromContext,
  onVoiceActionStarted = () => {},
} = {}) {
  if (isRecordModeBusy()) {
    showRecordModeConflictBanner(actionMode);
    return false;
  }
  if (getDictationLifecycleState() !== dictationLifecycleStates.IDLE) {
    console.log(`[dictation] start ignored while state=${getDictationLifecycleState()}`);
    showDictationBusyBanner(actionMode);
    return false;
  }
  if (getIsRecording()) {
    showDictationBusyBanner(actionMode);
    return false;
  }

  const sessionId = (options && options.sessionId) || createSessionId();
  setActiveSessionId(sessionId);

  let speculativeSession = null;
  const existingSpeculativeSession = getSpeculativeStreamingSession();
  if (existingSpeculativeSession && existingSpeculativeSession.sessionId === sessionId) {
    speculativeSession = existingSpeculativeSession;
    setSpeculativeStreamingSession(null);
  }

  const normalizedActionMode = actionMode === 'quick-note' ? 'quick-note' : 'transcription';
  const activationSource = normalizeVoiceActionSource(options && options.source);
  const activationStartedAtMs = normalizeActivationStartedAtMs(options && options.activationStartedAtMs);
  const gateApplies = normalizedActionMode === 'transcription';
  const minActiveMs = gateApplies ? dictationMinActiveMs : 0;
  const elapsedSinceActivationMs = gateApplies ? getVoiceActionElapsedMs({ activationStartedAtMs }) : 0;
  const remainingMinActiveMs = gateApplies
    ? Math.max(0, minActiveMs - elapsedSinceActivationMs)
    : 0;
  const widgetMode = normalizedActionMode === 'quick-note' ? 'quick-note' : 'dictate';
  console.log(`[${normalizedActionMode}] widget mode=${widgetMode} (ActiveNote: ${getActiveNoteId()})`);
  const sttSessionPlan = getSttRoutingPreview({
    intent: 'transcription',
    preferBatch: null,
  });
  console.log(`[stt-router] adapter=${sttSessionPlan.adapter.id}, transport=${sttSessionPlan.route.transport}, mode=${sttSessionPlan.route.mode}, provider=${sttSessionPlan.route.provider}`);
  if (checkLocalSttBlockForVoiceAction(normalizedActionMode, {
    source: activationSource,
    sttSessionPlan,
  })) {
    return false;
  }
  setActiveVoiceActionMode(normalizedActionMode);
  const captureArmPromise = armDictationCapture();
  captureArmPromise.catch(() => undefined);

  const dashboardWindow = getDashboardWindow();
  const dashboardWasFocused = dashboardWindow && !dashboardWindow.isDestroyed() && dashboardWindow.isFocused();
  clearPendingVoiceActionStart();
  const context = {
    sessionId,
    speculativeSession,
    actionMode: normalizedActionMode,
    dashboardWasFocused,
    activationSource,
    activationStartedAtMs,
    minActiveMs,
    pipelineStarted: false,
    captureArmPromise,
    speculativeStartPromise: null,
  };
  setActiveVoiceActionContext(context);
  try {
    onVoiceActionStarted(context);
  } catch (error) {
    console.warn('[dictation] onVoiceActionStarted failed:', error.message);
  }
  if (!speculativeSession && sttSessionPlan.route.prefersBatch === false) {
    context.speculativeStartPromise = captureArmPromise.then(() => {
      if (sessionId !== getActiveSessionId()
        || getActiveVoiceActionContext() !== context
        || !getIsRecording()
        || getDictationLifecycleState() === dictationLifecycleStates.STOPPING
        || getDictationLifecycleState() === dictationLifecycleStates.IDLE) {
        return null;
      }
      startSpeculativeSession(sessionId);
      const currentSpeculativeSession = getCurrentSpeculativeStreamingSession();
      if (currentSpeculativeSession && currentSpeculativeSession.sessionId === sessionId) {
        context.speculativeSession = currentSpeculativeSession;
        setSpeculativeStreamingSession(null);
      }
      return context.speculativeSession;
    }).catch((error) => {
      console.warn('[dictation][speculative] failed to start speculative capture:', error.message);
      return null;
    });
  }
  setIsRecording(true);
  const initialState = remainingMinActiveMs > 0
    ? dictationLifecycleStates.ARMING
    : dictationLifecycleStates.RECORDING;
  setDictationLifecycleState(initialState, `start-${normalizedActionMode}:${activationSource}`);
  const mainWindow = getMainWindow();
  if (mainWindow) {
    mainWindow.showInactive();
    mainWindow.webContents.send('start-listening', widgetMode);
  }

  if (remainingMinActiveMs > 0) {
    setPendingVoiceActionStartContext(context);
    const timer = setTimeoutFn(() => {
      if (sessionId !== getActiveSessionId()) return;
      setPendingVoiceActionStartTimer(null);
      const pendingContext = getPendingVoiceActionStartContext();
      setPendingVoiceActionStartContext(null);
      if (!pendingContext
        || pendingContext !== context
        || !getIsRecording()
        || getDictationLifecycleState() !== dictationLifecycleStates.ARMING) {
        return;
      }
      startPipelineFromContext(context, 'min-active gate satisfied');
    }, remainingMinActiveMs);
    setPendingVoiceActionStartTimer(timer);
  } else {
    startPipelineFromContext(context, 'start-immediate');
  }
  return true;
}

function stopVoiceAction(reason = 'shortcut', {
  getDictationLifecycleState = () => '',
  dictationLifecycleStates = {},
  getIsRecording = () => false,
  getActiveVoiceActionContext = () => null,
  clearPendingVoiceActionStart = () => {},
  teardownSpeculativeSession = () => false,
  disarmDictationCapture = () => {},
  setIsRecording = () => {},
  fnShortcutState,
  setActiveVoiceActionContext = () => {},
  setDictationLifecycleState = () => {},
  getMainWindow = () => null,
  hideMainWidgetWindowIfUnused = () => {},
  startVoiceActionPipelineFromContext: startPipelineFromContext = startVoiceActionPipelineFromContext,
  postToBackendVoid = () => {},
  logger = console,
} = {}) {
  if (getDictationLifecycleState() === dictationLifecycleStates.STOPPING
    || getDictationLifecycleState() === dictationLifecycleStates.PROCESSING) {
    return false;
  }
  if ((getDictationLifecycleState() !== dictationLifecycleStates.RECORDING
      && getDictationLifecycleState() !== dictationLifecycleStates.ARMING) || !getIsRecording()) {
    return false;
  }

  const wasArming = getDictationLifecycleState() === dictationLifecycleStates.ARMING;
  const activeContext = getActiveVoiceActionContext();
  if (wasArming) {
    const elapsedMs = getVoiceActionElapsedMs(activeContext);
    const minActiveMs = Number(activeContext && activeContext.minActiveMs ? activeContext.minActiveMs : 0);
    if (minActiveMs > 0 && elapsedMs < minActiveMs) {
      logger.log(`[dictation] Transcription too short (${Math.floor(elapsedMs)}ms < ${minActiveMs}ms); no audio captured.`);
      clearPendingVoiceActionStart();
      const stoppedSpeculativeCapture = teardownSpeculativeSession(activeContext && activeContext.speculativeSession);
      if (!stoppedSpeculativeCapture) {
        disarmDictationCapture();
      }
      setIsRecording(false);
      if (fnShortcutState) {
        fnShortcutState.holdStarted = false;
        if (reason === 'fn-toggle-stop' || reason === 'fn-tap-stop') {
          fnShortcutState.toggleActive = false;
        }
      }
      setActiveVoiceActionContext(null);
      setDictationLifecycleState(dictationLifecycleStates.IDLE, `${reason}-cancelled-short-${Math.floor(elapsedMs)}ms`);
      const mainWindow = getMainWindow();
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('reset');
      }
      hideMainWidgetWindowIfUnused();
      return true;
    }
    if (activeContext && !activeContext.pipelineStarted) {
      startPipelineFromContext(activeContext, `${reason}-arming-gate-reached`);
    }
    if (getDictationLifecycleState() === dictationLifecycleStates.ARMING) {
      clearPendingVoiceActionStart();
      const stoppedSpeculativeCapture = teardownSpeculativeSession(activeContext && activeContext.speculativeSession);
      if (!stoppedSpeculativeCapture) {
        disarmDictationCapture();
      }
      setIsRecording(false);
      if (fnShortcutState) {
        fnShortcutState.holdStarted = false;
        if (reason === 'fn-toggle-stop' || reason === 'fn-tap-stop') {
          fnShortcutState.toggleActive = false;
        }
      }
      setActiveVoiceActionContext(null);
      setDictationLifecycleState(dictationLifecycleStates.IDLE, `${reason}-cancelled-pre-pipeline`);
      const mainWindow = getMainWindow();
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('reset');
      }
      hideMainWidgetWindowIfUnused();
      return true;
    }
  }

  setIsRecording(false);
  setDictationLifecycleState(dictationLifecycleStates.STOPPING, reason);
  if (fnShortcutState) {
    fnShortcutState.holdStarted = false;
    if (reason === 'fn-toggle-stop' || reason === 'fn-tap-stop') {
      fnShortcutState.toggleActive = false;
    }
  }
  const mainWindow = getMainWindow();
  if (mainWindow && mainWindow.webContents) {
    mainWindow.webContents.send('processing');
  }
  postToBackendVoid('/stop_recording', {});
  return true;
}

function createDictationLifecycleController({
  fnShortcutState,
  dictationLifecycleStates = {},
  dictationMinActiveMs = 0,
  getIsRecording = () => false,
  setIsRecording = () => {},
  getDictationLifecycleState = () => '',
  setDictationLifecycleState = () => {},
  createSessionId = () => '',
  getActiveSessionId = () => '',
  setActiveSessionId = () => {},
  getSpeculativeStreamingSession = () => null,
  setSpeculativeStreamingSession = () => {},
  isRecordModeBusy = () => false,
  showRecordModeConflictBanner = () => {},
  showDictationBusyBanner = () => {},
  getActiveNoteId = () => null,
  getSttRoutingPreview = () => ({
    adapter: { id: 'unknown' },
    route: {
      transport: 'unknown',
      mode: 'unknown',
      provider: 'unknown',
      prefersBatch: null,
    },
  }),
  checkLocalSttBlockForVoiceAction = () => false,
  armDictationCapture = async () => {},
  getDashboardWindow = () => null,
  startSpeculativeSession = () => {},
  getMainWindow = () => null,
  runVoiceActionPipeline = async () => {},
  showMainWidgetErrorBanner = () => {},
  getDictationFailureBannerMessage = () => 'Dictation failed. Please try again.',
  teardownSpeculativeSession = () => false,
  disarmDictationCapture = () => {},
  hideMainWidgetWindowIfUnused = () => {},
  postToBackendVoid = () => {},
  onVoiceActionStarted = () => {},
  logger = console,
} = {}) {
  let fnHoldTimer = null;
  let pendingVoiceActionStartTimer = null;
  let pendingVoiceActionStartContext = null;
  let activeVoiceActionContext = null;
  let activeVoiceActionMode = null;

  function controllerClearFnHoldTimer() {
    clearFnHoldTimer({
      getFnHoldTimer: () => fnHoldTimer,
      setFnHoldTimer: (timer) => {
        fnHoldTimer = timer;
      },
    });
  }

  function controllerClearPendingVoiceActionStart() {
    clearPendingVoiceActionStart({
      getPendingVoiceActionStartTimer: () => pendingVoiceActionStartTimer,
      setPendingVoiceActionStartTimer: (timer) => {
        pendingVoiceActionStartTimer = timer;
      },
      setPendingVoiceActionStartContext: (context) => {
        pendingVoiceActionStartContext = context;
      },
    });
  }

  function controllerStartVoiceActionPipelineFromContext(context, reason = 'arming complete') {
    return startVoiceActionPipelineFromContext(context, reason, {
      getActiveVoiceActionContext: () => activeVoiceActionContext,
      getIsRecording,
      getDictationLifecycleState,
      dictationLifecycleStates,
      clearPendingVoiceActionStart: controllerClearPendingVoiceActionStart,
      setDictationLifecycleState,
      runVoiceActionPipeline,
      getActiveSessionId,
      setIsRecording,
      fnShortcutState,
      clearFnHoldTimer: controllerClearFnHoldTimer,
      setActiveVoiceActionContext: (nextContext) => {
        activeVoiceActionContext = nextContext;
      },
      getMainWindow,
      showMainWidgetErrorBanner,
      getDictationFailureBannerMessage,
    });
  }

  function controllerResetFnShortcutState() {
    resetFnShortcutState({
      clearFnHoldTimer: controllerClearFnHoldTimer,
      clearPendingVoiceActionStart: controllerClearPendingVoiceActionStart,
      setActiveVoiceActionContext: (context) => {
        activeVoiceActionContext = context;
      },
      fnShortcutState,
    });
  }

  function controllerStartVoiceAction(actionMode = 'transcription', options = {}) {
    return startVoiceAction(actionMode, options, {
      isRecordModeBusy,
      showRecordModeConflictBanner,
      getDictationLifecycleState,
      dictationLifecycleStates,
      showDictationBusyBanner,
      getIsRecording,
      createSessionId,
      setActiveSessionId,
      getActiveSessionId,
      getSpeculativeStreamingSession,
      setSpeculativeStreamingSession,
      dictationMinActiveMs,
      getActiveNoteId,
      getSttRoutingPreview,
      checkLocalSttBlockForVoiceAction,
      setActiveVoiceActionMode: (mode) => {
        activeVoiceActionMode = mode;
      },
      armDictationCapture,
      getDashboardWindow,
      clearPendingVoiceActionStart: controllerClearPendingVoiceActionStart,
      setActiveVoiceActionContext: (context) => {
        activeVoiceActionContext = context;
      },
      getActiveVoiceActionContext: () => activeVoiceActionContext,
      getPendingVoiceActionStartContext: () => pendingVoiceActionStartContext,
      startSpeculativeSession,
      setIsRecording,
      setDictationLifecycleState,
      getMainWindow,
      setPendingVoiceActionStartContext: (context) => {
        pendingVoiceActionStartContext = context;
      },
      setPendingVoiceActionStartTimer: (timer) => {
        pendingVoiceActionStartTimer = timer;
      },
      startVoiceActionPipelineFromContext: controllerStartVoiceActionPipelineFromContext,
      onVoiceActionStarted,
    });
  }

  function controllerStopVoiceAction(reason = 'shortcut') {
    return stopVoiceAction(reason, {
      getDictationLifecycleState,
      dictationLifecycleStates,
      getIsRecording,
      getActiveVoiceActionContext: () => activeVoiceActionContext,
      clearPendingVoiceActionStart: controllerClearPendingVoiceActionStart,
      teardownSpeculativeSession,
      disarmDictationCapture,
      setIsRecording,
      fnShortcutState,
      setActiveVoiceActionContext: (context) => {
        activeVoiceActionContext = context;
      },
      setDictationLifecycleState,
      getMainWindow,
      hideMainWidgetWindowIfUnused,
      startVoiceActionPipelineFromContext: controllerStartVoiceActionPipelineFromContext,
      postToBackendVoid,
      logger,
    });
  }

  return {
    clearFnHoldTimer: controllerClearFnHoldTimer,
    clearPendingVoiceActionStart: controllerClearPendingVoiceActionStart,
    getActiveVoiceActionContext: () => activeVoiceActionContext,
    getActiveVoiceActionMode: () => activeVoiceActionMode,
    resetFnShortcutState: controllerResetFnShortcutState,
    setActiveVoiceActionContext: (context) => {
      activeVoiceActionContext = context;
    },
    setActiveVoiceActionMode: (mode) => {
      activeVoiceActionMode = mode;
    },
    setFnHoldTimer: (timer) => {
      fnHoldTimer = timer;
    },
    startVoiceAction: controllerStartVoiceAction,
    startVoiceActionPipelineFromContext: controllerStartVoiceActionPipelineFromContext,
    stopVoiceAction: controllerStopVoiceAction,
  };
}

module.exports = {
  clearFnHoldTimer,
  clearPendingVoiceActionStart,
  createDictationLifecycleController,
  getVoiceActionElapsedMs,
  normalizeActivationStartedAtMs,
  normalizeVoiceActionSource,
  resetFnShortcutState,
  startVoiceAction,
  startVoiceActionPipelineFromContext,
  stopVoiceAction,
};
