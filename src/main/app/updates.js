function isUpdaterSupported({ autoUpdater = null, app = null } = {}) {
  return !!autoUpdater && !!(app && app.isPackaged);
}

function normalizeUpdateInfo(info = {}) {
  return {
    availableVersion: typeof info.version === 'string' ? info.version : '',
    releaseName: typeof info.releaseName === 'string' ? info.releaseName : '',
    releaseDate: typeof info.releaseDate === 'string' ? info.releaseDate : '',
  };
}

function getUpdateErrorMessage(error, fallback = 'Unable to check for updates.') {
  const message = error && error.message ? String(error.message) : '';
  return message || fallback;
}

function getUpdateStateSnapshot({
  updateState = {},
  supported = false,
  currentVersion = '',
} = {}) {
  return {
    ...updateState,
    supported: !!supported,
    currentVersion,
  };
}

function emitUpdateState({
  dashboardWindow = null,
  getUpdateStateSnapshot: getSnapshot = () => ({}),
} = {}) {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.webContents.send('updates:state', getSnapshot());
  }
}

function setUpdateState(patch = {}, {
  getUpdateState = () => ({}),
  setUpdateStateValue = () => {},
  isUpdaterSupported: isSupported = () => false,
  getCurrentVersion = () => '',
  emitUpdateState: emitState = () => {},
  getUpdateStateSnapshot: getSnapshot = () => ({}),
} = {}) {
  setUpdateStateValue({
    ...getUpdateState(),
    ...patch,
    supported: isSupported(),
    currentVersion: getCurrentVersion(),
  });
  emitState();
  return getSnapshot();
}

function markUpdateError(error, fallback, {
  setUpdateState: setState = () => ({}),
} = {}) {
  return setState({
    status: 'error',
    progressPercent: null,
    errorMessage: getUpdateErrorMessage(error, fallback),
  });
}

async function checkForUpdates(options = {}, {
  autoUpdater = null,
  isUpdaterSupported: isSupported = () => false,
  getUpdateState = () => ({}),
  getUpdateStateSnapshot: getSnapshot = () => ({}),
  setUpdateState: setState = () => ({}),
  markUpdateError: markError = () => ({}),
} = {}) {
  if (!isSupported()) {
    return setState({
      status: 'idle',
      progressPercent: null,
      errorMessage: '',
    });
  }
  const updateState = getUpdateState();
  if (
    updateState.status === 'checking'
    || updateState.status === 'available'
    || updateState.status === 'downloading'
    || updateState.status === 'downloaded'
  ) {
    return getSnapshot();
  }

  setState({
    status: 'checking',
    progressPercent: null,
    errorMessage: '',
  });

  try {
    await autoUpdater.checkForUpdates();
    return getSnapshot();
  } catch (error) {
    const fallback = options.manual === true
      ? 'Unable to check for updates right now.'
      : 'Automatic update check failed.';
    return markError(error, fallback);
  }
}

async function downloadAvailableUpdate({
  autoUpdater = null,
  isUpdaterSupported: isSupported = () => false,
  getUpdateState = () => ({}),
  getUpdateStateSnapshot: getSnapshot = () => ({}),
  setUpdateState: setState = () => ({}),
  markUpdateError: markError = () => ({}),
  getUpdatesDownloadPromise = () => null,
  setUpdatesDownloadPromise = () => {},
} = {}) {
  if (!isSupported()) {
    return getSnapshot();
  }
  const updateState = getUpdateState();
  if (updateState.status === 'downloaded') {
    return getSnapshot();
  }
  if (updateState.status !== 'available' && updateState.status !== 'downloading') {
    return getSnapshot();
  }
  const existingPromise = getUpdatesDownloadPromise();
  if (existingPromise) {
    return existingPromise;
  }

  setState({
    status: 'downloading',
    progressPercent: updateState.progressPercent || 0,
    errorMessage: '',
  });

  const downloadPromise = autoUpdater.downloadUpdate()
    .then(() => getSnapshot())
    .catch((error) => markError(error, 'Update download failed.'))
    .finally(() => {
      setUpdatesDownloadPromise(null);
    });
  setUpdatesDownloadPromise(downloadPromise);

  return downloadPromise;
}

