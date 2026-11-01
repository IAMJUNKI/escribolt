const { safeStorage } = require('electron');
const {
  OPENAI_AGENT_MODEL,
  PRO_LLM_PROVIDER_ID,
} = require('../app/config');
const {
  BYOK_LLM_PROVIDERS,
  DEFAULT_MODEL_CATALOG,
  getDefaultModelCatalog,
  isCustomProviderId,
  normalizeModelId,
  normalizeProviderId,
} = require('../../../public/llm/providerRegistry');

const BYOK_PROVIDERS = ['deepgram', ...BYOK_LLM_PROVIDERS];
const BYOK_LLM_MODEL_CATALOG = DEFAULT_MODEL_CATALOG;
const LLM_PROVIDER_ENUM = Array.from(new Set([...BYOK_LLM_PROVIDERS, PRO_LLM_PROVIDER_ID]));

let _safeStorageAvailableCache = null;

function getKeyLast4(secret = '') {
  const value = typeof secret === 'string' ? secret.trim() : '';
  if (!value) return '';
  return value.slice(-4);
}

function createEmptyByokKeyMeta() {
  const known = BYOK_PROVIDERS.reduce((result, provider) => {
    result[provider] = { present: false, last4: '' };
    return result;
  }, {});
  known.custom = {};
  return known;
}

function createEmptyByokEncryptedKeyMap() {
  const known = BYOK_PROVIDERS.reduce((result, provider) => {
    result[provider] = '';
    return result;
  }, {});
  known.custom = {};
  return known;
}

function normalizeByokMetaEntry(rawEntry = {}) {
  if (typeof rawEntry === 'string') {
    const trimmed = rawEntry.trim();
    if (!trimmed) {
      return { present: false, last4: '' };
    }
    return {
      present: true,
      last4: getKeyLast4(trimmed),
    };
  }

  return {
    present: !!(rawEntry && rawEntry.present === true),
    last4: rawEntry && typeof rawEntry.last4 === 'string'
      ? rawEntry.last4.slice(-4)
      : '',
  };
}

function normalizeByokMetaMap(rawMap = {}) {
  const base = createEmptyByokKeyMeta();
  BYOK_PROVIDERS.forEach((provider) => {
    base[provider] = normalizeByokMetaEntry(rawMap && rawMap[provider]);
  });
  if (rawMap && rawMap.custom && typeof rawMap.custom === 'object') {
    Object.entries(rawMap.custom).forEach(([provider, entry]) => {
      const normalizedProvider = normalizeProviderId(provider);
      if (isCustomProviderId(normalizedProvider)) base.custom[normalizedProvider] = normalizeByokMetaEntry(entry);
    });
  }
  return base;
}

function normalizeByokEncryptedKeyMap(rawMap = {}) {
  const base = createEmptyByokEncryptedKeyMap();
  BYOK_PROVIDERS.forEach((provider) => {
    base[provider] = rawMap && typeof rawMap[provider] === 'string'
      ? rawMap[provider]
      : '';
  });
  if (rawMap && rawMap.custom && typeof rawMap.custom === 'object') {
    Object.entries(rawMap.custom).forEach(([provider, encrypted]) => {
      const normalizedProvider = normalizeProviderId(provider);
      if (isCustomProviderId(normalizedProvider) && typeof encrypted === 'string') base.custom[normalizedProvider] = encrypted;
    });
  }
  return base;
}

function hasAnyByokEncryptedSecret(encryptedKeys = {}) {
  const known = BYOK_PROVIDERS.some((provider) => {
    const value = encryptedKeys && typeof encryptedKeys[provider] === 'string'
      ? encryptedKeys[provider].trim()
      : '';
    return !!value;
  });
  if (known) return true;
  return Object.values(encryptedKeys && encryptedKeys.custom || {}).some((value) => typeof value === 'string' && !!value.trim());
}

function hasAnyByokKeyMetaPresent(keyMeta = {}) {
  const known = BYOK_PROVIDERS.some((provider) => {
    const entry = keyMeta && typeof keyMeta[provider] === 'object' ? keyMeta[provider] : null;
    return !!(entry && entry.present === true);
  });
  if (known) return true;
  return Object.values(keyMeta && keyMeta.custom || {}).some((entry) => entry && entry.present === true);
}

function hasByokKeyPresent(keyMeta = {}, provider = '') {
  const normalizedProvider = normalizeProviderId(provider) || provider;
  const entry = isCustomProviderId(normalizedProvider)
    ? keyMeta && keyMeta.custom && typeof keyMeta.custom[normalizedProvider] === 'object' ? keyMeta.custom[normalizedProvider] : null
    : keyMeta && typeof keyMeta[normalizedProvider] === 'object' ? keyMeta[normalizedProvider] : null;
  return !!(entry && entry.present === true);
}

