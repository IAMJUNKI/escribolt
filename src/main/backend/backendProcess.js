const net = require('net');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const BACKEND_AUTH_TOKEN_FILENAME = 'backend.token';
const BACKEND_AUTH_TOKEN_REGEX = /^[a-f0-9]{64}$/i;

function buildPythonBackendEnv({
  baseEnv = process.env,
  backendPort = 8000,
  backendAuthToken = '',
  ffmpegBinaryPath = '',
} = {}) {
  const env = {
    ...baseEnv,
    PORT: String(backendPort),
    ESCRIBOLT_BACKEND_AUTH_TOKEN: backendAuthToken,
  };
  if (env.ESCRIBOLT_USE_DIRECT_WHISPER_CACHE == null || env.ESCRIBOLT_USE_DIRECT_WHISPER_CACHE === '') {
    env.ESCRIBOLT_USE_DIRECT_WHISPER_CACHE = '1';
  }

  if (ffmpegBinaryPath) {
    const ffmpegDir = path.dirname(ffmpegBinaryPath);
    const existingPath = typeof env.PATH === 'string' && env.PATH.trim()
      ? env.PATH
      : '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin';
    env.PATH = `${ffmpegDir}${path.delimiter}${existingPath}`;
    env.FFMPEG_BINARY = ffmpegBinaryPath;
    env.FFMPEG_PATH = ffmpegBinaryPath;
    env.IMAGEIO_FFMPEG_EXE = ffmpegBinaryPath;
  }

  return env;
}

