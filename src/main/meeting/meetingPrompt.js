const MEETING_PROMPT_BROWSER_APPS = [
  'Google Chrome',
  'Google Chrome Canary',
  'Chromium',
  'Brave Browser',
  'Microsoft Edge',
  'Arc',
  'Safari',
  'Safari Technology Preview',
];

function isMeetingPromptAutomationDeniedMessage(message = '') {
  const lowered = String(message || '').toLowerCase();
  return lowered.includes('-1743')
    || lowered.includes('not authorized to send apple events')
    || lowered.includes('not authorised to send apple events');
}

function normalizeBrowserPermissionAppName(appName = '') {
  return String(appName || '').replace(/\s+/g, ' ').trim() || 'the browser';
}

function isMeetingPromptBrowserApp(appName = '') {
  return MEETING_PROMPT_BROWSER_APPS.includes(appName);
}

function buildMeetingPromptPayload({
  visible = false,
  meeting = null,
  durationMs = 4000,
} = {}) {
  return {
    visible: !!visible && !!meeting,
    durationMs,
    meeting: meeting ? {
      provider: meeting.provider,
      providerLabel: meeting.providerLabel,
      key: meeting.key,
      title: meeting.title,
      url: meeting.url || '',
      source: meeting.source || '',
    } : null,
  };
}

function warnMeetingPromptBrowserPermission(appName = '', message = '', {
  warnings = new Set(),
  logger = console,
} = {}) {
  const browserName = normalizeBrowserPermissionAppName(appName);
  const key = `${browserName}:${isMeetingPromptAutomationDeniedMessage(message) ? 'automation' : 'unavailable'}`;
  if (warnings.has(key)) {
    return false;
  }
  warnings.add(key);
  if (isMeetingPromptAutomationDeniedMessage(message)) {
    logger.warn(
      `[meeting-prompt] Browser tab access is blocked for ${browserName}. `
      + `Enable macOS Automation permission for Electron/Escribolt to control ${browserName}, then keep the meeting tab foreground.`,
    );
    return true;
  }
  logger.warn(`[meeting-prompt] Browser tab details are unavailable for ${browserName}: ${message}`);
  return true;
}

function meetingPromptDebug(message, details = null, {
  debugEnabled = false,
  logger = console,
} = {}) {
  if (!debugEnabled) {
    return;
  }
  if (details) {
    logger.log(`[meeting-prompt:debug] ${message}`, details);
    return;
  }
  logger.log(`[meeting-prompt:debug] ${message}`);
}

function logMeetingPromptPollDebug({
  snapshot = null,
  meeting = null,
  promptSnapshot = null,
  busy = false,
  enabled = true,
  disabled = false,
} = {}, {
  debugEnabled = false,
  getCandidate = () => null,
  getLastSignature = () => '',
  setLastSignature = () => {},
  logger = console,
} = {}) {
  if (!debugEnabled) {
    return;
  }

  const candidate = getCandidate();
  const now = Date.now();
  const summary = {
    enabled: !!enabled,
    disabled: !!disabled,
    busy: !!busy,
    appName: snapshot && snapshot.appName ? snapshot.appName : '',
    title: snapshot && snapshot.title ? snapshot.title : '',
    url: snapshot && snapshot.url ? snapshot.url : '',
    match: meeting ? {
      provider: meeting.provider,
      key: meeting.key,
      source: meeting.source,
      title: meeting.title,
    } : null,
    candidate: candidate && candidate.meeting ? {
      key: candidate.meeting.key,
      ageMs: Math.max(0, now - candidate.firstSeenAt),
    } : null,
    visible: !!(promptSnapshot && promptSnapshot.visible),
    visibleKey: promptSnapshot && promptSnapshot.meeting ? promptSnapshot.meeting.key : '',
  };
  const signature = JSON.stringify(summary);
  if (signature === getLastSignature()) {
    return;
  }
  setLastSignature(signature);
  logger.log('[meeting-prompt:debug] poll', summary);
}

