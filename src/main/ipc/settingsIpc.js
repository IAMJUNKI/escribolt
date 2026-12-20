const {
  deriveDictionaryVocabulary,
  normalizeSpeechDictionary,
} = require('../voice/speechDictionary');
const { PRO_LLM_PROVIDER_ID } = require('../app/config');
const { buildLoginUrl } = require('../app/protocol');
const {
  LLM_PROVIDER_ENUM,
  normalizeLlmProviderId,
} = require('../data/byokStore');
const { isCustomProviderId } = require('../../../public/llm/providerRegistry');
const { LOCAL_STT_MODELS } = require('../ai/localModelCatalog');
const {
  PROCESSING_MODE_DEFAULTS,
  PROCESSING_MODE_KEYS,
  SHORTCUT_DEFAULTS,
  buildProcessingModePatch,
  normalizePinnedSidebarItems,
  applyAiEngineModeSelection,
  normalizeRecordingSummaryLanguageCode,
  normalizeRecordingSummaryInstructions,
  normalizeRecordingSummaryStyle,
  normalizeShortcutSettings,
  resolveEffectiveTheme,
} = require('../data/settingsStore');
const {
  normalizeLegacyFluxLanguageHints,
  normalizeLocalSttLanguageMode,
  normalizeNova3LanguageCode,
  normalizeMeetingLanguageMode,
  normalizeSttKeyterms,
  normalizeSttLanguageHints,
  normalizeSttStreamingProfile,
} = require('../voice/sttConfig');

async function setProcessingModeFeature({
  payload = {},
  shell,
  getDeviceIdHash,
  getSettings,
  getUiSettings,
  getRecordModeProcessingWidgetState,
  hasCloudProcessingCredential,
  warmLocalSttRuntimeIfNeeded,
  normalizeAiEngineRoutingSettings,
  listByokKeyStatus,
  persistSettings,
  sendDashboardUiSettingsUpdated,
  syncRecordModeWidget,
  getTrayRecordModeStatus,
  isCurrentSttRouteLocal,
}) {
  const settings = getSettings();
  const feature = String(payload.feature || '').trim();
  const location = payload.location === 'cloud' ? 'cloud' : 'local';
  if (!PROCESSING_MODE_KEYS.includes(feature)) {
    return {
      status: 'error',
      message: 'Unknown processing feature',
      processingMode: getRecordModeProcessingWidgetState(),
    };
  }

  // With your own keys, Cloud is saved even before this workflow's key is added; it runs on this Mac until then.
  if (location === 'cloud' && settings.mode !== 'byok') {
    if (!hasCloudProcessingCredential(feature)) {
      shell.openExternal(buildLoginUrl(getDeviceIdHash()));
      warmLocalSttRuntimeIfNeeded('processing-mode-auth-required');
      return {
        status: 'requires-auth',
        message: 'Sign in is required for cloud processing',
        processingMode: getRecordModeProcessingWidgetState(),
        settings: getUiSettings(),
      };
    }
  }

  settings.processingModes = buildProcessingModePatch(
    { [feature]: location },
    settings.processingModes || PROCESSING_MODE_DEFAULTS,
  );
  settings.aiEngine = normalizeAiEngineRoutingSettings(
    settings.aiEngine,
    settings.mode,
    listByokKeyStatus(),
  );
  persistSettings();
  sendDashboardUiSettingsUpdated(getUiSettings());
  syncRecordModeWidget(getTrayRecordModeStatus());
  if (isCurrentSttRouteLocal()) {
    warmLocalSttRuntimeIfNeeded(`processing-mode:${feature}`);
  }
  return {
    status: 'success',
    processingMode: getRecordModeProcessingWidgetState(),
    settings: getUiSettings(),
  };
}

