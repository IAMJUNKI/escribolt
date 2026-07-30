const fs = require('fs');
const path = require('path');

function getNativeMacLoopbackHelperCandidates({
  explicitPath = '',
  appDir = __dirname,
  resourcesPath = process.resourcesPath,
} = {}) {
  const candidates = [];
  if (explicitPath) {
    candidates.push(path.resolve(explicitPath));
  }

  const devCandidate = path.resolve(appDir, '..', 'native', 'macos-loopback-helper', 'bin', 'macos-loopback-helper');
  candidates.push(devCandidate);

  if (resourcesPath) {
    const packagedCandidate = path.resolve(resourcesPath, 'native', 'macos-loopback-helper', 'bin', 'macos-loopback-helper');
    candidates.push(packagedCandidate);
  }

  return Array.from(new Set(candidates));
}

function resolveNativeMacLoopbackHelperPath(options = {}) {
  const candidates = getNativeMacLoopbackHelperCandidates(options);
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    } catch (_error) {
      // Ignore fs errors and keep checking candidates.
    }
  }
  return '';
}

function buildRecordModeRuntimeDiagnostics({
  platform = process.platform,
  electronVersion = 'unknown',
  chromeVersion = 'unknown',
  featureFlags = '',
  experimentalElectronLoopbackEnabled = false,
  nativeMacLoopbackHelperPath = '',
  loopbackHandlerAvailable = false,
} = {}) {
  const electronMajor = Number.parseInt(String(electronVersion).split('.')[0], 10);
  return {
    platform,
    electronVersion,
    chromeVersion,
    electronMajor: Number.isFinite(electronMajor) ? electronMajor : null,
    featureFlags,
    experimentalElectronLoopbackEnabled,
    nativeMacLoopbackHelperPath,
    nativeMacLoopbackHelperAvailable: !!nativeMacLoopbackHelperPath,
    loopbackHandlerAvailable: !!loopbackHandlerAvailable,
  };
}

function getScreenCapturePermissionStatus({
  platform = process.platform,
  experimentalElectronLoopbackEnabled = false,
  systemPreferences = null,
} = {}) {
  if (platform !== 'darwin') {
    return 'not-applicable';
  }
  if (!experimentalElectronLoopbackEnabled) {
    return 'not-used';
  }
  if (!systemPreferences || typeof systemPreferences.getMediaAccessStatus !== 'function') {
    return 'unknown';
  }
  try {
    return systemPreferences.getMediaAccessStatus('screen');
  } catch (_error) {
    return 'unknown';
  }
}

function getNativeMacSystemAudioPermissionStatus({
  platform = process.platform,
  permissionState = {},
} = {}) {
  if (platform !== 'darwin') {
    return {
      status: 'granted',
      granted: true,
      canRequest: false,
      platform,
      service: 'system-audio',
    };
  }

  return {
    status: permissionState.status || 'unknown',
    granted: permissionState.status === 'granted',
    canRequest: true,
    platform,
    service: 'system-audio',
    message: permissionState.message || '',
    requestedAt: permissionState.requestedAt || 0,
    checkedAt: permissionState.checkedAt || 0,
  };
}

function parseHelperJsonLine(text = '') {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      return JSON.parse(lines[index]);
    } catch (_error) {
      // Keep searching for a JSON status line.
    }
  }
  return null;
}