function handleMeetingPromptDetectionError(error, {
  setDetectionDisabled = () => {},
  stopMeetingPromptWatcher = () => {},
  logger = console,
} = {}) {
  const message = error && error.message ? error.message : String(error || 'unknown error');
  const lowered = message.toLowerCase();
  if (
    lowered.includes('not authorized')
    || lowered.includes('not allowed assistive access')
    || lowered.includes('not permitted')
    || lowered.includes('automation')
    || lowered.includes('accessibility')
    || lowered.includes('application can\'t be found')
    || lowered.includes('-10827')
  ) {
    setDetectionDisabled(true);
    logger.warn('[meeting-prompt] disabled because macOS permissions are unavailable:', message);
    stopMeetingPromptWatcher({ hidePrompt: true });
    return;
  }
  logger.warn('[meeting-prompt] detection poll failed:', message);
}

function runBrowserTabSnapshot(appName = '', fallbackTitle = '', {
  execFile,
  escapeAppleScriptString,
  fieldSeparator = '|||ESCRIBOLT|||',
  timeoutMs = 1400,
  warnMeetingPromptBrowserPermission: warnBrowserPermission = warnMeetingPromptBrowserPermission,
  meetingPromptDebug = () => {},
} = {}) {
  if (!isMeetingPromptBrowserApp(appName)) {
    return Promise.resolve({ title: fallbackTitle, url: '' });
  }

  const safeAppName = escapeAppleScriptString(appName);
  const safeSeparator = escapeAppleScriptString(fieldSeparator);
  const script = appName === 'Safari' || appName === 'Safari Technology Preview'
    ? `
set tabTitle to ""
set tabUrl to ""
tell application "${safeAppName}"
  if (count of documents) > 0 then
    set tabTitle to name of front document
    set tabUrl to URL of front document
  end if
end tell
return tabTitle & "${safeSeparator}" & tabUrl
`
    : `
set tabTitle to ""
set tabUrl to ""
tell application "${safeAppName}"
  if (count of windows) > 0 then
    set tabTitle to title of active tab of front window
    set tabUrl to URL of active tab of front window
  end if
end tell
return tabTitle & "${safeSeparator}" & tabUrl
`;

  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], {
      timeout: timeoutMs,
      windowsHide: true,
    }, (error, stdout = '', stderr = '') => {
      if (error) {
        const message = String(stderr || error.message || 'unknown error').trim();
        const shouldLogDebug = warnBrowserPermission(appName, message);
        if (shouldLogDebug) {
          meetingPromptDebug('browser-url-unavailable', {
            appName,
            title: fallbackTitle,
            error: message,
          });
        }
        resolve({
          title: fallbackTitle,
          url: '',
          error: message,
          automationDenied: isMeetingPromptAutomationDeniedMessage(message),
        });
        return;
      }
      const parts = String(stdout || '').trim().split(fieldSeparator);
      resolve({
        title: parts[0] || fallbackTitle || '',
        url: parts[1] || '',
        error: '',
        automationDenied: false,
      });
    });
  });
}

function getWindowTitleForApp(appName, {
  execFile,
  escapeAppleScriptString,
  timeoutMs = 1400,
} = {}) {
  if (!appName) return Promise.resolve('');
  const safeAppName = escapeAppleScriptString(appName);
  const script = `tell application "${safeAppName}" to try
  return name of front window
on error
  return ""
end try`;
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], {
      timeout: timeoutMs,
      windowsHide: true,
    }, (error, stdout = '') => {
      if (error) {
        resolve('');
        return;
      }
      resolve(String(stdout || '').trim());
    });
  });
}