function getByokLlmModelOptions(provider = 'openai') {
  const normalizedProvider = normalizeProviderId(provider);
  const options = BYOK_LLM_MODEL_CATALOG[normalizedProvider];
  return Array.isArray(options) ? options : getDefaultModelCatalog('openai');
}

function getDefaultByokLlmModel(provider = 'openai') {
  const options = getByokLlmModelOptions(provider);
  return options[0] ? options[0].id : OPENAI_AGENT_MODEL;
}

function normalizeByokLlmProvider(provider = 'openai', keyMeta = {}) {
  const preferred = normalizeProviderId(provider);
  if (preferred && (BYOK_LLM_PROVIDERS.includes(preferred) || isCustomProviderId(preferred))) return preferred;
  for (const providerId of BYOK_LLM_PROVIDERS) {
    if (hasByokKeyPresent(keyMeta, providerId)) return providerId;
  }
  return 'openai';
}

function normalizeLlmProviderId(provider = '') {
  return normalizeProviderId(provider) || String(provider || '').trim().toLowerCase();
}

function normalizeByokLlmModel(provider = 'openai', model = '') {
  return normalizeModelId(provider, model);
}

function isSafeStorageUsable() {
  if (_safeStorageAvailableCache !== null) {
    return _safeStorageAvailableCache;
  }
  try {
    _safeStorageAvailableCache = safeStorage.isEncryptionAvailable();
    return _safeStorageAvailableCache;
  } catch (e) {
    _safeStorageAvailableCache = false;
    return false;
  }
}

function getSafeStorageAvailabilityHint() {
  if (_safeStorageAvailableCache === null) {
    return true;
  }
  return _safeStorageAvailableCache;
}

function ensureSafeStorageAvailable(purpose = 'secure secret storage') {
  if (!isSafeStorageUsable()) {
    throw new Error(`Secure storage is unavailable for ${purpose} on this device`);
  }
}

function encryptSecretForStore(secret, purpose = 'secret') {
  const value = typeof secret === 'string' ? secret : '';
  if (!value) return '';
  ensureSafeStorageAvailable(purpose);
  return safeStorage.encryptString(value).toString('base64');
}

function decryptSecretFromStore(encodedSecret, purpose = 'secret') {
  const raw = typeof encodedSecret === 'string' ? encodedSecret.trim() : '';
  if (!raw) return '';
  ensureSafeStorageAvailable(purpose);
  return safeStorage.decryptString(Buffer.from(raw, 'base64'));
}

function readByokSecretState({ store } = {}) {
  const raw = store.store || {};
  const encryptedKeys = normalizeByokEncryptedKeyMap(raw.encryptedKeys || {});
  const keyMeta = normalizeByokMetaMap(raw.keyMeta || {});
  const hasEncryptedSecrets = hasAnyByokEncryptedSecret(encryptedKeys);
  const hasMetaPresence = hasAnyByokKeyMetaPresent(keyMeta);
  const inferredSecureStoragePrimed = hasEncryptedSecrets || hasMetaPresence;
  BYOK_PROVIDERS.forEach((provider) => {
    const hasEncrypted = typeof encryptedKeys[provider] === 'string' && !!encryptedKeys[provider].trim();
    if (!hasEncrypted) {
      keyMeta[provider] = { present: false, last4: '' };
      return;
    }
    if (!keyMeta[provider].present) {
      keyMeta[provider] = {
        present: true,
        last4: keyMeta[provider].last4 || '',
      };
    }
  });
  Object.entries(encryptedKeys.custom || {}).forEach(([provider, encryptedValue]) => {
    if (!encryptedValue) {
      keyMeta.custom[provider] = { present: false, last4: '' };
      return;
    }
    if (!keyMeta.custom[provider]?.present) {
      keyMeta.custom[provider] = { present: true, last4: keyMeta.custom[provider]?.last4 || '' };
    }
  });
  return {
    encryptedKeys,
    keyMeta,
    secureStoragePrimed: raw.secureStoragePrimed === true || inferredSecureStoragePrimed,
    secureStoragePrimedAt: Number(raw.secureStoragePrimedAt || 0),
    migrationCompleted: raw.migrationCompleted === true,
    encryptionVersion: Number(raw.encryptionVersion || 1) || 1,
  };
}

function writeByokSecretState({ store } = {}, nextState = {}) {
  const normalized = {
    encryptedKeys: normalizeByokEncryptedKeyMap(nextState.encryptedKeys || {}),
    keyMeta: normalizeByokMetaMap(nextState.keyMeta || {}),
    secureStoragePrimed: nextState.secureStoragePrimed === true,
    secureStoragePrimedAt: Number(nextState.secureStoragePrimedAt || 0),
    migrationCompleted: nextState.migrationCompleted === true,
    encryptionVersion: Number(nextState.encryptionVersion || 1) || 1,
  };
  store.set(normalized);
}