async function runNativeMacSystemAudioPermissionPreflight({
  timeoutMs = 5000,
  platform = process.platform,
} = {}, {
  spawn,
  permissionState = {},
  resolveHelperPath = resolveNativeMacLoopbackHelperPath,
  logger = console,
} = {}) {
  if (platform !== 'darwin') {
    return getNativeMacSystemAudioPermissionStatus({ platform, permissionState });
  }

  const helperPath = resolveHelperPath();
  if (!helperPath) {
    const message = 'Native macOS loopback helper binary not found.';
    permissionState.status = 'unknown';
    permissionState.message = message;
    permissionState.checkedAt = Date.now();
    return {
      ...getNativeMacSystemAudioPermissionStatus({ platform, permissionState }),
      canRequest: false,
      message,
    };
  }

  let stdoutText = '';
  let stderrText = '';

  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const helperProcess = spawn(helperPath, ['--preflight-system-audio'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const finish = (handler) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        handler();
      };

      const timeout = setTimeout(() => {
        try {
          helperProcess.kill('SIGTERM');
        } catch (_error) {
          // Ignore kill failures; the promise rejects below.
        }
        finish(() => reject(new Error('System audio permission preflight timed out.')));
      }, timeoutMs);

      helperProcess.stdout.on('data', (chunk) => {
        stdoutText += String(chunk || '');
      });

      helperProcess.stderr.on('data', (chunk) => {
        stderrText += String(chunk || '');
      });

      helperProcess.once('error', (error) => {
        finish(() => reject(new Error(`Failed to launch native helper: ${error.message}`)));
      });

      helperProcess.once('exit', (code, signal) => {
        if (code === 0) {
          finish(resolve);
          return;
        }
        const payload = parseHelperJsonLine(stderrText) || parseHelperJsonLine(stdoutText);
        const message = payload && typeof payload.message === 'string' && payload.message.trim()
          ? payload.message.trim()
          : `Native helper preflight exited before permission status was read (code=${code}, signal=${signal || 'none'}).`;
        finish(() => reject(new Error(message)));
      });
    });

    const payload = parseHelperJsonLine(stdoutText) || parseHelperJsonLine(stderrText) || {};
    const status = typeof payload.status === 'string' && payload.status.trim()
      ? payload.status.trim()
      : (payload.granted === true ? 'granted' : 'unknown');
    permissionState.status = status;
    permissionState.message = payload.message || '';
    permissionState.checkedAt = Date.now();
    return getNativeMacSystemAudioPermissionStatus({ platform, permissionState });
  } catch (error) {
    const message = error && error.message ? error.message : 'System audio permission preflight failed.';
    permissionState.status = 'unknown';
    permissionState.message = message;
    permissionState.checkedAt = Date.now();
    logger.warn(`[permissions][system-audio] preflight failed: ${message}`);
    return getNativeMacSystemAudioPermissionStatus({ platform, permissionState });
  }
}

async function runNativeMacSystemAudioPermissionProbe({
  timeoutMs = 60000,
  platform = process.platform,
} = {}, {
  crypto,
  spawn,
  tempDir,
  permissionState,
  deleteFileIfExists,
  resolveHelperPath = resolveNativeMacLoopbackHelperPath,
  logger = console,
} = {}) {
  if (platform !== 'darwin') {
    return getNativeMacSystemAudioPermissionStatus({ platform, permissionState });
  }

  const helperPath = resolveHelperPath();
  if (!helperPath) {
    const message = 'Native macOS loopback helper binary not found.';
    permissionState.status = 'unknown';
    permissionState.message = message;
    permissionState.checkedAt = Date.now();
    return {
      ...getNativeMacSystemAudioPermissionStatus({ platform, permissionState }),
      canRequest: false,
      message,
    };
  }

  const probeId = crypto.randomUUID();
  const probeOutputPath = path.join(tempDir, `escribolt-system-audio-permission-${probeId}.m4a`);
  permissionState.requestedAt = Date.now();
  permissionState.checkedAt = 0;
  permissionState.message = '';

  let stdoutText = '';
  let stderrText = '';

  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const helperProcess = spawn(helperPath, ['--probe', '--output', probeOutputPath], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const finish = (handler) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        handler();
      };

      const timeout = setTimeout(() => {
        try {
          helperProcess.kill('SIGTERM');
        } catch (_error) {
          // Ignore kill failures; the promise rejects below.
        }
        finish(() => reject(new Error('System audio permission prompt timed out.')));
      }, timeoutMs);

      helperProcess.stdout.on('data', (chunk) => {
        stdoutText += String(chunk || '');
      });

      helperProcess.stderr.on('data', (chunk) => {
        stderrText += String(chunk || '');
      });

      helperProcess.once('error', (error) => {
        finish(() => reject(new Error(`Failed to launch native helper: ${error.message}`)));
      });

      helperProcess.once('exit', (code, signal) => {
        if (code === 0) {
          finish(resolve);
          return;
        }
        const stderrLines = stderrText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        let message = stderrLines.join(' ');
        for (const line of stderrLines) {
          try {
            const payload = JSON.parse(line);
            if (payload && typeof payload.message === 'string' && payload.message.trim()) {
              message = payload.message.trim();
              break;
            }
          } catch (_error) {
            // Keep the raw stderr text.
          }
        }
        if (!message) {
          message = `Native helper exited before system audio permission was granted (code=${code}, signal=${signal || 'none'}).`;
        }
        finish(() => reject(new Error(message)));
      });
    });

    permissionState.status = 'granted';
    permissionState.message = '';
    permissionState.checkedAt = Date.now();
    if (stdoutText.trim()) {
      logger.log(`[permissions][system-audio] probe succeeded: ${stdoutText.trim()}`);
    }
    return getNativeMacSystemAudioPermissionStatus({ platform, permissionState });
  } catch (error) {
    const message = error && error.message ? error.message : 'System audio permission was not granted.';
    permissionState.status = /timed out/i.test(message) ? 'not-determined' : 'denied';
    permissionState.message = message;
    permissionState.checkedAt = Date.now();
    logger.warn(`[permissions][system-audio] probe failed: ${message}`);
    return getNativeMacSystemAudioPermissionStatus({ platform, permissionState });
  } finally {
    await deleteFileIfExists(probeOutputPath);
  }
}

