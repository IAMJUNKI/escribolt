const {
  createMicActivityWatcher: defaultCreateMicActivityWatcher,
  probeMicActivityHelper: defaultProbeMicActivityHelper,
} = require('./micActivityHelper');

const IDLE_MIC_STATE = Object.freeze({ active: false, processes: [] });

function buildMeetingPromptPayload({
  visible = false,
  meeting = null,
  durationMs = 12000,
} = {}) {
  return {
    visible: !!visible && !!meeting,
    durationMs,
    meeting: meeting ? {
      provider: meeting.provider,
      providerLabel: meeting.providerLabel,
      kind: meeting.kind || '',
      key: meeting.key,
      title: meeting.title,
      url: meeting.url || '',
      source: meeting.source || '',
    } : null,
  };
}

/**
 * Checks that microphone-based detection can run on this Mac. It needs no macOS
 * privacy permission, so there is nothing for the user to grant.
 */
async function requestMeetingPromptPermissions({
  platform = process.platform,
  probeMicActivityHelper = defaultProbeMicActivityHelper,
  setDetectionDisabled = () => {},
} = {}) {
  if (platform !== 'darwin') {
    return {
      status: 'unsupported-platform',
      canEnable: false,
      platform,
      message: 'Meeting prompt detection is currently available on macOS only.',
    };
  }

  const probe = await probeMicActivityHelper();
  if (probe.status === 'ready') {
    setDetectionDisabled(false);
    return { status: 'success', canEnable: true, platform, message: '' };
  }
  return {
    status: probe.status === 'unsupported' ? 'unsupported-platform' : 'error',
    canEnable: false,
    platform,
    message: probe.message || 'Meeting detection is unavailable on this Mac.',
  };
}

