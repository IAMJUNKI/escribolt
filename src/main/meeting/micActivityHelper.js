const fs = require('fs');
const path = require('path');
const { spawn: defaultSpawn } = require('child_process');

const HELPER_NAME = 'macos-mic-activity-helper';
const HELPER_BUILD_HINT = 'Build it with npm run build:mac-mic-activity-helper.';

function getMicActivityHelperCandidates({
  explicitPath = '',
  appDir = __dirname,
  resourcesPath = process.resourcesPath,
} = {}) {
  const candidates = [];
  if (explicitPath) {
    candidates.push(path.resolve(explicitPath));
  }
  candidates.push(path.resolve(appDir, '..', 'native', HELPER_NAME, 'bin', HELPER_NAME));
  if (resourcesPath) {
    candidates.push(path.resolve(resourcesPath, 'native', HELPER_NAME, 'bin', HELPER_NAME));
  }
  return Array.from(new Set(candidates));
}

function resolveMicActivityHelperPath(options = {}) {
  for (const candidate of getMicActivityHelperCandidates(options)) {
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

function normalizeMicProcess(raw = {}) {
  return {
    pid: Number.isFinite(raw.pid) ? raw.pid : 0,
    bundleId: typeof raw.bundleId === 'string' ? raw.bundleId : '',
    appPid: Number.isFinite(raw.appPid) ? raw.appPid : 0,
    appName: typeof raw.appName === 'string' ? raw.appName : '',
    appBundleId: typeof raw.appBundleId === 'string' ? raw.appBundleId : '',
  };
}

/** Parses one helper stdout line into `{ type: 'status' | 'mic', … }`, or null. */
function parseMicActivityLine(line = '') {
  const text = String(line || '').trim();
  if (!text) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch (_error) {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.type === 'status') {
    return {
      type: 'status',
      status: typeof parsed.status === 'string' ? parsed.status : '',
      message: typeof parsed.message === 'string' ? parsed.message : '',
    };
  }
  if (parsed.type === 'mic') {
    const processes = Array.isArray(parsed.processes) ? parsed.processes.map(normalizeMicProcess) : [];
    return { type: 'mic', active: processes.length > 0, processes };
  }
  return null;
}

/** Runs the helper once to learn whether mic-based detection can work here. */
function probeMicActivityHelper({
  platform = process.platform,
  resolveHelperPath = resolveMicActivityHelperPath,
  spawn = defaultSpawn,
  timeoutMs = 5000,
} = {}) {
  return new Promise((resolve) => {
    if (platform !== 'darwin') {
      resolve({ status: 'unsupported', message: 'Meeting detection is currently available on macOS only.' });
      return;
    }
    const helperPath = resolveHelperPath();
    if (!helperPath) {
      resolve({ status: 'missing', message: `Meeting detection helper not found. ${HELPER_BUILD_HINT}` });
      return;
    }

    let stdoutText = '';
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(payload);
    };

    let child = null;
    try {
      child = spawn(helperPath, ['--probe'], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (error) {
      resolve({ status: 'error', message: error && error.message ? error.message : 'Failed to launch the meeting detection helper.' });
      return;
    }

    const timeout = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch (_error) {}
      finish({ status: 'error', message: 'Meeting detection check timed out.' });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdoutText += String(chunk || '');
    });
    child.once('error', (error) => {
      finish({ status: 'error', message: error && error.message ? error.message : 'Failed to launch the meeting detection helper.' });
    });
    child.once('exit', () => {
      const events = stdoutText.split(/\r?\n/).map(parseMicActivityLine).filter(Boolean);
      const statusEvent = events.find((event) => event.type === 'status');
      if (statusEvent && statusEvent.status === 'ready') {
        finish({ status: 'ready', message: '' });
        return;
      }
      if (statusEvent && statusEvent.status === 'unsupported') {
        finish({ status: 'unsupported', message: statusEvent.message || 'Meeting detection needs macOS 14 or later.' });
        return;
      }
      finish({
        status: 'error',
        message: (statusEvent && statusEvent.message) || 'The meeting detection helper did not report its status.',
      });
    });
  });
}

/**
 * Keeps the helper running and reports which other apps are using the microphone.
 * `onState` receives `{ active, processes }` whenever that set changes.
 */
function createMicActivityWatcher({
  platform = process.platform,
  resolveHelperPath = resolveMicActivityHelperPath,
  spawn = defaultSpawn,
  ignorePid = process.pid,
  onState = () => {},
  onUnavailable = () => {},
  logger = console,
  restartDelayMs = 2000,
  maxRestarts = 5,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
} = {}) {
  let child = null;
  let wanted = false;
  let restarts = 0;
  let restartTimer = null;
  let stdoutBuffer = '';
  let state = { active: false, processes: [] };

  function setState(next) {
    state = next;
    onState(state);
  }

  function giveUp(reason, message) {
    wanted = false;
    setState({ active: false, processes: [] });
    onUnavailable({ reason, message });
  }

  function handleLine(line) {
    const event = parseMicActivityLine(line);
    if (!event) return;
    if (event.type === 'mic') {
      restarts = 0;
      setState({ active: event.active, processes: event.processes });
      return;
    }
    if (event.status === 'unsupported') {
      giveUp('unsupported', event.message || 'Meeting detection needs macOS 14 or later.');
    }
  }

  function launch() {
    if (!wanted || child) return;
    const helperPath = resolveHelperPath();
    if (!helperPath) {
      giveUp('missing', `Meeting detection helper not found. ${HELPER_BUILD_HINT}`);
      return;
    }

    let spawned = null;
    try {
      spawned = spawn(helperPath, ['--ignore-pid', String(ignorePid)], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (error) {
      giveUp('error', error && error.message ? error.message : 'Failed to launch the meeting detection helper.');
      return;
    }
    child = spawned;
    stdoutBuffer = '';

    spawned.stdout.on('data', (chunk) => {
      stdoutBuffer += String(chunk || '');
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || '';
      lines.forEach(handleLine);
    });

    const handleEnd = (error) => {
      if (child !== spawned) return;
      child = null;
      if (!wanted) return;
      // The helper is gone, so nothing it reported can be trusted any more.
      setState({ active: false, processes: [] });
      restarts += 1;
      if (restarts > maxRestarts) {
        logger.warn('[meeting-prompt] mic activity helper keeps exiting; meeting detection is off for this session.');
        giveUp('error', error && error.message ? error.message : 'The meeting detection helper stopped unexpectedly.');
        return;
      }
      restartTimer = setTimeoutFn(() => {
        restartTimer = null;
        launch();
      }, restartDelayMs);
      if (restartTimer && typeof restartTimer.unref === 'function') {
        restartTimer.unref();
      }
    };
    spawned.once('error', handleEnd);
    spawned.once('exit', () => handleEnd(null));
  }

  function start() {
    if (platform !== 'darwin') {
      onUnavailable({ reason: 'unsupported', message: 'Meeting detection is currently available on macOS only.' });
      return;
    }
    if (wanted) return;
    wanted = true;
    restarts = 0;
    launch();
  }

  function stop() {
    wanted = false;
    if (restartTimer) {
      clearTimeoutFn(restartTimer);
      restartTimer = null;
    }
    const running = child;
    child = null;
    if (running) {
      try {
        running.kill('SIGTERM');
      } catch (_error) {}
    }
    state = { active: false, processes: [] };
  }

  return {
    start,
    stop,
    isRunning: () => wanted,
    getState: () => state,
  };
}

module.exports = {
  createMicActivityWatcher,
  getMicActivityHelperCandidates,
  parseMicActivityLine,
  probeMicActivityHelper,
  resolveMicActivityHelperPath,
};
