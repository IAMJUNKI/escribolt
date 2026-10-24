const { normalizeProviderId } = require('../../../public/llm/providerRegistry');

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

async function discoverByokModels({ payload = {}, byokController } = {}) {
  const provider = typeof payload.provider === 'string' ? payload.provider : '';
  try {
    if (!byokController || typeof byokController.discoverModels !== 'function') {
      throw new Error('BYOK model discovery is unavailable');
    }
    return {
      status: 'success',
      ...(await byokController.discoverModels(provider)),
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
}

module.exports = {
  clearByokKey,
  discoverByokModels,
  getAuthStoragePrimed,
  getByokSecureStorageStatus,
  primeByokSecureStorage,
  registerByokIpc,
  setByokKey,
  updateByokSettingsRouting,
};
