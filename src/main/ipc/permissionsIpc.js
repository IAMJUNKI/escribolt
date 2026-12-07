function nonDarwinPermissionStatus(platform = process.platform, extra = {}) {
  return {
    status: 'granted',
    platform,
    ...extra,
  };
}

function normalizeMediaAccessStatus(rawStatus, fallback = 'unknown') {
  return typeof rawStatus === 'string' && rawStatus.trim()
    ? rawStatus.trim()
    : fallback;
}

async function openMacPrivacySettings(urls = [], {
  platform = process.platform,
  shell,
} = {}) {
  if (platform !== 'darwin') {
    return { success: true };
  }
  for (const url of urls) {
    try {
      await shell.openExternal(url);
      return { success: true, url };
    } catch (_e) {}
  }
  return { success: false };
}

async function getMicrophoneAccessStatus({
  platform = process.platform,
  systemPreferences,
} = {}) {
  if (platform !== 'darwin') {
    return nonDarwinPermissionStatus(platform, {
      canRequest: false,
    });
  }

  try {
    const status = normalizeMediaAccessStatus(systemPreferences.getMediaAccessStatus('microphone'));
    return {
      status,
      canRequest: status === 'not-determined' && typeof systemPreferences.askForMediaAccess === 'function',
      platform,
    };
  } catch (error) {
    return {
      status: 'unknown',
      canRequest: false,
      platform,
      message: error.message,
    };
  }
}

async function requestMicrophoneAccess({
  platform = process.platform,
  systemPreferences,
} = {}) {
  if (platform !== 'darwin') {
    return nonDarwinPermissionStatus(platform, {
      granted: true,
      canRequest: false,
    });
  }

  try {
    if (typeof systemPreferences.askForMediaAccess !== 'function') {
      const status = normalizeMediaAccessStatus(systemPreferences.getMediaAccessStatus('microphone'));
      return {
        status,
        granted: status === 'granted',
        canRequest: false,
        platform,
      };
    }

    const granted = await systemPreferences.askForMediaAccess('microphone');
    const status = normalizeMediaAccessStatus(
      systemPreferences.getMediaAccessStatus('microphone'),
      granted ? 'granted' : 'denied',
    );
    return {
      status,
      granted: !!granted || status === 'granted',
      canRequest: status === 'not-determined',
      platform,
    };
  } catch (error) {
    return {
      status: 'unknown',
      granted: false,
      canRequest: false,
      platform,
      message: error.message,
    };
  }
}

async function getAccessibilityAccessStatus({
  platform = process.platform,
  systemPreferences,
} = {}) {
  if (platform !== 'darwin') {
    return nonDarwinPermissionStatus(platform);
  }
  try {
    const isTrusted = systemPreferences.isTrustedAccessibilityClient(false);
    return {
      status: isTrusted ? 'granted' : 'denied',
      platform,
    };
  } catch (error) {
    return {
      status: 'unknown',
      platform,
      message: error.message,
    };
  }
}

async function requestAccessibilityAccess({
  platform = process.platform,
  systemPreferences,
} = {}) {
  if (platform !== 'darwin') {
    return nonDarwinPermissionStatus(platform);
  }
  try {
    const isTrusted = systemPreferences.isTrustedAccessibilityClient(true);
    return {
      status: isTrusted ? 'granted' : 'denied',
      platform,
    };
  } catch (error) {
    return {
      status: 'unknown',
      platform,
      message: error.message,
    };
  }
}

async function getFnListenerAccessStatus({
  platform = process.platform,
  runNativeFnKeyHelperAvailabilityProbe,
} = {}) {
  if (platform !== 'darwin') {
    return {
      status: 'granted',
      granted: true,
      canRequestInputMonitoring: false,
      platform,
    };
  }
  return runNativeFnKeyHelperAvailabilityProbe();
}

