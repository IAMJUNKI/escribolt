const crypto = require('crypto');
const {
  isCustomProviderId,
  normalizeCustomProviderDefinition,
  normalizeCustomProviderModels,
  normalizeProviderId,
} = require('../../../public/llm/providerRegistry');

function getAuthStoragePrimed(authStore) {
  const encryptedAuthJwt = String(authStore.get('encryptedJwt') || '').trim();
  const encryptedAuthRefreshToken = String(authStore.get('encryptedRefreshToken') || '').trim();
  return !!(encryptedAuthJwt || encryptedAuthRefreshToken);
}

function getByokSecureStorageStatus({
  authStore,
  byokSecretStore,
  readByokSecretState,
  writeByokSecretState,
  getSafeStorageAvailabilityHint,
}) {
  const byokState = readByokSecretState();
  const authStoragePrimed = getAuthStoragePrimed(authStore);
  const secureStoragePrimed = byokState.secureStoragePrimed === true || authStoragePrimed;
  const secureStoragePrimedAt = Number(byokState.secureStoragePrimedAt || 0) || (secureStoragePrimed ? Date.now() : 0);
  if (secureStoragePrimed && !(byokSecretStore.get('secureStoragePrimed') === true)) {
    writeByokSecretState({
      ...byokState,
      secureStoragePrimed: true,
      secureStoragePrimedAt,
    });
  }
  return {
    status: 'success',
    secureStoragePrimed,
    secureStoragePrimedAt,
    secureStorageAvailable: getSafeStorageAvailabilityHint(),
  };
}

function primeByokSecureStorage({
  safeStorage,
  ensureSafeStorageAvailable,
  readByokSecretState,
  writeByokSecretState,
}) {
  try {
    ensureSafeStorageAvailable('BYOK secure key storage');
    const probeCipher = safeStorage.encryptString('escribolt-byok-keychain-probe');
    safeStorage.decryptString(probeCipher);
    const byokState = readByokSecretState();
    byokState.secureStoragePrimed = true;
    byokState.secureStoragePrimedAt = Date.now();
    writeByokSecretState(byokState);
    return {
      status: 'success',
      secureStorageAvailable: true,
      secureStoragePrimed: true,
      secureStoragePrimedAt: byokState.secureStoragePrimedAt,
    };
  } catch (error) {
    return {
      status: 'error',
      secureStorageAvailable: false,
      message: error && error.message ? error.message : 'Secure key storage is unavailable on this device',
    };
  }
}

function updateByokSettingsRouting({
  settings,
  syncByokKeyMetadataIntoSettings,
  normalizeAiEngineRoutingSettings,
  persistSettings,
}) {
  syncByokKeyMetadataIntoSettings(settings);
  settings.aiEngine = normalizeAiEngineRoutingSettings(
    settings.aiEngine,
    settings.mode,
    settings.aiEngine.apiKeys
  );
  persistSettings();
}

function setByokKey({
  payload = {},
  getSettings,
  setByokApiKey,
  listByokKeyStatus,
  syncByokKeyMetadataIntoSettings,
  normalizeAiEngineRoutingSettings,
  persistSettings,
}) {
  const requestedProvider = typeof payload.provider === 'string' ? payload.provider : '';
  const provider = normalizeProviderId(requestedProvider) || requestedProvider;
  const apiKey = typeof payload.apiKey === 'string' ? payload.apiKey : '';
  try {
    const entry = setByokApiKey(provider, apiKey);
    updateByokSettingsRouting({
      settings: getSettings(),
      syncByokKeyMetadataIntoSettings,
      normalizeAiEngineRoutingSettings,
      persistSettings,
    });
    return {
      status: 'success',
      provider,
      entry,
      providers: listByokKeyStatus(),
    };
  } catch (error) {
    return {
      status: 'error',
      provider,
      message: error && error.message ? error.message : 'Failed to save BYOK key',
    };
  }
}

function clearByokKey({
  payload = {},
  getSettings,
  clearByokApiKey,
  listByokKeyStatus,
  syncByokKeyMetadataIntoSettings,
  normalizeAiEngineRoutingSettings,
  persistSettings,
}) {
  const requestedProvider = typeof payload.provider === 'string' ? payload.provider : '';
  const provider = normalizeProviderId(requestedProvider) || requestedProvider;
  try {
    const entry = clearByokApiKey(provider);
    updateByokSettingsRouting({
      settings: getSettings(),
      syncByokKeyMetadataIntoSettings,
      normalizeAiEngineRoutingSettings,
      persistSettings,
    });
    return {
      status: 'success',
      provider,
      entry,
      providers: listByokKeyStatus(),
    };
  } catch (error) {
    return {
      status: 'error',
      provider,
      message: error && error.message ? error.message : 'Failed to clear BYOK key',
    };
  }
}

