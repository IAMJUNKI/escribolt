const fs = require('fs');
const path = require('path');
const { spawn: defaultSpawn } = require('child_process');

function getNativeMacFnKeyHelperCandidates({
  explicitPath = '',
  appDir = __dirname,
  resourcesPath = process.resourcesPath,
} = {}) {
  const candidates = [];
  if (explicitPath) {
    candidates.push(path.resolve(explicitPath));
  }
  const devCandidate = path.resolve(appDir, '..', 'native', 'macos-fn-key-helper', 'bin', 'macos-fn-key-helper');
  candidates.push(devCandidate);
  if (resourcesPath) {
    const packagedCandidate = path.resolve(resourcesPath, 'native', 'macos-fn-key-helper', 'bin', 'macos-fn-key-helper');
    candidates.push(packagedCandidate);
  }
  return Array.from(new Set(candidates));
}

function resolveNativeMacFnKeyHelperPath(options = {}) {
  const candidates = getNativeMacFnKeyHelperCandidates(options);
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    } catch (_error) {
      // Ignore fs races and continue.
    }
  }
  return '';
}

function runNativeFnKeyHelperPermissionCommand(args = [], {
  platform = process.platform,
  resolveNativeMacFnKeyHelperPath: resolveHelperPath = resolveNativeMacFnKeyHelperPath,
  spawn = defaultSpawn,
  timeoutMs = 30000,
} = {}) {
  return new Promise((resolve) => {
    if (platform !== 'darwin') {
      resolve({ status: 'granted', granted: true, canRequest: false, platform });
      return;
    }

    const helperPath = resolveHelperPath();
    if (!helperPath) {
      resolve({
        status: 'unknown',
        granted: false,
        canRequest: false,
        platform,
        message: 'Native Fn key helper binary not found. Build it with npm run build:mac-fn-key-helper.',
      });
      return;
    }

    let stdoutText = '';
    let stderrText = '';
    let settled = false;
    const child = spawn(helperPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(payload);
    };

    const timeout = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch (_error) {}
      finish({
        status: 'unknown',
        granted: false,
        canRequest: true,
        platform,
        message: 'Input Monitoring permission check timed out.',
      });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdoutText += String(chunk || '');
    });

    child.stderr.on('data', (chunk) => {
      stderrText += String(chunk || '');
    });

    child.once('error', (error) => {
      finish({
        status: 'unknown',
        granted: false,
        canRequest: false,
        platform,
        message: error && error.message ? error.message : 'Failed to launch Fn key helper.',
      });
    });

    child.once('exit', (code) => {
      const stdoutLines = stdoutText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      let status = code === 0 ? 'granted' : 'denied';
      for (const line of stdoutLines) {
        try {
          const parsed = JSON.parse(line);
          if (parsed && parsed.permission === 'input-monitoring' && typeof parsed.status === 'string') {
            status = parsed.status.trim().toLowerCase() || status;
            break;
          }
        } catch (_error) {
          // Ignore non-JSON helper output.
        }
      }
      const message = stderrText.trim();
      finish({
        status,
        granted: status === 'granted',
        canRequest: true,
        platform,
        message,
      });
    });
  });
}