function warmByokApiKeyCache(context = {}) {
  const { cache, decryptSecretFromStore: decryptSecret = decryptSecretFromStore } = context;
  if (cache && cache.byokApiKeys) {
    return cache.byokApiKeys;
  }
  const state = readByokSecretState(context);
  const nextCache = {};
  BYOK_PROVIDERS.forEach((provider) => {
    const encryptedValue = state.encryptedKeys[provider];
    if (!encryptedValue) {
      nextCache[provider] = '';
      return;
    }
    try {
      nextCache[provider] = decryptSecret(encryptedValue, `BYOK ${provider} key`);
    } catch (error) {
      console.error(`[byok] Failed to decrypt key for ${provider}:`, error.message);
      nextCache[provider] = '';
    }
  });
  Object.entries(state.encryptedKeys.custom || {}).forEach(([provider, encryptedValue]) => {
    if (!encryptedValue) {
      nextCache[provider] = '';
      return;
    }
    try {
      nextCache[provider] = decryptSecret(encryptedValue, `BYOK ${provider} key`);
    } catch (error) {
      console.error(`[byok] Failed to decrypt key for ${provider}:`, error.message);
      nextCache[provider] = '';
    }
  });
  if (cache) {
    cache.byokApiKeys = nextCache;
  }
  return nextCache;
}

function getByokApiKey(context = {}, provider) {
  const normalizedProvider = normalizeProviderId(provider) || provider;
  if (!BYOK_PROVIDERS.includes(normalizedProvider) && !isCustomProviderId(normalizedProvider)) return '';
  const cache = warmByokApiKeyCache(context);
  return typeof cache[normalizedProvider] === 'string' ? cache[normalizedProvider] : '';
}

function listByokKeyStatus(context = {}) {
  return normalizeByokMetaMap(readByokSecretState(context).keyMeta || {});
}

function setByokApiKey(context = {}, provider, apiKey) {
  const { encryptSecretForStore: encryptSecret = encryptSecretForStore, cache } = context;
  const normalizedProvider = normalizeProviderId(provider) || provider;
  if (!BYOK_PROVIDERS.includes(normalizedProvider) && !isCustomProviderId(normalizedProvider)) {
    throw new Error(`Unsupported BYOK provider: ${provider}`);
  }
  const normalized = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!normalized) {
    throw new Error(`Missing BYOK API key for ${normalizedProvider}`);
  }

  const state = readByokSecretState(context);
  const keyMap = isCustomProviderId(normalizedProvider) ? state.encryptedKeys.custom : state.encryptedKeys;
  const metaMap = isCustomProviderId(normalizedProvider) ? state.keyMeta.custom : state.keyMeta;
  keyMap[normalizedProvider] = encryptSecret(normalized, `BYOK ${normalizedProvider} key`);
  metaMap[normalizedProvider] = {
    present: true,
    last4: getKeyLast4(normalized),
  };
  state.secureStoragePrimed = true;
  state.secureStoragePrimedAt = Date.now();
  state.migrationCompleted = true;
  writeByokSecretState(context, state);

  const keyCache = warmByokApiKeyCache(context);
  keyCache[normalizedProvider] = normalized;
  if (cache) {
    cache.byokApiKeys = keyCache;
  }
  return {
    present: true,
    last4: getKeyLast4(normalized),
  };
}

function clearByokApiKey(context = {}, provider) {
  const { cache } = context;
  const normalizedProvider = normalizeProviderId(provider) || provider;
  if (!BYOK_PROVIDERS.includes(normalizedProvider) && !isCustomProviderId(normalizedProvider)) {
    throw new Error(`Unsupported BYOK provider: ${provider}`);
  }
  const state = readByokSecretState(context);
  const keyMap = isCustomProviderId(normalizedProvider) ? state.encryptedKeys.custom : state.encryptedKeys;
  const metaMap = isCustomProviderId(normalizedProvider) ? state.keyMeta.custom : state.keyMeta;
  keyMap[normalizedProvider] = '';
  metaMap[normalizedProvider] = {
    present: false,
    last4: '',
  };
  state.migrationCompleted = true;
  writeByokSecretState(context, state);
  const keyCache = warmByokApiKeyCache(context);
  keyCache[normalizedProvider] = '';
  if (cache) {
    cache.byokApiKeys = keyCache;
  }
  return {
    present: false,
    last4: '',
  };
}