function updateUiSettings({
  patch = {},
  app,
  nativeTheme,
  getSettings,
  getAuthState,
  themes,
  setSelectedTheme,
  sendMainWindowTheme,
  setLoginItemSettings,
  applyCompanionServerState = () => {},
  applyMeetingPromptWatcherState,
  stickyNoteDefaultPlacementSet,
  stickyNoteColorIdSet,
  clearLastStickyWindowBounds,
  applyVoiceShortcutsWithRollback,
  defaultSettings,
  sidebarWidthMin,
  sidebarWidthMax,
  persistSidebarPinnedItems,
  syncIntervalMinMs,
  syncIntervalMaxMs,
  configureSyncInterval,
  scheduleSyncRun,
  models,
  setSelectedModel,
  postToBackendVoid,
  listByokKeyStatus,
  resolveDefaultNova3Language,
  normalizeAiEngineRoutingSettings,
  shouldRunSync,
  persistSettings,
  syncRecordModeWidget,
  getTrayRecordModeStatus,
  getUiSettings,
  broadcastUiSettingsUpdated,
  isCurrentSttRouteLocal,
  warmLocalSttRuntimeIfNeeded,
}) {
  const settings = getSettings();
  const sttRouteWasLocal = isCurrentSttRouteLocal();
  const previousLocalSttModel = settings.localSttModel;

  if (Object.prototype.hasOwnProperty.call(patch, 'mode') && ['local', 'byok', 'pro'].includes(patch.mode)) {
    if (patch.mode === 'pro' && !getAuthState().isLoggedIn) {
      settings.mode = 'local';
      settings.syncSettings = {
        ...(settings.syncSettings || {}),
        autoSyncEnabled: true,
      };
    } else {
      settings.mode = patch.mode;
      // Remembers the own-key models when entering PRO and restores them when leaving it.
      settings.aiEngine = applyAiEngineModeSelection(settings.aiEngine, settings.mode);
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'theme') && themes.some((theme) => theme.id === patch.theme)) {
    settings.theme = patch.theme;
    const selectedTheme = resolveEffectiveTheme(settings.theme, nativeTheme);
    setSelectedTheme(selectedTheme);
    sendMainWindowTheme(selectedTheme);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'launchAtLogin')) {
    settings.launchAtLogin = !!patch.launchAtLogin;
    setLoginItemSettings({ openAtLogin: settings.launchAtLogin, app });
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'mcpServerEnabled')) {
    settings.mcpServerEnabled = !!patch.mcpServerEnabled;
    applyCompanionServerState(settings.mcpServerEnabled);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'quickNotePopupEnabled')) {
    settings.quickNotePopupEnabled = !!patch.quickNotePopupEnabled;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'meetingPromptConsentGranted')) {
    settings.meetingPromptConsentGranted = !!patch.meetingPromptConsentGranted;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'meetingPromptEnabled')) {
    const enabled = !!patch.meetingPromptEnabled;
    settings.meetingPromptEnabled = enabled && settings.meetingPromptConsentGranted === true;
    if (!enabled) {
      settings.meetingPromptConsentGranted = false;
    }
    if (settings.meetingPromptEnabled) {
      applyMeetingPromptWatcherState({ detectionDisabled: false });
    } else {
      applyMeetingPromptWatcherState();
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'recordingConsentGranted')) {
    settings.recordingConsentGranted = !!patch.recordingConsentGranted;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'stickyNoteDefaultPlacement')
    && stickyNoteDefaultPlacementSet.has(patch.stickyNoteDefaultPlacement)) {
    settings.stickyNoteDefaultPlacement = patch.stickyNoteDefaultPlacement;
    clearLastStickyWindowBounds();
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'stickyNoteDefaultColorId')
    && stickyNoteColorIdSet.has(patch.stickyNoteDefaultColorId)) {
    settings.stickyNoteDefaultColorId = patch.stickyNoteDefaultColorId;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'onboardingCompleted')) {
    const wasCompleted = settings.onboardingCompleted;
    settings.onboardingCompleted = !!patch.onboardingCompleted;
    if (settings.onboardingCompleted && !wasCompleted) {
      applyMeetingPromptWatcherState();
      applyVoiceShortcutsWithRollback({ persistRollback: true });
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'productTourVersionSeen')) {
    const versionSeen = Number(patch.productTourVersionSeen);
    if (Number.isFinite(versionSeen)) {
      settings.productTourVersionSeen = Math.max(0, Math.floor(versionSeen));
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'recordingCaptureMode') && ['system-only', 'all-audio'].includes(patch.recordingCaptureMode)) {
    settings.recordingCaptureMode = patch.recordingCaptureMode;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'meetingLiveTranscript')) {
    settings.meetingLiveTranscript = patch.meetingLiveTranscript === true;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'meetingSpeakerLabels')
    && ['me-them', 'speakers'].includes(patch.meetingSpeakerLabels)) {
    settings.meetingSpeakerLabels = patch.meetingSpeakerLabels;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'recordingSummaryLanguage')) {
    settings.recordingSummaryLanguage = normalizeRecordingSummaryLanguageCode(patch.recordingSummaryLanguage);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'recordingSummaryStyle')) {
    settings.recordingSummaryStyle = normalizeRecordingSummaryStyle(patch.recordingSummaryStyle);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'recordingSummaryInstructions')) {
    settings.recordingSummaryInstructions = normalizeRecordingSummaryInstructions(patch.recordingSummaryInstructions);
  }
  if (patch.processingModes && typeof patch.processingModes === 'object') {
    const nextProcessingModes = buildProcessingModePatch(
      patch.processingModes,
      settings.processingModes || PROCESSING_MODE_DEFAULTS,
    );
    settings.processingModes = nextProcessingModes;
  }
  if (patch.layout && typeof patch.layout === 'object') {
    settings.layout = {
      ...(settings.layout || defaultSettings.layout),
    };
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'sidebarCollapsed')) {
      settings.layout.sidebarCollapsed = !!patch.layout.sidebarCollapsed;
    }
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'sidebarWidth')) {
      const sidebarWidth = Number(patch.layout.sidebarWidth);
      if (Number.isFinite(sidebarWidth)) {
        settings.layout.sidebarWidth = Math.max(
          sidebarWidthMin,
          Math.min(sidebarWidthMax, Math.floor(sidebarWidth)),
        );
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'notesExpanded')) {
      settings.layout.notesExpanded = !!patch.layout.notesExpanded;
    }
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'pinnedExpanded')) {
      settings.layout.pinnedExpanded = !!patch.layout.pinnedExpanded;
    }
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'recordingsExpanded')) {
      settings.layout.recordingsExpanded = !!patch.layout.recordingsExpanded;
    }
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'recentExpanded')) {
      settings.layout.recentExpanded = !!patch.layout.recentExpanded;
    }
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'chatsExpanded')) {
      settings.layout.chatsExpanded = !!patch.layout.chatsExpanded;
    }
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'spacesExpanded')) {
      settings.layout.spacesExpanded = !!patch.layout.spacesExpanded;
    }
    if (Object.prototype.hasOwnProperty.call(patch.layout, 'pinnedSidebarItems')) {
      settings.layout.pinnedSidebarItems = normalizePinnedSidebarItems(patch.layout.pinnedSidebarItems);
      persistSidebarPinnedItems(settings.layout.pinnedSidebarItems);
    }
  }
  if (patch.syncSettings && typeof patch.syncSettings === 'object') {
    const nextSyncSettings = {
      ...settings.syncSettings,
    };
    if (Object.prototype.hasOwnProperty.call(patch.syncSettings, 'autoSyncEnabled')) {
      nextSyncSettings.autoSyncEnabled = true;
    }
    if (Object.prototype.hasOwnProperty.call(patch.syncSettings, 'intervalMs')) {
      const rawInterval = Number(patch.syncSettings.intervalMs);
      if (Number.isFinite(rawInterval)) {
        nextSyncSettings.intervalMs = Math.max(
          syncIntervalMinMs,
          Math.min(syncIntervalMaxMs, Math.floor(rawInterval)),
        );
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch.syncSettings, 'strictPrivacyMode')) {
      nextSyncSettings.strictPrivacyMode = !!patch.syncSettings.strictPrivacyMode;
    }
    nextSyncSettings.autoSyncEnabled = true;
    settings.syncSettings = nextSyncSettings;
    configureSyncInterval();
    scheduleSyncRun(500);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'model') && models.some((model) => model.id === patch.model)) {
    setSelectedModel(patch.model);
    settings.model = patch.model;
    const modelDef = models.find((model) => model.id === patch.model);
    if (modelDef) {
      postToBackendVoid('/set_model', { model_path: modelDef.path });
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'localSttModel')) {
    const sttModel = LOCAL_STT_MODELS.find((model) => model.id === patch.localSttModel);
    if (sttModel && settings.localSttModel !== sttModel.id) {
      settings.localSttModel = sttModel.id;
      postToBackendVoid('/set_stt_model', { model_path: sttModel.path });
    }
  }
  if (patch.shortcuts && typeof patch.shortcuts === 'object') {
    settings.shortcuts = normalizeShortcutSettings({
      ...(settings.shortcuts || SHORTCUT_DEFAULTS),
      ...patch.shortcuts,
    });
    applyVoiceShortcutsWithRollback({ persistRollback: false });
  }

  if (patch.aiEngine && typeof patch.aiEngine === 'object') {
    const nextAiEngine = {
      ...settings.aiEngine,
      apiKeys: {
        ...listByokKeyStatus(),
      },
    };
    const configuredCustomProviderIds = new Set(
      Array.isArray(settings.aiEngine.customProviders)
        ? settings.aiEngine.customProviders.map((provider) => String(provider && provider.id || '').trim().toLowerCase()).filter(isCustomProviderId)
        : [],
    );
    const isAllowedLlmProvider = (provider) => LLM_PROVIDER_ENUM.includes(provider) || configuredCustomProviderIds.has(provider);

    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttProvider')
      && ['deepgram', 'openai', 'groq'].includes(patch.aiEngine.sttProvider)) {
      nextAiEngine.sttProvider = patch.aiEngine.sttProvider;
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttModel')
      && typeof patch.aiEngine.sttModel === 'string'
      && patch.aiEngine.sttModel.trim()) {
      nextAiEngine.sttModel = patch.aiEngine.sttModel.trim();
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'llmProvider')) {
      const normalizedProvider = normalizeLlmProviderId(patch.aiEngine.llmProvider);
      if (isAllowedLlmProvider(normalizedProvider)) {
        nextAiEngine.llmProvider = normalizedProvider;
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'summaryProvider')) {
      const normalizedProvider = normalizeLlmProviderId(patch.aiEngine.summaryProvider);
      if (isAllowedLlmProvider(normalizedProvider)) {
        nextAiEngine.summaryProvider = normalizedProvider;
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'llmModel')) {
      nextAiEngine.llmModel = typeof patch.aiEngine.llmModel === 'string'
        ? patch.aiEngine.llmModel
        : nextAiEngine.llmModel;
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'summaryModel')) {
      nextAiEngine.summaryModel = typeof patch.aiEngine.summaryModel === 'string'
        ? patch.aiEngine.summaryModel
        : nextAiEngine.summaryModel;
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttTranscriptionMode')
      && ['streaming', 'prerecorded'].includes(patch.aiEngine.sttTranscriptionMode)) {
      nextAiEngine.sttTranscriptionMode = patch.aiEngine.sttTranscriptionMode;
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttStreamingProfile')) {
      nextAiEngine.sttStreamingProfile = normalizeSttStreamingProfile(patch.aiEngine.sttStreamingProfile);
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttNova3Language')) {
      const normalizedLanguage = normalizeNova3LanguageCode(patch.aiEngine.sttNova3Language);
      nextAiEngine.sttNova3Language = normalizedLanguage || nextAiEngine.sttNova3Language || resolveDefaultNova3Language();
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'localSttLanguageMode')) {
      nextAiEngine.localSttLanguageMode = normalizeLocalSttLanguageMode(patch.aiEngine.localSttLanguageMode);
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'localSttLanguage')) {
      const normalizedLanguage = normalizeNova3LanguageCode(patch.aiEngine.localSttLanguage);
      nextAiEngine.localSttLanguage = normalizedLanguage || nextAiEngine.localSttLanguage || nextAiEngine.sttNova3Language || resolveDefaultNova3Language();
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttKeyterms')) {
      nextAiEngine.sttKeyterms = normalizeSttKeyterms(patch.aiEngine.sttKeyterms);
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttFluxKeyterms')) {
      nextAiEngine.sttFluxKeyterms = normalizeSttKeyterms(patch.aiEngine.sttFluxKeyterms);
      if (!Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttKeyterms')) {
        nextAiEngine.sttKeyterms = normalizeSttKeyterms(patch.aiEngine.sttFluxKeyterms);
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttFluxLanguageHints')) {
      nextAiEngine.sttFluxLanguageHints = normalizeLegacyFluxLanguageHints(patch.aiEngine.sttFluxLanguageHints);
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttLanguageHints')) {
      nextAiEngine.sttLanguageHints = normalizeSttLanguageHints(patch.aiEngine.sttLanguageHints);
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttDictionary')) {
      nextAiEngine.sttDictionary = normalizeSpeechDictionary(patch.aiEngine.sttDictionary);
      nextAiEngine.sttKeyterms = deriveDictionaryVocabulary(nextAiEngine.sttDictionary);
      nextAiEngine.sttFluxKeyterms = [];
    } else if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'sttKeyterms')) {
      // Legacy callers send a plain word list: keep replacements and the
      // dates of words that are still present.
      const existingEntries = normalizeSpeechDictionary(nextAiEngine.sttDictionary);
      const existingWords = new Map(existingEntries
        .filter((entry) => !entry.heardAs)
        .map((entry) => [entry.term.toLowerCase(), entry]));
      const now = Date.now();
      nextAiEngine.sttDictionary = normalizeSpeechDictionary([
        ...nextAiEngine.sttKeyterms.map((term) => existingWords.get(term.toLowerCase()) || { term, addedAt: now }),
        ...existingEntries.filter((entry) => entry.heardAs),
      ]);
      nextAiEngine.sttKeyterms = deriveDictionaryVocabulary(nextAiEngine.sttDictionary);
    }
    if (Object.prototype.hasOwnProperty.call(patch.aiEngine, 'meetingLanguageMode')) {
      nextAiEngine.meetingLanguageMode = normalizeMeetingLanguageMode(patch.aiEngine.meetingLanguageMode);
    }
    if (settings.mode === 'pro') {
      nextAiEngine.sttProvider = 'deepgram';
      nextAiEngine.llmProvider = PRO_LLM_PROVIDER_ID;
      nextAiEngine.summaryProvider = PRO_LLM_PROVIDER_ID;
    }

    settings.aiEngine = normalizeAiEngineRoutingSettings(
      nextAiEngine,
      settings.mode,
      nextAiEngine.apiKeys
    );
  }

  settings.aiEngine = normalizeAiEngineRoutingSettings(
    settings.aiEngine,
    settings.mode,
    listByokKeyStatus()
  );

  configureSyncInterval();
  if (shouldRunSync()) {
    scheduleSyncRun(500);
  }
  persistSettings();
  syncRecordModeWidget(getTrayRecordModeStatus());
  const latestUiSettings = getUiSettings();
  broadcastUiSettingsUpdated(latestUiSettings);
  // Warm only when this change moves speech to this Mac or picks another speech model.
  // Any other change (a toggle, the sidebar width) would reload a model the idle timer unloaded.
  if (isCurrentSttRouteLocal() && (!sttRouteWasLocal || settings.localSttModel !== previousLocalSttModel)) {
    warmLocalSttRuntimeIfNeeded('settings-update');
  }
  return latestUiSettings;
}