function runNativeFnKeyHelperAvailabilityProbe({
  platform = process.platform,
  fnKeyHelperAvailable = false,
  fnKeyHelperProcess = null,
  resolveNativeMacFnKeyHelperPath: resolveHelperPath = resolveNativeMacFnKeyHelperPath,
  spawn = defaultSpawn,
  timeoutMs = 8000,
} = {}) {
  return new Promise((resolve) => {
    if (platform !== 'darwin') {
      resolve({ status: 'granted', granted: true, canRequestInputMonitoring: false, platform });
      return;
    }

    if (fnKeyHelperAvailable && fnKeyHelperProcess) {
      resolve({ status: 'granted', granted: true, canRequestInputMonitoring: true, platform });
      return;
    }

    const helperPath = resolveHelperPath();
    if (!helperPath) {
      resolve({
        status: 'unknown',
        granted: false,
        canRequestInputMonitoring: false,
        platform,
        message: 'Native Fn key helper binary not found. Build it with npm run build:mac-fn-key-helper.',
      });
      return;
    }

    let stdoutText = '';
    let stderrText = '';
    let settled = false;
    const child = spawn(helperPath, ['--probe-event-tap'], { stdio: ['ignore', 'pipe', 'pipe'] });

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(payload);
    };

    const timeout = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch (_error) {}
      finish({
        status: 'unknown',
        granted: false,
        canRequestInputMonitoring: true,
        platform,
        message: 'Fn/Globe listener check timed out.',
      });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdoutText += String(chunk || '');
    });

    child.stderr.on('data', (chunk) => {
      stderrText += String(chunk || '');
    });

    child.once('error', (error) => {
      finish({
        status: 'unknown',
        granted: false,
        canRequestInputMonitoring: false,
        platform,
        message: error && error.message ? error.message : 'Failed to launch Fn key helper.',
      });
    });

    child.once('exit', (code) => {
      const stdoutLines = stdoutText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const stderrLines = stderrText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      let status = code === 0 ? 'granted' : 'denied';
      let parsedMessage = '';
      for (const line of stdoutLines) {
        try {
          const parsed = JSON.parse(line);
          if (parsed && parsed.permission === 'fn-listener' && typeof parsed.status === 'string') {
            status = parsed.status.trim().toLowerCase() || status;
            if (typeof parsed.message === 'string') {
              parsedMessage = parsed.message;
            }
            break;
          }
        } catch (_error) {
          // Ignore non-JSON helper output.
        }
      }
      for (const line of stderrLines) {
        try {
          const parsed = JSON.parse(line);
          if (parsed && typeof parsed.message === 'string') {
            parsedMessage = parsed.message;
            break;
          }
        } catch (_error) {
          if (!parsedMessage) {
            parsedMessage = line;
          }
        }
      }
      const message = parsedMessage || stderrText.trim();
      finish({
        status,
        granted: status === 'granted',
        canRequestInputMonitoring: true,
        platform,
        message,
      });
    });
  });
}

function stopFnKeyHelper({
  clearFnHoldTimer = () => {},
  fnShortcutState = {},
  getFnKeyHelperProcess = () => null,
  setFnKeyHelperProcess = () => {},
  setFnKeyHelperAvailable = () => {},
  setFnKeyHelperStopping = () => {},
} = {}) {
  clearFnHoldTimer();
  fnShortcutState.isFnDown = false;
  fnShortcutState.fnDownStartedAtMs = 0;
  const fnKeyHelperProcess = getFnKeyHelperProcess();
  if (!fnKeyHelperProcess) {
    setFnKeyHelperAvailable(false);
    return;
  }
  setFnKeyHelperStopping(true);
  try {
    fnKeyHelperProcess.kill('SIGTERM');
  } catch (_error) {}
  setFnKeyHelperProcess(null);
  setFnKeyHelperAvailable(false);
}

function handleFnKeyHelperJsonLine(rawLine = '', {
  setFnKeyHelperAvailable = () => {},
  setFnKeyHelperLastError = () => {},
  handleFnShortcutEvent = () => {},
} = {}) {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (_error) {
    return;
  }

  if (parsed.type === 'status') {
    if (parsed.status === 'ready') {
      setFnKeyHelperAvailable(true);
      setFnKeyHelperLastError('');
    }
    if (parsed.status === 'error') {
      setFnKeyHelperAvailable(false);
      setFnKeyHelperLastError(typeof parsed.message === 'string'
        ? parsed.message
        : 'Unknown fn helper runtime error');
    }
    return;
  }

  if (parsed.type === 'event' && typeof parsed.event === 'string') {
    handleFnShortcutEvent(parsed.event, parsed);
  }
}