function runMeetingPromptAppleScript({
  execFile,
  getWindowTitleForApp: getWindowTitle,
  runBrowserTabSnapshot: runBrowserSnapshot,
  timeoutMs = 1400,
} = {}) {
  return new Promise((resolve, reject) => {
    execFile('lsappinfo', ['front'], {
      timeout: timeoutMs,
      windowsHide: true,
    }, (error, stdout = '', stderr = '') => {
      if (error) {
        const message = stderr || error.message || 'lsappinfo front failed';
        reject(new Error(message.trim()));
        return;
      }
      const asn = String(stdout || '').trim();
      if (!asn) {
        reject(new Error('lsappinfo front returned empty ASN'));
        return;
      }
      execFile('lsappinfo', ['info', '-only', 'name', asn], {
        timeout: timeoutMs,
        windowsHide: true,
      }, async (error2, stdout2 = '', stderr2 = '') => {
        if (error2) {
          const message = stderr2 || error2.message || 'lsappinfo info failed';
          reject(new Error(message.trim()));
          return;
        }
        const appName = String(stdout2 || '').trim().replace(/^"|"$/g, '');
        const windowTitle = await getWindowTitle(appName);
        const browserSnapshot = await runBrowserSnapshot(appName, windowTitle);
        resolve({
          appName,
          title: browserSnapshot.title || windowTitle,
          url: browserSnapshot.url || '',
        });
      });
    });
  });
}

async function requestMeetingPromptPermissions({
  platform = process.platform,
  setDetectionDisabled = () => {},
  runMeetingPromptAppleScript: runForegroundSnapshot,
  runBrowserTabSnapshot: runBrowserSnapshot,
} = {}) {
  if (platform !== 'darwin') {
    return {
      status: 'unsupported-platform',
      canEnable: false,
      platform,
      message: 'Meeting prompt detection is currently available on macOS only.',
    };
  }

  setDetectionDisabled(false);

  const result = {
    status: 'success',
    canEnable: true,
    platform,
    foreground: {
      status: 'unknown',
      appName: '',
      title: '',
      message: '',
    },
    browsers: [],
    message: '',
  };

  try {
    const foregroundSnapshot = await runForegroundSnapshot();
    result.foreground = {
      status: 'granted',
      appName: foregroundSnapshot.appName || '',
      title: foregroundSnapshot.title || '',
      message: '',
    };
  } catch (error) {
    const message = error && error.message ? error.message : String(error || 'unknown error');
    result.foreground = {
      status: 'denied',
      appName: '',
      title: '',
      message,
    };
    result.status = 'blocked';
    result.canEnable = false;
    result.message = 'macOS blocked foreground-window access. Enable Accessibility/Automation permission for Escribolt or Electron, then try again.';
    return result;
  }

  const foregroundBrowserApp = isMeetingPromptBrowserApp(result.foreground.appName)
    ? result.foreground.appName
    : '';

  if (foregroundBrowserApp) {
    const browserSnapshot = await runBrowserSnapshot(foregroundBrowserApp, result.foreground.title || '');
    result.browsers.push({
      appName: foregroundBrowserApp,
      status: browserSnapshot && browserSnapshot.error ? 'denied' : 'granted',
      title: browserSnapshot && browserSnapshot.title ? browserSnapshot.title : '',
      url: browserSnapshot && browserSnapshot.url ? browserSnapshot.url : '',
      message: browserSnapshot && browserSnapshot.error ? browserSnapshot.error : '',
      automationDenied: !!(browserSnapshot && browserSnapshot.automationDenied),
    });

    if (browserSnapshot && browserSnapshot.error) {
      result.status = 'needs-browser-approval';
      result.canEnable = false;
      result.message = `macOS blocked browser tab access for ${foregroundBrowserApp}. Enable Automation permission for Escribolt or Electron to control ${foregroundBrowserApp}, then try again.`;
    }
  } else {
    result.status = 'success';
    result.canEnable = true;
    result.message = 'Meeting prompt detection is enabled. macOS may ask for browser Automation permission the first time a supported meeting tab is foreground.';
  }

  return result;
}

