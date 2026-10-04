const { APP_PROTOCOL } = require('../app/config');

function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payloadB64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(payloadB64, 'base64').toString('utf8');
    return JSON.parse(decoded);
  } catch (_e) {
    return null;
  }
}

function isJwtExpiringSoon(token, marginMs = 60_000) {
  if (!token) return true;
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload.exp !== 'number') return true;
  const expiresAtMs = payload.exp * 1000;
  return Date.now() >= (expiresAtMs - marginMs);
}

function extractAuthPayloadFromDeepLink(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== `${APP_PROTOCOL}:`) {
      return null;
    }
    if (parsed.hostname !== 'auth') {
      return null;
    }
    const accessToken = (
      parsed.searchParams.get('token')
      || parsed.searchParams.get('jwt')
      || parsed.searchParams.get('access_token')
      || ''
    ).trim();
    const refreshToken = (
      parsed.searchParams.get('refresh_token')
      || parsed.searchParams.get('refreshToken')
      || ''
    ).trim();

    if (!accessToken) {
      return null;
    }

    return {
      accessToken,
      refreshToken,
    };
  } catch (e) {
    return null;
  }
}

function findDeepLinkInArgv(argv = []) {
  return argv.find((arg) => typeof arg === 'string' && arg.startsWith(`${APP_PROTOCOL}://`)) || null;
}

function buildAuthStateSnapshot({
  encryptedJwt = '',
  encryptedRefreshToken = '',
  lastLoginAt = 0,
  email = '',
  displayName = '',
  plan = '',
  accountId = '',
  secureStorageAvailable = true,
} = {}) {
  const hasToken = typeof encryptedJwt === 'string' && !!encryptedJwt.trim();
  const hasRefreshToken = typeof encryptedRefreshToken === 'string' && !!encryptedRefreshToken.trim();
  const lastLoginAtNumber = Number(lastLoginAt || 0);
  const profile = {
    email: String(email || ''),
    displayName: String(displayName || ''),
    plan: String(plan || ''),
    accountId: String(accountId || ''),
  };
  const resolvedPlan = hasToken ? (profile.plan || 'free') : 'free';
  return {
    isLoggedIn: hasToken,
    plan: resolvedPlan,
    email: profile.email || undefined,
    displayName: profile.displayName || undefined,
    accountId: profile.accountId || undefined,
    accessToken: hasToken ? '__stored__' : undefined,
    refreshToken: hasRefreshToken ? '__stored__' : undefined,
    secureStorageAvailable,
    usingFallbackStorage: false,
    lastLoginAt: lastLoginAtNumber > 0 ? lastLoginAtNumber : null,
  };
}

function readAuthJwt({
  store,
  decryptSecretFromStore,
  cache,
} = {}) {
  if (cache && cache.cachedJwtString !== null) {
    return cache.cachedJwtString || null;
  }

  const encryptedJwt = store.get('encryptedJwt');
  if (encryptedJwt) {
    try {
      const decrypted = decryptSecretFromStore(encryptedJwt, 'auth access token');
      if (decrypted && typeof decrypted === 'string') {
        if (cache) {
          cache.cachedJwtString = decrypted;
        }
        return decrypted;
      }
    } catch (error) {
      console.error('Failed to decrypt auth token:', error.message);
    }
  }

  return null;
}

function hasStoredAuthJwt({ store } = {}) {
  const encryptedJwt = store.get('encryptedJwt');
  return typeof encryptedJwt === 'string' && !!encryptedJwt.trim();
}

function writeAuthJwt({
  store,
  encryptSecretForStore,
  cache,
} = {}, jwt, source = 'unknown') {
  if (!jwt || typeof jwt !== 'string') {
    throw new Error('Invalid auth token');
  }

  store.set({
    encryptedJwt: encryptSecretForStore(jwt, 'auth access token'),
    lastLoginAt: Date.now(),
    tokenSource: source,
  });
  if (cache) {
    cache.cachedJwtString = jwt;
  }
}

function migrateLegacyAuthSecrets({
  store,
  encryptSecretForStore,
} = {}) {
  const legacyAccessToken = String(store.get('fallbackJwt') || '').trim();
  const legacyRefreshToken = String(store.get('refreshToken') || '').trim();
  if (!legacyAccessToken && !legacyRefreshToken) {
    return;
  }

  const encryptedJwt = String(store.get('encryptedJwt') || '').trim();
  const encryptedRefreshToken = String(store.get('encryptedRefreshToken') || '').trim();

  try {
    const nextEncryptedJwt = encryptedJwt || (legacyAccessToken
      ? encryptSecretForStore(legacyAccessToken, 'auth access token migration')
      : '');
    const nextEncryptedRefresh = encryptedRefreshToken || (legacyRefreshToken
      ? encryptSecretForStore(legacyRefreshToken, 'auth refresh token migration')
      : '');
    store.set({
      encryptedJwt: nextEncryptedJwt,
      encryptedRefreshToken: nextEncryptedRefresh,
      fallbackJwt: '',
      usingFallbackStorage: false,
      refreshToken: '',
    });
  } catch (error) {
    console.error('[auth] Failed to migrate legacy plaintext auth tokens:', error.message);
    store.set({
      fallbackJwt: '',
      usingFallbackStorage: false,
      refreshToken: '',
    });
  }
}

function clearAuthJwt({
  store,
  cache,
} = {}) {
  store.set({
    encryptedJwt: '',
    encryptedRefreshToken: '',
    lastLoginAt: 0,
    tokenSource: '',
    email: '',
    displayName: '',
    plan: '',
    accountId: '',
  });
  if (cache) {
    cache.cachedJwtString = null;
    cache.cachedRefreshToken = null;
  }
}