function createCustomProviderId(label, existingProviders = []) {
  const slug = String(label || 'provider')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'provider';
  const existing = new Set(existingProviders.map((provider) => provider.id));
  let candidate = `custom:${slug}`;
  while (existing.has(candidate)) {
    candidate = `custom:${slug}-${crypto.randomBytes(4).toString('hex')}`;
  }
  return candidate;
}

function saveCustomProvider({
  payload = {},
  getSettings,
  getByokApiKey,
  setByokApiKey,
  listByokKeyStatus,
  syncByokKeyMetadataIntoSettings,
  normalizeAiEngineRoutingSettings,
  persistSettings,
}) {
  const settings = getSettings();
  const currentProviders = Array.isArray(settings.aiEngine?.customProviders)
    ? settings.aiEngine.customProviders
    : [];
  const requestedId = String(payload.providerId || '').trim().toLowerCase();
  const id = requestedId || createCustomProviderId(payload.label, currentProviders);
  if (!isCustomProviderId(id)) {
    return { status: 'error', message: 'Custom provider ID is invalid.' };
  }
  const models = normalizeCustomProviderModels(payload.models);
  if (!models.length) {
    return { status: 'error', message: 'Add at least one model ID.' };
  }
  let provider;
  try {
    provider = normalizeCustomProviderDefinition({
      id,
      label: payload.label,
      endpoint: payload.endpoint,
      models,
    });
  } catch (error) {
    return { status: 'error', message: error && error.message ? error.message : 'Invalid custom provider.' };
  }

  const apiKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : '';
  const existingKey = typeof getByokApiKey === 'function' ? getByokApiKey(id) : '';
  if (!apiKey && !existingKey) {
    return { status: 'error', message: 'Add an API key for this provider.' };
  }
  try {
    if (apiKey) setByokApiKey(id, apiKey);
    const nextProviders = currentProviders.filter((entry) => entry.id !== id);
    settings.aiEngine.customProviders = [...nextProviders, provider];
    syncByokKeyMetadataIntoSettings(settings);
    settings.aiEngine = normalizeAiEngineRoutingSettings(settings.aiEngine, settings.mode, listByokKeyStatus());
    persistSettings();
    return { status: 'success', provider, providers: listByokKeyStatus() };
  } catch (error) {
    return { status: 'error', message: error && error.message ? error.message : 'Failed to save custom provider.' };
  }
}

function removeCustomProvider({
  payload = {},
  getSettings,
  clearByokApiKey,
  listByokKeyStatus,
  syncByokKeyMetadataIntoSettings,
  normalizeAiEngineRoutingSettings,
  persistSettings,
}) {
  const providerId = String(payload.providerId || '').trim().toLowerCase();
  if (!isCustomProviderId(providerId)) return { status: 'error', message: 'Custom provider ID is invalid.' };
  const settings = getSettings();
  try {
    clearByokApiKey(providerId);
    settings.aiEngine.customProviders = (Array.isArray(settings.aiEngine?.customProviders)
      ? settings.aiEngine.customProviders
      : []).filter((provider) => provider.id !== providerId);
    syncByokKeyMetadataIntoSettings(settings);
    settings.aiEngine = normalizeAiEngineRoutingSettings(settings.aiEngine, settings.mode, listByokKeyStatus());
    persistSettings();
    return { status: 'success', provider: providerId, providers: listByokKeyStatus() };
  } catch (error) {
    return { status: 'error', message: error && error.message ? error.message : 'Failed to remove custom provider.' };
  }
}

function addCustomProviderModel({
  payload = {},
  getSettings,
  persistSettings,
  normalizeAiEngineRoutingSettings,
}) {
  const providerId = String(payload.providerId || '').trim().toLowerCase();
  const modelId = String(payload.modelId || '').trim();
  const settings = getSettings();
  const providers = Array.isArray(settings.aiEngine?.customProviders) ? settings.aiEngine.customProviders : [];
  const existing = providers.find((provider) => provider.id === providerId);
  if (!existing || !isCustomProviderId(providerId)) return { status: 'error', message: 'Custom provider was not found.' };
  if (!modelId) return { status: 'error', message: 'Enter a model ID.' };
  const models = normalizeCustomProviderModels([...(existing.models || []), modelId]);
  try {
    const next = normalizeCustomProviderDefinition({ ...existing, models });
    settings.aiEngine.customProviders = providers.map((provider) => provider.id === providerId ? next : provider);
    settings.aiEngine = normalizeAiEngineRoutingSettings(settings.aiEngine, settings.mode, settings.aiEngine.apiKeys);
    persistSettings();
    return { status: 'success', provider: next };
  } catch (error) {
    return { status: 'error', message: error && error.message ? error.message : 'Failed to add model ID.' };
  }
}