async function createNativeRecordModeSession(options = {}, {
  platform = process.platform,
  crypto,
  spawn,
  tempDir,
  recordModeSessions,
  handleNativeHelperStdoutLine,
  stopNativeHelperProcess,
  deleteFileIfExists,
  resolveHelperPath = resolveNativeMacLoopbackHelperPath,
  logger = console,
} = {}) {
  if (platform !== 'darwin') {
    throw new Error('Native ScreenCaptureKit helper is only supported on macOS.');
  }

  const helperPath = resolveHelperPath();
  if (!helperPath) {
    throw new Error('Native macOS loopback helper binary not found. Build it with npm run build:mac-loopback-helper.');
  }

  const sessionId = crypto.randomUUID();
  const captureMic = options && Object.prototype.hasOwnProperty.call(options, 'captureMic')
    ? !!options.captureMic
    : true;
  const rawSystemInputPath = path.join(tempDir, `escribolt-record-${sessionId}-native-system.m4a`);
  const rawMicInputPath = captureMic ? path.join(tempDir, `escribolt-record-${sessionId}-native-mic.m4a`) : '';
  const processedSystemWavPath = path.join(tempDir, `escribolt-record-${sessionId}-system-processed.wav`);
  const processedMicWavPath = captureMic ? path.join(tempDir, `escribolt-record-${sessionId}-mic-processed.wav`) : '';

  [rawSystemInputPath, rawMicInputPath, processedSystemWavPath, processedMicWavPath].forEach((filePath) => {
    if (!filePath) return;
    try {
      fs.unlinkSync(filePath);
    } catch (_error) {
      // Ignore missing file.
    }
  });

  const helperArguments = ['--output', rawSystemInputPath];
  if (captureMic && rawMicInputPath) {
    helperArguments.push('--output-mic', rawMicInputPath);
  }

  const helperProcess = spawn(helperPath, helperArguments, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const session = {
    id: sessionId,
    captureEngine: 'native-helper',
    rawInputPath: rawSystemInputPath,
    rawSystemInputPath,
    rawMicInputPath,
    processedWavPath: processedSystemWavPath,
    processedSystemWavPath,
    processedMicWavPath,
    captureMicRequested: captureMic,
    startedAt: Date.now(),
    chunkCount: 0,
    totalBytes: 0,
    systemBytes: 0,
    microphoneBytes: 0,
    helperProcess,
    helperExited: false,
    helperExitCode: null,
    helperExitSignal: null,
    helperStdoutBuffer: '',
    nativeStartup: null,
  };

  recordModeSessions.set(sessionId, session);

  helperProcess.stdout.on('data', (chunk) => {
    const chunkText = String(chunk || '');
    if (!chunkText) {
      return;
    }

    session.helperStdoutBuffer += chunkText;
    const lines = session.helperStdoutBuffer.split(/\r?\n/);
    session.helperStdoutBuffer = lines.pop() || '';

    lines.forEach((line) => {
      handleNativeHelperStdoutLine(line, session);
    });
  });

  helperProcess.stderr.on('data', (chunk) => {
    const line = String(chunk || '').trim();
    if (line) {
      logger.error(`[record-mode][native-helper][stderr] ${line}`);
    }
  });

  helperProcess.on('exit', (code, signal) => {
    session.helperExited = true;
    session.helperExitCode = code;
    session.helperExitSignal = signal || null;
  });

  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const finishResolve = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const finishReject = (error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

      const startupTimer = setTimeout(() => {
        if (session.helperExited) {
          finishReject(new Error(`Native helper exited early (code=${session.helperExitCode}, signal=${session.helperExitSignal || 'none'})`));
          return;
        }
        finishResolve();
      }, 700);

      helperProcess.once('error', (error) => {
        clearTimeout(startupTimer);
        finishReject(new Error(`Failed to launch native helper: ${error.message}`));
      });

      helperProcess.once('exit', () => {
        clearTimeout(startupTimer);
        finishReject(new Error(`Native helper exited before capture started (code=${session.helperExitCode}, signal=${session.helperExitSignal || 'none'})`));
      });
    });
  } catch (error) {
    await stopNativeHelperProcess(session, { forceKill: true });
    await deleteFileIfExists(rawSystemInputPath);
    await deleteFileIfExists(rawMicInputPath);
    await deleteFileIfExists(processedSystemWavPath);
    await deleteFileIfExists(processedMicWavPath);
    recordModeSessions.delete(sessionId);
    throw error;
  }

  return {
    sessionId,
    startedAt: session.startedAt,
    captureEngine: session.captureEngine,
  };
}