function readStoredRefreshToken({
  store,
  decryptSecretFromStore,
  cache,
} = {}) {
  if (cache && cache.cachedRefreshToken !== null) {
    return cache.cachedRefreshToken;
  }
  const encrypted = store.get('encryptedRefreshToken');
  if (typeof encrypted !== 'string' || !encrypted.trim()) {
    if (cache) {
      cache.cachedRefreshToken = '';
    }
    return '';
  }
  try {
    const decrypted = decryptSecretFromStore(encrypted, 'auth refresh token');
    if (cache) {
      cache.cachedRefreshToken = decrypted || '';
    }
    return decrypted || '';
  } catch (error) {
    console.error('Failed to decrypt refresh token:', error.message);
    if (cache) {
      cache.cachedRefreshToken = '';
    }
    return '';
  }
}

function getStoredAuthProfile(context = {}) {
  const { store } = context;
  return {
    refreshToken: readStoredRefreshToken(context),
    email: String(store.get('email') || ''),
    displayName: String(store.get('displayName') || ''),
    plan: String(store.get('plan') || ''),
    accountId: String(store.get('accountId') || ''),
  };
}

function writeAuthProfile({
  store,
  encryptSecretForStore,
  cache,
} = {}, profile = {}) {
  const refreshToken = typeof profile.refreshToken === 'string' ? profile.refreshToken.trim() : '';
  store.set({
    encryptedRefreshToken: refreshToken
      ? encryptSecretForStore(refreshToken, 'auth refresh token')
      : '',
    email: typeof profile.email === 'string' ? profile.email : '',
    displayName: typeof profile.displayName === 'string' ? profile.displayName : '',
    plan: typeof profile.plan === 'string' ? profile.plan : '',
    accountId: typeof profile.accountId === 'string' ? profile.accountId : '',
  });
  if (cache) {
    cache.cachedRefreshToken = refreshToken;
  }
}

function writeAuthSession({
  store,
  encryptSecretForStore,
  cache,
} = {}, session = {}, source = 'unknown') {
  const accessToken = typeof session.accessToken === 'string' ? session.accessToken.trim() : '';
  const refreshToken = typeof session.refreshToken === 'string' ? session.refreshToken.trim() : '';
  const accountId = typeof session.accountId === 'string' ? session.accountId.trim() : '';
  if (!accessToken || !accountId) {
    throw new Error('Verified access token and account ID are required');
  }
  const encryptedJwt = encryptSecretForStore(accessToken, 'auth access token');
  const encryptedRefreshToken = refreshToken
    ? encryptSecretForStore(refreshToken, 'auth refresh token')
    : '';
  store.set({
    encryptedJwt,
    encryptedRefreshToken,
    lastLoginAt: Date.now(),
    tokenSource: source,
    email: typeof session.email === 'string' ? session.email : '',
    displayName: typeof session.displayName === 'string' ? session.displayName : '',
    plan: typeof session.plan === 'string' ? session.plan : '',
    accountId,
  });
  if (cache) {
    cache.cachedJwtString = accessToken;
    cache.cachedRefreshToken = refreshToken;
  }
}

function getAuthState({
  store,
  getSafeStorageAvailabilityHint,
} = {}) {
  return buildAuthStateSnapshot({
    encryptedJwt: store.get('encryptedJwt'),
    encryptedRefreshToken: store.get('encryptedRefreshToken'),
    lastLoginAt: store.get('lastLoginAt'),
    email: String(store.get('email') || ''),
    displayName: String(store.get('displayName') || ''),
    plan: String(store.get('plan') || ''),
    accountId: String(store.get('accountId') || ''),
    secureStorageAvailable: getSafeStorageAvailabilityHint(),
  });
}

function createAuthSessionStore({
  store,
  encryptSecretForStore,
  decryptSecretFromStore,
  getSafeStorageAvailabilityHint,
  onClear = () => {},
} = {}) {
  const context = {
    store,
    encryptSecretForStore,
    decryptSecretFromStore,
    getSafeStorageAvailabilityHint,
    cache: {
      cachedJwtString: null,
      cachedRefreshToken: null,
    },
  };

  return {
    clearAuthJwt: () => {
      clearAuthJwt(context);
      onClear();
    },
    getAuthState: () => getAuthState(context),
    getStoredAuthProfile: () => getStoredAuthProfile(context),
    hasStoredAuthJwt: () => hasStoredAuthJwt(context),
    migrateLegacyAuthSecrets: () => migrateLegacyAuthSecrets(context),
    readAuthJwt: () => readAuthJwt(context),
    readStoredRefreshToken: () => readStoredRefreshToken(context),
    writeAuthJwt: (jwt, source) => writeAuthJwt(context, jwt, source),
    writeAuthProfile: (profile) => writeAuthProfile(context, profile),
    writeAuthSession: (session, source) => writeAuthSession(context, session, source),
  };
}

module.exports = {
  buildAuthStateSnapshot,
  clearAuthJwt,
  createAuthSessionStore,
  decodeJwtPayload,
  extractAuthPayloadFromDeepLink,
  findDeepLinkInArgv,
  getAuthState,
  getStoredAuthProfile,
  hasStoredAuthJwt,
  isJwtExpiringSoon,
  migrateLegacyAuthSecrets,
  readAuthJwt,
  readStoredRefreshToken,
  writeAuthJwt,
  writeAuthProfile,
  writeAuthSession,
};
