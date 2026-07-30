const crypto = require('crypto');

function computeDeviceIdHash({
  machineIdSync,
  deviceIdHashSalt,
  state,
  logger = console,
} = {}) {
  if (state.cachedDeviceIdHash !== null) {
    return state.cachedDeviceIdHash;
  }
  if (typeof machineIdSync !== 'function') {
    if (!state.loggedMissingDeviceIdWarning) {
      state.loggedMissingDeviceIdWarning = true;
      logger.warn('[auth] Device hash unavailable because node-machine-id could not be loaded.');
    }
    state.cachedDeviceIdHash = '';
    return state.cachedDeviceIdHash;
  }
  try {
    const rawMachineId = String(machineIdSync({ original: true }) || '').trim();
    if (!rawMachineId) {
      state.cachedDeviceIdHash = '';
      return state.cachedDeviceIdHash;
    }
    state.cachedDeviceIdHash = crypto
      .createHash('sha256')
      .update(`${deviceIdHashSalt}:${rawMachineId}`)
      .digest('hex');
    return state.cachedDeviceIdHash;
  } catch (error) {
    logger.warn('[auth] Failed to compute device ID hash:', error.message);
    state.cachedDeviceIdHash = '';
    return state.cachedDeviceIdHash;
  }
}

function getDeviceIdHash(context = {}) {
  const hash = computeDeviceIdHash(context);
  return typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) ? hash : '';
}

function createDeviceIdHashResolver({
  machineIdSync,
  deviceIdHashSalt,
  logger = console,
} = {}) {
  const state = {
    cachedDeviceIdHash: null,
    loggedMissingDeviceIdWarning: false,
  };
  const context = {
    machineIdSync,
    deviceIdHashSalt,
    logger,
    state,
  };
  return {
    computeDeviceIdHash: () => computeDeviceIdHash(context),
    getDeviceIdHash: () => getDeviceIdHash(context),
  };
}

function handleCloudTrialExhausted({
  detail = {},
  settings,
  persistSettings,
  notificationClass,
  getLastNoticeAt,
  setLastNoticeAt,
  sendDashboardCloudTrialExhausted,
} = {}) {
  const shouldLockStrictPrivacy = settings && settings.mode === 'pro';
  const alreadyStrict = settings && settings.syncSettings && settings.syncSettings.strictPrivacyMode === true;

  if (shouldLockStrictPrivacy && !alreadyStrict) {
    settings.syncSettings = {
      ...(settings.syncSettings || {}),
      strictPrivacyMode: true,
    };
    persistSettings();
  }

  const message = 'Cloud Trial Exhausted. Switched to Local processing';
  const now = Date.now();
  if ((now - getLastNoticeAt()) > 10_000) {
    setLastNoticeAt(now);

    if (notificationClass && notificationClass.isSupported && notificationClass.isSupported()) {
      try {
        const notification = new notificationClass({
          title: 'Escribolt',
          body: message,
        });
        notification.show();
      } catch (_err) {
        // Ignore notification delivery failures.
      }
    }
  }

  sendDashboardCloudTrialExhausted({
    message,
    detail,
  });
}

async function fetchCurrentUsageSummary({
  backendBaseUrl,
  proRequestWithAutoRefresh,
  requestJson,
} = {}) {
  const result = await proRequestWithAutoRefresh((jwt) => requestJson({
    targetUrl: `${backendBaseUrl}/api/usage/current`,
    method: 'GET',
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
  }));

  if (result.statusCode < 200 || result.statusCode >= 300) {
    return {
      error: (result.payload && result.payload.error)
        ? result.payload.error
        : `Usage request failed with status ${result.statusCode}`,
    };
  }

  return result.payload || { error: 'Empty usage response' };
}

function switchToLocalProcessingAfterAuthLoss({
  reason = 'auth-loss',
  settings,
  normalizeProcessingModes,
  processingModeDefaults,
  normalizeAiEngineRoutingSettings,
  listByokKeyStatus,
  persistSettings,
  warmLocalSttRuntimeIfNeeded,
} = {}) {
  settings.mode = 'local';
  settings.processingModes = normalizeProcessingModes(processingModeDefaults, 'local');
  settings.aiEngine = normalizeAiEngineRoutingSettings(
    settings.aiEngine,
    settings.mode,
    listByokKeyStatus()
  );
  persistSettings();
  warmLocalSttRuntimeIfNeeded(reason);
}