async function openMeetingPromptPermissionSettings({
  platform = process.platform,
  shell,
} = {}) {
  if (platform !== 'darwin') {
    return { status: 'unsupported-platform', platform };
  }

  const urls = [
    'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
    'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
    'x-apple.systempreferences:com.apple.preference.security',
  ];

  for (const url of urls) {
    try {
      await shell.openExternal(url);
      return { status: 'success', url, platform };
    } catch (_error) {
      // Try the next settings URL; macOS pane identifiers differ across releases.
    }
  }

  return {
    status: 'error',
    platform,
    message: 'Unable to open macOS Privacy & Security settings.',
  };
}

function scheduleMeetingPromptPoll(delayMs = 2000, {
  isMeetingPromptSettingEnabled = () => false,
  getMeetingPromptPollTimer = () => null,
  setMeetingPromptPollTimer = () => {},
  pollMeetingPromptWatcher = () => {},
} = {}) {
  if (!isMeetingPromptSettingEnabled()) {
    return;
  }
  const existingTimer = getMeetingPromptPollTimer();
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  const timer = setTimeout(() => {
    setMeetingPromptPollTimer(null);
    pollMeetingPromptWatcher();
  }, delayMs);
  setMeetingPromptPollTimer(timer);
  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }
}

async function pollMeetingPromptWatcher({
  isMeetingPromptSettingEnabled = () => false,
  getMeetingPromptPollInFlight = () => false,
  setMeetingPromptPollInFlight = () => {},
  stopMeetingPromptWatcher = () => {},
  scheduleMeetingPromptPoll = () => {},
  isMeetingPromptBusy = () => false,
  runMeetingPromptAppleScript = async () => null,
  detectMeetingFromSnapshot = () => null,
  meetingPromptState,
  logMeetingPromptPollDebug = () => {},
  applyMeetingPromptSnapshot = () => {},
  handleMeetingPromptDetectionError = () => {},
  getDetectionDisabled = () => false,
} = {}) {
  if (!isMeetingPromptSettingEnabled()) {
    stopMeetingPromptWatcher({ hidePrompt: true });
    return;
  }
  if (getMeetingPromptPollInFlight()) {
    scheduleMeetingPromptPoll();
    return;
  }

  setMeetingPromptPollInFlight(true);
  try {
    let snapshot = null;
    let meeting = null;
    const busy = isMeetingPromptBusy();
    if (!busy) {
      snapshot = await runMeetingPromptAppleScript();
      meeting = detectMeetingFromSnapshot(snapshot);
    }
    const promptSnapshot = meetingPromptState.update({
      meeting,
      nowMs: Date.now(),
      enabled: isMeetingPromptSettingEnabled(),
      busy: isMeetingPromptBusy(),
    });
    logMeetingPromptPollDebug({
      snapshot,
      meeting,
      promptSnapshot,
      busy,
      enabled: isMeetingPromptSettingEnabled(),
      disabled: getDetectionDisabled(),
    });
    applyMeetingPromptSnapshot(promptSnapshot);
  } catch (error) {
    handleMeetingPromptDetectionError(error);
  } finally {
    setMeetingPromptPollInFlight(false);
    scheduleMeetingPromptPoll();
  }
}

function startMeetingPromptWatcher({
  platform = process.platform,
  isMeetingPromptSettingEnabled = () => false,
  getDetectionDisabled = () => false,
  meetingPromptDebug = () => {},
  scheduleMeetingPromptPoll = () => {},
} = {}) {
  if (!isMeetingPromptSettingEnabled()) {
    meetingPromptDebug('watcher-not-started', {
      platform,
      enabled: isMeetingPromptSettingEnabled(),
      disabled: getDetectionDisabled(),
    });
    return;
  }
  meetingPromptDebug('watcher-started');
  scheduleMeetingPromptPoll(250);
}

