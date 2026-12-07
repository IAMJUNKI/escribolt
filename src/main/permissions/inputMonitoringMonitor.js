// Tracks whether macOS lets the fn helper receive key events.
//
// macOS delivers key events to an event tap when the app is trusted for
// Accessibility OR allowed under Input Monitoring. Without either, the helper's
// listen-only tap is still created but never receives events, so fn shortcuts
// silently do nothing. runPreflight decides (Accessibility first, then the helper's
// Input Monitoring preflight, both attributed to the same app as the helper). This
// monitor tells the dashboard, re-checks when the user comes back from System
// Settings, and restarts the helper once access is granted.
const { execFileSync: defaultExecFileSync } = require('child_process');

const INPUT_MONITORING_STATUS_EVENT = 'input-monitoring:status-changed';
const KNOWN_STATUSES = new Set(['granted', 'denied']);

function appNameFromExecutablePath(executablePath = '') {
  const match = /\/([^/]+?)\.app(?:\/|$)/.exec(String(executablePath || ''));
  return match ? match[1] : '';
}

/**
 * In development Escribolt is started from a terminal, and macOS attributes the
 * permission to the app that owns that terminal (VS Code, Terminal, iTerm...).
 * Walk up the process tree to the nearest ancestor that lives in an .app bundle.
 */
function resolveResponsibleAppName({
  pid = process.pid,
  execPath = process.execPath,
  execFileSync = defaultExecFileSync,
} = {}) {
  let output = '';
  try {
    output = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8', timeout: 2000 });
  } catch (_error) {
    return '';
  }
  const processes = new Map();
  String(output || '').split('\n').forEach((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (match) processes.set(Number(match[1]), { ppid: Number(match[2]), comm: match[3] });
  });
  const ownApp = appNameFromExecutablePath(execPath);
  let current = processes.get(Number(pid));
  for (let depth = 0; current && depth < 40; depth += 1) {
    const parent = processes.get(current.ppid);
    if (!parent || current.ppid <= 1) break;
    const name = appNameFromExecutablePath(parent.comm);
    if (name && name !== ownApp) return name;
    current = parent;
  }
  return '';
}

function createInputMonitoringMonitor({
  platform = process.platform,
  isPackaged = true,
  appName = 'Escribolt',
  isAccessibilityTrusted = () => false,
  runPreflight = async () => ({ status: 'unknown' }),
  resolveHostApp = () => '',
  onChange = () => {},
  onGranted = () => {},
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  now = () => Date.now(),
  pollIntervalMs = 2000,
  pollWindowMs = 3 * 60 * 1000,
  logger = console,
} = {}) {
  let state = {
    status: platform === 'darwin' ? 'unknown' : 'granted',
    hostApp: appName,
    isDevelopment: !isPackaged,
    checkedAt: 0,
  };
  let inFlight = null;
  let pollTimer = null;
  let pollDeadline = 0;

  function getState() {
    return { ...state };
  }

  function stopPolling() {
    if (pollTimer) clearTimeoutFn(pollTimer);
    pollTimer = null;
    pollDeadline = 0;
  }

  let hostAppCache = isPackaged ? appName : '';

  /** The app macOS shows in Privacy & Security for us: Escribolt, or the dev terminal's app. */
  function getHost() {
    if (!hostAppCache) {
      try {
        hostAppCache = resolveHostApp() || '';
      } catch (_error) {
        hostAppCache = '';
      }
      hostAppCache = hostAppCache || 'the app you started Escribolt from';
    }
    return { hostApp: hostAppCache, isDevelopment: !isPackaged };
  }

  async function runCheck() {
    let result;
    try {
      // An Accessibility-trusted app receives key events without Input Monitoring,
      // and Accessibility is what Escribolt asks for anyway (to type dictation).
      result = isAccessibilityTrusted() ? { status: 'granted' } : await runPreflight();
    } catch (error) {
      result = { status: 'unknown', message: error && error.message };
    }
    const status = KNOWN_STATUSES.has(result && result.status) ? result.status : 'unknown';
    const previous = state.status;
    const hostApp = status === 'denied' ? getHost().hostApp : state.hostApp;
    state = { ...state, status, hostApp, checkedAt: now() };
    if (status === 'granted') stopPolling();
    if (status !== previous) {
      if (status === 'denied') {
        logger.warn(`[fn-key-access] fn shortcuts need Accessibility for ${state.hostApp} (or Input Monitoring).`);
      }
      onChange(getState());
      if (previous === 'denied' && status === 'granted') {
        try {
          onGranted(getState());
        } catch (error) {
          logger.warn('[fn-key-access] restarting fn helper failed:', error && error.message);
        }
      }
    }
    return getState();
  }

  function check() {
    if (platform !== 'darwin') return Promise.resolve(getState());
    if (!inFlight) {
      inFlight = runCheck().finally(() => { inFlight = null; });
    }
    return inFlight;
  }

  function scheduleNextPoll() {
    pollTimer = setTimeoutFn(async () => {
      pollTimer = null;
      await check();
      if (state.status !== 'granted' && pollDeadline && now() < pollDeadline) scheduleNextPoll();
      else pollDeadline = 0;
    }, pollIntervalMs);
  }

  /** Watch closely for a few minutes, e.g. while the user is in System Settings. */
  function watch() {
    if (platform !== 'darwin' || state.status === 'granted') return check();
    pollDeadline = now() + pollWindowMs;
    if (!pollTimer) scheduleNextPoll();
    return check();
  }

  /** Cheap re-check when the user returns to an Escribolt window. */
  function recheckIfMissing() {
    if (state.status === 'denied') return check();
    return Promise.resolve(getState());
  }

  return {
    check,
    watch,
    recheckIfMissing,
    getState,
    getHost,
    dispose: stopPolling,
  };
}

module.exports = {
  INPUT_MONITORING_STATUS_EVENT,
  appNameFromExecutablePath,
  createInputMonitoringMonitor,
  resolveResponsibleAppName,
};
