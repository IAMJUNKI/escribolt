const {
  APP_AUTH_REDIRECT_URI,
  APP_PROTOCOL,
  BACKEND_BASE_URL,
} = require('./config');
const path = require('path');
const { findDeepLinkInArgv } = require('../data/authStore');

const MAX_EXTERNAL_URL_LENGTH = 4096;
const URL_CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
const ENCODED_CONTROL_CHARACTER_PATTERN = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;

function buildLoginUrl(deviceIdHash = '') {
  const loginUrl = new URL(`${BACKEND_BASE_URL}/login`);
  loginUrl.searchParams.set('redirect_uri', APP_AUTH_REDIRECT_URI);
  if (deviceIdHash) {
    loginUrl.searchParams.set('device_id_hash', deviceIdHash);
  }
  return loginUrl.toString();
}

function buildBillingReturnUrl(pathname, {
  tier = 'pro',
  plan = 'annual',
  currency = 'eur',
  includeSelection = true,
} = {}) {
  const target = new URL(pathname, BACKEND_BASE_URL);
  if (includeSelection) {
    target.searchParams.set('tier', tier);
    target.searchParams.set('plan', plan);
    target.searchParams.set('currency', currency);
  }
  return target.toString();
}

function isBillingReturnDeepLink(urlString) {
  try {
    const parsed = new URL(String(urlString || ''));
    return parsed.protocol === `${APP_PROTOCOL}:`
      && parsed.hostname === 'billing'
      && parsed.pathname === '/return'
      && !parsed.search
      && !parsed.hash
      && !parsed.username
      && !parsed.password
      && !parsed.port;
  } catch (_error) {
    return false;
  }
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
  logger = console,
  allowedOrigins = [],
  allowedFilePaths = [],
} = {}) {
  const normalizedOrigins = new Set(
    (Array.isArray(allowedOrigins) ? allowedOrigins : [])
      .map((origin) => String(origin || '').trim().replace(/\/$/, ''))
      .filter(Boolean)
  );
  const normalizedFilePaths = (Array.isArray(allowedFilePaths) ? allowedFilePaths : [])
    .map((filePath) => {
      try {
        return path.resolve(String(filePath));
      } catch (_error) {
        return '';
      }
    })
    .filter(Boolean);

  const isAllowedApplicationUrl = (urlString) => {
    try {
      const parsed = new URL(String(urlString || ''));
      if (normalizedOrigins.has(parsed.origin)) {
        return true;
      }
      if (parsed.protocol !== 'file:' || normalizedFilePaths.length === 0) {
        return false;
      }
      const filePath = path.resolve(decodeURIComponent(parsed.pathname));
      return normalizedFilePaths.includes(filePath);
    } catch (_error) {
      return false;
    }
  };

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (isAllowedApplicationUrl(url)) return;
      event.preventDefault();
      logger.warn(`[security] Blocked renderer navigation to ${String(url).slice(0, 200)}`);
    });

    contents.on('will-redirect', (event, url) => {
      if (isAllowedApplicationUrl(url)) return;
      event.preventDefault();
      logger.warn(`[security] Blocked renderer redirect to ${String(url).slice(0, 200)}`);
    });

    contents.setWindowOpenHandler(({ url }) => {
      logger.warn(`[security] Blocked renderer window creation for ${String(url).slice(0, 200)}`);
      return { action: 'deny' };
    });
  });
}

function isLoopbackHostname(hostname) {
  const normalized = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '[::1]';
}

function normalizeExternalUrl(urlString, { isDev = false } = {}) {
  const candidate = typeof urlString === 'string' ? urlString.trim() : '';
  if (!candidate || candidate.length > MAX_EXTERNAL_URL_LENGTH || URL_CONTROL_CHARACTER_PATTERN.test(candidate)
    || ENCODED_CONTROL_CHARACTER_PATTERN.test(candidate)) {
    return '';
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:'
      && !(parsed.protocol === 'http:' && isDev && isLoopbackHostname(parsed.hostname))) return '';
    if (parsed.username || parsed.password) return '';
    return parsed.toString();
  } catch (_error) {
    return '';
  }
}

function registerExternalUrlIpc(ipcMain, {
  shell,
  logger = console,
  isDev = false,
  isTrustedSender = () => true,
} = {}) {
  ipcMain.handle('shell:open-external', async (event, urlString) => {
    if (!isTrustedSender(event)) {
      return { status: 'error', message: 'This renderer is not allowed to open external links.' };
    }
    const safeUrl = normalizeExternalUrl(urlString, { isDev });
    if (!safeUrl) {
      return { status: 'error', message: 'Only valid HTTP(S) links can be opened.' };
    }
    try {
      await shell.openExternal(safeUrl);
      return { status: 'success' };
    } catch (error) {
      logger.error('Failed to open external URL:', error);
      return { status: 'error', message: 'Unable to open this link.' };
    }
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
  isBillingReturnDeepLink,
  normalizeExternalUrl,
  registerAppProtocolClient,
  registerExternalNavigationHandler,
  registerExternalUrlIpc,
  registerOpenUrlHandler,
};