function stopMeetingPromptWatcher({ hidePrompt = false } = {}, {
  getMeetingPromptPollTimer = () => null,
  setMeetingPromptPollTimer = () => {},
  setMeetingPromptPollInFlight = () => {},
  meetingPromptDebug = () => {},
  meetingPromptState,
  setMeetingPromptVisible = () => {},
} = {}) {
  meetingPromptDebug('watcher-stopped', { hidePrompt });
  const timer = getMeetingPromptPollTimer();
  if (timer) {
    clearTimeout(timer);
    setMeetingPromptPollTimer(null);
  }
  setMeetingPromptPollInFlight(false);
  if (hidePrompt) {
    meetingPromptState.hide();
    setMeetingPromptVisible(null);
  }
}

function applyMeetingPromptWatcherState({
  isMeetingPromptSettingEnabled = () => false,
  startMeetingPromptWatcher = () => {},
  stopMeetingPromptWatcher = () => {},
} = {}) {
  if (isMeetingPromptSettingEnabled()) {
    startMeetingPromptWatcher();
    return;
  }
  stopMeetingPromptWatcher({ hidePrompt: true });
}

function dismissMeetingPrompt(key = '', {
  getActiveMeetingPrompt = () => null,
  meetingPromptState,
  applyMeetingPromptSnapshot = () => {},
} = {}) {
  const activeMeetingPrompt = getActiveMeetingPrompt();
  const resolvedKey = key || (activeMeetingPrompt && activeMeetingPrompt.key) || '';
  const snapshot = meetingPromptState.dismiss(resolvedKey);
  applyMeetingPromptSnapshot(snapshot);
}

function startRecordingFromMeetingPrompt(key = '', {
  getActiveMeetingPrompt = () => null,
  meetingPromptState,
  setMeetingPromptVisible = () => {},
  startRecordModeFromTray = () => {},
} = {}) {
  const prompt = getActiveMeetingPrompt();
  const resolvedKey = key || (prompt && prompt.key) || '';
  if (resolvedKey) {
    meetingPromptState.suppress(resolvedKey);
  }
  setMeetingPromptVisible(null);
  startRecordModeFromTray();
}

