const {
  DICTATION_HANDS_FREE_PRESET_TO_ACCELERATOR,
  QUICK_NOTE_PRESET_TO_ACCELERATOR,
  RECORD_MODE_PRESET_TO_ACCELERATOR,
  normalizeShortcutSettings,
} = require('../data/settingsStore');
const {
  prettyAccelerator,
} = require('../shortcuts/voiceShortcuts');

function normalizeVoiceActionMode(actionMode = 'transcription') {
  return actionMode === 'quick-note' ? 'quick-note' : 'transcription';
}

function getVoiceActionLabel(actionMode = 'transcription') {
  return normalizeVoiceActionMode(actionMode) === 'quick-note' ? 'Quick note' : 'Dictation';
}

function normalizeVoiceActionStatusMode(actionMode = '') {
  return actionMode === 'quick-note' ? 'quick-note' : 'dictation';
}

function getVoiceActionStopInstruction({
  actionMode = 'transcription',
  shortcuts = {},
  activationSource = '',
} = {}) {
  const normalizedShortcuts = normalizeShortcutSettings(shortcuts);
  if (normalizeVoiceActionMode(actionMode) === 'quick-note') {
    const preset = normalizedShortcuts.quickNotePreset;
    const shortcutLabel = preset === 'fn_n_toggle'
      ? 'Fn'
      : prettyAccelerator(QUICK_NOTE_PRESET_TO_ACCELERATOR[preset] || 'Control+N');
    return `Press ${shortcutLabel} to stop quick note.`;
  }

  if (activationSource === 'fn-hold') {
    return 'Release Fn to stop dictation.';
  }
  const preset = normalizedShortcuts.dictationHandsFreePreset;
  const shortcutLabel = preset === 'fn_space_toggle'
    ? 'Fn'
    : prettyAccelerator(DICTATION_HANDS_FREE_PRESET_TO_ACCELERATOR[preset] || 'Control+Space');
  return `Press ${shortcutLabel} to stop dictation.`;
}

function getRecordModeStopInstruction({ shortcuts = {} } = {}) {
  const normalizedShortcuts = normalizeShortcutSettings(shortcuts);
  const preset = normalizedShortcuts.recordModePreset;
  const shortcutLabel = preset === 'fn_r_toggle'
    ? 'Fn+R'
    : prettyAccelerator(RECORD_MODE_PRESET_TO_ACCELERATOR[preset] || 'Control+R');
  return `Press ${shortcutLabel} to stop recording mode.`;
}

function getRecordModeBusyMessage({
  requestedLabel = 'another recording',
  trayRecordModeStatus = 'idle',
  recordModeStartPending = false,
  stopInstruction = '',
} = {}) {
  if (trayRecordModeStatus === 'processing') {
    return `Recording mode is still processing. Please wait for it to finish before starting ${requestedLabel}.`;
  }
  if (recordModeStartPending || trayRecordModeStatus === 'selecting') {
    return `Recording mode is already starting. Please wait before starting ${requestedLabel}.`;
  }
  return `Recording mode is already active. ${stopInstruction} Then start ${requestedLabel}.`;
}

function getRecordModeConflictMessage({
  requestedActionMode = 'transcription',
  trayRecordModeStatus = 'idle',
  recordModeStartPending = false,
  stopInstruction = '',
} = {}) {
  return getRecordModeBusyMessage({
    requestedLabel: getVoiceActionLabel(requestedActionMode).toLowerCase(),
    trayRecordModeStatus,
    recordModeStartPending,
    stopInstruction,
  });
}

function getActiveVoiceActionMode({
  activeVoiceActionContext = null,
  activeVoiceActionMode = 'transcription',
} = {}) {
  return normalizeVoiceActionMode(
    (activeVoiceActionContext && activeVoiceActionContext.actionMode) || activeVoiceActionMode,
  );
}

function isVoiceActionProcessing({
  dictationLifecycleState = '',
  dictationLifecycleStates = {},
} = {}) {
  return dictationLifecycleState === dictationLifecycleStates.STOPPING
    || dictationLifecycleState === dictationLifecycleStates.PROCESSING;
}

function showDictationConflictBanner({
  activeVoiceActionContext = null,
  activeVoiceActionMode = 'transcription',
  dictationLifecycleState = '',
  dictationLifecycleStates = {},
  shortcuts = {},
  showMainWidgetErrorBanner = () => {},
} = {}) {
  const activeMode = getActiveVoiceActionMode({
    activeVoiceActionContext,
    activeVoiceActionMode,
  });
  const activeLabel = getVoiceActionLabel(activeMode);
  const message = isVoiceActionProcessing({
    dictationLifecycleState,
    dictationLifecycleStates,
  })
    ? `${activeLabel} is still processing. Please wait for it to finish before starting recording mode.`
    : `${activeLabel} is already active. ${getVoiceActionStopInstruction({
      actionMode: activeMode,
      shortcuts,
      activationSource: activeVoiceActionContext && activeVoiceActionContext.activationSource,
    })} Then start recording mode.`;
  showMainWidgetErrorBanner(message, { dismissPill: false });
  return message;
}