async function getInputMonitoringAccessStatus({
  platform = process.platform,
  runNativeFnKeyHelperPermissionCommand,
} = {}) {
  if (platform !== 'darwin') {
    return {
      status: 'granted',
      granted: true,
      canRequest: false,
      platform,
    };
  }
  return runNativeFnKeyHelperPermissionCommand(['--preflight-input-monitoring']);
}

async function requestInputMonitoringAccess({
  platform = process.platform,
  runNativeFnKeyHelperPermissionCommand,
} = {}) {
  if (platform !== 'darwin') {
    return {
      status: 'granted',
      granted: true,
      canRequest: false,
      platform,
    };
  }
  return runNativeFnKeyHelperPermissionCommand(['--request-input-monitoring']);
}

async function getScreenAccessStatus(options = {}, {
  platform = process.platform,
  resolveNativeMacLoopbackHelperPath,
  runNativeMacSystemAudioPermissionPreflight,
  runNativeMacSystemAudioPermissionProbe,
  getNativeMacSystemAudioPermissionStatus,
  experimentalElectronLoopbackEnabled = false,
  getScreenCapturePermissionStatus,
} = {}) {
  if (platform !== 'darwin') {
    return { status: 'granted', platform };
  }
  try {
    if (resolveNativeMacLoopbackHelperPath()) {
      if (options && options.refresh === true) {
        return await runNativeMacSystemAudioPermissionProbe({ timeoutMs: 5000 });
      }
      if (typeof runNativeMacSystemAudioPermissionPreflight === 'function') {
        return await runNativeMacSystemAudioPermissionPreflight({ timeoutMs: 5000 });
      }
      return getNativeMacSystemAudioPermissionStatus();
    }
    if (!experimentalElectronLoopbackEnabled) {
      return {
        status: 'unknown',
        platform,
        message: 'Native system audio helper is unavailable and Electron screen capture fallback is disabled.',
      };
    }
    const status = getScreenCapturePermissionStatus();
    return { status, platform };
  } catch (error) {
    return { status: 'unknown', platform, message: error.message };
  }
}

async function requestScreenAccess({
  platform = process.platform,
  resolveNativeMacLoopbackHelperPath,
  runNativeMacSystemAudioPermissionProbe,
  experimentalElectronLoopbackEnabled = false,
  desktopCapturer,
  getScreenCapturePermissionStatus,
} = {}) {
  if (platform !== 'darwin') {
    return { status: 'granted', platform };
  }
  try {
    if (resolveNativeMacLoopbackHelperPath()) {
      return await runNativeMacSystemAudioPermissionProbe();
    }
    if (!experimentalElectronLoopbackEnabled) {
      return {
        status: 'unknown',
        platform,
        message: 'Native system audio helper is unavailable and Electron screen capture fallback is disabled.',
      };
    }
    await desktopCapturer.getSources({
      types: ['screen'],
      fetchWindowIcons: false,
      thumbnailSize: { width: 1, height: 1 },
    });
    const status = getScreenCapturePermissionStatus();
    return { status, platform };
  } catch (error) {
    return { status: 'unknown', platform, message: error.message };
  }
}