function installDownloadedUpdate({
  autoUpdater = null,
  isUpdaterSupported: isSupported = () => false,
  getUpdateState = () => ({}),
  getUpdateStateSnapshot: getSnapshot = () => ({}),
} = {}) {
  if (!isSupported() || getUpdateState().status !== 'downloaded') {
    return getSnapshot();
  }
  autoUpdater.autoRunAppAfterInstall = true;
  autoUpdater.quitAndInstall(false, true);
  return getSnapshot();
}

function initializeAutoUpdates({
  autoUpdater = null,
  getUpdatesInitialized = () => false,
  setUpdatesInitialized = () => {},
  setUpdatesCheckInterval = () => {},
  isUpdaterSupported: isSupported = () => false,
  setUpdateState: setState = () => ({}),
  markUpdateError: markError = () => ({}),
  checkForUpdates: checkUpdates = () => Promise.resolve(),
  startupCheckDelayMs = 3000,
  checkIntervalMs = 6 * 60 * 60 * 1000,
  logger = console,
} = {}) {
  if (getUpdatesInitialized()) {
    return true;
  }
  setUpdatesInitialized(true);

  if (!isSupported()) {
    setState({
      status: 'idle',
      progressPercent: null,
      errorMessage: '',
    });
    return undefined;
  }

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.autoRunAppAfterInstall = true;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('checking-for-update', () => {
    setState({
      status: 'checking',
      progressPercent: null,
      errorMessage: '',
    });
  });

  autoUpdater.on('update-available', (info) => {
    setState({
      status: 'available',
      ...normalizeUpdateInfo(info),
      progressPercent: null,
      errorMessage: '',
    });
  });

  autoUpdater.on('update-not-available', () => {
    setState({
      status: 'idle',
      availableVersion: '',
      releaseName: '',
      releaseDate: '',
      progressPercent: null,
      errorMessage: '',
    });
  });

  autoUpdater.on('download-progress', (progress = {}) => {
    const percent = Number(progress.percent);
    setState({
      status: 'downloading',
      progressPercent: Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null,
      errorMessage: '',
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    setState({
      status: 'downloaded',
      ...normalizeUpdateInfo(info),
      progressPercent: 100,
      errorMessage: '',
    });
  });

  autoUpdater.on('error', (error) => {
    markError(error, 'Update failed.');
  });

  setState({
    status: 'idle',
    progressPercent: null,
    errorMessage: '',
  });

  setTimeout(() => {
    checkUpdates().catch((error) => {
      logger.warn('[updates] Startup update check failed:', error.message);
    });
  }, startupCheckDelayMs);

  const checkInterval = setInterval(() => {
    checkUpdates().catch((error) => {
      logger.warn('[updates] Scheduled update check failed:', error.message);
    });
  }, checkIntervalMs);
  setUpdatesCheckInterval(checkInterval);
  if (checkInterval && typeof checkInterval.unref === 'function') {
    checkInterval.unref();
  }
  return undefined;
}

function createUpdateController({
  autoUpdater = null,
  app = null,
  getDashboardWindow = () => null,
  startupCheckDelayMs = 3000,
  checkIntervalMs = 6 * 60 * 60 * 1000,
  logger = console,
} = {}) {
  let updatesInitialized = false;
  let updatesCheckInterval = null;
  let updatesDownloadPromise = null;
  let updateState = {
    status: 'idle',
    supported: false,
    currentVersion: app && typeof app.getVersion === 'function' ? app.getVersion() : '',
    availableVersion: '',
    releaseName: '',
    releaseDate: '',
    progressPercent: null,
    errorMessage: '',
  };

  function controllerIsUpdaterSupported() {
    return isUpdaterSupported({ autoUpdater, app });
  }

  function controllerGetUpdateStateSnapshot() {
    return getUpdateStateSnapshot({
      updateState,
      supported: controllerIsUpdaterSupported(),
      currentVersion: app && typeof app.getVersion === 'function' ? app.getVersion() : '',
    });
  }

  function controllerEmitUpdateState() {
    emitUpdateState({
      dashboardWindow: getDashboardWindow(),
      getUpdateStateSnapshot: controllerGetUpdateStateSnapshot,
    });
  }

  function controllerSetUpdateState(patch = {}) {
    return setUpdateState(patch, {
      getUpdateState: () => updateState,
      setUpdateStateValue: (nextState) => {
        updateState = nextState;
      },
      isUpdaterSupported: controllerIsUpdaterSupported,
      getCurrentVersion: () => (app && typeof app.getVersion === 'function' ? app.getVersion() : ''),
      emitUpdateState: controllerEmitUpdateState,
      getUpdateStateSnapshot: controllerGetUpdateStateSnapshot,
    });
  }

  function controllerMarkUpdateError(error, fallback) {
    return markUpdateError(error, fallback, {
      setUpdateState: controllerSetUpdateState,
    });
  }

  async function controllerCheckForUpdates(options = {}) {
    return checkForUpdates(options, {
      autoUpdater,
      isUpdaterSupported: controllerIsUpdaterSupported,
      getUpdateState: () => updateState,
      getUpdateStateSnapshot: controllerGetUpdateStateSnapshot,
      setUpdateState: controllerSetUpdateState,
      markUpdateError: controllerMarkUpdateError,
    });
  }

  async function controllerDownloadAvailableUpdate() {
    return downloadAvailableUpdate({
      autoUpdater,
      isUpdaterSupported: controllerIsUpdaterSupported,
      getUpdateState: () => updateState,
      getUpdateStateSnapshot: controllerGetUpdateStateSnapshot,
      setUpdateState: controllerSetUpdateState,
      markUpdateError: controllerMarkUpdateError,
      getUpdatesDownloadPromise: () => updatesDownloadPromise,
      setUpdatesDownloadPromise: (nextPromise) => {
        updatesDownloadPromise = nextPromise;
      },
    });
  }

  function controllerInstallDownloadedUpdate() {
    return installDownloadedUpdate({
      autoUpdater,
      isUpdaterSupported: controllerIsUpdaterSupported,
      getUpdateState: () => updateState,
      getUpdateStateSnapshot: controllerGetUpdateStateSnapshot,
    });
  }

  function controllerInitializeAutoUpdates() {
    return initializeAutoUpdates({
      autoUpdater,
      getUpdatesInitialized: () => updatesInitialized,
      setUpdatesInitialized: (nextInitialized) => {
        updatesInitialized = nextInitialized;
      },
      setUpdatesCheckInterval: (nextInterval) => {
        updatesCheckInterval = nextInterval;
      },
      isUpdaterSupported: controllerIsUpdaterSupported,
      setUpdateState: controllerSetUpdateState,
      markUpdateError: controllerMarkUpdateError,
      checkForUpdates: controllerCheckForUpdates,
      startupCheckDelayMs,
      checkIntervalMs,
      logger,
    });
  }

  function clearUpdatesCheckInterval() {
    if (updatesCheckInterval) {
      clearInterval(updatesCheckInterval);
      updatesCheckInterval = null;
    }
  }

  return {
    checkForUpdates: controllerCheckForUpdates,
    clearUpdatesCheckInterval,
    downloadAvailableUpdate: controllerDownloadAvailableUpdate,
    emitUpdateState: controllerEmitUpdateState,
    getUpdateStateSnapshot: controllerGetUpdateStateSnapshot,
    initializeAutoUpdates: controllerInitializeAutoUpdates,
    installDownloadedUpdate: controllerInstallDownloadedUpdate,
    isUpdaterSupported: controllerIsUpdaterSupported,
    markUpdateError: controllerMarkUpdateError,
    setUpdateState: controllerSetUpdateState,
  };
}

module.exports = {
  checkForUpdates,
  createUpdateController,
  downloadAvailableUpdate,
  emitUpdateState,
  getUpdateErrorMessage,
  getUpdateStateSnapshot,
  initializeAutoUpdates,
  installDownloadedUpdate,
  isUpdaterSupported,
  markUpdateError,
  normalizeUpdateInfo,
  setUpdateState,
};