function startFnKeyHelper({
  platform = process.platform,
  fnKeyHelperDisabledForSession = false,
  setFnKeyHelperDisabledForSession = () => {},
  getFnKeyHelperProcess = () => null,
  setFnKeyHelperProcess = () => {},
  setFnKeyHelperAvailable = () => {},
  getFnKeyHelperLastError = () => '',
  setFnKeyHelperLastError = () => {},
  getFnKeyHelperStopping = () => false,
  setFnKeyHelperStopping = () => {},
  systemPreferences,
  resolveNativeMacFnKeyHelperPath: resolveHelperPath = resolveNativeMacFnKeyHelperPath,
  stopFnKeyHelper: stopHelper = () => {},
  handleFnKeyHelperJsonLine: handleHelperLine = () => {},
  spawn = defaultSpawn,
  logger = console,
  getSettings = () => null,
  normalizeShortcutSettings = (shortcuts) => shortcuts || {},
  registerVoiceShortcuts = () => {},
  sendUiSettingsUpdated = () => {},
} = {}) {
  if (platform !== 'darwin') {
    const reason = 'Fn/Globe global listening is only supported on macOS.';
    setFnKeyHelperAvailable(false);
    setFnKeyHelperLastError(reason);
    return { ok: false, reason };
  }
  if (fnKeyHelperDisabledForSession) {
    try {
      const isTrusted = systemPreferences && systemPreferences.isTrustedAccessibilityClient(false);
      if (isTrusted) {
        setFnKeyHelperDisabledForSession(false);
        fnKeyHelperDisabledForSession = false;
      }
    } catch (_error) {}
    if (fnKeyHelperDisabledForSession) {
      const reason = getFnKeyHelperLastError() || 'Fn key helper was disabled for this session after an unexpected exit.';
      setFnKeyHelperAvailable(false);
      setFnKeyHelperLastError(reason);
      return { ok: false, reason };
    }
  }

  const helperPath = resolveHelperPath();
  if (!helperPath) {
    const reason = 'Native Fn key helper binary not found. Build it with npm run build:mac-fn-key-helper.';
    setFnKeyHelperAvailable(false);
    setFnKeyHelperLastError(reason);
    return { ok: false, reason };
  }

  stopHelper();

  try {
    const child = spawn(helperPath, [], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    setFnKeyHelperProcess(child);
    setFnKeyHelperAvailable(true);
    setFnKeyHelperLastError('');
    setFnKeyHelperStopping(false);
    setFnKeyHelperDisabledForSession(false);

    let stdoutBuffer = '';
    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString();
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop() || '';
      lines.forEach((line) => handleHelperLine(line));
    });

    let stderrBuffer = '';
    child.stderr.on('data', (chunk) => {
      stderrBuffer += chunk.toString();
      const lines = stderrBuffer.split('\n');
      stderrBuffer = lines.pop() || '';
      lines.forEach((line) => {
        const clean = line.trim();
        if (clean) {
          setFnKeyHelperLastError(clean);
          logger.warn(`[fn-key-helper] ${clean}`);
        }
      });
    });

    child.on('exit', () => {
      if (getFnKeyHelperProcess() !== child) {
        return;
      }
      setFnKeyHelperProcess(null);
      setFnKeyHelperAvailable(false);
      if (getFnKeyHelperStopping()) {
        setFnKeyHelperStopping(false);
        return;
      }
      setFnKeyHelperDisabledForSession(true);
      if (!getFnKeyHelperLastError()) {
        setFnKeyHelperLastError('Fn key helper exited unexpectedly.');
      }
      const settings = getSettings();
      if (settings && settings.shortcuts) {
        const normalizedShortcuts = normalizeShortcutSettings(settings.shortcuts);
        const fnNeeded = normalizedShortcuts.dictationHoldPreset === 'fn_hold'
          || normalizedShortcuts.dictationHandsFreePreset === 'fn_space_toggle'
          || normalizedShortcuts.quickNotePreset === 'fn_n_toggle'
          || normalizedShortcuts.recordModePreset === 'fn_r_toggle';
        if (!fnNeeded) {
          return;
        }
        registerVoiceShortcuts(settings.shortcuts);
        sendUiSettingsUpdated();
      }
    });

    child.on('error', (error) => {
      if (getFnKeyHelperProcess() !== child) {
        return;
      }
      setFnKeyHelperProcess(null);
      setFnKeyHelperAvailable(false);
      setFnKeyHelperLastError(error && error.message ? error.message : 'Failed to start fn key helper process.');
    });

    return { ok: true, reason: '' };
  } catch (error) {
    const reason = error && error.message ? error.message : 'Failed to start fn key helper process.';
    setFnKeyHelperProcess(null);
    setFnKeyHelperAvailable(false);
    setFnKeyHelperLastError(reason);
    return { ok: false, reason };
  }
}