function initializeDisplayMediaLoopbackHandler({
  enabled = false,
  session = null,
  desktopCapturer = null,
  useSystemScreenPicker = false,
  logger = console,
} = {}) {
  if (!enabled) {
    logger.log('[record-mode] Electron display-media loopback handler disabled; using native audio-only helper when available.');
    return false;
  }
  if (!session || !session.defaultSession || typeof session.defaultSession.setDisplayMediaRequestHandler !== 'function') {
    logger.warn('[record-mode] setDisplayMediaRequestHandler is not available in this Electron build.');
    return false;
  }

  const handler = async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        fetchWindowIcons: false,
        thumbnailSize: { width: 0, height: 0 },
      });
      const source = sources[0];
      if (!source) {
        callback({});
        return;
      }
      callback({
        video: source,
        audio: 'loopback',
      });
    } catch (error) {
      logger.error('[record-mode] display media request handler failed:', error.message);
      callback({});
    }
  };

  if (useSystemScreenPicker) {
    try {
      session.defaultSession.setDisplayMediaRequestHandler(handler, { useSystemPicker: true });
    } catch (error) {
      logger.warn('[record-mode] useSystemPicker option is not supported in this Electron build:', error.message);
      session.defaultSession.setDisplayMediaRequestHandler(handler);
    }
  } else {
    session.defaultSession.setDisplayMediaRequestHandler(handler);
  }
  return true;
}

function createNativeMacAudioController({
  explicitPath = '',
  appDir = __dirname,
  resourcesPath = process.resourcesPath,
  platform = process.platform,
  systemPreferences = null,
  session = null,
  desktopCapturer = null,
  experimentalElectronLoopbackEnabled = false,
  useSystemScreenPicker = false,
  featureFlags = '',
  getElectronVersion = () => 'unknown',
  getChromeVersion = () => 'unknown',
  logger = console,
} = {}) {
  function controllerGetNativeMacLoopbackHelperCandidates() {
    return getNativeMacLoopbackHelperCandidates({
      explicitPath,
      appDir,
      resourcesPath,
    });
  }

  function controllerResolveNativeMacLoopbackHelperPath() {
    return resolveNativeMacLoopbackHelperPath({
      explicitPath,
      appDir,
      resourcesPath,
    });
  }

  function controllerGetScreenCapturePermissionStatus() {
    return getScreenCapturePermissionStatus({
      platform,
      experimentalElectronLoopbackEnabled,
      systemPreferences,
    });
  }

  function controllerGetRecordModeRuntimeDiagnostics() {
    return buildRecordModeRuntimeDiagnostics({
      platform,
      electronVersion: getElectronVersion(),
      chromeVersion: getChromeVersion(),
      featureFlags,
      experimentalElectronLoopbackEnabled,
      nativeMacLoopbackHelperPath: controllerResolveNativeMacLoopbackHelperPath(),
      loopbackHandlerAvailable: !!(session && session.defaultSession
        && typeof session.defaultSession.setDisplayMediaRequestHandler === 'function'),
    });
  }

  function controllerInitializeDisplayMediaLoopbackHandler() {
    const didInitialize = initializeDisplayMediaLoopbackHandler({
      enabled: experimentalElectronLoopbackEnabled,
      session,
      desktopCapturer,
      useSystemScreenPicker,
      logger,
    });
    if (didInitialize) {
      const diagnostics = controllerGetRecordModeRuntimeDiagnostics();
      logger.log(`[record-mode] Loopback handler initialized (Electron ${diagnostics.electronVersion}, Chromium ${diagnostics.chromeVersion}, systemPicker=${useSystemScreenPicker ? 'on' : 'off'})`);
    }
    return didInitialize;
  }

  return {
    getNativeMacLoopbackHelperCandidates: controllerGetNativeMacLoopbackHelperCandidates,
    getRecordModeRuntimeDiagnostics: controllerGetRecordModeRuntimeDiagnostics,
    getScreenCapturePermissionStatus: controllerGetScreenCapturePermissionStatus,
    initializeDisplayMediaLoopbackHandler: controllerInitializeDisplayMediaLoopbackHandler,
    resolveNativeMacLoopbackHelperPath: controllerResolveNativeMacLoopbackHelperPath,
  };
}

module.exports = {
  buildRecordModeRuntimeDiagnostics,
  createNativeMacAudioController,
  createNativeRecordModeSession,
  getNativeMacSystemAudioPermissionStatus,
  getScreenCapturePermissionStatus,
  initializeDisplayMediaLoopbackHandler,
  getNativeMacLoopbackHelperCandidates,
  resolveNativeMacLoopbackHelperPath,
  runNativeMacSystemAudioPermissionPreflight,
  runNativeMacSystemAudioPermissionProbe,
};