async function applyCloudProcessingDefaultsForEligibleAccount({
  reason = 'auth',
  fetchCurrentUsageSummary,
  settings,
  buildProcessingModePatch,
  processingModeDefaults,
  normalizeAiEngineRoutingSettings,
  listByokKeyStatus,
  persistSettings,
  syncRecordModeWidget,
  getTrayRecordModeStatus,
  getUiSettings,
  broadcastUiSettingsUpdated,
  logger = console,
} = {}) {
  try {
    const usage = await fetchCurrentUsageSummary();
    const sttAllowed = usageAllowsCloudQuota(usage, 'stt');
    const aiAllowed = usageAllowsCloudQuota(usage, 'ai');
    const patch = {};

    if (sttAllowed) {
      patch.dictation = 'cloud';
      patch.meetingTranscription = 'cloud';
    }
    if (aiAllowed) {
      patch.aiActions = 'cloud';
      patch.summaries = 'cloud';
    }
    if (!Object.keys(patch).length) {
      logger.log(`[auth] Cloud defaults skipped (${reason}): no remaining quota.`);
      return false;
    }

    settings.mode = 'pro';
    settings.processingModes = buildProcessingModePatch(
      patch,
      settings.processingModes || processingModeDefaults,
    );
    settings.aiEngine = normalizeAiEngineRoutingSettings(
      settings.aiEngine,
      settings.mode,
      listByokKeyStatus(),
    );
    persistSettings();
    syncRecordModeWidget(getTrayRecordModeStatus());

    broadcastUiSettingsUpdated(getUiSettings());
    logger.log(`[auth] Cloud processing defaults applied (${reason}): ${Object.keys(patch).join(', ')}`);
    return true;
  } catch (error) {
    logger.warn(`[auth] Cloud defaults check failed (${reason}):`, error && error.message ? error.message : error);
    return false;
  }
}

async function proRequestWithAutoRefresh({
  callFn,
  readAuthJwtWithAutoRefresh,
  refreshAuthToken,
  clearAuthJwt,
  broadcastAuthState,
  switchToLocalProcessingAfterAuthLoss,
  handleCloudTrialExhausted,
} = {}) {
  let jwt = await readAuthJwtWithAutoRefresh();
  if (!jwt) {
    throw new Error('PRO authentication is required (no valid token)');
  }

  const result = await callFn(jwt);

  if (result && result.statusCode === 403 && result.payload && result.payload.code === 'TRIAL_EXHAUSTED') {
    handleCloudTrialExhausted(result.payload);
  }

  if (result.statusCode !== 401) {
    return result;
  }

  const isTokenExpired = result.payload
    && (result.payload.code === 'TOKEN_EXPIRED' || result.payload.error === 'Token expired');

  if (!isTokenExpired) {
    clearAuthJwt();
    broadcastAuthState();
    switchToLocalProcessingAfterAuthLoss('pro-auth-401');
    return result;
  }

  console.log('[auth] 401 TOKEN_EXPIRED received — attempting refresh and retry');
  const refreshedJwt = await refreshAuthToken();
  if (!refreshedJwt) {
    clearAuthJwt();
    broadcastAuthState();
    switchToLocalProcessingAfterAuthLoss('pro-auth-refresh-failed');
    return result;
  }

  const retried = await callFn(refreshedJwt);
  if (retried && retried.statusCode === 403 && retried.payload && retried.payload.code === 'TRIAL_EXHAUSTED') {
    handleCloudTrialExhausted(retried.payload);
  }
  return retried;
}