function createFnKeyHelperController({
  explicitPath = '',
  appDir = __dirname,
  resourcesPath = process.resourcesPath,
  platform = process.platform,
  spawn = defaultSpawn,
  systemPreferences,
  clearFnHoldTimer = () => {},
  fnShortcutState = {},
  handleFnShortcutEvent = () => {},
  logger = console,
  getSettings = () => null,
  normalizeShortcutSettings = (shortcuts) => shortcuts || {},
  registerVoiceShortcuts = () => {},
  sendUiSettingsUpdated = () => {},
} = {}) {
  let fnKeyHelperProcess = null;
  let fnKeyHelperAvailable = false;
  let fnKeyHelperLastError = '';
  let fnKeyHelperStopping = false;
  let fnKeyHelperDisabledForSession = false;

  function controllerGetNativeMacFnKeyHelperCandidates() {
    return getNativeMacFnKeyHelperCandidates({
      explicitPath,
      appDir,
      resourcesPath,
    });
  }

  function controllerResolveNativeMacFnKeyHelperPath() {
    return resolveNativeMacFnKeyHelperPath({
      explicitPath,
      appDir,
      resourcesPath,
    });
  }

  function controllerRunNativeFnKeyHelperPermissionCommand(args = []) {
    return runNativeFnKeyHelperPermissionCommand(args, {
      platform,
      resolveNativeMacFnKeyHelperPath: controllerResolveNativeMacFnKeyHelperPath,
      spawn,
    });
  }

  function controllerRunNativeFnKeyHelperAvailabilityProbe() {
    return runNativeFnKeyHelperAvailabilityProbe({
      platform,
      fnKeyHelperAvailable,
      fnKeyHelperProcess,
      resolveNativeMacFnKeyHelperPath: controllerResolveNativeMacFnKeyHelperPath,
      spawn,
    });
  }

  function controllerStopFnKeyHelper() {
    return stopFnKeyHelper({
      clearFnHoldTimer,
      fnShortcutState,
      getFnKeyHelperProcess: () => fnKeyHelperProcess,
      setFnKeyHelperProcess: (nextProcess) => { fnKeyHelperProcess = nextProcess; },
      setFnKeyHelperAvailable: (nextAvailable) => { fnKeyHelperAvailable = nextAvailable; },
      setFnKeyHelperStopping: (nextStopping) => { fnKeyHelperStopping = nextStopping; },
    });
  }

  function controllerHandleFnKeyHelperJsonLine(rawLine = '') {
    return handleFnKeyHelperJsonLine(rawLine, {
      setFnKeyHelperAvailable: (nextAvailable) => { fnKeyHelperAvailable = nextAvailable; },
      setFnKeyHelperLastError: (nextError) => { fnKeyHelperLastError = nextError; },
      handleFnShortcutEvent,
    });
  }

  function controllerStartFnKeyHelper() {
    return startFnKeyHelper({
      platform,
      fnKeyHelperDisabledForSession,
      setFnKeyHelperDisabledForSession: (nextDisabled) => { fnKeyHelperDisabledForSession = nextDisabled; },
      getFnKeyHelperProcess: () => fnKeyHelperProcess,
      setFnKeyHelperProcess: (nextProcess) => { fnKeyHelperProcess = nextProcess; },
      setFnKeyHelperAvailable: (nextAvailable) => { fnKeyHelperAvailable = nextAvailable; },
      getFnKeyHelperLastError: () => fnKeyHelperLastError,
      setFnKeyHelperLastError: (nextError) => { fnKeyHelperLastError = nextError; },
      getFnKeyHelperStopping: () => fnKeyHelperStopping,
      setFnKeyHelperStopping: (nextStopping) => { fnKeyHelperStopping = nextStopping; },
      systemPreferences,
      resolveNativeMacFnKeyHelperPath: controllerResolveNativeMacFnKeyHelperPath,
      stopFnKeyHelper: controllerStopFnKeyHelper,
      handleFnKeyHelperJsonLine: controllerHandleFnKeyHelperJsonLine,
      spawn,
      logger,
      getSettings,
      normalizeShortcutSettings,
      registerVoiceShortcuts,
      sendUiSettingsUpdated,
    });
  }

  return {
    getFnKeyHelperAvailable: () => fnKeyHelperAvailable,
    getFnKeyHelperLastError: () => fnKeyHelperLastError,
    getNativeMacFnKeyHelperCandidates: controllerGetNativeMacFnKeyHelperCandidates,
    handleFnKeyHelperJsonLine: controllerHandleFnKeyHelperJsonLine,
    resolveNativeMacFnKeyHelperPath: controllerResolveNativeMacFnKeyHelperPath,
    runNativeFnKeyHelperAvailabilityProbe: controllerRunNativeFnKeyHelperAvailabilityProbe,
    runNativeFnKeyHelperPermissionCommand: controllerRunNativeFnKeyHelperPermissionCommand,
    setFnKeyHelperDisabledForSession: (nextDisabled) => { fnKeyHelperDisabledForSession = nextDisabled; },
    startFnKeyHelper: controllerStartFnKeyHelper,
    stopFnKeyHelper: controllerStopFnKeyHelper,
  };
}

module.exports = {
  createFnKeyHelperController,
  getNativeMacFnKeyHelperCandidates,
  handleFnKeyHelperJsonLine,
  resolveNativeMacFnKeyHelperPath,
  runNativeFnKeyHelperAvailabilityProbe,
  runNativeFnKeyHelperPermissionCommand,
  startFnKeyHelper,
  stopFnKeyHelper,
};