function showDictationBusyBanner({
  requestedActionMode = 'transcription',
  activeVoiceActionContext = null,
  activeVoiceActionMode = 'transcription',
  dictationLifecycleState = '',
  dictationLifecycleStates = {},
  shortcuts = {},
  showMainWidgetErrorBanner = () => {},
} = {}) {
  const activeMode = getActiveVoiceActionMode({
    activeVoiceActionContext,
    activeVoiceActionMode,
  });
  const requestedMode = normalizeVoiceActionMode(requestedActionMode);
  const activeLabel = getVoiceActionLabel(activeMode);
  const requestedLabel = getVoiceActionLabel(requestedMode).toLowerCase();
  const requestedPhrase = requestedMode === activeMode
    ? `another ${requestedLabel}`
    : requestedLabel;
  showMainWidgetErrorBanner(
    isVoiceActionProcessing({
      dictationLifecycleState,
      dictationLifecycleStates,
    })
      ? `${activeLabel} is still processing. Please wait for it to finish before starting ${requestedPhrase}.`
      : `${activeLabel} is already active. ${getVoiceActionStopInstruction({
        actionMode: activeMode,
        shortcuts,
        activationSource: activeVoiceActionContext && activeVoiceActionContext.activationSource,
      })} Then start ${requestedPhrase}.`,
    { dismissPill: false },
  );
}