function createMeetingPromptController({
  platform = process.platform,
  getSettings = () => ({}),
  getMainWindow = () => null,
  hideMainWidgetWindowIfUnused = () => {},
  moveMainWidgetToActiveDisplay = () => {},
  isRecordModeBusy = () => false,
  isDictationBusy = () => false,
  detectMeetingFromMicState = () => null,
  meetingPromptState,
  startRecordModeFromTray = () => {},
  createMicActivityWatcher = defaultCreateMicActivityWatcher,
  probeMicActivityHelper = defaultProbeMicActivityHelper,
  micActivityHelperOptions = {},
  displayMs = 12000,
  tickMs = 500,
  debugEnabled = false,
  logger = console,
  now = () => Date.now(),
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
} = {}) {
  let micState = IDLE_MIC_STATE;
  let micWatcher = null;
  let tickTimer = null;
  let detectionDisabled = false;
  let meetingPromptVisible = false;
  let activeMeetingPrompt = null;
  let lastPayloadJson = '';
  let lastDebugSignature = '';
  let autoDismissTimer = null;

  function debug(message, details = null) {
    if (!debugEnabled) return;
    if (details) {
      logger.log(`[meeting-prompt:debug] ${message}`, details);
      return;
    }
    logger.log(`[meeting-prompt:debug] ${message}`);
  }

  function getActiveMeetingPrompt() {
    return activeMeetingPrompt;
  }

  function getMeetingPromptState() {
    return meetingPromptState;
  }

  function getMeetingPromptVisible() {
    return meetingPromptVisible;
  }

  function getMeetingPromptDetectionDisabled() {
    return detectionDisabled;
  }

  function setMeetingPromptDetectionDisabled(disabled) {
    detectionDisabled = !!disabled;
  }

  function isMeetingPromptSettingEnabled() {
    const settings = getSettings() || {};
    return platform === 'darwin'
      && settings.meetingPromptEnabled === true
      && settings.meetingPromptConsentGranted === true
      && !detectionDisabled;
  }

  function isMeetingPromptBusy() {
    return isRecordModeBusy() || isDictationBusy();
  }

  function buildPayload(visible = meetingPromptVisible, meeting = activeMeetingPrompt) {
    return buildMeetingPromptPayload({ visible, meeting, durationMs: displayMs });
  }

  function syncMeetingPromptWidget(force = false) {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    const payload = buildPayload();
    const payloadJson = JSON.stringify(payload);
    if (!force && payloadJson === lastPayloadJson) {
      return;
    }
    lastPayloadJson = payloadJson;
    mainWindow.webContents.send('meeting-prompt:state', payload);
  }

  function clearAutoDismissTimer() {
    if (autoDismissTimer) {
      clearTimeoutFn(autoDismissTimer);
      autoDismissTimer = null;
    }
  }

  function scheduleAutoDismiss(meeting) {
    clearAutoDismissTimer();
    if (!meeting || !meeting.key) {
      return;
    }
    const key = meeting.key;
    autoDismissTimer = setTimeoutFn(() => {
      autoDismissTimer = null;
      if (!activeMeetingPrompt || activeMeetingPrompt.key !== key || !meetingPromptVisible) {
        return;
      }
      meetingPromptState.suppress(key, now());
      setMeetingPromptVisible(null);
    }, displayMs);
    if (autoDismissTimer && typeof autoDismissTimer.unref === 'function') {
      autoDismissTimer.unref();
    }
  }

  function setMeetingPromptVisible(meeting = null) {
    activeMeetingPrompt = meeting;
    meetingPromptVisible = !!meeting;
    if (meetingPromptVisible) {
      scheduleAutoDismiss(meeting);
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        moveMainWidgetToActiveDisplay();
        mainWindow.showInactive();
      }
    } else {
      clearAutoDismissTimer();
    }
    syncMeetingPromptWidget(true);
    if (!meetingPromptVisible) {
      hideMainWidgetWindowIfUnused();
    }
    updateTick();
  }

  function applyMeetingPromptSnapshot(snapshot = meetingPromptState.snapshot()) {
    const nextMeeting = snapshot && snapshot.visible ? snapshot.meeting : null;
    const currentKey = activeMeetingPrompt && activeMeetingPrompt.key;
    const nextKey = nextMeeting && nextMeeting.key;
    if (currentKey === nextKey && meetingPromptVisible === !!nextMeeting) {
      return;
    }
    setMeetingPromptVisible(nextMeeting);
  }

  function evaluate() {
    if (!isMeetingPromptSettingEnabled()) {
      return;
    }
    const meeting = detectMeetingFromMicState(micState);
    const busy = isMeetingPromptBusy();
    const snapshot = meetingPromptState.update({
      meeting,
      nowMs: now(),
      enabled: true,
      busy,
      recording: isRecordModeBusy(),
    });
    if (debugEnabled) {
      const summary = {
        busy,
        micProcesses: micState.processes.map((entry) => entry.appBundleId || entry.bundleId),
        match: meeting ? meeting.key : '',
        dismissed: meeting ? meetingPromptState.isDismissed(meeting.key) : false,
        visible: snapshot.visible,
      };
      const signature = JSON.stringify(summary);
      if (signature !== lastDebugSignature) {
        lastDebugSignature = signature;
        debug('state', summary);
      }
    }
    applyMeetingPromptSnapshot(snapshot);
    updateTick();
  }

  // The state machine is time based (stability and vanish windows), so it is
  // re-evaluated twice a second, but only while a microphone is in use or the
  // prompt is on screen. Nothing runs while the Mac is idle.
  function updateTick() {
    const needed = isMeetingPromptSettingEnabled() && (micState.active || meetingPromptVisible);
    if (needed && !tickTimer) {
      tickTimer = setIntervalFn(evaluate, tickMs);
      if (tickTimer && typeof tickTimer.unref === 'function') {
        tickTimer.unref();
      }
    } else if (!needed && tickTimer) {
      clearIntervalFn(tickTimer);
      tickTimer = null;
    }
  }

  function stopMeetingPromptWatcher({ hidePrompt = false } = {}) {
    debug('watcher-stopped', { hidePrompt });
    if (micWatcher) {
      micWatcher.stop();
    }
    micState = IDLE_MIC_STATE;
    if (hidePrompt) {
      meetingPromptState.hide();
      setMeetingPromptVisible(null);
    }
    updateTick();
  }

  function handleMicState(state) {
    micState = state && Array.isArray(state.processes) ? state : IDLE_MIC_STATE;
    evaluate();
  }

  function handleMicWatcherUnavailable({ reason = 'error', message = '' } = {}) {
    detectionDisabled = true;
    logger.warn(`[meeting-prompt] disabled (${reason}): ${message}`);
    stopMeetingPromptWatcher({ hidePrompt: true });
  }

  function startMeetingPromptWatcher() {
    if (!isMeetingPromptSettingEnabled()) {
      debug('watcher-not-started', { platform, disabled: detectionDisabled });
      return;
    }
    if (!micWatcher) {
      micWatcher = createMicActivityWatcher({
        platform,
        logger,
        ...micActivityHelperOptions,
        onState: handleMicState,
        onUnavailable: handleMicWatcherUnavailable,
      });
    }
    debug('watcher-started');
    micWatcher.start();
    evaluate();
  }

  function applyMeetingPromptWatcherState() {
    if (isMeetingPromptSettingEnabled()) {
      startMeetingPromptWatcher();
      return;
    }
    stopMeetingPromptWatcher({ hidePrompt: true });
  }

  function dismissMeetingPrompt(key = '') {
    const resolvedKey = key || (activeMeetingPrompt && activeMeetingPrompt.key) || '';
    applyMeetingPromptSnapshot(meetingPromptState.dismiss(resolvedKey, now()));
  }

  function startRecordingFromMeetingPrompt(key = '') {
    const resolvedKey = key || (activeMeetingPrompt && activeMeetingPrompt.key) || '';
    if (resolvedKey) {
      meetingPromptState.suppress(resolvedKey, now());
    }
    setMeetingPromptVisible(null);
    startRecordModeFromTray();
  }

  function controllerRequestMeetingPromptPermissions() {
    return requestMeetingPromptPermissions({
      platform,
      probeMicActivityHelper: () => probeMicActivityHelper({ platform, ...micActivityHelperOptions }),
      setDetectionDisabled: setMeetingPromptDetectionDisabled,
    });
  }

  return {
    applyMeetingPromptSnapshot,
    applyMeetingPromptWatcherState,
    buildMeetingPromptPayload: buildPayload,
    dismissMeetingPrompt,
    getActiveMeetingPrompt,
    getMeetingPromptDetectionDisabled,
    getMeetingPromptState,
    getMeetingPromptVisible,
    isMeetingPromptBusy,
    isMeetingPromptSettingEnabled,
    requestMeetingPromptPermissions: controllerRequestMeetingPromptPermissions,
    setMeetingPromptDetectionDisabled,
    setMeetingPromptVisible,
    startMeetingPromptWatcher,
    startRecordingFromMeetingPrompt,
    stopMeetingPromptWatcher,
    syncMeetingPromptWidget,
  };
}

module.exports = {
  buildMeetingPromptPayload,
  createMeetingPromptController,
  requestMeetingPromptPermissions,
};