async function discoverByokModels({ payload = {}, byokController } = {}) {
  const provider = typeof payload.provider === 'string' ? payload.provider : '';
  try {
    if (!byokController || typeof byokController.discoverModels !== 'function') {
      throw new Error('BYOK model discovery is unavailable');
    }
    return {
      status: 'success',
      ...(await byokController.discoverModels(provider, { refresh: payload.refresh === true })),
    };
  } catch (error) {
    return {
      status: 'error',
      provider,
      message: error && error.userMessage ? error.userMessage : (error && error.message || 'Model discovery failed'),
    };
  }
}

function registerByokIpc({
  ipcMain,
  safeStorage,
  authStore,
  byokSecretStore,
  readByokSecretState,
  writeByokSecretState,
  getSafeStorageAvailabilityHint,
  ensureSafeStorageAvailable,
  isSafeStorageUsable,
  listByokKeyStatus,
  getByokApiKey,
  setByokApiKey,
  clearByokApiKey,
  byokController,
  getSettings,
  syncByokKeyMetadataIntoSettings,
  normalizeAiEngineRoutingSettings,
  persistSettings,
}) {
  ipcMain.handle('byok:get-secure-storage-status', () => getByokSecureStorageStatus({
    authStore,
    byokSecretStore,
    readByokSecretState,
    writeByokSecretState,
    getSafeStorageAvailabilityHint,
  }));

  ipcMain.handle('byok:prime-secure-storage', () => primeByokSecureStorage({
    safeStorage,
    ensureSafeStorageAvailable,
    readByokSecretState,
    writeByokSecretState,
  }));

  ipcMain.handle('byok:list-key-status', () => ({
    status: 'success',
    secureStorageAvailable: isSafeStorageUsable(),
    providers: listByokKeyStatus(),
  }));

  ipcMain.handle('byok:set-key', (_event, payload = {}) => setByokKey({
    payload,
    getSettings,
    setByokApiKey,
    listByokKeyStatus,
    syncByokKeyMetadataIntoSettings,
    normalizeAiEngineRoutingSettings,
    persistSettings,
  }));

  ipcMain.handle('byok:clear-key', (_event, payload = {}) => clearByokKey({
    payload,
    getSettings,
    clearByokApiKey,
    listByokKeyStatus,
    syncByokKeyMetadataIntoSettings,
    normalizeAiEngineRoutingSettings,
    persistSettings,
  }));

  ipcMain.handle('byok:get-provider-catalog', () => ({
    status: 'success',
    providers: byokController && typeof byokController.getProviderCatalog === 'function'
      ? byokController.getProviderCatalog()
      : [],
  }));

  ipcMain.handle('byok:discover-models', (_event, payload = {}) => discoverByokModels({
    payload,
    byokController,
  }));

  ipcMain.handle('byok:set-custom-provider', (_event, payload = {}) => saveCustomProvider({
    payload,
    getSettings,
    getByokApiKey,
    setByokApiKey,
    listByokKeyStatus,
    syncByokKeyMetadataIntoSettings,
    normalizeAiEngineRoutingSettings,
    persistSettings,
  }));

  ipcMain.handle('byok:remove-custom-provider', (_event, payload = {}) => removeCustomProvider({
    payload,
    getSettings,
    clearByokApiKey,
    listByokKeyStatus,
    syncByokKeyMetadataIntoSettings,
    normalizeAiEngineRoutingSettings,
    persistSettings,
  }));

  ipcMain.handle('byok:add-custom-model', (_event, payload = {}) => addCustomProviderModel({
    payload,
    getSettings,
    persistSettings,
    normalizeAiEngineRoutingSettings,
  }));
}

module.exports = {
  clearByokKey,
  addCustomProviderModel,
  createCustomProviderId,
  discoverByokModels,
  getAuthStoragePrimed,
  getByokSecureStorageStatus,
  primeByokSecureStorage,
  registerByokIpc,
  removeCustomProvider,
  saveCustomProvider,
  setByokKey,
  updateByokSettingsRouting,
};