function createVoiceActionStatusController({
  getTrayRecordModeStatus = () => 'idle',
  getRecordModeStartPending = () => false,
  getIsRecording = () => false,
  getDictationLifecycleState = () => '',
  setDictationLifecycleStateValue = () => {},
  dictationLifecycleStateSet = new Set(),
  dictationLifecycleStates = {},
  getActiveVoiceActionContext = () => null,
  getActiveVoiceActionModeFromLifecycle = () => 'transcription',
  setActiveVoiceActionMode = () => {},
  getSettings = () => ({}),
  showMainWidgetErrorBanner = () => {},
  getDashboardWindow = () => null,
  hideMainWidgetWindowIfUnused = () => {},
  getDictationFailureBannerMessageFromPipeline = () => 'Dictation failed. Please try again.',
  dictationTranscriptionFailureMessage = 'Dictation failed. Please try again.',
  logger = console,
} = {}) {
  function getShortcutSettings() {
    const settings = getSettings() || {};
    return settings.shortcuts || {};
  }

  function controllerIsRecordModeBusy() {
    const status = getTrayRecordModeStatus();
    return getRecordModeStartPending()
      || status === 'selecting'
      || status === 'capturing'
      || status === 'processing';
  }

  function controllerIsDictationBusy() {
    return getIsRecording() || getDictationLifecycleState() !== dictationLifecycleStates.IDLE;
  }

  function controllerGetActiveVoiceActionMode() {
    return getActiveVoiceActionMode({
      activeVoiceActionContext: getActiveVoiceActionContext(),
      activeVoiceActionMode: getActiveVoiceActionModeFromLifecycle(),
    });
  }

  function controllerIsVoiceActionProcessing() {
    return isVoiceActionProcessing({
      dictationLifecycleState: getDictationLifecycleState(),
      dictationLifecycleStates,
    });
  }

  function controllerGetVoiceActionStopInstruction(actionMode = 'transcription') {
    const activeContext = getActiveVoiceActionContext();
    return getVoiceActionStopInstruction({
      actionMode,
      shortcuts: getShortcutSettings(),
      activationSource: activeContext && activeContext.activationSource,
    });
  }

  function controllerGetRecordModeStopInstruction() {
    return getRecordModeStopInstruction({
      shortcuts: getShortcutSettings(),
    });
  }

  function controllerGetRecordModeBusyMessage(requestedLabel = 'another recording') {
    return getRecordModeBusyMessage({
      requestedLabel,
      trayRecordModeStatus: getTrayRecordModeStatus(),
      recordModeStartPending: getRecordModeStartPending(),
      stopInstruction: controllerGetRecordModeStopInstruction(),
    });
  }

  function controllerGetRecordModeConflictMessage(requestedActionMode = 'transcription') {
    return getRecordModeConflictMessage({
      requestedActionMode,
      trayRecordModeStatus: getTrayRecordModeStatus(),
      recordModeStartPending: getRecordModeStartPending(),
      stopInstruction: controllerGetRecordModeStopInstruction(),
    });
  }

  function controllerShowRecordModeBusyBanner() {
    const message = controllerGetRecordModeBusyMessage();
    showMainWidgetErrorBanner(message, { dismissPill: false });
    return message;
  }

  function controllerShowRecordModeConflictBanner(requestedActionMode = 'transcription') {
    const message = controllerGetRecordModeConflictMessage(requestedActionMode);
    showMainWidgetErrorBanner(message, { dismissPill: false });
    return message;
  }

  function controllerShowDictationConflictBanner() {
    return showDictationConflictBanner({
      activeVoiceActionContext: getActiveVoiceActionContext(),
      activeVoiceActionMode: getActiveVoiceActionModeFromLifecycle(),
      dictationLifecycleState: getDictationLifecycleState(),
      dictationLifecycleStates,
      shortcuts: getShortcutSettings(),
      showMainWidgetErrorBanner,
    });
  }

  function controllerShowDictationBusyBanner(requestedActionMode = 'transcription') {
    return showDictationBusyBanner({
      requestedActionMode,
      activeVoiceActionContext: getActiveVoiceActionContext(),
      activeVoiceActionMode: getActiveVoiceActionModeFromLifecycle(),
      dictationLifecycleState: getDictationLifecycleState(),
      dictationLifecycleStates,
      shortcuts: getShortcutSettings(),
      showMainWidgetErrorBanner,
    });
  }

  function emitVoiceActionStatus(actionMode, state, options = {}) {
    const dashboardWindow = getDashboardWindow();
    if (!dashboardWindow || dashboardWindow.isDestroyed()) {
      return;
    }
    if (!state) {
      return;
    }
    dashboardWindow.webContents.send('voice-action:status', {
      mode: normalizeVoiceActionStatusMode(actionMode),
      state,
      source: typeof options.source === 'string' ? options.source : '',
      message: typeof options.message === 'string' ? options.message : '',
    });
  }

  function emitVoiceActionLifecycleStatus(nextState, context = '') {
    const activeContext = getActiveVoiceActionContext();
    const actionMode = getActiveVoiceActionModeFromLifecycle()
      || (activeContext && activeContext.actionMode)
      || '';
    if (!actionMode) {
      return;
    }
    let status = '';
    if (nextState === dictationLifecycleStates.ARMING
      || nextState === dictationLifecycleStates.RECORDING) {
      status = 'listening';
    } else if (nextState === dictationLifecycleStates.STOPPING
      || nextState === dictationLifecycleStates.PROCESSING) {
      status = 'processing';
    } else if (nextState === dictationLifecycleStates.IDLE) {
      status = 'idle';
    }
    if (!status) {
      return;
    }
    emitVoiceActionStatus(actionMode, status, {
      source: activeContext && activeContext.activationSource,
      message: context,
    });
  }

  function setDictationLifecycleState(nextState, context = '') {
    if (!dictationLifecycleStateSet.has(nextState)) {
      return;
    }
    if (getDictationLifecycleState() === nextState) {
      return;
    }
    const previous = getDictationLifecycleState();
    setDictationLifecycleStateValue(nextState);
    const contextSuffix = context ? ` (${context})` : '';
    logger.log(`[dictation][state] ${previous} -> ${nextState}${contextSuffix}`);
    emitVoiceActionLifecycleStatus(nextState, context);
    if (nextState === dictationLifecycleStates.IDLE) {
      setActiveVoiceActionMode(null);
      hideMainWidgetWindowIfUnused();
    }
  }

  function getDictationFailureBannerMessage(error) {
    return getDictationFailureBannerMessageFromPipeline(error, dictationTranscriptionFailureMessage);
  }

  return {
    emitVoiceActionLifecycleStatus,
    emitVoiceActionStatus,
    getActiveVoiceActionMode: controllerGetActiveVoiceActionMode,
    getDictationFailureBannerMessage,
    getRecordModeBusyMessage: controllerGetRecordModeBusyMessage,
    getRecordModeConflictMessage: controllerGetRecordModeConflictMessage,
    getRecordModeStopInstruction: controllerGetRecordModeStopInstruction,
    getVoiceActionStopInstruction: controllerGetVoiceActionStopInstruction,
    isDictationBusy: controllerIsDictationBusy,
    isRecordModeBusy: controllerIsRecordModeBusy,
    isVoiceActionProcessing: controllerIsVoiceActionProcessing,
    setDictationLifecycleState,
    showDictationBusyBanner: controllerShowDictationBusyBanner,
    showDictationConflictBanner: controllerShowDictationConflictBanner,
    showRecordModeBusyBanner: controllerShowRecordModeBusyBanner,
    showRecordModeConflictBanner: controllerShowRecordModeConflictBanner,
  };
}

module.exports = {
  createVoiceActionStatusController,
  getActiveVoiceActionMode,
  getRecordModeBusyMessage,
  getRecordModeConflictMessage,
  getRecordModeStopInstruction,
  getVoiceActionLabel,
  getVoiceActionStopInstruction,
  isVoiceActionProcessing,
  normalizeVoiceActionMode,
  normalizeVoiceActionStatusMode,
  showDictationBusyBanner,
  showDictationConflictBanner,
};