async function refreshAuthToken({
  state,
  backendBaseUrl,
  requestJson,
  getDeviceIdHash,
  readStoredRefreshToken,
  getStoredAuthProfile,
  writeAuthJwt,
  writeAuthProfile,
  broadcastAuthState,
  logger = console,
} = {}) {
  if (state.refreshInFlight) {
    return state.refreshInFlight;
  }

  state.refreshInFlight = (async () => {
    const storedRefreshToken = readStoredRefreshToken();
    if (!storedRefreshToken) {
      logger.warn('[auth] No refresh token available — cannot auto-refresh');
      return null;
    }

    try {
      const result = await requestJson({
        targetUrl: `${backendBaseUrl}/api/auth/refresh`,
        method: 'POST',
        body: {
          refreshToken: storedRefreshToken,
          deviceIdHash: getDeviceIdHash(),
        },
      });

      if (result.statusCode < 200 || result.statusCode >= 300) {
        logger.warn(`[auth] Refresh token request failed with status ${result.statusCode}`);
        return null;
      }

      const newAccessToken = result.payload && typeof result.payload.accessToken === 'string'
        ? result.payload.accessToken
        : '';
      if (!newAccessToken) {
        logger.warn('[auth] Refresh response missing access token');
        return null;
      }

      const storedProfile = getStoredAuthProfile();
      writeAuthJwt(newAccessToken, 'refresh');
      writeAuthProfile({
        refreshToken: result.payload && typeof result.payload.refreshToken === 'string'
          ? result.payload.refreshToken
          : storedRefreshToken,
        email: result.payload && result.payload.user && typeof result.payload.user.email === 'string'
          ? result.payload.user.email
          : String(storedProfile.email || ''),
        displayName: result.payload && result.payload.user && typeof result.payload.user.displayName === 'string'
          ? result.payload.user.displayName
          : String(storedProfile.displayName || ''),
        plan: result.payload && result.payload.user && typeof result.payload.user.plan === 'string'
          ? result.payload.user.plan
          : String(storedProfile.plan || ''),
      });

      broadcastAuthState();
      logger.log('[auth] Token refreshed successfully');
      return newAccessToken;
    } catch (err) {
      logger.error('[auth] Token refresh failed:', err.message);
      return null;
    }
  })();

  try {
    return await state.refreshInFlight;
  } finally {
    state.refreshInFlight = null;
  }
}

async function readAuthJwtWithAutoRefresh({
  readAuthJwt,
  isJwtExpiringSoon,
  refreshAuthToken,
  clearAuthJwt,
  broadcastAuthState,
  switchToLocalProcessingAfterAuthLoss,
  logger = console,
} = {}) {
  const jwt = readAuthJwt();
  if (!jwt) return null;

  if (!isJwtExpiringSoon(jwt)) {
    return jwt;
  }

  logger.log('[auth] Access token expired or expiring soon — attempting auto-refresh');
  const refreshedJwt = await refreshAuthToken();
  if (refreshedJwt) {
    return refreshedJwt;
  }

  logger.warn('[auth] Auto-refresh failed — clearing auth state');
  clearAuthJwt();
  broadcastAuthState();
  switchToLocalProcessingAfterAuthLoss('auth-refresh-failed');
  return null;
}

function createAuthRefreshController({
  backendBaseUrl,
  requestJson,
  getDeviceIdHash,
  readStoredRefreshToken,
  getStoredAuthProfile,
  writeAuthJwt,
  writeAuthProfile,
  broadcastAuthState,
  readAuthJwt,
  isJwtExpiringSoon,
  clearAuthJwt,
  switchToLocalProcessingAfterAuthLoss,
  logger = console,
} = {}) {
  const state = {
    refreshInFlight: null,
  };
  const context = {
    state,
    backendBaseUrl,
    requestJson,
    getDeviceIdHash,
    readStoredRefreshToken,
    getStoredAuthProfile,
    writeAuthJwt,
    writeAuthProfile,
    broadcastAuthState,
    logger,
  };
  return {
    refreshAuthToken: () => refreshAuthToken(context),
    readAuthJwtWithAutoRefresh: () => readAuthJwtWithAutoRefresh({
      readAuthJwt,
      isJwtExpiringSoon,
      refreshAuthToken: () => refreshAuthToken(context),
      clearAuthJwt,
      broadcastAuthState,
      switchToLocalProcessingAfterAuthLoss,
      logger,
    }),
  };
}