function syncByokKeyMetadataIntoSettings(context = {}, targetSettings = null) {
  const { normalizeAiEngineRoutingSettings } = context;
  const destination = targetSettings && typeof targetSettings === 'object' ? targetSettings : null;
  if (!destination || typeof destination !== 'object') return;
  destination.aiEngine = destination.aiEngine && typeof destination.aiEngine === 'object'
    ? destination.aiEngine
    : {};
  destination.aiEngine.apiKeys = listByokKeyStatus(context);
  destination.aiEngine = normalizeAiEngineRoutingSettings(
    destination.aiEngine,
    destination.mode || 'local',
    destination.aiEngine.apiKeys
  );
}

function migrateLegacyByokPlaintextKeys(context = {}, rawSettings = {}) {
  const { encryptSecretForStore: encryptSecret = encryptSecretForStore, cache } = context;
  const byokState = readByokSecretState(context);
  if (byokState.migrationCompleted) {
    return;
  }

  const aiEngine = rawSettings && rawSettings.aiEngine && typeof rawSettings.aiEngine === 'object'
    ? rawSettings.aiEngine
    : {};
  const rawApiKeys = aiEngine && aiEngine.apiKeys && typeof aiEngine.apiKeys === 'object'
    ? aiEngine.apiKeys
    : {};

  const legacyPlaintextKeys = {};
  BYOK_PROVIDERS.forEach((provider) => {
    const candidate = typeof rawApiKeys[provider] === 'string' ? rawApiKeys[provider].trim() : '';
    if (candidate) {
      legacyPlaintextKeys[provider] = candidate;
    }
  });

  const hasLegacyKeys = Object.keys(legacyPlaintextKeys).length > 0;
  if (!hasLegacyKeys) {
    byokState.migrationCompleted = true;
    writeByokSecretState(context, byokState);
    return;
  }

  try {
    BYOK_PROVIDERS.forEach((provider) => {
      const secret = legacyPlaintextKeys[provider];
      if (!secret) return;
      byokState.encryptedKeys[provider] = encryptSecret(secret, `BYOK ${provider} key migration`);
      byokState.keyMeta[provider] = {
        present: true,
        last4: getKeyLast4(secret),
      };
    });
    byokState.migrationCompleted = true;
    writeByokSecretState(context, byokState);
    if (cache) {
      cache.byokApiKeys = null;
    }
  } catch (error) {
    console.error('[byok] Failed to migrate legacy plaintext BYOK keys:', error.message);
  }
}

function createByokSecretStore({
  store,
  encryptSecretForStore: encryptSecret = encryptSecretForStore,
  decryptSecretFromStore: decryptSecret = decryptSecretFromStore,
  normalizeAiEngineRoutingSettings,
} = {}) {
  const context = {
    store,
    encryptSecretForStore: encryptSecret,
    decryptSecretFromStore: decryptSecret,
    normalizeAiEngineRoutingSettings,
    cache: {
      byokApiKeys: null,
    },
  };

  return {
    clearByokApiKey: (provider) => clearByokApiKey(context, provider),
    getByokApiKey: (provider) => getByokApiKey(context, provider),
    listByokKeyStatus: () => listByokKeyStatus(context),
    migrateLegacyByokPlaintextKeys: (rawSettings) => migrateLegacyByokPlaintextKeys(context, rawSettings),
    readByokSecretState: () => readByokSecretState(context),
    setByokApiKey: (provider, apiKey) => setByokApiKey(context, provider, apiKey),
    syncByokKeyMetadataIntoSettings: (targetSettings) => syncByokKeyMetadataIntoSettings(context, targetSettings),
    warmByokApiKeyCache: () => warmByokApiKeyCache(context),
    writeByokSecretState: (nextState) => writeByokSecretState(context, nextState),
  };
}

module.exports = {
  BYOK_LLM_MODEL_CATALOG,
  BYOK_LLM_PROVIDERS,
  BYOK_PROVIDERS,
  LLM_PROVIDER_ENUM,
  clearByokApiKey,
  createByokSecretStore,
  createEmptyByokEncryptedKeyMap,
  createEmptyByokKeyMeta,
  decryptSecretFromStore,
  encryptSecretForStore,
  ensureSafeStorageAvailable,
  getByokLlmModelOptions,
  getByokApiKey,
  getDefaultByokLlmModel,
  getKeyLast4,
  getSafeStorageAvailabilityHint,
  hasAnyByokEncryptedSecret,
  hasAnyByokKeyMetaPresent,
  hasByokKeyPresent,
  isSafeStorageUsable,
  listByokKeyStatus,
  migrateLegacyByokPlaintextKeys,
  normalizeByokEncryptedKeyMap,
  normalizeByokLlmModel,
  normalizeByokLlmProvider,
  normalizeByokMetaEntry,
  normalizeByokMetaMap,
  normalizeLlmProviderId,
  readByokSecretState,
  setByokApiKey,
  syncByokKeyMetadataIntoSettings,
  warmByokApiKeyCache,
  writeByokSecretState,
};