function createMeetingPromptController({
  platform = process.platform,
  getSettings = () => ({}),
  getMainWindow = () => null,
  hideMainWidgetWindowIfUnused = () => {},
  isRecordModeBusy = () => false,
  isDictationBusy = () => false,
  execFile,
  escapeAppleScriptString,
  shell,
  detectMeetingFromSnapshot = () => null,
  meetingPromptState,
  startRecordModeFromTray = () => {},
  pollMs = 2000,
  displayMs = 4000,
  appleScriptTimeoutMs = 1400,
  fieldSeparator = '|||ESCRIBOLT|||',
  debugEnabled = false,
} = {}) {
  let meetingPromptPollTimer = null;
  let meetingPromptPollInFlight = false;
  let meetingPromptDetectionDisabled = false;
  let meetingPromptVisible = false;
  let activeMeetingPrompt = null;
  let lastMeetingPromptPayloadJson = '';
  let lastMeetingPromptDebugSignature = '';
  let meetingPromptAutoDismissTimer = null;
  const meetingPromptBrowserPermissionWarnings = new Set();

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
    return meetingPromptDetectionDisabled;
  }

  function setMeetingPromptDetectionDisabled(disabled) {
    meetingPromptDetectionDisabled = !!disabled;
  }

  function controllerBuildMeetingPromptPayload(visible = meetingPromptVisible, meeting = activeMeetingPrompt) {
    return buildMeetingPromptPayload({
      visible,
      meeting,
      durationMs: displayMs,
    });
  }

  function clearMeetingPromptAutoDismissTimer() {
    if (meetingPromptAutoDismissTimer) {
      clearTimeout(meetingPromptAutoDismissTimer);
      meetingPromptAutoDismissTimer = null;
    }
  }

  function scheduleMeetingPromptAutoDismiss(meeting = activeMeetingPrompt) {
    clearMeetingPromptAutoDismissTimer();
    if (!meeting || !meeting.key) {
      return;
    }
    const key = meeting.key;
    meetingPromptAutoDismissTimer = setTimeout(() => {
      meetingPromptAutoDismissTimer = null;
      if (!activeMeetingPrompt || activeMeetingPrompt.key !== key || !meetingPromptVisible) {
        return;
      }
      meetingPromptState.suppress(key);
      controllerSetMeetingPromptVisible(null);
    }, displayMs);
    if (meetingPromptAutoDismissTimer && typeof meetingPromptAutoDismissTimer.unref === 'function') {
      meetingPromptAutoDismissTimer.unref();
    }
  }

  function controllerSyncMeetingPromptWidget(force = false) {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    const payload = controllerBuildMeetingPromptPayload();
    const payloadJson = JSON.stringify(payload);
    if (!force && payloadJson === lastMeetingPromptPayloadJson) {
      return;
    }
    lastMeetingPromptPayloadJson = payloadJson;
    mainWindow.webContents.send('meeting-prompt:state', payload);
  }

  function controllerSetMeetingPromptVisible(meeting = null) {
    activeMeetingPrompt = meeting;
    meetingPromptVisible = !!meeting;
    if (meetingPromptVisible) {
      scheduleMeetingPromptAutoDismiss(meeting);
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.showInactive();
      }
    } else {
      clearMeetingPromptAutoDismissTimer();
    }
    controllerSyncMeetingPromptWidget(true);
    if (!meetingPromptVisible) {
      hideMainWidgetWindowIfUnused();
    }
  }

  function controllerApplyMeetingPromptSnapshot(snapshot = meetingPromptState.snapshot()) {
    const nextMeeting = snapshot && snapshot.visible ? snapshot.meeting : null;
    const currentKey = activeMeetingPrompt && activeMeetingPrompt.key;
    const nextKey = nextMeeting && nextMeeting.key;
    if (currentKey === nextKey && meetingPromptVisible === !!nextMeeting) {
      if (nextMeeting && JSON.stringify(controllerBuildMeetingPromptPayload(true, nextMeeting)) !== lastMeetingPromptPayloadJson) {
        activeMeetingPrompt = nextMeeting;
        controllerSyncMeetingPromptWidget(true);
      }
      return;
    }
    controllerSetMeetingPromptVisible(nextMeeting);
  }

  function controllerIsMeetingPromptSettingEnabled() {
    const settings = getSettings() || {};
    return platform === 'darwin'
      && settings
      && settings.meetingPromptEnabled === true
      && settings.meetingPromptConsentGranted === true
      && !meetingPromptDetectionDisabled;
  }

  function controllerIsMeetingPromptBusy() {
    return isRecordModeBusy() || isDictationBusy();
  }

  function controllerMeetingPromptDebug(message, details = null) {
    meetingPromptDebug(message, details, {
      debugEnabled,
    });
  }

  function controllerWarnMeetingPromptBrowserPermission(appName = '', message = '') {
    return warnMeetingPromptBrowserPermission(appName, message, {
      warnings: meetingPromptBrowserPermissionWarnings,
    });
  }

  function controllerLogMeetingPromptPollDebug({
    snapshot = null,
    meeting = null,
    promptSnapshot = null,
    busy = false,
    enabled = true,
    disabled = false,
  } = {}) {
    logMeetingPromptPollDebug({
      snapshot,
      meeting,
      promptSnapshot,
      busy,
      enabled,
      disabled,
    }, {
      debugEnabled,
      getCandidate: () => meetingPromptState.candidate || null,
      getLastSignature: () => lastMeetingPromptDebugSignature,
      setLastSignature: (signature) => {
        lastMeetingPromptDebugSignature = signature;
      },
    });
  }

  function controllerRunBrowserTabSnapshot(appName = '', fallbackTitle = '') {
    return runBrowserTabSnapshot(appName, fallbackTitle, {
      execFile,
      escapeAppleScriptString,
      fieldSeparator,
      timeoutMs: appleScriptTimeoutMs,
      warnMeetingPromptBrowserPermission: controllerWarnMeetingPromptBrowserPermission,
      meetingPromptDebug: controllerMeetingPromptDebug,
    });
  }

  function controllerGetWindowTitleForApp(appName) {
    return getWindowTitleForApp(appName, {
      execFile,
      escapeAppleScriptString,
      timeoutMs: appleScriptTimeoutMs,
    });
  }

  function controllerRunMeetingPromptAppleScript() {
    return runMeetingPromptAppleScript({
      execFile,
      getWindowTitleForApp: controllerGetWindowTitleForApp,
      runBrowserTabSnapshot: controllerRunBrowserTabSnapshot,
      timeoutMs: appleScriptTimeoutMs,
    });
  }

  async function controllerRequestMeetingPromptPermissions() {
    return requestMeetingPromptPermissions({
      platform,
      setDetectionDisabled: setMeetingPromptDetectionDisabled,
      runMeetingPromptAppleScript: controllerRunMeetingPromptAppleScript,
      runBrowserTabSnapshot: controllerRunBrowserTabSnapshot,
    });
  }

  async function controllerOpenMeetingPromptPermissionSettings() {
    return openMeetingPromptPermissionSettings({
      platform,
      shell,
    });
  }

  function controllerHandleMeetingPromptDetectionError(error) {
    handleMeetingPromptDetectionError(error, {
      setDetectionDisabled: setMeetingPromptDetectionDisabled,
      stopMeetingPromptWatcher: controllerStopMeetingPromptWatcher,
    });
  }

  function controllerScheduleMeetingPromptPoll(delayMs = pollMs) {
    scheduleMeetingPromptPoll(delayMs, {
      isMeetingPromptSettingEnabled: controllerIsMeetingPromptSettingEnabled,
      getMeetingPromptPollTimer: () => meetingPromptPollTimer,
      setMeetingPromptPollTimer: (timer) => {
        meetingPromptPollTimer = timer;
      },
      pollMeetingPromptWatcher: controllerPollMeetingPromptWatcher,
    });
  }

  async function controllerPollMeetingPromptWatcher() {
    return pollMeetingPromptWatcher({
      isMeetingPromptSettingEnabled: controllerIsMeetingPromptSettingEnabled,
      getMeetingPromptPollInFlight: () => meetingPromptPollInFlight,
      setMeetingPromptPollInFlight: (inFlight) => {
        meetingPromptPollInFlight = inFlight;
      },
      stopMeetingPromptWatcher: controllerStopMeetingPromptWatcher,
      scheduleMeetingPromptPoll: controllerScheduleMeetingPromptPoll,
      isMeetingPromptBusy: controllerIsMeetingPromptBusy,
      runMeetingPromptAppleScript: controllerRunMeetingPromptAppleScript,
      detectMeetingFromSnapshot,
      meetingPromptState,
      logMeetingPromptPollDebug: controllerLogMeetingPromptPollDebug,
      applyMeetingPromptSnapshot: controllerApplyMeetingPromptSnapshot,
      handleMeetingPromptDetectionError: controllerHandleMeetingPromptDetectionError,
      getDetectionDisabled: () => meetingPromptDetectionDisabled,
    });
  }

  function controllerStartMeetingPromptWatcher() {
    startMeetingPromptWatcher({
      platform,
      isMeetingPromptSettingEnabled: controllerIsMeetingPromptSettingEnabled,
      getDetectionDisabled: () => meetingPromptDetectionDisabled,
      meetingPromptDebug: controllerMeetingPromptDebug,
      scheduleMeetingPromptPoll: controllerScheduleMeetingPromptPoll,
    });
  }

  function controllerStopMeetingPromptWatcher({ hidePrompt = false } = {}) {
    stopMeetingPromptWatcher({ hidePrompt }, {
      getMeetingPromptPollTimer: () => meetingPromptPollTimer,
      setMeetingPromptPollTimer: (timer) => {
        meetingPromptPollTimer = timer;
      },
      setMeetingPromptPollInFlight: (inFlight) => {
        meetingPromptPollInFlight = inFlight;
      },
      meetingPromptDebug: controllerMeetingPromptDebug,
      meetingPromptState,
      setMeetingPromptVisible: controllerSetMeetingPromptVisible,
    });
  }

  function controllerApplyMeetingPromptWatcherState() {
    applyMeetingPromptWatcherState({
      isMeetingPromptSettingEnabled: controllerIsMeetingPromptSettingEnabled,
      startMeetingPromptWatcher: controllerStartMeetingPromptWatcher,
      stopMeetingPromptWatcher: controllerStopMeetingPromptWatcher,
    });
  }

  function controllerDismissMeetingPrompt(key = '') {
    dismissMeetingPrompt(key, {
      getActiveMeetingPrompt,
      meetingPromptState,
      applyMeetingPromptSnapshot: controllerApplyMeetingPromptSnapshot,
    });
  }

  function controllerStartRecordingFromMeetingPrompt(key = '') {
    startRecordingFromMeetingPrompt(key, {
      getActiveMeetingPrompt,
      meetingPromptState,
      setMeetingPromptVisible: controllerSetMeetingPromptVisible,
      startRecordModeFromTray,
    });
  }

  return {
    applyMeetingPromptSnapshot: controllerApplyMeetingPromptSnapshot,
    applyMeetingPromptWatcherState: controllerApplyMeetingPromptWatcherState,
    buildMeetingPromptPayload: controllerBuildMeetingPromptPayload,
    dismissMeetingPrompt: controllerDismissMeetingPrompt,
    getActiveMeetingPrompt,
    getMeetingPromptDetectionDisabled,
    getMeetingPromptState,
    getMeetingPromptVisible,
    isMeetingPromptBusy: controllerIsMeetingPromptBusy,
    isMeetingPromptSettingEnabled: controllerIsMeetingPromptSettingEnabled,
    openMeetingPromptPermissionSettings: controllerOpenMeetingPromptPermissionSettings,
    requestMeetingPromptPermissions: controllerRequestMeetingPromptPermissions,
    runMeetingPromptAppleScript: controllerRunMeetingPromptAppleScript,
    setMeetingPromptDetectionDisabled,
    setMeetingPromptVisible: controllerSetMeetingPromptVisible,
    startMeetingPromptWatcher: controllerStartMeetingPromptWatcher,
    startRecordingFromMeetingPrompt: controllerStartRecordingFromMeetingPrompt,
    stopMeetingPromptWatcher: controllerStopMeetingPromptWatcher,
    syncMeetingPromptWidget: controllerSyncMeetingPromptWidget,
  };
}

module.exports = {
  MEETING_PROMPT_BROWSER_APPS,
  applyMeetingPromptWatcherState,
  buildMeetingPromptPayload,
  createMeetingPromptController,
  dismissMeetingPrompt,
  getWindowTitleForApp,
  handleMeetingPromptDetectionError,
  isMeetingPromptAutomationDeniedMessage,
  isMeetingPromptBrowserApp,
  logMeetingPromptPollDebug,
  meetingPromptDebug,
  normalizeBrowserPermissionAppName,
  openMeetingPromptPermissionSettings,
  pollMeetingPromptWatcher,
  requestMeetingPromptPermissions,
  runBrowserTabSnapshot,
  runMeetingPromptAppleScript,
  scheduleMeetingPromptPoll,
  startMeetingPromptWatcher,
  startRecordingFromMeetingPrompt,
  stopMeetingPromptWatcher,
  warnMeetingPromptBrowserPermission,
};
