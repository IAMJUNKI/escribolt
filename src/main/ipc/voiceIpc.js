function stopRecording({
  postToBackendVoid = () => {},
} = {}) {
  postToBackendVoid('/stop_recording', {});
}

function forceResetDictation({
  logger = console,
  setIsRecording = () => {},
  setDictationLifecycleState = () => {},
  idleLifecycleState = 'idle',
  fnShortcutState = {},
  clearFnHoldTimer = () => {},
  clearPendingVoiceActionStart = () => {},
  teardownSpeculativeSession = () => {},
  setActiveVoiceActionContext = () => {},
  setActiveSessionId = () => {},
  sendReset = () => {},
} = {}) {
  logger.warn('[dictation] Force reset requested by renderer');
  setIsRecording(false);
  setDictationLifecycleState(idleLifecycleState, 'force-reset');
  fnShortcutState.toggleActive = false;
  fnShortcutState.holdStarted = false;
  clearFnHoldTimer();
  clearPendingVoiceActionStart();
  teardownSpeculativeSession();
  setActiveVoiceActionContext(null);
  setActiveSessionId(null);
  sendReset();
}

function registerVoiceIpc({
  ipcMain,
  postToBackendVoid,
  setIsRecording,
  setDictationLifecycleState,
  idleLifecycleState,
  fnShortcutState,
  clearFnHoldTimer,
  clearPendingVoiceActionStart,
  teardownSpeculativeSession,
  setActiveVoiceActionContext,
  setActiveSessionId,
  sendReset,
} = {}) {
  ipcMain.on('stop-recording', () => {
    stopRecording({
      postToBackendVoid,
    });
  });

  ipcMain.on('dictation:force-reset', () => {
    forceResetDictation({
      setIsRecording,
      setDictationLifecycleState,
      idleLifecycleState,
      fnShortcutState,
      clearFnHoldTimer,
      clearPendingVoiceActionStart,
      teardownSpeculativeSession,
      setActiveVoiceActionContext,
      setActiveSessionId,
      sendReset,
    });
  });
}

module.exports = {
  forceResetDictation,
  registerVoiceIpc,
  stopRecording,
};
