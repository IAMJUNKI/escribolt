const {
  APP_AUTH_REDIRECT_URI,
  APP_PROTOCOL,
  BACKEND_BASE_URL,
} = require('./config');
const path = require('path');
const { findDeepLinkInArgv } = require('../data/authStore');

function buildLoginUrl(deviceIdHash = '') {
  const loginUrl = new URL(`${BACKEND_BASE_URL}/login`);
  loginUrl.searchParams.set('redirect_uri', APP_AUTH_REDIRECT_URI);
  if (deviceIdHash) {
    loginUrl.searchParams.set('device_id_hash', deviceIdHash);
  }
  return loginUrl.toString();
}

function buildBillingReturnUrl(pathname, { tier = 'pro', plan = 'annual', currency = 'eur' } = {}) {
  const target = new URL(pathname, BACKEND_BASE_URL);
  target.searchParams.set('tier', tier);
  target.searchParams.set('plan', plan);
  target.searchParams.set('currency', currency);
  return target.toString();
}

function registerAppProtocolClient(app, { defaultApp = process.defaultApp, argv = process.argv, execPath = process.execPath } = {}) {
  try {
    let registered = false;
    if (defaultApp && argv.length >= 2) {
      registered = app.setAsDefaultProtocolClient(
        APP_PROTOCOL,
        execPath,
        [path.resolve(argv[1])]
      );
    } else {
      registered = app.setAsDefaultProtocolClient(APP_PROTOCOL);
    }
    const isDefault = app.isDefaultProtocolClient(APP_PROTOCOL);
    console.log(`[auth] protocol=${APP_PROTOCOL} registered=${registered} isDefault=${isDefault}`);
  } catch (error) {
    console.error(`[auth] Failed to register protocol ${APP_PROTOCOL}:`, error.message);
  }
}

function registerOpenUrlHandler(app, {
  handleAuthDeepLink = () => false,
  setPendingAuthDeepLink = () => {},
} = {}) {
  app.on('open-url', (event, urlString) => {
    event.preventDefault();
    if (app.isReady()) {
      handleAuthDeepLink(urlString);
    } else {
      setPendingAuthDeepLink(urlString);
    }
  });
}

function registerExternalNavigationHandler(app, {
  shell,
  isDev = false,
  logger = console,
} = {}) {
  app.on('web-contents-created', (event, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        if (isDev && (url.startsWith('http://localhost:3000') || url.startsWith('http://127.0.0.1:3000'))) {
          return;
        }
        event.preventDefault();
        shell.openExternal(url).catch((err) => logger.error('Failed to open external URL:', err));
      }
    });

    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('http://') || url.startsWith('https://')) {
        shell.openExternal(url).catch((err) => logger.error('Failed to open external URL:', err));
      }
      return { action: 'deny' };
    });
  });
}

function handleSecondInstanceDeepLink(argv = [], {
  handleAuthDeepLink = () => false,
  revealDashboardWindow = () => {},
} = {}) {
  const deepLink = findDeepLinkInArgv(argv);
  if (deepLink && handleAuthDeepLink(deepLink)) {
    return true;
  }
  revealDashboardWindow({ focus: true });
  return false;
}

function consumePendingAuthDeepLink({
  getPendingAuthDeepLink = () => null,
  setPendingAuthDeepLink = () => {},
  handleAuthDeepLink = () => false,
} = {}) {
  const pendingAuthDeepLink = getPendingAuthDeepLink();
  if (!pendingAuthDeepLink) {
    return false;
  }
  handleAuthDeepLink(pendingAuthDeepLink);
  setPendingAuthDeepLink(null);
  return true;
}

function handleStartupDeepLink(argv = [], {
  handleAuthDeepLink = () => false,
} = {}) {
  const startupDeepLink = findDeepLinkInArgv(argv);
  if (!startupDeepLink) {
    return false;
  }
  handleAuthDeepLink(startupDeepLink);
  return true;
}

function createProtocolController({
  app,
  handleAuthDeepLink = () => false,
} = {}) {
  let pendingAuthDeepLink = null;

  function controllerRegisterOpenUrlHandler() {
    return registerOpenUrlHandler(app, {
      handleAuthDeepLink,
      setPendingAuthDeepLink: (urlString) => {
        pendingAuthDeepLink = urlString;
      },
    });
  }

  function controllerConsumePendingAuthDeepLink() {
    return consumePendingAuthDeepLink({
      getPendingAuthDeepLink: () => pendingAuthDeepLink,
      setPendingAuthDeepLink: (urlString) => {
        pendingAuthDeepLink = urlString;
      },
      handleAuthDeepLink,
    });
  }

  function controllerHandleStartupDeepLink(argv = []) {
    return handleStartupDeepLink(argv, { handleAuthDeepLink });
  }

  return {
    consumePendingAuthDeepLink: controllerConsumePendingAuthDeepLink,
    getPendingAuthDeepLink: () => pendingAuthDeepLink,
    handleStartupDeepLink: controllerHandleStartupDeepLink,
    registerOpenUrlHandler: controllerRegisterOpenUrlHandler,
    setPendingAuthDeepLink: (urlString) => {
      pendingAuthDeepLink = urlString;
    },
  };
}

module.exports = {
  buildBillingReturnUrl,
  buildLoginUrl,
  createProtocolController,
  consumePendingAuthDeepLink,
  handleSecondInstanceDeepLink,
  handleStartupDeepLink,
  registerAppProtocolClient,
  registerExternalNavigationHandler,
  registerOpenUrlHandler,
};
