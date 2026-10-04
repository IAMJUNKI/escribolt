const crypto = require('crypto');

const LOGIN_TTL_MS = 10 * 60 * 1000;
const MAX_CALLBACK_VALUE_LENGTH = 2048;

function base64Url(buffer) {
  return Buffer.from(buffer).toString('base64url');
}

function sha256Base64Url(value) {
  return base64Url(crypto.createHash('sha256').update(String(value)).digest());
}

function hashState(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function safeEqualHex(left, right) {
  if (!/^[a-f0-9]{64}$/i.test(String(left || '')) || !/^[a-f0-9]{64}$/i.test(String(right || ''))) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

function parseDesktopAuthCallback(urlString, { protocol = 'escribolt' } = {}) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch (_error) {
    return null;
  }
  if (
    parsed.protocol !== `${protocol}:`
    || parsed.hostname !== 'auth'
    || parsed.pathname !== '/callback'
    || parsed.username
    || parsed.password
    || parsed.port
    || parsed.hash
  ) {
    return null;
  }
  const keys = Array.from(parsed.searchParams.keys());
  if (keys.length !== 2 || !keys.includes('code') || !keys.includes('state')) return null;
  if (keys.some((key) => !['code', 'state'].includes(key))) return null;
  const code = String(parsed.searchParams.get('code') || '').trim();
  const state = String(parsed.searchParams.get('state') || '').trim();
  if (!code || !state || code.length > MAX_CALLBACK_VALUE_LENGTH || state.length > MAX_CALLBACK_VALUE_LENGTH) {
    return null;
  }
  return { code, state };
}

function createDesktopAuthFlow({
  store,
  encryptSecretForStore,
  decryptSecretFromStore,
  requestJson,
  backendBaseUrl,
  redirectUri,
  protocol = 'escribolt',
  getDeviceIdHash = () => '',
  commitSession,
  onSessionCommitted = () => {},
  now = Date.now,
  randomBytes = crypto.randomBytes,
  randomUUID = crypto.randomUUID,
  logger = console,
} = {}) {
  if (!store || typeof store.get !== 'function' || typeof store.set !== 'function') {
    throw new TypeError('Desktop auth flow requires a persistent store');
  }

  let loginEpoch = 0;
  let activeExchange = null;

  function invalidateActiveFlow() {
    loginEpoch += 1;
    if (activeExchange && activeExchange.controller) {
      activeExchange.controller.abort();
    }
    activeExchange = null;
  }

  function clearTransaction(transactionId = '') {
    const current = store.get('pendingDesktopLogin');
    if (transactionId && (!current || current.transactionId !== transactionId)) return false;
    store.set({ pendingDesktopLogin: null });
    return true;
  }

  function clearPendingLogin() {
    invalidateActiveFlow();
    clearTransaction();
  }

  function beginLogin() {
    invalidateActiveFlow();
    const state = base64Url(randomBytes(32));
    const verifier = base64Url(randomBytes(64));
    const challenge = sha256Base64Url(verifier);
    const transactionId = randomUUID();
    const expiresAt = Number(now()) + LOGIN_TTL_MS;
    store.set({
      pendingDesktopLogin: {
        transactionId,
        stateHash: hashState(state),
        encryptedVerifier: encryptSecretForStore(verifier, 'desktop auth PKCE verifier'),
        expiresAt,
        status: 'pending',
        redirectUri,
      },
    });
    const loginUrl = new URL('/login', backendBaseUrl);
    loginUrl.searchParams.set('redirect_uri', redirectUri);
    loginUrl.searchParams.set('state', state);
    loginUrl.searchParams.set('code_challenge', challenge);
    loginUrl.searchParams.set('code_challenge_method', 'S256');
    loginUrl.searchParams.set('client_auth_flow', 'pkce_v2');
    const deviceIdHash = getDeviceIdHash();
    if (deviceIdHash) loginUrl.searchParams.set('device_id_hash', deviceIdHash);
    return {
      transactionId,
      expiresAt,
      url: loginUrl.toString(),
    };
  }

  async function handleCallback(urlString) {
    const callback = parseDesktopAuthCallback(urlString, { protocol });
    if (!callback) return false;
    const transaction = store.get('pendingDesktopLogin');
    if (!transaction || transaction.status !== 'pending') {
      logger.warn('[auth] Rejected unsolicited or replayed desktop callback.');
      return false;
    }
    if (Number(transaction.expiresAt || 0) <= Number(now())) {
      clearTransaction(transaction.transactionId);
      logger.warn('[auth] Rejected expired desktop callback.');
      return false;
    }
    if (!safeEqualHex(transaction.stateHash, hashState(callback.state))) {
      logger.warn('[auth] Rejected desktop callback with invalid state.');
      return false;
    }

    store.set({
      pendingDesktopLogin: {
        ...transaction,
        status: 'exchanging',
      },
    });

    const capturedEpoch = loginEpoch;
    const transactionId = transaction.transactionId;
    const controller = new AbortController();
    activeExchange = { controller, transactionId };
    const isCurrentTransaction = () => {
      const current = store.get('pendingDesktopLogin');
      return loginEpoch === capturedEpoch
        && !controller.signal.aborted
        && current
        && current.transactionId === transactionId
        && current.status === 'exchanging';
    };

    try {
      const verifier = decryptSecretFromStore(transaction.encryptedVerifier, 'desktop auth PKCE verifier');
      const result = await requestJson({
        targetUrl: `${String(backendBaseUrl).replace(/\/$/, '')}/api/v2/auth/desktop/token`,
        method: 'POST',
        body: {
          code: callback.code,
          codeVerifier: verifier,
          redirectUri,
          deviceIdHash: getDeviceIdHash(),
        },
        signal: controller.signal,
      });
      if (!isCurrentTransaction()) return false;
      if (!result || result.statusCode < 200 || result.statusCode >= 300) {
        throw new Error(result && result.payload && result.payload.error
          ? result.payload.error
          : `Desktop token exchange failed (${result && result.statusCode || 0})`);
      }
      const payload = result.payload || {};
      const user = payload.user && typeof payload.user === 'object' ? payload.user : {};
      const accountId = String(payload.accountId || user.accountId || user.id || '').trim();
      const accessToken = String(payload.accessToken || '').trim();
      if (!accessToken || !accountId) throw new Error('Token exchange returned an incomplete verified session');
      if (!isCurrentTransaction()) return false;
      commitSession({
        accessToken,
        refreshToken: String(payload.refreshToken || ''),
        accountId,
        email: String(user.email || ''),
        displayName: String(user.displayName || user.name || ''),
        plan: String(user.plan || payload.plan || 'free'),
      }, 'pkce-v2');
      clearTransaction(transactionId);
      await onSessionCommitted({ accountId, user });
      return true;
    } catch (error) {
      clearTransaction(transactionId);
      if (!controller.signal.aborted) {
        logger.error('[auth] Desktop code exchange failed:', error && error.message ? error.message : error);
      }
      return false;
    } finally {
      if (activeExchange && activeExchange.transactionId === transactionId) {
        activeExchange = null;
      }
    }
  }

  return Object.freeze({
    beginLogin,
    clearPendingLogin,
    handleCallback,
    parseCallback: (urlString) => parseDesktopAuthCallback(urlString, { protocol }),
  });
}

module.exports = {
  LOGIN_TTL_MS,
  MAX_CALLBACK_VALUE_LENGTH,
  base64Url,
  createDesktopAuthFlow,
  hashState,
  parseDesktopAuthCallback,
  safeEqualHex,
  sha256Base64Url,
};