function createAuthAndBillingController({
  backendBaseUrl,
  requestJson,
  getDeviceIdHash,
  readStoredRefreshToken,
  getStoredAuthProfile,
  writeAuthJwt,
  writeAuthProfile,
  broadcastAuthState: broadcastAuthStateOverride,
  readAuthJwt,
  isJwtExpiringSoon,
  clearAuthJwt,
  getAuthState,
  getDashboardWindow = () => null,
  settings,
  getSettings = () => settings,
  normalizeProcessingModes,
  processingModeDefaults,
  normalizeAiEngineRoutingSettings,
  listByokKeyStatus,
  persistSettings,
  warmLocalSttRuntimeIfNeeded,
  notificationClass,
  buildProcessingModePatch,
  syncRecordModeWidget,
  getTrayRecordModeStatus,
  getUiSettings,
  getMainWindow = () => null,
  extractAuthPayloadFromDeepLink,
  decodeJwtPayload,
  proLlmProviderId,
  normalizeProLlmModelAlias,
  createDashboardWindow,
  logger = console,
} = {}) {
  let lastTrialExhaustedNoticeAt = 0;

  function resolveSettings() {
    return getSettings();
  }

  function switchToLocalProcessingAfterAuthLossController(reason = 'auth-loss') {
    return switchToLocalProcessingAfterAuthLoss({
      reason,
      settings: resolveSettings(),
      normalizeProcessingModes,
      processingModeDefaults,
      normalizeAiEngineRoutingSettings,
      listByokKeyStatus,
      persistSettings,
      warmLocalSttRuntimeIfNeeded,
    });
  }

  function broadcastAuthState() {
    if (typeof broadcastAuthStateOverride === 'function') {
      return broadcastAuthStateOverride();
    }
    const authState = getAuthState();
    const dashboardWindow = getDashboardWindow();
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('auth-state-updated', authState);
    }
    return undefined;
  }

  const authRefreshController = createAuthRefreshController({
    backendBaseUrl,
    requestJson,
    getDeviceIdHash,
    readStoredRefreshToken,
    getStoredAuthProfile,
    writeAuthJwt,
    writeAuthProfile,
    broadcastAuthState,
    readAuthJwt,
    isJwtExpiringSoon,
    clearAuthJwt,
    switchToLocalProcessingAfterAuthLoss: switchToLocalProcessingAfterAuthLossController,
    logger,
  });

  function refreshAuthTokenController() {
    return authRefreshController.refreshAuthToken();
  }

  function readAuthJwtWithAutoRefreshController() {
    return authRefreshController.readAuthJwtWithAutoRefresh();
  }

  function handleCloudTrialExhaustedController(detail = {}) {
    return handleCloudTrialExhausted({
      detail,
      settings: resolveSettings(),
      persistSettings,
      notificationClass,
      getLastNoticeAt: () => lastTrialExhaustedNoticeAt,
      setLastNoticeAt: (value) => {
        lastTrialExhaustedNoticeAt = value;
      },
      sendDashboardCloudTrialExhausted: (payload) => {
        const dashboardWindow = getDashboardWindow();
        if (dashboardWindow && !dashboardWindow.isDestroyed()) {
          dashboardWindow.webContents.send('cloud-trial-exhausted', payload);
        }
      },
    });
  }

  function fetchCurrentUsageSummaryController() {
    return fetchCurrentUsageSummary({
      backendBaseUrl,
      proRequestWithAutoRefresh: proRequestWithAutoRefreshController,
      requestJson,
    });
  }

  function applyCloudProcessingDefaultsForEligibleAccountController(reason = 'auth') {
    return applyCloudProcessingDefaultsForEligibleAccount({
      reason,
      fetchCurrentUsageSummary: fetchCurrentUsageSummaryController,
      settings: resolveSettings(),
      buildProcessingModePatch,
      processingModeDefaults,
      normalizeAiEngineRoutingSettings,
      listByokKeyStatus,
      persistSettings,
      syncRecordModeWidget,
      getTrayRecordModeStatus,
      getUiSettings,
      broadcastUiSettingsUpdated: (latestUiSettings) => {
        const dashboardWindow = getDashboardWindow();
        if (dashboardWindow && !dashboardWindow.isDestroyed()) {
          dashboardWindow.webContents.send('ui-settings-updated', latestUiSettings);
        }
        const mainWindow = getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('ui-settings-updated', latestUiSettings);
        }
      },
      logger,
    });
  }

  function proRequestWithAutoRefreshController(callFn) {
    return proRequestWithAutoRefresh({
      callFn,
      readAuthJwtWithAutoRefresh: readAuthJwtWithAutoRefreshController,
      refreshAuthToken: refreshAuthTokenController,
      clearAuthJwt,
      broadcastAuthState,
      switchToLocalProcessingAfterAuthLoss: switchToLocalProcessingAfterAuthLossController,
      handleCloudTrialExhausted: handleCloudTrialExhaustedController,
    });
  }

  function handleAuthDeepLinkController(urlString) {
    return handleAuthDeepLink({
      urlString,
      extractAuthPayloadFromDeepLink,
      decodeJwtPayload,
      writeAuthJwt,
      writeAuthProfile,
      readStoredRefreshToken,
      getStoredAuthProfile,
      settings: resolveSettings(),
      proLlmProviderId,
      normalizeProLlmModelAlias,
      persistSettings,
      broadcastAuthState,
      applyCloudProcessingDefaultsForEligibleAccount: applyCloudProcessingDefaultsForEligibleAccountController,
      createDashboardWindow,
      logger,
    });
  }

  return {
    applyCloudProcessingDefaultsForEligibleAccount: applyCloudProcessingDefaultsForEligibleAccountController,
    broadcastAuthState,
    fetchCurrentUsageSummary: fetchCurrentUsageSummaryController,
    handleAuthDeepLink: handleAuthDeepLinkController,
    handleCloudTrialExhausted: handleCloudTrialExhaustedController,
    proRequestWithAutoRefresh: proRequestWithAutoRefreshController,
    readAuthJwtWithAutoRefresh: readAuthJwtWithAutoRefreshController,
    refreshAuthToken: refreshAuthTokenController,
    switchToLocalProcessingAfterAuthLoss: switchToLocalProcessingAfterAuthLossController,
  };
}