function findFreePort(startingPort = 8000) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        resolve(findFreePort(startingPort + 1));
      } else {
        resolve(startingPort);
      }
    });
    server.listen(startingPort, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr ? addr.port : startingPort;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

function getBackendAuthTokenPath({
  homeDir = os.homedir(),
  filename = BACKEND_AUTH_TOKEN_FILENAME,
} = {}) {
  return path.join(homeDir, '.escribolt', filename);
}

function isValidBackendAuthToken(token = '') {
  return BACKEND_AUTH_TOKEN_REGEX.test(String(token || '').trim());
}

function initializeBackendAuthToken({
  currentToken = '',
  tokenPath = getBackendAuthTokenPath(),
  fsModule = fs,
  cryptoModule = crypto,
  logger = console,
} = {}) {
  if (currentToken) {
    return currentToken;
  }
  try {
    const existing = fsModule.readFileSync(tokenPath, 'utf-8').trim();
    if (isValidBackendAuthToken(existing)) {
      logger.log(`[backend-auth] Reusing existing auth token at ${tokenPath}`);
      return existing;
    }
  } catch (_error) {
    // Missing or unreadable; fall through to generate.
  }
  const dir = path.dirname(tokenPath);
  if (!fsModule.existsSync(dir)) {
    fsModule.mkdirSync(dir, { recursive: true });
  }
  const nextToken = cryptoModule.randomBytes(32).toString('hex');
  fsModule.writeFileSync(tokenPath, `${nextToken}\n`, { mode: 0o600 });
  logger.log(`[backend-auth] Wrote new auth token to ${tokenPath}`);
  return nextToken;
}

function startPythonBackend({
  app,
  spawn,
  backendPort = 8000,
  currentProcess = null,
  setProcess = () => {},
  initializeBackendAuthToken = () => '',
  buildPythonBackendEnv = () => process.env,
  logger = console,
} = {}) {
  if (!app.isPackaged) {
    logger.log('[backend] Running in dev mode; assuming local python server is started externally.');
    return null;
  }

  if (currentProcess && !currentProcess.killed) {
    return currentProcess;
  }

  const binaryPath = path.join(app.resourcesPath || process.resourcesPath, 'escribolt-backend', 'escribolt-backend');
  const cwd = path.join(app.resourcesPath || process.resourcesPath, 'escribolt-backend');

  logger.log(`[backend] Spawning local Python backend: ${binaryPath} on port ${backendPort}`);

  try {
    initializeBackendAuthToken();
    const env = buildPythonBackendEnv();
    const child = spawn(binaryPath, [`--port=${backendPort}`], {
      cwd,
      stdio: 'pipe',
      detached: true,
      env,
    });
    setProcess(child);

    child.stdout.on('data', (data) => {
      logger.log(`[backend][stdout] ${data.toString().trim()}`);
    });

    child.stderr.on('data', (data) => {
      logger.warn(`[backend][stderr] ${data.toString().trim()}`);
    });

    child.on('close', (code) => {
      logger.log(`[backend] process exited with code ${code}`);
      setProcess((existing) => (existing === child ? null : existing));
    });

    child.on('error', (err) => {
      logger.error('[backend] Failed to start python backend:', err.message);
    });

    return child;
  } catch (error) {
    logger.error('[backend] Exception when starting python backend:', error.message);
    return null;
  }
}

function stopPythonBackend({
  currentProcess = null,
  setProcess = () => {},
  processModule = process,
  logger = console,
} = {}) {
  if (!currentProcess) {
    return;
  }
  logger.log(`[backend] Stopping Python backend process (PID ${currentProcess.pid})...`);
  try {
    processModule.kill(-currentProcess.pid, 'SIGTERM');
  } catch (error) {
    logger.warn('[backend] Failed to SIGTERM process group:', error.message);
    try {
      currentProcess.kill('SIGTERM');
    } catch (_e) {}
  }
  setProcess(null);
}

async function ensureBackendReady({
  app,
  restart = false,
  timeoutMs = 30000,
  getBackendReadyPromise = () => null,
  setBackendReadyPromise = () => {},
  initializeBackendAuthToken = () => '',
  startPythonBackend = () => null,
  stopPythonBackend = () => {},
  waitForBackendHealth = () => Promise.resolve({ status: 'ok' }),
  waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  initializeBackendAuthToken();

  const existingPromise = getBackendReadyPromise();
  if (existingPromise && !restart) {
    return existingPromise;
  }

  const promise = (async () => {
    if (restart && app.isPackaged) {
      stopPythonBackend();
      await waitMs(250);
    }
    if (app.isPackaged) {
      startPythonBackend();
    }
    return waitForBackendHealth(timeoutMs);
  })();

  setBackendReadyPromise(promise);
  try {
    return await promise;
  } finally {
    if (getBackendReadyPromise() === promise) {
      setBackendReadyPromise(null);
    }
  }
}

function createBackendProcessController({
  app,
  spawn,
  processModule = process,
  baseEnv = process.env,
  getBackendPort = () => 8000,
  getBackendAuthToken = () => '',
  getFfmpegBinaryPath = () => '',
  initializeBackendAuthToken = () => '',
  waitForBackendHealth = () => Promise.resolve({ status: 'ok' }),
  waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  logger = console,
} = {}) {
  let pyBackendProcess = null;
  let backendReadyPromise = null;

  function controllerBuildPythonBackendEnv() {
    return buildPythonBackendEnv({
      baseEnv,
      backendPort: getBackendPort(),
      backendAuthToken: getBackendAuthToken(),
      ffmpegBinaryPath: getFfmpegBinaryPath(),
    });
  }

  function controllerStartPythonBackend() {
    return startPythonBackend({
      app,
      spawn,
      backendPort: getBackendPort(),
      currentProcess: pyBackendProcess,
      setProcess: (nextProcess) => {
        pyBackendProcess = typeof nextProcess === 'function'
          ? nextProcess(pyBackendProcess)
          : nextProcess;
      },
      initializeBackendAuthToken,
      buildPythonBackendEnv: controllerBuildPythonBackendEnv,
      logger,
    });
  }

  function controllerStopPythonBackend() {
    stopPythonBackend({
      currentProcess: pyBackendProcess,
      setProcess: (nextProcess) => {
        pyBackendProcess = nextProcess;
      },
      processModule,
      logger,
    });
  }

  async function controllerEnsureBackendReady({ restart = false, timeoutMs = 30000 } = {}) {
    return ensureBackendReady({
      app,
      restart,
      timeoutMs,
      getBackendReadyPromise: () => backendReadyPromise,
      setBackendReadyPromise: (promise) => {
        backendReadyPromise = promise;
      },
      initializeBackendAuthToken,
      startPythonBackend: controllerStartPythonBackend,
      stopPythonBackend: controllerStopPythonBackend,
      waitForBackendHealth,
      waitMs,
    });
  }

  return {
    buildPythonBackendEnv: controllerBuildPythonBackendEnv,
    ensureBackendReady: controllerEnsureBackendReady,
    startPythonBackend: controllerStartPythonBackend,
    stopPythonBackend: controllerStopPythonBackend,
  };
}

module.exports = {
  buildPythonBackendEnv,
  createBackendProcessController,
  ensureBackendReady,
  findFreePort,
  getBackendAuthTokenPath,
  initializeBackendAuthToken,
  isValidBackendAuthToken,
  startPythonBackend,
  stopPythonBackend,
};