function registerSettingsIpc({
  ipcMain,
  shell,
  app,
  nativeTheme,
  getDeviceIdHash,
  getSettings,
  getUiSettings,
  getAuthState,
  themes,
  setSelectedTheme,
  sendMainWindowTheme,
  setLoginItemSettings,
  applyCompanionServerState = () => {},
  applyMeetingPromptWatcherState,
  stickyNoteDefaultPlacementSet,
  stickyNoteColorIdSet,
  clearLastStickyWindowBounds,
  applyVoiceShortcutsWithRollback,
  defaultSettings,
  sidebarWidthMin,
  sidebarWidthMax,
  persistSidebarPinnedItems,
  syncIntervalMinMs,
  syncIntervalMaxMs,
  configureSyncInterval,
  scheduleSyncRun,
  models,
  setSelectedModel,
  postToBackendVoid,
  resolveDefaultNova3Language,
  shouldRunSync,
  broadcastUiSettingsUpdated,
  getRecordModeProcessingWidgetState,
  hasCloudProcessingCredential,
  warmLocalSttRuntimeIfNeeded,
  normalizeAiEngineRoutingSettings,
  listByokKeyStatus,
  persistSettings,
  sendDashboardUiSettingsUpdated,
  syncRecordModeWidget,
  getTrayRecordModeStatus,
  isCurrentSttRouteLocal,
}) {
  ipcMain.handle('get-ui-settings', () => getUiSettings());

  ipcMain.handle('processing-mode:set-feature', async (_event, payload = {}) => setProcessingModeFeature({
    payload,
    shell,
    getDeviceIdHash,
    getSettings,
    getUiSettings,
    getRecordModeProcessingWidgetState,
    hasCloudProcessingCredential,
    warmLocalSttRuntimeIfNeeded,
    normalizeAiEngineRoutingSettings,
    listByokKeyStatus,
    persistSettings,
    sendDashboardUiSettingsUpdated,
    syncRecordModeWidget,
    getTrayRecordModeStatus,
    isCurrentSttRouteLocal,
  }));

  ipcMain.handle('update-ui-settings', (_event, patch = {}) => updateUiSettings({
    patch,
    app,
    nativeTheme,
    getSettings,
    getAuthState,
    themes,
    setSelectedTheme,
    sendMainWindowTheme,
    setLoginItemSettings,
    applyCompanionServerState,
    applyMeetingPromptWatcherState,
    stickyNoteDefaultPlacementSet,
    stickyNoteColorIdSet,
    clearLastStickyWindowBounds,
    applyVoiceShortcutsWithRollback,
    defaultSettings,
    sidebarWidthMin,
    sidebarWidthMax,
    persistSidebarPinnedItems,
    syncIntervalMinMs,
    syncIntervalMaxMs,
    configureSyncInterval,
    scheduleSyncRun,
    models,
    setSelectedModel,
    postToBackendVoid,
    listByokKeyStatus,
    resolveDefaultNova3Language,
    normalizeAiEngineRoutingSettings,
    shouldRunSync,
    persistSettings,
    syncRecordModeWidget,
    getTrayRecordModeStatus,
    getUiSettings,
    broadcastUiSettingsUpdated,
    isCurrentSttRouteLocal,
    warmLocalSttRuntimeIfNeeded,
  }));
}

module.exports = {
  registerSettingsIpc,
  setProcessingModeFeature,
  updateUiSettings,
};