function handleAuthDeepLink({
  urlString,
  extractAuthPayloadFromDeepLink,
  decodeJwtPayload,
  writeAuthJwt,
  writeAuthProfile,
  readStoredRefreshToken,
  getStoredAuthProfile,
  settings,
  proLlmProviderId,
  normalizeProLlmModelAlias,
  persistSettings,
  broadcastAuthState,
  applyCloudProcessingDefaultsForEligibleAccount,
  createDashboardWindow,
  logger = console,
} = {}) {
  const authPayload = extractAuthPayloadFromDeepLink(urlString);
  if (!authPayload || !authPayload.accessToken) {
    return false;
  }

  try {
    writeAuthJwt(authPayload.accessToken, 'deeplink');
    const payload = decodeJwtPayload(authPayload.accessToken);
    const storedProfile = getStoredAuthProfile();
    writeAuthProfile({
      refreshToken: authPayload.refreshToken || readStoredRefreshToken(),
      email: payload && typeof payload.email === 'string' ? payload.email : String(storedProfile.email || ''),
      displayName: String(storedProfile.displayName || ''),
      plan: payload && typeof payload.plan === 'string' ? payload.plan : String(storedProfile.plan || 'free'),
    });
    settings.mode = 'pro';
    settings.aiEngine.sttProvider = 'deepgram';
    settings.aiEngine.llmProvider = proLlmProviderId;
    settings.aiEngine.summaryProvider = proLlmProviderId;
    settings.aiEngine.llmModel = normalizeProLlmModelAlias(settings.aiEngine.llmModel);
    settings.aiEngine.summaryModel = normalizeProLlmModelAlias(settings.aiEngine.summaryModel);

    persistSettings();
    broadcastAuthState();
    applyCloudProcessingDefaultsForEligibleAccount('auth-deeplink').catch((error) => {
      logger.warn('[auth] Cloud defaults application failed:', error && error.message ? error.message : error);
    });
    createDashboardWindow();
    return true;
  } catch (e) {
    logger.error('Failed to persist auth token from deep link:', e.message);
    return false;
  }
}

function isTrialExhaustedResponseError(error) {
  const message = String(error && error.message ? error.message : '').toUpperCase();
  return message.includes('TRIAL_EXHAUSTED') || message.includes('QUOTA_EXCEEDED') || message.includes('LIMIT_EXCEEDED');
}

function meterHasRemainingQuota(meter = {}) {
  const limit = Number(meter && meter.limit);
  const used = Number(meter && meter.used);
  if (!Number.isFinite(limit) || limit <= 0) {
    return false;
  }
  if (!Number.isFinite(used)) {
    return true;
  }
  return used < limit;
}

function usageAllowsCloudQuota(usage = {}, quota = '') {
  if (!usage || typeof usage !== 'object' || usage.error) {
    return false;
  }
  if (usage.cloudAccess === false) {
    return false;
  }
  if (quota === 'stt') {
    const trialRemaining = Number(usage.trialRemaining && usage.trialRemaining.sttSeconds);
    return meterHasRemainingQuota(usage.stt) || (Number.isFinite(trialRemaining) && trialRemaining > 0);
  }
  if (quota === 'ai') {
    const trialRemaining = Number(usage.trialRemaining && usage.trialRemaining.aiActions);
    return meterHasRemainingQuota(usage.aiActions) || (Number.isFinite(trialRemaining) && trialRemaining > 0);
  }
  return false;
}

module.exports = {
  applyCloudProcessingDefaultsForEligibleAccount,
  computeDeviceIdHash,
  createAuthAndBillingController,
  createAuthRefreshController,
  createDeviceIdHashResolver,
  fetchCurrentUsageSummary,
  getDeviceIdHash,
  handleAuthDeepLink,
  handleCloudTrialExhausted,
  isTrialExhaustedResponseError,
  meterHasRemainingQuota,
  proRequestWithAutoRefresh,
  readAuthJwtWithAutoRefresh,
  refreshAuthToken,
  switchToLocalProcessingAfterAuthLoss,
  usageAllowsCloudQuota,
};