function registerPermissionsIpc({
  ipcMain,
  platform = process.platform,
  systemPreferences,
  shell,
  runNativeFnKeyHelperAvailabilityProbe,
  runNativeFnKeyHelperPermissionCommand,
  inputMonitoringMonitor = null,
  resolveNativeMacLoopbackHelperPath,
  runNativeMacSystemAudioPermissionPreflight,
  runNativeMacSystemAudioPermissionProbe,
  getNativeMacSystemAudioPermissionStatus,
  experimentalElectronLoopbackEnabled = false,
  getScreenCapturePermissionStatus,
  desktopCapturer,
} = {}) {
  ipcMain.handle('microphone:get-access-status', async () => getMicrophoneAccessStatus({
    platform,
    systemPreferences,
  }));
  ipcMain.handle('microphone:request-access', async () => requestMicrophoneAccess({
    platform,
    systemPreferences,
  }));
  ipcMain.handle('accessibility:get-access-status', async () => getAccessibilityAccessStatus({
    platform,
    systemPreferences,
  }));
  ipcMain.handle('accessibility:request-access', async () => requestAccessibilityAccess({
    platform,
    systemPreferences,
  }));
  ipcMain.handle('accessibility:open-settings', async () => {
    const result = await openMacPrivacySettings([
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
      'x-apple.systempreferences:com.apple.preference.security',
    ], {
      platform,
      shell,
    });
    // Accessibility also unlocks fn shortcuts; watch so they start working once allowed.
    if (inputMonitoringMonitor) void inputMonitoringMonitor.watch();
    return result;
  });
  ipcMain.handle('fn-listener:get-access-status', async () => getFnListenerAccessStatus({
    platform,
    runNativeFnKeyHelperAvailabilityProbe,
  }));
  ipcMain.handle('input-monitoring:get-access-status', async () => getInputMonitoringAccessStatus({
    platform,
    runNativeFnKeyHelperPermissionCommand,
  }));
  ipcMain.handle('input-monitoring:request-access', async () => requestInputMonitoringAccess({
    platform,
    runNativeFnKeyHelperPermissionCommand,
  }));
  ipcMain.handle('input-monitoring:open-settings', async () => {
    const result = await openMacPrivacySettings([
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent',
      'x-apple.systempreferences:com.apple.preference.security',
    ], {
      platform,
      shell,
    });
    // Watch while the user is in System Settings so fn starts working as soon as they allow it.
    if (inputMonitoringMonitor) void inputMonitoringMonitor.watch();
    return result;
  });
  ipcMain.handle('input-monitoring:get-state', async () => (
    inputMonitoringMonitor ? inputMonitoringMonitor.getState() : { status: 'unknown' }
  ));
  ipcMain.handle('permissions:get-host-app', async () => (
    inputMonitoringMonitor ? inputMonitoringMonitor.getHost() : { hostApp: 'Escribolt', isDevelopment: false }
  ));
  ipcMain.handle('input-monitoring:recheck', async () => (
    inputMonitoringMonitor ? inputMonitoringMonitor.check() : { status: 'unknown' }
  ));
  ipcMain.handle('microphone:open-settings', async () => openMacPrivacySettings([
    'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    'x-apple.systempreferences:com.apple.preference.security',
  ], {
    platform,
    shell,
  }));
  ipcMain.handle('screen:get-access-status', async (_event, options = {}) => getScreenAccessStatus(options, {
    platform,
    resolveNativeMacLoopbackHelperPath,
    runNativeMacSystemAudioPermissionPreflight,
    runNativeMacSystemAudioPermissionProbe,
    getNativeMacSystemAudioPermissionStatus,
    experimentalElectronLoopbackEnabled,
    getScreenCapturePermissionStatus,
  }));
  ipcMain.handle('screen:request-access', async () => requestScreenAccess({
    platform,
    resolveNativeMacLoopbackHelperPath,
    runNativeMacSystemAudioPermissionProbe,
    experimentalElectronLoopbackEnabled,
    desktopCapturer,
    getScreenCapturePermissionStatus,
  }));
  ipcMain.handle('screen:open-settings', async () => openMacPrivacySettings([
    'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    'x-apple.systempreferences:com.apple.preference.security',
  ], {
    platform,
    shell,
  }));
}

module.exports = {
  getAccessibilityAccessStatus,
  getFnListenerAccessStatus,
  getInputMonitoringAccessStatus,
  getMicrophoneAccessStatus,
  getScreenAccessStatus,
  normalizeMediaAccessStatus,
  openMacPrivacySettings,
  registerPermissionsIpc,
  requestAccessibilityAccess,
  requestInputMonitoringAccess,
  requestMicrophoneAccess,
  requestScreenAccess,
};
