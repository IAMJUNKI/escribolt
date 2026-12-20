const {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  Tray,
  Menu,
  screen,
  ipcMain,
  shell,
  safeStorage,
  session,
  desktopCapturer,
  systemPreferences,
  nativeTheme,
  Notification,
} = require('electron');
const { execFile, execFileSync, execSync, spawn } = require('child_process');
const path = require('path');
const PUBLIC_DIR = path.join(__dirname, '../../public');
const BUILD_INDEX_PATH = path.join(__dirname, '../../build/index.html');
const http = require('http');
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');
let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (error) {
  console.warn('[updates] electron-updater is not installed; app updates are disabled.', error.message);
}
let machineIdSync = null;
try {
  ({ machineIdSync } = require('node-machine-id'));
} catch (error) {
  console.warn('[auth] node-machine-id is not installed; cloud trial device binding may be unavailable.', error.message);
}
const { SttRouter } = require('../../public/stt/SttRouter');
const { LlmRouter } = require('../../public/llm/LlmRouter');
const {
  MeetingPromptStateMachine,
  detectMeetingFromMicState,
} = require('../../public/meetingDetection');
const {
  createMeetingPromptController,
} = require('./meeting/meetingPrompt');
const { resolveMicActivityHelperPath } = require('./meeting/micActivityHelper');
const {
  shouldAllowLocalSttFallback,
} = require('../../public/sttFallbackPolicy');
const {
  ANTHROPIC_AGENT_MODEL,
  APP_AUTH_REDIRECT_URI,
  APP_PROTOCOL,
  BACKEND_BASE_URL,
  CAPABILITY_ISSUE_URL,
  DEVICE_ID_HASH_SALT,
  ENABLE_EXPERIMENTAL_ELECTRON_MAC_LOOPBACK,
  GEMINI_AGENT_MODEL,
  GROQ_AGENT_MODEL,
  LOOPBACK_FEATURE_FLAGS,
  NATIVE_MAC_FN_KEY_HELPER_PATH,
  NATIVE_MAC_LOOPBACK_HELPER_PATH,
  OPENAI_AGENT_MODEL,
  PRO_ASK_MAX_TOKENS,
  PRO_BRANDED_LLM_MODELS,
  PRO_DEFAULT_LLM_MODEL_ALIAS,
  PRO_LLM_PROVIDER_ID,
  PRO_MEMORY_SUMMARY_MAX_TOKENS,
  PRO_SUMMARY_MAX_TOKENS,
  RELAY_LLM_TRANSFORM_URL,
  TEMP_DEEPGRAM_KEY_URL,
  USE_SYSTEM_SCREEN_PICKER,
} = require('./app/config');
const {
  buildLoginUrl,
  isBillingReturnDeepLink,
  createProtocolController,
  handleSecondInstanceDeepLink,
  registerAppProtocolClient,
  registerExternalNavigationHandler,
  registerExternalUrlIpc,
} = require('./app/protocol');
const {
  saveNoteDataFromInput: saveNoteDataFromInputFromNotesIpc,
} = require('./ipc/notesIpc');
const {
  registerMainIpcHandlers,
} = require('./ipc/registerMainIpcHandlers');
const {
  getProModelOptions,
} = require('./ipc/proModelsIpc');
const {
  getAllRecordings,
} = require('./ipc/recordingsIpc');
const {
  getLocalSttStatus,
  warmLocalStt,
} = require('./ipc/runtimeIpc');
const {
  createUpdateController,
} = require('./app/updates');
const {
  createJsonRequester,
  extractApiErrorMessage,
  extractMessageContent,
} = require('./ai/httpClient');
const {
  compressChatHistory,
  localSearchSpace,
} = require('./ai/chatHandlers');
const {
  installAgentSkills: installAgentSkillsFromModule,
} = require('./companion/agentSkills');
const {
  createCompanionCliServerController,
} = require('./companion/companionCliServer');
const {
  escapeAppleScriptString,
  exportNoteAppleNotes,
  exportNoteHtml,
  exportNoteMarkdown,
  exportNotePdf,
} = require('./exports/noteExport');
const {
  exportRecordingAppleNotes,
  exportRecordingMarkdown,
} = require('./exports/recordingExport');
const {
  createAuthAndBillingController,
  createDeviceIdHashResolver,
  isTrialExhaustedResponseError,
} = require('./ai/authAndBilling');
const {
  createRecordingSummaryController,
} = require('./ai/recordingSummary');
const {
  createByokController,
} = require('./ai/byokController');
const {
  LOCAL_LLM_MODELS,
  getLocalSttModel,
} = require('./ai/localModelCatalog');
const {
  runByokAnthropicCompletion,
  runByokGeminiCompletion,
} = require('./ai/providerCompletions');
const {
  createAiRoutingController,
  createMainRoutingController,
  isRoutePlanLocal,
  resolveFeatureRoute,
} = require('./ai/routing');
const {
  buildFallbackAskContext,
  buildGlobalAskContextBundle,
  clampAskText,
  createGlobalAskController,
  normalizeGlobalAskContextSelection,
  normalizeGlobalAskHistoryMessages,
  normalizeGlobalAskModelSelection,
  resolveGlobalAskContextCharLimit,
  selectAskContextTurns,
  splitAskSpeakableSentences,
  truncateAskTurnText,
} = require('./ai/globalAsk');
const {
  createBackendClientController,
} = require('./backend/backendClient');
const {
  createRuntimeStatusController,
  getLocalAiRuntimePayload: buildLocalAiRuntimePayload,
  isSttSessionPlanLocalRoute,
} = require('./backend/runtimeStatus');
const {
  createBackendProcessController,
  findFreePort,
  initializeBackendAuthToken: initializeBackendAuthTokenFromProcess,
} = require('./backend/backendProcess');
const { resolveFfmpegBinaryPath } = require('./utils/ffmpeg');
const {
  createOperationTimeoutError,
  delay,
  runWithTimeout,
  waitMs,
} = require('./utils/timing');
const {
  sanitizeVoiceActionTranscript: sanitizeVoiceActionTranscriptFromModule,
} = require('./voice/transcriptSanitizer');
const { applyDictionaryReplacements, getDictionaryRemovals } = require('./voice/speechDictionary');
const { removeFillerWords } = require('./voice/fillerWords');
const { resolveSpeechPlanForSettings } = require('./voice/sttConfig');
const {
  createDictationHistoryRecorder,
  createDictationHistoryStore,
  createFrontmostAppReader,
} = require('./voice/dictationHistory');
const { registerDictationHistoryIpc } = require('./ipc/dictationHistoryIpc');
const { createDictationRetryAudioStore } = require('./voice/dictationRetryAudio');

// Dictionary replacements ("escrow bolt" -> "Escribolt") run on every
// dictation and quick-note transcript before the usual clean-up.
function applySpeechDictionary(text) {
  return applyDictionaryReplacements(text, settings?.aiEngine?.sttDictionary || []);
}

// The languages the user speaks, so filler removal knows when "um" can be
// a real word (Portuguese, German). Empty means auto-detect.
function getConfiguredSpeechLanguages(intent = 'transcription') {
  try {
    const plan = resolveSpeechPlanForSettings(settings?.aiEngine || {}, {
      intent,
      defaultLanguage: resolveDefaultNova3Language(),
    });
    return plan.mode === 'single' ? [plan.cloudLanguage] : plan.languageHints;
  } catch (_error) {
    return [];
  }
}

// Every finished transcript (dictation, quick notes, meetings): the user's
// Dictionary replacements, then filler removal: the built-in fillers ("um",
// "uh") and the user's own (replacements with nothing to write).
function cleanFinishedTranscript(text, intent = 'transcription') {
  return removeFillerWords(applySpeechDictionary(text), {
    languages: getConfiguredSpeechLanguages(intent),
    extraFillers: getDictionaryRemovals(settings?.aiEngine?.sttDictionary || []),
  });
}

function sanitizeVoiceActionTranscript(text, options) {
  return sanitizeVoiceActionTranscriptFromModule(cleanFinishedTranscript(text, 'transcription'), options);
}
const {
  createQuickNoteCompletionController,
} = require('./voice/quickNoteCompletion');
const {
  createDictationLifecycleController,
} = require('./voice/dictationLifecycle');
const {
  createVoiceActionPipelineController,
  createDictationPasteController,
  createExpectedDictationCancelError,
  getDictationFailureBannerMessage: getDictationFailureBannerMessageFromPipeline,
  isExpectedDictationCancelError,
} = require('./voice/voiceActionPipeline');
const {
  createSpeculativeStreamingController,
} = require('./voice/speculativeStreaming');
const {
  createVoiceActionStatusController,
  normalizeVoiceActionMode,
} = require('./voice/voiceActionMessages');
const {
  DEEPGRAM_STREAMING_TARGET_CHUNK_BYTES,
  PRO_STT_LANGUAGE,
  PRO_STT_MODEL,
  STT_STREAMING_PROFILE_MONOLINGUAL,
  STT_STREAMING_PROFILE_MULTILINGUAL,
  normalizeLegacyFluxLanguageHints,
  normalizeLocalSttLanguageMode,
  normalizeNova3LanguageCode,
  normalizeSttKeyterms,
  normalizeSttStreamingProfile,
  normalizeTempDeepgramResponse,
  isCachedDeepgramCredentialValid,
  resolveDeepgramBatchLanguage,
  resolveDefaultNova3Language: resolveDefaultNova3LanguageFromConfig,
  resolveKeytermsForStreaming,
  resolveLocalWhisperLanguageForSettings,
  resolveNova3StreamingConfigForSettings,
} = require('./voice/sttConfig');
const {
  createVoiceShortcutsController,
} = require('./shortcuts/voiceShortcuts');
const {
  createFnKeyHelperController,
} = require('./shortcuts/fnKeyHelper');
const { createLiveMeetingTranscriber: createLiveMeetingTranscriberFromModule } = require('./recordMode/liveMeetingTranscriber');
const {
  createLiveMeetingConnectionFactory,
  normalizeLabelMode: normalizeMeetingSpeakerLabels,
  resolveLiveMeetingPlan,
} = require('./recordMode/liveMeetingConnection');
const { createStreamUsageReporter: createLiveStreamUsageReporter } = require('./voice/streamUsageReporter');
const { createLiveMeetingWindowController } = require('./windows/liveMeetingWindow');
const { createMeetingIdlePrompt } = require('./recordMode/meetingIdlePrompt');
const {
  INPUT_MONITORING_STATUS_EVENT,
  createInputMonitoringMonitor,
  resolveResponsibleAppName,
} = require('./permissions/inputMonitoringMonitor');
const {
  createTrayController,
} = require('./windows/tray');
const {
  createWindow,
  createMainWidgetController,
  getCenteredMainWidgetPosition,
} = require('./windows/mainWidget');
const {
  installApplicationMenu,
} = require('./windows/menu');
const {
  createDashboardWindowController,
} = require('./windows/dashboardWindow');
const {
  createStickyWindowsController,
} = require('./windows/stickyWindows');
const {
  deleteFileIfExists,
  encodeAudioToOpus,
  getFileSizeIfExists,
  preprocessRecordModeAudio: preprocessRecordModeAudioFromModule,
  probeAudioDurationMs,
} = require('./recordMode/audioProcessing');

// Only worth an ffmpeg pass for uploads over ~1 minute of 16 kHz PCM; short
// dictation fallbacks go up as WAV to avoid extra latency.
const CLOUD_UPLOAD_OPUS_MIN_BYTES = 2 * 1024 * 1024;

async function encodeAudioForCloudUpload(audioPath) {
  if (!ffmpegBinaryPath) return null;
  const sizeBytes = await getFileSizeIfExists(audioPath);
  if (sizeBytes < CLOUD_UPLOAD_OPUS_MIN_BYTES) return null;
  const outputPath = path.join(app.getPath('temp'), `escribolt-upload-${crypto.randomUUID()}.ogg`);
  await encodeAudioToOpus(audioPath, outputPath, { ffmpegBinaryPath });
  return {
    path: outputPath,
    cleanup: () => deleteFileIfExists(outputPath),
  };
}
const {
  createProDeepgramCredentialController,
} = require('./recordMode/deepgramCredential');
const {
  createRecordModeSessionController,
} = require('./recordMode/recordModeSession');
const {
  createNativeMacAudioController,
  createNativeRecordModeSession: createNativeRecordModeSessionFromModule,
  getNativeMacSystemAudioPermissionStatus: getNativeMacSystemAudioPermissionStatusFromModule,
  runNativeMacSystemAudioPermissionPreflight: runNativeMacSystemAudioPermissionPreflightFromModule,
  runNativeMacSystemAudioPermissionProbe: runNativeMacSystemAudioPermissionProbeFromModule,
} = require('./recordMode/nativeMacAudio');
const {
  createRecordModeWidgetController,
} = require('./widgets/recordModeWidget');
const {
  CHATS_STATE_KEY,
  NOTES_STATE_KEY,
  RECORDINGS_STATE_KEY,
  cleanupLegacyConversationsData,
  createScopedSqliteStateStore,
  createSqliteStateStore,
  deepClone,
  ensureLocalStateDbAvailableOrExit,
  migrateLegacyJsonStateStores,
  openLocalStateDb,
  quarantineLegacySyncStateValue,
  readLocalStateValue,
  runLocalStateTransaction,
  writeLocalStateValue,
  writeLocalStateValueOrThrow,
} = require('./data/localStateDb');
const { createCloudSyncStore } = require('./data/cloudSyncStore');
const {
  LLM_PROVIDER_ENUM,
  createByokSecretStore,
  createEmptyByokEncryptedKeyMap,
  createEmptyByokKeyMeta,
  decryptSecretFromStore,
  encryptSecretForStore,
  ensureSafeStorageAvailable,
  getByokLlmModelOptions,
  getDefaultByokLlmModel,
  getSafeStorageAvailabilityHint,
  isSafeStorageUsable,
} = require('./data/byokStore');
const {
  DICTATION_HANDS_FREE_PRESET_TO_ACCELERATOR,
  DICTATION_HANDS_FREE_SHORTCUT_PRESETS,
  DICTATION_HOLD_SHORTCUT_PRESETS,
  DEFAULT_RECORDING_SUMMARY_LANGUAGE,
  PASTE_LAST_TRANSCRIPTION_ACCELERATOR,
  PROCESSING_MODE_DEFAULTS,
  PROCESSING_MODE_KEYS,
  QUICK_NOTE_PRESET_TO_ACCELERATOR,
  QUICK_NOTE_SHORTCUT_PRESETS,
  RECORD_MODE_PRESET_TO_ACCELERATOR,
  RECORD_MODE_SHORTCUT_PRESETS,
  RECORDING_SUMMARY_LANGUAGE_OPTIONS,
  SHORTCUT_DEFAULTS,
  buildProcessingModePatch,
  createDefaultSettings,
  createSettingsPersistenceController,
  createSettingsStateController,
  createUserSettingsSchema,
  normalizeAiEngineRoutingSettings: normalizeAiEngineRoutingSettingsFromStore,
  applyAiEngineModeSelection,
  migrateLocalModeCloudWorkflows,
  normalizeProcessingModes,
  normalizeProLlmModelAlias,
  normalizeRecordingSummaryLanguageCode,
  normalizeShortcutSettings,
  normalizeThemePreference,
  resolveEffectiveTheme,
  resolveRecordingSummaryLanguage,
} = require('./data/settingsStore');
const {
  createAuthSessionStore,
  decodeJwtPayload,
  extractAuthPayloadFromDeepLink,
  isJwtExpiringSoon,
} = require('./data/authStore');
const { createDesktopAuthFlow } = require('./data/desktopAuthFlow');
const {
  classifySyncError,
  createSyncOperationsController,
  createSyncStateController,
} = require('./data/syncEngine');
const {
  createDomainDataController,
  hasNoteMutableFieldChanges,
  normalizeFolderEntry,
  normalizeNoteEntry,
  normalizeNoteFolderId,
  normalizeRecordingEntry,
} = require('./data/domainStores');
const isDev = !app.isPackaged;
let handleAuthDeepLink = () => false;
let refreshSubscriptionState = async () => ({ error: 'Subscription refresh is unavailable' });
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  console.error(
    '[startup] Another Escribolt instance is already running. '
    + 'This Electron process is exiting, so global shortcuts such as Ctrl+R will be handled by the already-running app. '
    + 'Quit the other Escribolt/Electron instance before testing this local build.',
  );
  app.exit(isDev ? 1 : 0);
} else {
  app.on('second-instance', (_event, argv = []) => {
    handleSecondInstanceDeepLink(argv, {
      handleAuthDeepLink: (...args) => handleAuthDeepLink(...args),
      revealDashboardWindow: (...args) => revealDashboardWindow(...args),
    });
  });
}

let ffmpeg = null;
let ffmpegBinaryPath = null;
try {
  ffmpeg = require('fluent-ffmpeg');
} catch (e) {
  console.warn('[record-mode] fluent-ffmpeg is not installed yet');
}

try {
  ffmpegBinaryPath = resolveFfmpegBinaryPath({ app });
  if (ffmpegBinaryPath) {
    if (ffmpeg && typeof ffmpeg.setFfmpegPath === 'function') {
      ffmpeg.setFfmpegPath(ffmpegBinaryPath);
    }
    console.log(`[record-mode] Using ffmpeg binary: ${ffmpegBinaryPath}`);
  } else {
    console.warn('[record-mode] ffmpeg binary is unavailable');
  }
} catch (e) {
  console.warn('[record-mode] failed to resolve ffmpeg binary:', e.message);
}

if (ENABLE_EXPERIMENTAL_ELECTRON_MAC_LOOPBACK) {
  app.commandLine.appendSwitch('enable-features', LOOPBACK_FEATURE_FLAGS);
}

let mainWindow;
let tray;
let isRecording = false;
let backendPort = 8000;
const BACKEND_HOST = '127.0.0.1';
let backendAuthToken = '';
const BACKEND_HEALTH_PATH = '/runtime/health';
const BACKEND_HEALTH_MAX_REDIRECTS = 3;
const BACKEND_READY_TIMEOUT_MS = 90000;
const BACKEND_RESTART_READY_TIMEOUT_MS = 45000;
const BACKEND_READY_POLL_MS = 250;
const LOCAL_STT_STATUS_POLL_MS = 5000;
const DICTATION_LIFECYCLE_STATES = {
  IDLE: 'idle',
  ARMING: 'arming',
  RECORDING: 'recording',
  STOPPING: 'stopping',
  PROCESSING: 'processing',
};
const DICTATION_LIFECYCLE_STATE_SET = new Set(Object.values(DICTATION_LIFECYCLE_STATES));
const DICTATION_CAPTURED_FALLBACK_TIMEOUT_MS = 120000;
const DICTATION_TRANSCRIPTION_FAILURE_MESSAGE = 'Something went wrong while transcribing. Please try again.';
let dictationLifecycleState = DICTATION_LIFECYCLE_STATES.IDLE;
let activeSessionId = null;
const {
  getDeviceIdHash,
} = createDeviceIdHashResolver({
  machineIdSync,
  deviceIdHashSalt: DEVICE_ID_HASH_SALT,
});
const nativeMacAudioController = createNativeMacAudioController({
  explicitPath: NATIVE_MAC_LOOPBACK_HELPER_PATH,
  appDir: PUBLIC_DIR,
  resourcesPath: process.resourcesPath,
  platform: process.platform,
  systemPreferences,
  session,
  desktopCapturer,
  experimentalElectronLoopbackEnabled: ENABLE_EXPERIMENTAL_ELECTRON_MAC_LOOPBACK,
  useSystemScreenPicker: USE_SYSTEM_SCREEN_PICKER,
  featureFlags: LOOPBACK_FEATURE_FLAGS,
  getElectronVersion: () => process.versions.electron || 'unknown',
  getChromeVersion: () => process.versions.chrome || 'unknown',
  logger: console,
});
const {
  getNativeMacLoopbackHelperCandidates,
  getRecordModeRuntimeDiagnostics,
  getScreenCapturePermissionStatus,
  initializeDisplayMediaLoopbackHandler,
  resolveNativeMacLoopbackHelperPath,
} = nativeMacAudioController;
const recordModeSessionController = createRecordModeSessionController({
  crypto,
  path,
  fs,
  getTempDir: () => app.getPath('temp'),
  platform: process.platform,
  spawn,
  syncRecordModeWidgetAudio: (payload = {}) => syncRecordModeWidgetAudio(payload),
  deleteFileIfExists,
  getFileSizeIfExists,
  resolveNativeMacLoopbackHelperPath,
  createNativeRecordModeSession: createNativeRecordModeSessionFromModule,
  getNativeMacSystemAudioPermissionStatus: getNativeMacSystemAudioPermissionStatusFromModule,
  runNativeMacSystemAudioPermissionPreflight: runNativeMacSystemAudioPermissionPreflightFromModule,
  runNativeMacSystemAudioPermissionProbe: runNativeMacSystemAudioPermissionProbeFromModule,
  preprocessRecordModeAudio: preprocessRecordModeAudioFromModule,
  ffmpeg,
  getFfmpegBinaryPath: () => ffmpegBinaryPath,
  transcribeAudioPathWithRouting: (...args) => transcribeAudioPathWithRouting(...args),
  addRecordingEntry: (...args) => addRecordingEntry(...args),
  applySpeechDictionary: (text) => cleanFinishedTranscript(text, 'record'),
  getMeetingSpeakerLabels: () => normalizeMeetingSpeakerLabels(settings && settings.meetingSpeakerLabels),
  addLiveRecordingEntry: (...args) => addLiveRecordingEntry(...args),
  finishLiveRecordingEntry: (...args) => finishLiveRecordingEntry(...args),
  getRecordingEntry: (...args) => getRecordingEntry(...args),
  resumeRecordingEntry: (...args) => resumeRecordingEntry(...args),
  finishResumedRecordingEntry: (...args) => finishResumedRecordingEntry(...args),
  deleteRecording: (...args) => deleteRecording(...args),
  getRetryAudioRoot: () => path.join(app.getPath('userData'), 'meeting-audio-retry'),
  completeRecordingRetry: (...args) => completeRecordingRetry(...args),
  onLiveMeetingStarted: (info) => {
    liveMeetingWindow.start(info);
    sendLiveMeetingAvailability(true);
  },
  onLiveMeetingEnded: (info) => {
    meetingIdlePrompt.hide();
    if (info && info.recordingId) liveCreditsIssues.delete(info.recordingId);
    syncWidgetCreditsPrompt();
    liveMeetingWindow.finish(info);
    sendLiveMeetingAvailability(false);
  },
  onCaptureNotice: (notice) => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('record-mode:capture-notice', notice);
    }
  },
  resolveLiveMeetingPlan: () => resolveLiveMeetingPlan({
    settings,
    routePreview: getSttRoutingPreview({ intent: 'record', preferBatch: true }),
  }),
  createLiveMeetingTranscriber: (plan, { expectMicrophone = false, recordingId = '', previousTranscript = '', getPreviousTranscript = null } = {}) => {
    let lastSavedAt = 0;
    const openConnectionForPlan = createLiveMeetingConnectionFactory({
      getSettings: () => settings,
      resolveDefaultNova3Language: (...args) => resolveDefaultNova3Language(...args),
      sttRouter,
      readAuthJwtWithAutoRefresh: (...args) => readAuthJwtWithAutoRefresh(...args),
      getDeviceIdHash,
      backendBaseUrl: BACKEND_BASE_URL,
      getByokApiKey: (...args) => getByokApiKey(...args),
      reportStreamUsage: createLiveStreamUsageReporter({
        sttRouter,
        readAuthJwtWithAutoRefresh: (...args) => readAuthJwtWithAutoRefresh(...args),
        getDeviceIdHash,
        backendBaseUrl: BACKEND_BASE_URL,
        logger: console,
      }),
      logger: console,
    });
    let transcriber = null;
    transcriber = createLiveMeetingTranscriberFromModule({
      // "Still in a meeting?" after a long silence; stopped if nobody answers.
      onLongSilence: ({ silentSeconds }) => meetingIdlePrompt.show({
        recordingId,
        silentSeconds,
        onKeep: () => { if (transcriber) transcriber.resetSilence(); },
      }),
      onSoundResumed: () => meetingIdlePrompt.hide(),
      openConnection: openConnectionForPlan(plan),
      labelMode: plan.labelMode,
      expectMicrophone,
      applySpeechDictionary: (text) => cleanFinishedTranscript(text, 'record'),
      onUpdate: (update) => {
        // previousText: what a resumed meeting already said, shown above the new words.
        const previousText = typeof getPreviousTranscript === 'function' ? getPreviousTranscript() : previousTranscript;
        const payload = { ...update, recordingId, previousText, creditsChoice: liveCreditsChoices.get(recordingId) || '' };
        lastLivePayloads.set(recordingId, payload);
        if (update.state === 'unavailable' && /trial-exhausted|quota/.test(update.unavailableReason || '')) {
          notifyLiveCreditsRanOut(recordingId, update.unavailableReason);
        }
        pushLiveTranscriptPayload(payload);
        const fullText = [previousText, update.text].map((part) => String(part || '').trim()).filter(Boolean).join('\n\n');
        if (recordingId && update.state !== 'finished') latestLiveTranscripts.set(recordingId, fullText);
        else latestLiveTranscripts.delete(recordingId);
        // Keep the saved meeting current (chat context, crash safety) every few seconds.
        const now = Date.now();
        if (recordingId && update.state !== 'finished' && now - lastSavedAt > 5000) {
          lastSavedAt = now;
          try {
            updateLiveRecordingTranscript(recordingId, fullText);
          } catch (error) {
            console.warn('[live-meeting] Could not save the live transcript:', error.message);
          }
        }
      },
      logger: console,
    });
    return transcriber;
  },
});
const {
  abortAllRecordModeSessions,
  abortRecordModeSession,
  appendRecordModeChunk,
  createElectronRecordModeSession,
  createNativeRecordModeSession,
  getNativeMacSystemAudioPermissionStatus,
  runNativeMacSystemAudioPermissionPreflight,
  runNativeMacSystemAudioPermissionProbe,
  stopRecordModeSession,
  transcribeImportedAudioFile,
  retryRecordingTranscription,
  hasRecordingRetryAudio,
  discardRecordingRetryAudio,
  pruneRecordingRetryAudio,
} = recordModeSessionController;
// Compact window with the live meeting transcript (opens when a live meeting starts).
// Newest live transcript per meeting; saved before a chat reads the meeting.
const latestLiveTranscripts = new Map();
// Credits ran out during a live meeting: what the user chose ('local' | 'upgrade').
const liveCreditsChoices = new Map();
const lastLivePayloads = new Map();

function flushLiveMeetingTranscripts() {
  latestLiveTranscripts.forEach((text, recordingId) => {
    try {
      updateLiveRecordingTranscript(recordingId, text);
    } catch (error) {
      console.warn('[live-meeting] Could not save the live transcript:', error.message);
    }
  });
}

function pushLiveTranscriptPayload(payload) {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.webContents.send('record-mode:live-transcript', payload);
  }
  liveMeetingWindow.pushUpdate(payload);
}

// Meetings whose live transcript stopped because credits ran out: recordingId -> reason.
const liveCreditsIssues = new Map();
let lastWidgetCreditsPrompt = '';

function notifyLiveCreditsRanOut(recordingId, reason) {
  if (!recordingId || liveCreditsIssues.get(recordingId) === reason) return;
  liveCreditsIssues.set(recordingId, reason);
  syncWidgetCreditsPrompt();
}

/**
 * Where the "credits ran out" choice is shown: under the transcript while the
 * live window is open, otherwise above the recording widget (so it's not missed).
 */
function syncWidgetCreditsPrompt() {
  let prompt = { visible: false };
  liveCreditsIssues.forEach((reason, recordingId) => {
    const choice = liveCreditsChoices.get(recordingId) || '';
    if (prompt.visible || choice === 'local' || liveMeetingWindow.isOpen()) return;
    prompt = { visible: true, recordingId, reason, choice };
  });
  const key = JSON.stringify(prompt);
  if (key === lastWidgetCreditsPrompt) return;
  lastWidgetCreditsPrompt = key;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('record-mode:credits-prompt', prompt);
}

const liveMeetingWindow = createLiveMeetingWindowController({
  BrowserWindow,
  platform: process.platform,
  isDev: !app.isPackaged,
  buildIndexPath: () => BUILD_INDEX_PATH,
  getCursorWorkArea: () => {
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    } catch (_error) {
      return null;
    }
  },
  getCursorDisplay: () => {
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    } catch (_error) {
      return null;
    }
  },
  getDisplayForBounds: (bounds) => {
    try {
      return screen.getDisplayMatching(bounds);
    } catch (_error) {
      return null;
    }
  },
  moveWidgetToDisplay: (display) => {
    if (!display || !display.workArea || !mainWindow || mainWindow.isDestroyed()) return;
    const position = getCenteredMainWidgetPosition(mainWindow.getBounds(), display.workArea);
    mainWindow.setPosition(position.x, position.y);
  },
  onOpenChange: () => {
    syncWidgetCreditsPrompt();
    sendLiveMeetingAvailability();
  },
  getWidgetBounds: () => {
    const widgetShowsMeeting = recordModeWidgetController
      && recordModeWidgetController.getRecordModeWidgetVisible();
    if (!widgetShowsMeeting || !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return null;
    return mainWindow.getBounds();
  },
  logger: console,
});
/** Lets the recording widget show its "Show transcript" button only for live meetings. */
// The widget's "Show live transcript" button: only during a live meeting, and only
// while the transcript window is closed (it reopens it).
let liveMeetingActiveForWidget = false;
function sendLiveMeetingAvailability(active = liveMeetingActiveForWidget) {
  liveMeetingActiveForWidget = active === true;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('live-meeting:availability', {
      active: liveMeetingActiveForWidget,
      windowOpen: liveMeetingWindow.isOpen(),
    });
  }
}
ipcMain.handle('live-meeting:get-state', () => liveMeetingWindow.getState());
ipcMain.on('live-meeting:open-window', () => {
  liveMeetingWindow.open({ focus: true });
});
/** Ask and Resume run in the dashboard (it owns chats and recording); make sure one exists. */
function sendLiveMeetingCommandToDashboard(payload) {
  if (!dashboardWindow || dashboardWindow.isDestroyed()) {
    createDashboardWindow({ show: false, focus: false });
  }
  sendRecordModeCommandToDashboard(payload);
}
const meetingIdlePrompt = createMeetingIdlePrompt({
  sendToWidget: (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  },
  // Same as pressing Stop: the meeting is saved as usual.
  stopMeeting: () => sendLiveMeetingCommandToDashboard({ action: 'stop' }),
  logger: console,
});
ipcMain.on('record-widget:idle-keep', () => meetingIdlePrompt.keep());
ipcMain.on('record-widget:idle-stop', () => {
  meetingIdlePrompt.hide();
  sendLiveMeetingCommandToDashboard({ action: 'stop' });
});
ipcMain.on('live-meeting:ask', (_event, payload = {}) => {
  const state = liveMeetingWindow.getState();
  const prompt = String((payload && payload.prompt) || '').trim().slice(0, 4000);
  if (!state || !state.recordingId || !prompt) return;
  sendLiveMeetingCommandToDashboard({ action: 'ask', recordingId: state.recordingId, prompt });
});
ipcMain.on('live-meeting:resume', () => {
  const state = liveMeetingWindow.getState();
  if (!state || !state.recordingId || state.phase === 'live') return;
  sendLiveMeetingCommandToDashboard({ action: 'resume', recordingId: state.recordingId });
});
// Credits ran out mid-meeting and the user picked what to do (dashboard or meeting window).
// handled: the dashboard already acted; otherwise it is asked to.
ipcMain.on('live-meeting:credits-choice', (_event, payload = {}) => {
  const recordingId = String(payload.recordingId || '');
  const choice = payload.choice === 'local' ? 'local' : payload.choice === 'upgrade' ? 'upgrade' : '';
  if (!recordingId || !choice) return;
  liveCreditsChoices.set(recordingId, choice);
  const last = lastLivePayloads.get(recordingId);
  if (last) pushLiveTranscriptPayload({ ...last, creditsChoice: choice });
  syncWidgetCreditsPrompt();
  if (payload.handled === true) return;
  if (choice === 'upgrade') {
    if (!dashboardWindow || dashboardWindow.isDestroyed()) createDashboardWindow({ show: true, focus: true });
    else { dashboardWindow.show(); dashboardWindow.focus(); }
  }
  sendLiveMeetingCommandToDashboard({ action: choice === 'local' ? 'credits-local' : 'credits-upgrade', recordingId });
});
// Rename a speaker while the meeting is transcribed live (dashboard or meeting window).
ipcMain.on('live-meeting:rename-speaker', (_event, payload = {}) => {
  try {
    recordModeSessionController.renameLiveSpeaker({
      recordingId: String(payload.recordingId || ''),
      from: payload.from,
      to: payload.to,
    });
  } catch (error) {
    console.warn('[live-meeting] Could not rename the speaker:', error.message);
  }
});
// The dashboard mirrors the meeting's chat thread so the window can show answers.
ipcMain.on('live-meeting:chat-mirror', (_event, payload = {}) => {
  liveMeetingWindow.pushChat(payload);
});
ipcMain.on('live-meeting:open-in-dashboard', () => {
  const state = liveMeetingWindow.getState();
  if (state && state.recordingId) {
    openDashboardDestination({ type: 'recording', id: state.recordingId }, { focus: true });
    // The meeting continues in the app; the widget's button can bring the window back.
    liveMeetingWindow.close();
  }
});
let recordModeWidgetController = null;
const MEETING_PROMPT_STABILITY_MS = 2500;
const MEETING_PROMPT_VANISH_MS = 6000;
const MEETING_PROMPT_REARM_MS = 30000;
const MEETING_PROMPT_DISPLAY_MS = 12000;
const NATIVE_MAC_MIC_ACTIVITY_HELPER_PATH = String(process.env.ESCRIBOLT_NATIVE_MAC_MIC_ACTIVITY_HELPER_PATH || '').trim();
const MEETING_PROMPT_DEBUG = process.env.ESCRIBOLT_MEETING_PROMPT_DEBUG === '1'
  || process.argv.includes('--debug-meeting-prompt');
const meetingPromptController = createMeetingPromptController({
  platform: process.platform,
  getSettings: () => settings,
  getMainWindow: () => mainWindow,
  hideMainWidgetWindowIfUnused: () => hideMainWidgetWindowIfUnused(),
  moveMainWidgetToActiveDisplay: () => mainWidgetController.moveMainWidgetToActiveDisplay(),
  isRecordModeBusy: () => isRecordModeBusy(),
  isDictationBusy: () => isDictationBusy(),
  detectMeetingFromMicState,
  meetingPromptState: new MeetingPromptStateMachine({
    stabilityMs: MEETING_PROMPT_STABILITY_MS,
    vanishMs: MEETING_PROMPT_VANISH_MS,
    rearmMs: MEETING_PROMPT_REARM_MS,
  }),
  startRecordModeFromTray: () => startRecordModeFromTray(),
  micActivityHelperOptions: {
    spawn,
    resolveHelperPath: () => resolveMicActivityHelperPath({
      explicitPath: NATIVE_MAC_MIC_ACTIVITY_HELPER_PATH,
      appDir: PUBLIC_DIR,
      resourcesPath: process.resourcesPath,
    }),
  },
  displayMs: MEETING_PROMPT_DISPLAY_MS,
  debugEnabled: MEETING_PROMPT_DEBUG,
});
const {
  applyMeetingPromptWatcherState,
  dismissMeetingPrompt,
  getActiveMeetingPrompt,
  getMeetingPromptState,
  getMeetingPromptVisible,
  requestMeetingPromptPermissions,
  setMeetingPromptDetectionDisabled,
  setMeetingPromptVisible,
  startRecordingFromMeetingPrompt,
  stopMeetingPromptWatcher,
  syncMeetingPromptWidget,
} = meetingPromptController;
const FN_HOLD_GRACE_MS = 170;
const DICTATION_MIN_ACTIVE_MS = 300;
const fnShortcutState = {
  isFnDown: false,
  holdStarted: false,
  spaceUsedInPress: false,
  ignoreFnUpTap: false,
  toggleActive: false,
  fnDownStartedAtMs: 0,
  capturePrearmed: false,
  localSttBlockedOnFnDown: false,
};
const speculativeStreamingController = createSpeculativeStreamingController({
  teardownPostToBackendVoid: (...args) => postToBackendVoid(...args),
  disarmDictationCapture: (...args) => disarmDictationCapture(...args),
  getSttRoutingPreview: (...args) => getSttRoutingPreview(...args),
  getSettings: () => settings,
  resolveNova3StreamingConfigForSettings,
  resolveDefaultNova3Language: (...args) => resolveDefaultNova3Language(...args),
  deepgramStreamingTargetChunkBytes: DEEPGRAM_STREAMING_TARGET_CHUNK_BYTES,
  readAuthJwtWithAutoRefresh: (...args) => readAuthJwtWithAutoRefresh(...args),
  getActiveSessionId: () => activeSessionId,
  getDeviceIdHash,
  proRequestWithAutoRefresh: (...args) => proRequestWithAutoRefresh(...args),
  requestJson: (...args) => requestJson(...args),
  backendBaseUrl: BACKEND_BASE_URL,
  multilingualProfile: STT_STREAMING_PROFILE_MULTILINGUAL,
  monolingualProfile: STT_STREAMING_PROFILE_MONOLINGUAL,
  getByokApiKey: (...args) => getByokApiKey(...args),
  resolveKeytermsForStreaming,
  sttRouter: {
    getAdapterForRoute: (...args) => sttRouter.getAdapterForRoute(...args),
  },
  streamRecordingAsync: (...args) => streamRecordingAsync(...args),
  logger: console,
});
const {
  buildProStreamingTokenUrl,
  cacheProStreamingToken,
  checkAndStartPacing,
  flushSpeculativePacingQueue,
  getCachedProStreamingToken,
  getSpeculativeStreamingSession,
  setSpeculativeStreamingSession,
  startSpeculativeSession,
  teardownSpeculativeSession,
  waitForSpeculativeBatchFallbackAudio,
} = speculativeStreamingController;
const voiceActionStatusController = createVoiceActionStatusController({
  getTrayRecordModeStatus: (...args) => getTrayRecordModeStatus(...args),
  getRecordModeStartPending: (...args) => getRecordModeStartPending(...args),
  getIsRecording: () => isRecording,
  getDictationLifecycleState: () => dictationLifecycleState,
  setDictationLifecycleStateValue: (nextState) => {
    dictationLifecycleState = nextState;
    // Releasing the key ends the recording part of a history entry.
    if (nextState === DICTATION_LIFECYCLE_STATES.STOPPING || nextState === DICTATION_LIFECYCLE_STATES.PROCESSING) {
      dictationHistoryRecorder.markProcessing(activeSessionId);
    }
  },
  dictationLifecycleStateSet: DICTATION_LIFECYCLE_STATE_SET,
  dictationLifecycleStates: DICTATION_LIFECYCLE_STATES,
  getActiveVoiceActionContext: () => getActiveVoiceActionContext(),
  getActiveVoiceActionModeFromLifecycle: () => getActiveVoiceActionModeFromLifecycle(),
  setActiveVoiceActionMode: (actionMode) => setActiveVoiceActionMode(actionMode),
  getSettings: () => settings,
  showMainWidgetErrorBanner: (...args) => showMainWidgetErrorBanner(...args),
  getDashboardWindow: () => dashboardWindow,
  hideMainWidgetWindowIfUnused: (...args) => hideMainWidgetWindowIfUnused(...args),
  getDictationFailureBannerMessageFromPipeline,
  dictationTranscriptionFailureMessage: DICTATION_TRANSCRIPTION_FAILURE_MESSAGE,
  logger: console,
});
const {
  emitVoiceActionStatus,
  getActiveVoiceActionMode,
  getDictationFailureBannerMessage,
  getRecordModeBusyMessage,
  getRecordModeConflictMessage,
  getRecordModeStopInstruction,
  getVoiceActionStopInstruction,
  isDictationBusy,
  isRecordModeBusy,
  isVoiceActionProcessing,
  setDictationLifecycleState,
  showDictationBusyBanner,
  showDictationConflictBanner,
  showRecordModeBusyBanner,
  showRecordModeConflictBanner,
} = voiceActionStatusController;
const dictationLifecycleController = createDictationLifecycleController({
  fnShortcutState,
  dictationLifecycleStates: DICTATION_LIFECYCLE_STATES,
  dictationMinActiveMs: DICTATION_MIN_ACTIVE_MS,
  getIsRecording: () => isRecording,
  setIsRecording: (value) => {
    isRecording = value;
  },
  getDictationLifecycleState: () => dictationLifecycleState,
  setDictationLifecycleState,
  createSessionId: () => crypto.randomUUID(),
  getActiveSessionId: () => activeSessionId,
  setActiveSessionId: (sessionId) => {
    activeSessionId = sessionId;
  },
  getSpeculativeStreamingSession,
  setSpeculativeStreamingSession,
  isRecordModeBusy,
  showRecordModeConflictBanner,
  showDictationBusyBanner,
  getActiveNoteId: () => getActiveNoteId(),
  getSttRoutingPreview: (...args) => getSttRoutingPreview(...args),
  checkLocalSttBlockForVoiceAction: (...args) => checkLocalSttBlockForVoiceAction(...args),
  armDictationCapture: (...args) => armDictationCapture(...args),
  getDashboardWindow: () => dashboardWindow,
  startSpeculativeSession,
  getMainWindow: () => mainWindow,
  runVoiceActionPipeline: (...args) => runVoiceActionPipeline(...args),
  showMainWidgetErrorBanner: (...args) => showMainWidgetErrorBanner(...args),
  getDictationFailureBannerMessage,
  teardownSpeculativeSession,
  disarmDictationCapture: (...args) => disarmDictationCapture(...args),
  hideMainWidgetWindowIfUnused: (...args) => hideMainWidgetWindowIfUnused(...args),
  postToBackendVoid: (...args) => postToBackendVoid(...args),
  onVoiceActionStarted: (context) => dictationHistoryRecorder.begin(context),
  logger: console,
});
const {
  clearFnHoldTimer,
  clearPendingVoiceActionStart,
  getActiveVoiceActionContext,
  getActiveVoiceActionMode: getActiveVoiceActionModeFromLifecycle,
  resetFnShortcutState,
  setActiveVoiceActionContext,
  setActiveVoiceActionMode,
  setFnHoldTimer,
  startVoiceAction,
  startVoiceActionPipelineFromContext,
  stopVoiceAction,
} = dictationLifecycleController;
const voiceShortcutsController = createVoiceShortcutsController({
  platform: process.platform,
  normalizeShortcutSettings,
  globalShortcut,
  stopFnKeyHelper: (...args) => stopFnKeyHelper(...args),
  resetFnShortcutState,
  pasteLastTranscriptionAccelerator: PASTE_LAST_TRANSCRIPTION_ACCELERATOR,
  pasteLastDictationTranscript: (...args) => pasteLastDictationTranscript(...args),
  startFnKeyHelper: (...args) => {
    const result = startFnKeyHelper(...args);
    if (result && result.ok) void inputMonitoringMonitor.check();
    return result;
  },
  startRecordModeFromTray: (...args) => startRecordModeFromTray(...args),
  catalog: {
    dictationHold: DICTATION_HOLD_SHORTCUT_PRESETS,
    dictationHandsFree: DICTATION_HANDS_FREE_SHORTCUT_PRESETS,
    quickNote: QUICK_NOTE_SHORTCUT_PRESETS,
    recordMode: RECORD_MODE_SHORTCUT_PRESETS,
  },
  acceleratorMaps: {
    dictationHandsFree: DICTATION_HANDS_FREE_PRESET_TO_ACCELERATOR,
    quickNote: QUICK_NOTE_PRESET_TO_ACCELERATOR,
    recordMode: RECORD_MODE_PRESET_TO_ACCELERATOR,
  },
  getTray: () => tray,
  buildTrayMenu: (...args) => buildTrayMenu(...args),
  updateTrayTooltip: (...args) => updateTrayTooltip(...args),
  getSettings: () => settings,
  shortcutDefaults: SHORTCUT_DEFAULTS,
  setFnKeyHelperDisabledForSession: (...args) => setFnKeyHelperDisabledForSession(...args),
  syncSettingsState: (...args) => syncSettingsState(...args),
  getFnKeyHelperAvailable: (...args) => getFnKeyHelperAvailable(...args),
  getFnKeyHelperLastError: (...args) => getFnKeyHelperLastError(...args),
  getInputMonitoringState: () => inputMonitoringMonitor.getState(),
  buildLocalSpeechRuntimePayloadForCurrentRoute: (...args) => buildLocalSpeechRuntimePayloadForCurrentRoute(...args),
  fnShortcutState,
  clearFnHoldTimer,
  setFnHoldTimer,
  fnHoldGraceMs: FN_HOLD_GRACE_MS,
  isRecordModeBusy,
  showRecordModeConflictBanner,
  getDictationLifecycleState: () => dictationLifecycleState,
  dictationLifecycleStates: DICTATION_LIFECYCLE_STATES,
  getIsRecording: () => isRecording,
  showDictationBusyBanner,
  createSessionId: () => crypto.randomUUID(),
  setActiveSessionId: (sessionId) => {
    activeSessionId = sessionId;
  },
  getActiveSessionId: () => activeSessionId,
  checkLocalSttBlockForVoiceAction: (...args) => checkLocalSttBlockForVoiceAction(...args),
  armDictationCapture: (...args) => armDictationCapture(...args),
  startVoiceAction,
  getActiveVoiceActionContext,
  stopVoiceAction,
  isDictationBusy,
  disarmDictationCapture: (...args) => disarmDictationCapture(...args),
  getActiveVoiceActionMode,
  logger: console,
});
const {
  applyVoiceShortcutsWithRollback,
  getShortcutsRuntimePayload,
  getShortcutsRuntimeState,
  handleFnShortcutEvent,
  registerVoiceShortcuts,
  setShortcutsLastWorking,
  triggerVoiceAction,
} = voiceShortcutsController;
const fnKeyHelperController = createFnKeyHelperController({
  explicitPath: NATIVE_MAC_FN_KEY_HELPER_PATH,
  appDir: PUBLIC_DIR,
  resourcesPath: process.resourcesPath,
  platform: process.platform,
  spawn,
  systemPreferences,
  clearFnHoldTimer,
  fnShortcutState,
  handleFnShortcutEvent,
  logger: console,
  getSettings: () => settings,
  normalizeShortcutSettings,
  registerVoiceShortcuts,
  sendUiSettingsUpdated: () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('ui-settings-updated', getUiSettings());
    }
  },
});
const {
  getFnKeyHelperAvailable,
  getFnKeyHelperLastError,
  getNativeMacFnKeyHelperCandidates,
  handleFnKeyHelperJsonLine,
  resolveNativeMacFnKeyHelperPath,
  runNativeFnKeyHelperAvailabilityProbe,
  runNativeFnKeyHelperPermissionCommand,
  setFnKeyHelperDisabledForSession,
  startFnKeyHelper,
  stopFnKeyHelper,
} = fnKeyHelperController;
function isFnShortcutInUse() {
  const shortcuts = normalizeShortcutSettings(settings && settings.shortcuts ? settings.shortcuts : {});
  return shortcuts.dictationHoldPreset === 'fn_hold'
    || shortcuts.dictationHandsFreePreset === 'fn_space_toggle'
    || shortcuts.quickNotePreset === 'fn_n_toggle'
    || shortcuts.recordModePreset === 'fn_r_toggle';
}
const inputMonitoringMonitor = createInputMonitoringMonitor({
  platform: process.platform,
  isPackaged: app.isPackaged,
  appName: 'Escribolt',
  isAccessibilityTrusted: () => systemPreferences.isTrustedAccessibilityClient(false),
  runPreflight: () => runNativeFnKeyHelperPermissionCommand(['--preflight-input-monitoring']),
  resolveHostApp: () => resolveResponsibleAppName({ execFileSync }),
  onChange: (state) => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send(INPUT_MONITORING_STATUS_EVENT, state);
    }
  },
  onGranted: () => {
    // The running helper's event tap was created without access; a new one picks it up.
    if (isFnShortcutInUse()) {
      setFnKeyHelperDisabledForSession(false);
      startFnKeyHelper();
    }
  },
  logger: console,
});
const mainWidgetController = createMainWidgetController({
  getMainWindow: () => mainWindow,
  getCursorScreenPoint: () => screen.getCursorScreenPoint(),
  getDisplayNearestPoint: (point) => screen.getDisplayNearestPoint(point),
  getMeetingPromptVisible,
  getRecordModeWidgetVisible: () => (
    recordModeWidgetController ? recordModeWidgetController.getRecordModeWidgetVisible() : false
  ),
  getDictationLifecycleState: () => dictationLifecycleState,
  idleLifecycleState: DICTATION_LIFECYCLE_STATES.IDLE,
});
const {
  clampMainWidgetBoundsToVisibleWorkArea,
  hideMainWidgetWindowIfUnused,
  positionMainWidget,
  setPromoBannerPending,
  setPromoBannerRenderedState,
  showMainWidgetErrorBanner,
} = mainWidgetController;
const MAIN_WIDGET_WIDTH = 400;
const MAIN_WIDGET_HEIGHT = 220;
const MAIN_WIDGET_RECORD_HEIGHT = 220;
const PROCESSING_WIDGET_COLLAPSED_WIDTH = 38;
const PROCESSING_WIDGET_EXPANDED_WIDTH = 184;
const PROCESSING_WIDGET_WINDOW_HEIGHT = 96;
const PROCESSING_WIDGET_GAP = 8;
const STICKY_NOTE_DEFAULT_WIDTH = 250;
const STICKY_NOTE_DEFAULT_HEIGHT = 250;
const STICKY_NOTE_FINAL_SAVE_TIMEOUT_MS = 800;
const STICKY_NOTE_DEFAULT_PLACEMENTS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const STICKY_NOTE_DEFAULT_PLACEMENT_SET = new Set(STICKY_NOTE_DEFAULT_PLACEMENTS);
const STICKY_NOTE_COLOR_IDS = ['yellow', 'blue', 'green', 'pink'];
const STICKY_NOTE_COLOR_ID_SET = new Set(STICKY_NOTE_COLOR_IDS);

// --- State for Notes ---
const stickyWindowsController = createStickyWindowsController({
  BrowserWindow,
  platform: process.platform,
  isDev,
  buildIndexPath: () => BUILD_INDEX_PATH,
  getCursorScreenPoint: () => screen.getCursorScreenPoint(),
  getDisplayNearestPoint: (point) => screen.getDisplayNearestPoint(point),
  getAllDisplays: () => screen.getAllDisplays(),
  getDefaultPlacement: () => settings && settings.stickyNoteDefaultPlacement,
  getDefaultColorId: () => settings && settings.stickyNoteDefaultColorId,
  defaultPlacement: 'top-right',
  allowedPlacements: STICKY_NOTE_DEFAULT_PLACEMENT_SET,
  allowedColorIds: STICKY_NOTE_COLOR_ID_SET,
  defaultColorId: 'yellow',
  defaultWidth: STICKY_NOTE_DEFAULT_WIDTH,
  defaultHeight: STICKY_NOTE_DEFAULT_HEIGHT,
  finalSaveTimeoutMs: STICKY_NOTE_FINAL_SAVE_TIMEOUT_MS,
  crypto,
  ipcMain,
  saveNoteDataFromInput: (noteDataInput = {}) => saveNoteDataFromInput(noteDataInput),
});
const {
  clampStickyBoundsToDisplayLayout,
  clearLastStickyWindowBounds,
  closeOtherStickyWindowsExcept,
  createStickyWindow,
  getActiveNoteId,
  getDefaultStickyNoteColorId,
  getStickyNoteIdForWindow,
  rememberStickyWindowBounds,
  setActiveNoteId,
  showStickyWindowInActiveSpace,
  stickyWindows,
} = stickyWindowsController;
let dashboardWindow = null; // Reference to the Unified Dashboard window
const dashboardWindowController = createDashboardWindowController({
  BrowserWindow,
  app,
  platform: process.platform,
  isDev,
  buildIndexPath: () => BUILD_INDEX_PATH,
  getDashboardWindow: () => dashboardWindow,
  setDashboardWindow: (win) => {
    dashboardWindow = win;
  },
  getPendingDashboardRecordModeCommand: () => (
    recordModeWidgetController ? recordModeWidgetController.getPendingDashboardRecordModeCommand() : null
  ),
  setPendingDashboardRecordModeCommand: (command) => {
    if (recordModeWidgetController) {
      recordModeWidgetController.setPendingDashboardRecordModeCommand(command);
    }
  },
  setDashboardRecordModeCommandReady: (ready) => {
    if (recordModeWidgetController) {
      recordModeWidgetController.setDashboardRecordModeCommandReady(ready);
    }
  },
  flushPendingDashboardRecordModeCommand: () => {
    if (recordModeWidgetController) {
      recordModeWidgetController.flushPendingDashboardRecordModeCommand();
    }
  },
  setRecordModeStartPending: (pending) => {
    if (recordModeWidgetController) {
      recordModeWidgetController.setRecordModeStartPending(pending);
    }
  },
  clearPendingDashboardRecordModeCommandTimer: () => {
    if (recordModeWidgetController) {
      recordModeWidgetController.clearPendingDashboardRecordModeCommandTimer();
    }
  },
});
const {
  createDashboardWindow,
  emitDashboardWindowState,
  getDashboardWindowState,
  getPendingDashboardMenuCommands,
  getPendingDashboardNavigation,
  normalizeDashboardNavigationDestination,
  openDashboardDestination,
  openNoteInDashboard,
  revealDashboardWindow,
  sendDashboardMenuCommand,
  setPendingDashboardMenuCommands,
  setPendingDashboardNavigation,
} = dashboardWindowController;
const activeQuickNoteNotifications = new Set();
const settingsPersistenceController = createSettingsPersistenceController({
  syncSettingsState: (...args) => syncSettingsState(...args),
  configureSyncInterval: (...args) => configureSyncInterval(...args),
  buildTrayMenu: (...args) => buildTrayMenu(...args),
  updateTrayTooltip: (...args) => updateTrayTooltip(...args),
  getDashboardWindow: () => dashboardWindow,
  getUiSettings: (...args) => getUiSettings(...args),
});
const {
  persistSettings,
} = settingsPersistenceController;
const trayController = createTrayController({
  Tray,
  Menu,
  Notification,
  spawn,
  path,
  appDir: PUBLIC_DIR,
  platform: process.platform,
  getTray: () => tray,
  setTray: (nextTray) => {
    tray = nextTray;
  },
  getSettings: () => settings,
  getNotesData: () => notesData,
  getChatsData: () => chatsData,
  getRecordingsData: () => recordingsData,
  getShortcutsRuntimeState,
  getAuthState: (...args) => getAuthState(...args),
  getDeviceIdHash,
  buildLoginUrl,
  shell,
  persistSettings,
  scheduleSyncRun: (...args) => scheduleSyncRun(...args),
  pasteLastTranscriptionAccelerator: PASTE_LAST_TRANSCRIPTION_ACCELERATOR,
  openDashboardDestination,
  revealDashboardWindow,
  quitApp: () => app.quit(),
  openNoteInDashboard,
  activeQuickNoteNotifications,
  escapeAppleScriptString,
  isDictationBusy,
  showDictationConflictBanner,
  isRecordModeBusy,
  showRecordModeBusyBanner,
  setRecordModeStartPending: (pending) => {
    if (recordModeWidgetController) {
      recordModeWidgetController.setRecordModeStartPending(pending);
    }
  },
  disarmDictationCapture: (...args) => disarmDictationCapture(...args),
  createDashboardWindow,
  getDashboardWindow: () => dashboardWindow,
  sendRecordModeCommandToDashboard: (payload) => sendRecordModeCommandToDashboard(payload),
  getTrayRecordModeStatus: () => (
    recordModeWidgetController ? recordModeWidgetController.getTrayRecordModeStatus() : 'idle'
  ),
});
const {
  buildTrayMenu,
  createTray,
  rebuildTrayMenuIfReady,
  showQuickNoteCreatedNotification,
  startRecordModeFromTray,
  updateTrayTooltip,
} = trayController;
const mainRoutingController = createMainRoutingController({
  getSettings: () => settings,
  getAuthState: (...args) => getAuthState(...args),
  listByokKeyStatus: (...args) => listByokKeyStatus(...args),
  getSttRouter: () => sttRouter,
  getLlmRouter: () => llmRouter,
  resolveByokLlmSelection: (...args) => resolveByokLlmSelection(...args),
  resolveEffectiveTheme,
  nativeTheme,
  getDefaultSettings: () => DEFAULT_SETTINGS,
  stickyPlacementSet: STICKY_NOTE_DEFAULT_PLACEMENT_SET,
  stickyColorSet: STICKY_NOTE_COLOR_ID_SET,
  processingModeDefaults: PROCESSING_MODE_DEFAULTS,
});
const {
  getByokProviderForProcessingFeature,
  getEffectiveProcessingMode,
  getLlmRoutingPreview,
  getProcessingLocation,
  getSttRoutingPreview,
  getUiSettings,
  hasCloudProcessingCredential,
  isCurrentAiActionRouteLocal,
  isCurrentSttRouteLocal,
  isCurrentSummaryRouteLocal,
  isStrictPrivacyModeEnabled,
  shouldWarmLocalLlmRuntime,
} = mainRoutingController;
recordModeWidgetController = createRecordModeWidgetController({
  getDashboardWindow: () => dashboardWindow,
  getMainWindow: () => mainWindow,
  getActiveMeetingPrompt,
  getMeetingPromptState,
  setMeetingPromptVisible,
  getProcessingLocation,
  getEffectiveProcessingMode,
  getSettings: () => settings,
  getAuthState: (...args) => getAuthState(...args),
  getTray: () => tray,
  buildTrayMenu,
  mainWidgetWidth: MAIN_WIDGET_WIDTH,
  mainWidgetHeight: MAIN_WIDGET_HEIGHT,
  mainWidgetRecordHeight: MAIN_WIDGET_RECORD_HEIGHT,
  positionMainWidget,
  hideMainWidgetWindowIfUnused,
  showMainWidgetErrorBanner,
});
const {
  clearPendingDashboardRecordModeCommandTimer,
  flushPendingDashboardRecordModeCommand,
  getPendingDashboardRecordModeCommand,
  getRecordModeProcessingWidgetState,
  getRecordModeStartPending,
  getTrayRecordModeStatus,
  sendRecordModeCommandToDashboard,
  setDashboardRecordModeCommandReady,
  setPendingDashboardRecordModeCommand,
  setRecordModeStartPending,
  syncRecordModeWidget,
  syncRecordModeWidgetAudio,
  syncRecordProcessingWidget,
} = recordModeWidgetController;
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const UPDATE_STARTUP_CHECK_DELAY_MS = 3000;
const updateController = createUpdateController({
  autoUpdater,
  app,
  getDashboardWindow: () => dashboardWindow,
  startupCheckDelayMs: UPDATE_STARTUP_CHECK_DELAY_MS,
  checkIntervalMs: UPDATE_CHECK_INTERVAL_MS,
});
const {
  checkForUpdates,
  clearUpdatesCheckInterval,
  downloadAvailableUpdate,
  getUpdateStateSnapshot,
  initializeAutoUpdates,
  installDownloadedUpdate,
} = updateController;

const protocolController = createProtocolController({
  app,
  handleAuthDeepLink: (...args) => handleAuthDeepLink(...args),
});
const {
  consumePendingAuthDeepLink,
  handleStartupDeepLink,
  registerOpenUrlHandler,
} = protocolController;
registerOpenUrlHandler();
registerExternalNavigationHandler(app, {
  // Development hot reloads and the dev BrowserWindow both stay on this
  // exact origin. Packaged windows load only the built index file.
  allowedOrigins: isDev ? ['http://localhost:3000'] : [],
  allowedFilePaths: isDev ? [] : [BUILD_INDEX_PATH],
});
registerExternalUrlIpc(ipcMain, {
  shell,
  isDev,
  isTrustedSender: (event) => {
    const sender = event && event.sender;
    if (!sender) return false;
    if (mainWindow && mainWindow.webContents === sender) return true;
    if (dashboardWindow && dashboardWindow.webContents === sender) return true;
    for (const window of stickyWindows.values()) {
      if (window && !window.isDestroyed() && window.webContents === sender) return true;
    }
    return false;
  },
});

const CURRENT_PRODUCT_TOUR_VERSION = 1;
const LEGACY_SYNC_INTERVAL_MS = 30000;
const DEFAULT_SYNC_INTERVAL_MS = 300000;

const DEFAULT_SETTINGS = createDefaultSettings({
  openAiAgentModel: OPENAI_AGENT_MODEL,
  defaultSyncIntervalMs: DEFAULT_SYNC_INTERVAL_MS,
});

const SIDEBAR_WIDTH_MIN = 220;
const SIDEBAR_WIDTH_MAX = 420;

const USER_SETTINGS_SCHEMA = createUserSettingsSchema({
  defaultSettings: DEFAULT_SETTINGS,
  stickyNoteDefaultPlacements: STICKY_NOTE_DEFAULT_PLACEMENTS,
  stickyNoteColorIds: STICKY_NOTE_COLOR_IDS,
  llmProviderEnum: LLM_PROVIDER_ENUM,
});

// Persistence must be available before any state store is constructed. Creating
// stores first can populate in-memory defaults and later discard legacy data if
// SQLite initialization failed.
if (!ensureLocalStateDbAvailableOrExit()) {
  throw new Error('Local SQLite initialization failed');
}

const userSettingsStore = createSqliteStateStore({
  key: 'settings',
  defaults: deepClone(DEFAULT_SETTINGS),
});

const authStore = createSqliteStateStore({
  key: 'auth',
  defaults: {
    encryptedJwt: '',
    encryptedRefreshToken: '',
    lastLoginAt: 0,
    tokenSource: '',
    email: '',
    displayName: '',
    plan: '',
    accountId: '',
    pendingDesktopLogin: null,
  },
});

const byokSecretStore = createSqliteStateStore({
  key: 'byok-secrets',
  defaults: {
    encryptedKeys: createEmptyByokEncryptedKeyMap(),
    keyMeta: createEmptyByokKeyMeta(),
    secureStoragePrimed: false,
    secureStoragePrimedAt: 0,
    migrationCompleted: false,
    encryptionVersion: 1,
  },
});

quarantineLegacySyncStateValue();

const syncStore = createScopedSqliteStateStore({
  keyPrefix: 'sync-state-v2',
  scopeId: String(authStore.get('accountId') || 'guest'),
  defaults: {
    lastPullSince: 0,
    lastPushAt: 0,
    pendingDeletes: {
      folders: [],
      recordings: [],
      notes: [],
      chats: [],
    },
    outbox: {
      folders: [],
      recordings: [],
      notes: [],
      chats: [],
    },
    pullCursors: {
      folders: { updatedAt: 0, id: '' },
      recordings: { updatedAt: 0, id: '' },
      notes: { updatedAt: 0, id: '' },
      chats: { updatedAt: 0, id: '' },
    },
    v2CapabilityCheckedAt: 0,
    v2CapabilitySupported: false,
    v2ProtocolVersion: 0,
    v2InitialPullComplete: false,
    pendingSyncConflictsV2: [],
  },
});
const cloudSyncStore = createCloudSyncStore({ openLocalStateDb });

const sidebarPinsStore = createSqliteStateStore({
  key: 'sidebar-pins',
  defaults: {
    items: [],
    updatedAt: 0,
  },
});

// Dictation history lives only in this Mac's local database and is never
// part of cloud sync, whatever the sync or privacy settings are.
const dictationHistoryStore = createDictationHistoryStore({
  store: createSqliteStateStore({
    key: 'dictation-history',
    defaults: { entries: [], retention: '30d' },
  }),
  onChange: () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('dictation-history:updated');
    }
  },
});

const SYNC_INTERVAL_MIN_MS = 10000;
const SYNC_INTERVAL_MAX_MS = 300000;
const SYNC_PUSH_MAX_ITEMS = 50;
const SYNC_PUSH_MAX_BYTES = 1536 * 1024;
const SYNC_PULL_LIMIT = 200;
const settingsStateController = createSettingsStateController({
  appLocale: () => (typeof app.getLocale === 'function' ? app.getLocale() : ''),
  resolveDefaultNova3LanguageFromConfig,
  normalizeAiEngineRoutingSettingsFromStore,
  userSettingsStore,
  sidebarPinsStore,
  defaultSettings: DEFAULT_SETTINGS,
  currentProductTourVersion: CURRENT_PRODUCT_TOUR_VERSION,
  legacySyncIntervalMs: LEGACY_SYNC_INTERVAL_MS,
  syncIntervalMinMs: SYNC_INTERVAL_MIN_MS,
  syncIntervalMaxMs: SYNC_INTERVAL_MAX_MS,
  sidebarWidthMin: SIDEBAR_WIDTH_MIN,
  sidebarWidthMax: SIDEBAR_WIDTH_MAX,
  stickyNoteDefaultPlacementSet: STICKY_NOTE_DEFAULT_PLACEMENT_SET,
  stickyNoteColorIdSet: STICKY_NOTE_COLOR_ID_SET,
  llmProviderEnum: LLM_PROVIDER_ENUM,
  proLlmProviderId: PRO_LLM_PROVIDER_ID,
  migrateLegacyByokPlaintextKeys: (...args) => migrateLegacyByokPlaintextKeys(...args),
  syncByokKeyMetadataIntoSettings: (...args) => syncByokKeyMetadataIntoSettings(...args),
  resolveEffectiveTheme,
  nativeTheme,
  getCurrentSettings: () => settings,
  setCurrentSettings: (nextSettings) => {
    settings = nextSettings;
  },
  setSelectedModel: (model) => {
    selectedModel = model;
  },
  setSelectedTheme: (theme) => {
    selectedTheme = theme;
  },
});
const {
  getStoredSidebarPinnedItems,
  loadUserSettings,
  mergeSettings,
  normalizeAiEngineRoutingSettings,
  persistSidebarPinnedItems,
  resolveDefaultNova3Language,
  syncSettingsState,
} = settingsStateController;

const DEFAULT_SYNC_STATE = {
  lastPullSince: 0,
  lastPushAt: 0,
  pendingDeletes: {
    folders: [],
    recordings: [],
    notes: [],
    chats: [],
  },
  outbox: {
    folders: [],
    recordings: [],
    notes: [],
    chats: [],
  },
  pullCursors: {
    folders: { updatedAt: 0, id: '' },
    recordings: { updatedAt: 0, id: '' },
    notes: { updatedAt: 0, id: '' },
    chats: { updatedAt: 0, id: '' },
  },
  v2CapabilityCheckedAt: 0,
  v2CapabilitySupported: false,
  v2ProtocolVersion: 0,
  v2InitialPullComplete: false,
  pendingSyncConflictsV2: [],
};

migrateLegacyJsonStateStores({ userSettingsStore, authStore, syncStore });
syncStore.setScope(String(authStore.get('accountId') || 'guest'));

const proDeepgramCredentialController = createProDeepgramCredentialController({
  tempDeepgramKeyUrl: TEMP_DEEPGRAM_KEY_URL,
  isCachedDeepgramCredentialValid,
  normalizeTempDeepgramResponse,
  proRequestWithAutoRefresh: (...args) => proRequestWithAutoRefresh(...args),
  requestJson: (...args) => requestJson(...args),
});
const {
  clearCachedProDeepgramCredential,
  fetchProTemporaryDeepgramCredential,
} = proDeepgramCredentialController;
const authSessionStore = createAuthSessionStore({
  store: authStore,
  encryptSecretForStore,
  decryptSecretFromStore,
  getSafeStorageAvailabilityHint,
  onClear: clearCachedProDeepgramCredential,
});
const {
  clearAuthJwt,
  getStoredAuthProfile,
  getAuthState,
  hasStoredAuthJwt,
  migrateLegacyAuthSecrets,
  readAuthJwt,
  readStoredRefreshToken,
  writeAuthJwt,
  writeAuthProfile,
  writeAuthSession,
} = authSessionStore;
const byokSessionStore = createByokSecretStore({
  store: byokSecretStore,
  encryptSecretForStore,
  decryptSecretFromStore,
  normalizeAiEngineRoutingSettings,
});
const {
  clearByokApiKey,
  getByokApiKey,
  listByokKeyStatus,
  migrateLegacyByokPlaintextKeys,
  readByokSecretState,
  setByokApiKey,
  syncByokKeyMetadataIntoSettings,
  writeByokSecretState,
} = byokSessionStore;

const syncStateController = createSyncStateController({
  syncStore,
  defaultSyncState: DEFAULT_SYNC_STATE,
  getDashboardWindow: () => dashboardWindow,
  shouldRunSync: () => shouldRunSync(),
  getSyncIntervalMs: () => getSyncIntervalMs(),
  runSyncCycle: () => runSyncCycle(),
});
const {
  addPendingDelete,
  addSyncOutboxItem,
  clearSyncTimers,
  configureSyncInterval,
  emitSyncStatus,
  getActiveAccountId,
  getPendingSyncConflicts,
  getSyncBackoffUntil,
  getSyncInFlight,
  getSyncRerunRequested,
  getSyncState,
  getSyncEpoch,
  persistSyncState,
  removePendingDeleteByIds,
  removePendingSyncConflict,
  removeSyncOutboxByIds,
  replacePendingSyncConflicts,
  upsertPendingSyncConflict,
  scheduleSyncRun,
  setSyncBackoffUntil,
  setSyncInFlight,
  setSyncRerunRequested,
  switchAccountScope,
} = syncStateController;

const requestJson = createJsonRequester({
  getDeviceIdHash,
  onTrialExhausted: (...args) => handleCloudTrialExhausted(...args),
});

const authAndBillingController = createAuthAndBillingController({
  backendBaseUrl: BACKEND_BASE_URL,
  requestJson,
  getDeviceIdHash,
  readStoredRefreshToken,
  getStoredAuthProfile,
  writeAuthJwt,
  writeAuthProfile,
  writeAuthSession,
  readAuthJwt,
  isJwtExpiringSoon,
  clearAuthJwt,
  getAuthState,
  getDashboardWindow: () => dashboardWindow,
  getSettings: () => settings,
  normalizeProcessingModes,
  processingModeDefaults: PROCESSING_MODE_DEFAULTS,
  normalizeAiEngineRoutingSettings,
  listByokKeyStatus,
  persistSettings,
  warmLocalSttRuntimeIfNeeded: (...args) => warmLocalSttRuntimeIfNeeded(...args),
  notificationClass: Notification,
  buildProcessingModePatch,
  syncRecordModeWidget,
  getTrayRecordModeStatus,
  getUiSettings,
  getMainWindow: () => mainWindow,
  extractAuthPayloadFromDeepLink,
  decodeJwtPayload,
  proLlmProviderId: PRO_LLM_PROVIDER_ID,
  normalizeProLlmModelAlias,
  applyAiEngineModeSelection,
  createDashboardWindow,
  logger: console,
});
const {
  applyCloudProcessingDefaultsForEligibleAccount,
  broadcastAuthState,
  clearAuthSession,
  fetchCurrentUsageSummary,
  refreshSubscriptionState: refreshSubscriptionStateController,
  handleAuthDeepLink: handleLegacyAuthDeepLink,
  handleCloudTrialExhausted,
  invalidateAuthSession,
  getAuthEpoch,
  proRequestWithAutoRefresh,
  readAuthJwtWithAutoRefresh,
  refreshAuthToken,
  switchToLocalProcessingAfterAuthLoss,
} = authAndBillingController;
refreshSubscriptionState = refreshSubscriptionStateController;

const aiRoutingController = createAiRoutingController({
  getSettings: () => settings,
  getEffectiveProcessingMode,
  getAuthState: (...args) => getAuthState(...args),
});
const {
  resolveByokLlmSelection,
  resolveGlobalAskRoute,
  resolveProLlmModelAlias,
} = aiRoutingController;

// Load initial state
migrateLegacyAuthSecrets();
let settings = loadUserSettings();
settings.shortcuts = normalizeShortcutSettings(settings.shortcuts);
setShortcutsLastWorking({ ...settings.shortcuts });
let selectedModel = settings.model;
let selectedTheme = resolveEffectiveTheme(settings.theme, nativeTheme);
if (nativeTheme && typeof nativeTheme.on === 'function') {
  nativeTheme.on('updated', () => {
    const nextTheme = resolveEffectiveTheme(settings.theme, nativeTheme);
    selectedTheme = nextTheme;
    if (settings.theme !== 'system') {
      return;
    }
    const latestUiSettings = getUiSettings();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('set-theme', nextTheme);
      mainWindow.webContents.send('ui-settings-updated', latestUiSettings);
    }
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.webContents.send('ui-settings-updated', latestUiSettings);
    }
  });
}
if (settings.mode === 'pro') {
  settings.aiEngine.sttProvider = 'deepgram';
  settings.aiEngine.llmProvider = PRO_LLM_PROVIDER_ID;
  settings.aiEngine.summaryProvider = PRO_LLM_PROVIDER_ID;
  settings.aiEngine.llmModel = normalizeProLlmModelAlias(settings.aiEngine.llmModel);
  settings.aiEngine.summaryModel = normalizeProLlmModelAlias(settings.aiEngine.summaryModel);

}
if (migrateLocalModeCloudWorkflows(settings, { isSignedIn: hasStoredAuthJwt() })) {
  settings.aiEngine = normalizeAiEngineRoutingSettings(settings.aiEngine, settings.mode, settings.aiEngine.apiKeys);
  userSettingsStore.set(settings);
}
if (settings.mode === 'pro' && !hasStoredAuthJwt()) {
  settings.mode = 'local';
  settings.processingModes = normalizeProcessingModes(PROCESSING_MODE_DEFAULTS, 'local');
  settings.aiEngine = normalizeAiEngineRoutingSettings(
    settings.aiEngine,
    settings.mode,
    settings.aiEngine.apiKeys
  );
  userSettingsStore.set(settings);
}

function applyVerifiedCloudAccount(accountId, reason = 'auth-v2') {
  switchAccountScope(accountId);
  settings.mode = 'pro';
  settings.aiEngine = applyAiEngineModeSelection(settings.aiEngine, 'pro');
  persistSettings();
  broadcastAuthState();
  configureSyncInterval();
  scheduleSyncRun(300);
  applyCloudProcessingDefaultsForEligibleAccount(reason).catch((error) => {
    console.warn('[auth] Cloud defaults application failed:', error && error.message ? error.message : error);
  });
  createDashboardWindow();
}

const desktopAuthFlow = createDesktopAuthFlow({
  store: authStore,
  encryptSecretForStore,
  decryptSecretFromStore,
  requestJson,
  backendBaseUrl: BACKEND_BASE_URL,
  redirectUri: APP_AUTH_REDIRECT_URI,
  protocol: APP_PROTOCOL,
  getDeviceIdHash,
  commitSession: (session, source) => {
    invalidateAuthSession();
    writeAuthSession(session, source);
  },
  onSessionCommitted: async ({ accountId }) => {
    applyVerifiedCloudAccount(accountId, 'auth-pkce-v2');
    try {
      // The login response can predate a Stripe webhook. Reconcile once after
      // the session is committed so Account & Plan reflects a just-completed
      // checkout without trusting client-provided entitlement claims.
      await refreshSubscriptionState();
    } catch (error) {
      console.warn('[billing] Subscription refresh after login failed:', error && error.message ? error.message : error);
    }
  },
  logger: console,
});
handleAuthDeepLink = (urlString) => {
  if (isBillingReturnDeepLink(urlString)) {
    refreshSubscriptionState()
      .catch((error) => {
        console.warn('[billing] Subscription refresh after return failed:', error && error.message ? error.message : error);
      })
      .finally(() => {
        revealDashboardWindow({ focus: true });
      });
    return true;
  }
  return desktopAuthFlow.handleCallback(urlString);
};

async function verifyStoredAccountIdentity() {
  if (!hasStoredAuthJwt()) {
    switchAccountScope('');
    return false;
  }
  switchAccountScope('');
  const jwt = await readAuthJwtWithAutoRefresh();
  if (!jwt) {
    switchAccountScope('');
    return false;
  }
  const verificationEpoch = getAuthEpoch();
  try {
    const result = await requestJson({
      targetUrl: `${BACKEND_BASE_URL}/api/auth/me`,
      method: 'GET',
      headers: { Authorization: `Bearer ${jwt}` },
    });
    // Check the session immediately after the await.  A response for an
    // account that has since logged out or been replaced must not mutate the
    // replacement account's scope, even on an error status.
    if (getAuthEpoch() !== verificationEpoch || readAuthJwt() !== jwt) {
      console.warn('[auth] Discarded a stale stored-account verification response.');
      return false;
    }
    if (!result || result.statusCode < 200 || result.statusCode >= 300) {
      emitSyncStatus({
        level: 'warning',
        code: 'ACCOUNT_VERIFICATION_REQUIRED',
        message: 'Cloud sync is paused until this account can be verified.',
      });
      switchAccountScope('');
      return false;
    }
    const stored = getStoredAuthProfile();
    const user = result.payload && result.payload.user && typeof result.payload.user === 'object'
      ? result.payload.user
      : (result.payload || {});
    const accountId = String(user.accountId || user.id || '').trim();
    if (!accountId) throw new Error('Account profile did not include a stable ID');
    writeAuthProfile({
      refreshToken: stored.refreshToken,
      email: String(user.email || stored.email || ''),
      displayName: String(user.displayName || user.name || stored.displayName || ''),
      plan: String(user.plan || stored.plan || 'free'),
      accountId,
    });
    switchAccountScope(accountId);
    return true;
  } catch (error) {
    console.warn('[auth] Stored account verification failed:', error.message);
    if (getAuthEpoch() !== verificationEpoch || readAuthJwt() !== jwt) return false;
    switchAccountScope('');
    return false;
  }
}

function logoutAuthSession() {
  clearAuthSession();
  desktopAuthFlow.clearPendingLogin();
  switchAccountScope('');
}
const sttRouter = new SttRouter({
  getSettings: () => settings,
});
const llmRouter = new LlmRouter({
  getSettings: () => settings,
  getAuthState: (...args) => getAuthState(...args),
});
const byokController = createByokController({
  llmRouter,
  getByokApiKey,
  getSettings: () => settings,
});

const domainDataController = createDomainDataController({
  readLocalStateValue,
  writeLocalStateValue: writeLocalStateValueOrThrow,
  notesStateKey: NOTES_STATE_KEY,
  chatsStateKey: CHATS_STATE_KEY,
  recordingsStateKey: RECORDINGS_STATE_KEY,
  getDashboardWindow: () => dashboardWindow,
  hasStoredAuthJwt,
  getActiveAccountId,
  rebuildTrayMenuIfReady,
  scheduleSyncRun: (...args) => scheduleSyncRun(...args),
  getSettings: () => settings,
  addPendingDelete,
  isStrictPrivacyModeEnabled,
  getDefaultStickyNoteColorId,
  cloudSyncStore,
  runLocalStateTransaction,
});
const {
  addLiveRecordingEntry,
  addRecordingEntry,
  completeRecordingRetry,
  finishResumedRecordingEntry,
  getRecordingEntry,
  resumeRecordingEntry,
  updateLiveRecordingTranscript,
  broadcastChatsUpdate,
  broadcastNotesUpdate,
  broadcastRecordingsUpdate,
  createLinkedNoteFromRecording,
  deleteRecording,
  finishLiveRecordingEntry,
  getSortedRecordings,
  linkRecordingToNote,
  normalizeChatEntry,
  persistChatsData,
  persistDomainBatch,
  persistNotesData,
  persistRecordingsData,
  unlinkRecordingFromNote,
  updateRecordingMetadata,
  updateRecordingSummary,
  updateRecordingTranscript,
} = domainDataController;
const notesData = domainDataController.getNotesData();
const chatsData = domainDataController.getChatsData();
const recordingsData = domainDataController.getRecordingsData();
// Kept audio of failed meetings: drop it for meetings that are gone or too old.
pruneRecordingRetryAudio(new Set(recordingsData.recordings.map((recording) => recording.id)))
  .catch((error) => console.warn('[record-mode] Could not prune kept meeting audio:', error.message));
const quickNoteCompletionController = createQuickNoteCompletionController({
  sanitizeVoiceActionTranscript,
  showMainWidgetErrorBanner,
  getSettings: () => settings,
  getActiveNoteId,
  getNotesData: () => notesData,
  persistNotesData,
  getStickyWindow: (noteId) => stickyWindows.get(noteId),
  closeOtherStickyWindowsExcept,
  showStickyWindowInActiveSpace,
  createStickyWindow,
  showQuickNoteCreatedNotification,
  crypto,
  normalizeNoteEntry,
  getActiveAccountId,
  isStrictPrivacyModeEnabled,
  getDefaultStickyNoteColorId,
});
const {
  handleQuickNoteCompletion,
} = quickNoteCompletionController;

const syncOperationsController = createSyncOperationsController({
  notesData,
  recordingsData,
  chatsData,
  getSettings: () => settings,
  defaultSyncIntervalMs: DEFAULT_SETTINGS.syncSettings.intervalMs,
  syncIntervalMinMs: SYNC_INTERVAL_MIN_MS,
  syncIntervalMaxMs: SYNC_INTERVAL_MAX_MS,
  syncPushMaxItems: SYNC_PUSH_MAX_ITEMS,
  syncPushMaxBytes: SYNC_PUSH_MAX_BYTES,
  syncPullLimit: SYNC_PULL_LIMIT,
  backendBaseUrl: BACKEND_BASE_URL,
  hasStoredAuthJwt,
  readAuthJwtWithAutoRefresh,
  requestJson,
  dialog,
  getDashboardWindow: () => dashboardWindow,
  closeStickyNote: (noteId) => {
    const win = stickyWindows.get(noteId);
    if (win && !win.isDestroyed()) {
      win.close();
    }
  },
  sendStickyNoteLoad: (noteId, note) => {
    const win = stickyWindows.get(noteId);
    if (win && !win.isDestroyed()) {
      win.webContents.send('load-note', note);
    }
  },
  persistNotesData,
  persistRecordingsData,
  persistChatsData,
  getSyncState,
  persistSyncState,
  addSyncOutboxItem,
  removeSyncOutboxByIds,
  removePendingDeleteByIds,
  removePendingSyncConflict,
  replacePendingSyncConflicts,
  upsertPendingSyncConflict,
  getSyncBackoffUntil,
  setSyncBackoffUntil,
  emitSyncStatus,
  scheduleSyncRun,
  getSyncInFlight,
  setSyncInFlight,
  getSyncRerunRequested,
  setSyncRerunRequested,
  getSyncEpoch,
  getActiveAccountId,
  cloudSyncStore,
  runLocalStateTransaction,
});
const {
  applyPushResultToLocalState,
  buildSyncPushChunks,
  detachItemsFromFolder,
  getLocalEntityItem,
  getSyncIntervalMs,
  markAllCloudSyncItemsFailed,
  markChatsSyncPending,
  markFoldersSyncPending,
  markRecordingsSyncPending,
  markSyncEntitiesFailed,
  markSyncEntitiesSynced,
  mergeRemoteChats,
  mergeRemoteFolders,
  mergeRemoteNotes,
  mergeRemoteRecordings,
  persistSyncEntityStores,
  promptAndResolveConflict,
  refreshSyncOutboxFromLocalState,
  resolveSyncConflict,
  runSyncCycle,
  scheduleSyncRateLimitRetry,
  shouldRunSync,
} = syncOperationsController;
// --- Models ---
// Local AI models, chosen in Settings > On-device models (see ai/localModelCatalog.js).
const MODELS = LOCAL_LLM_MODELS.map(({ label, id, path }) => ({ label, id, path }));

// --- Themes ---
const THEMES = [
  { label: 'System', id: 'system' },
  { label: 'Black (Dark)', id: 'black' },
  { label: 'White (Light)', id: 'white' },
];

const saveNoteDataFromInput = (noteDataInput = {}) => saveNoteDataFromInputFromNotesIpc(noteDataInput, {
  notesData,
  normalizeNoteEntry,
  hasNoteMutableFieldChanges,
  isStrictPrivacyModeEnabled,
  persistNotesData,
});

const backendProcessController = createBackendProcessController({
  app,
  spawn,
  processModule: process,
  baseEnv: process.env,
  getBackendPort: () => backendPort,
  getBackendAuthToken: () => backendAuthToken,
  getFfmpegBinaryPath: () => ffmpegBinaryPath,
  initializeBackendAuthToken: () => {
    backendAuthToken = initializeBackendAuthTokenFromProcess({
      currentToken: backendAuthToken,
    });
    return backendAuthToken;
  },
  waitForBackendHealth: (...args) => waitForBackendHealth(...args),
  waitMs,
});
const {
  ensureBackendReady,
  startPythonBackend,
  stopPythonBackend,
} = backendProcessController;

const backendClientController = createBackendClientController({
  httpModule: http,
  backendHost: BACKEND_HOST,
  getBackendPort: () => backendPort,
  getBackendAuthToken: () => backendAuthToken,
  backendHealthPath: BACKEND_HEALTH_PATH,
  backendHealthMaxRedirects: BACKEND_HEALTH_MAX_REDIRECTS,
  backendReadyTimeoutMs: BACKEND_READY_TIMEOUT_MS,
  backendRestartReadyTimeoutMs: BACKEND_RESTART_READY_TIMEOUT_MS,
  backendReadyPollMs: BACKEND_READY_POLL_MS,
  ensureBackendReady,
  isPackaged: app.isPackaged,
  waitMs,
  getModels: () => MODELS,
  getSelectedModel: () => selectedModel,
  getSelectedSttModelPath: () => getLocalSttModel(settings && settings.localSttModel).path,
  getActiveSessionId: () => activeSessionId,
});
const {
  armDictationCapture,
  disarmDictationCapture,
  postToBackend,
  postToBackendAsync,
  postToBackendVoid,
  runLocalPromptCompletion,
  runLocalStreamingPromptCompletion,
  streamRecordingAsync,
  syncSettingsToBackend,
  waitForBackendHealth,
} = backendClientController;
const dictationPasteController = createDictationPasteController({
  sanitizeVoiceActionTranscript,
  postToBackendAsync,
  showMainWidgetErrorBanner,
  isAccessibilityTrusted: () => process.platform !== 'darwin'
    || systemPreferences.isTrustedAccessibilityClient(false),
  logger: console,
});
const {
  pasteDictationTranscript,
  pasteLastDictationTranscript,
  reportDictationPasteFailure,
} = dictationPasteController;
// "Paste last transcription" keeps working after a restart.
dictationPasteController.setLastDictationTranscript(
  (dictationHistoryStore.getLatestDeliveredDictation() || {}).text || '',
);
const dictationRetryAudioStore = createDictationRetryAudioStore({
  fs,
  path,
  getRoot: () => path.join(app.getPath('userData'), 'dictation-audio-retry'),
  logger: console,
});
const dictationHistoryRecorder = createDictationHistoryRecorder({
  historyStore: dictationHistoryStore,
  keepFailedAudio: (entryId, audioPath) => dictationRetryAudioStore.keep(entryId, audioPath),
  readTargetApp: createFrontmostAppReader({ platform: process.platform, execFile }),
  finalizeTranscript: (text) => sanitizeVoiceActionTranscript(text, { context: 'history' }),
  createId: () => crypto.randomUUID(),
  logger: console,
});

const globalAskController = createGlobalAskController({
  resolveGlobalAskRoute,
  getLlmRoutingPreview,
  runLocalPromptCompletion,
  getByokApiKey,
  byokController,
  requestJson,
  runByokAnthropicCompletion,
  runByokGeminiCompletion,
  anthropicAgentModel: ANTHROPIC_AGENT_MODEL,
  geminiAgentModel: GEMINI_AGENT_MODEL,
  groqAgentModel: GROQ_AGENT_MODEL,
  openaiAgentModel: OPENAI_AGENT_MODEL,
  normalizeProLlmModelAlias,
  proRequestWithAutoRefresh,
  capabilityIssueUrl: CAPABILITY_ISSUE_URL,
  relayLlmTransformUrl: RELAY_LLM_TRANSFORM_URL,
  proLlmProviderId: PRO_LLM_PROVIDER_ID,
  proAskMaxTokens: PRO_ASK_MAX_TOKENS,
  extractApiErrorMessage,
  extractMessageContent,
});
const {
  executeGlobalAsk,
} = globalAskController;

const recordingSummaryController = createRecordingSummaryController({
  getSummaryLanguage: () => settings.recordingSummaryLanguage,
  getSummaryPreferences: () => ({
    style: settings.recordingSummaryStyle,
    instructions: settings.recordingSummaryInstructions,
  }),
  normalizeRecordingSummaryLanguageCode,
  resolveByokLlmSelection,
  getLlmRoutingPreview,
  resolveProLlmModelAlias,
  getByokApiKey,
  runLocalPromptCompletion,
  runLocalStreamingPromptCompletion,
  requestJson,
  runByokAnthropicCompletion,
  runByokGeminiCompletion,
  anthropicAgentModel: ANTHROPIC_AGENT_MODEL,
  geminiAgentModel: GEMINI_AGENT_MODEL,
  groqAgentModel: GROQ_AGENT_MODEL,
  openaiAgentModel: OPENAI_AGENT_MODEL,
  extractMessageContent,
  normalizeProLlmModelAlias,
  proRequestWithAutoRefresh,
  capabilityIssueUrl: CAPABILITY_ISSUE_URL,
  relayLlmTransformUrl: RELAY_LLM_TRANSFORM_URL,
  proLlmProviderId: PRO_LLM_PROVIDER_ID,
  proSummaryMaxTokens: PRO_SUMMARY_MAX_TOKENS,
  extractApiErrorMessage,
  llmRouter,
  byokController,
  readAuthJwtWithAutoRefresh,
  backendBaseUrl: BACKEND_BASE_URL,
  getDeviceIdHash,
});
const {
  executeRecordingSummary,
} = recordingSummaryController;

const runtimeStatusController = createRuntimeStatusController({
  postToBackendAsync,
  waitMs,
  isCurrentSttRouteLocal,
  shouldWarmLocalLlmRuntime,
  getSttRoutingPreview,
  isSttSessionPlanLocalRoute,
  normalizeVoiceActionMode,
  showMainWidgetErrorBanner,
  getRuntimeWindows: () => [dashboardWindow, mainWindow],
  syncSettingsToBackend,
  pollMs: LOCAL_STT_STATUS_POLL_MS,
});
const {
  buildLocalSpeechRuntimePayloadForCurrentRoute,
  checkLocalSttBlockForVoiceAction,
  getLocalLlmRuntimeStatus,
  getLocalSttRuntimeStatus,
  prewarmLocalSttForStartup,
  refreshLocalLlmRuntimeStatus,
  refreshLocalSttRuntimeStatus,
  scheduleLocalSttStatusPoll,
  shouldStartLocalSttWarmupForStatus,
  updateLocalLlmRuntimeStatus,
  updateLocalSttRuntimeStatus,
  warmLocalSttRuntimeIfNeeded,
} = runtimeStatusController;

const voiceActionPipelineController = createVoiceActionPipelineController({
  getActiveSessionId: () => activeSessionId,
  getActiveVoiceActionContext,
  setActiveVoiceActionContext,
  getIsRecording: () => isRecording,
  setIsRecording: (recording) => {
    isRecording = recording;
  },
  getDictationLifecycleState: () => dictationLifecycleState,
  dictationLifecycleStates: DICTATION_LIFECYCLE_STATES,
  getSttRouter: () => sttRouter,
  getSettings: () => settings,
  resolveNova3StreamingConfigForSettings,
  resolveDefaultNova3Language,
  getCachedProStreamingToken,
  readAuthJwtWithAutoRefresh,
  getDeviceIdHash,
  backendBaseUrl: BACKEND_BASE_URL,
  sttStreamingProfileMonolingual: STT_STREAMING_PROFILE_MONOLINGUAL,
  cacheProStreamingToken,
  getByokApiKey,
  resolveKeytermsForStreaming,
  postToBackendVoid,
  checkAndStartPacing,
  deepgramStreamingTargetChunkBytes: DEEPGRAM_STREAMING_TARGET_CHUNK_BYTES,
  streamRecordingAsync,
  flushSpeculativePacingQueue,
  setDictationLifecycleState,
  getMainWindow: () => mainWindow,
  handleQuickNoteCompletion,
  pasteDictationTranscript,
  reportDictationPasteFailure,
  hideMainWidgetWindowIfUnused,
  getSttRoutingPreview,
  resolveDeepgramBatchLanguage,
  resolveLocalWhisperLanguageForSettings,
  shouldAllowLocalSttFallback,
  isRoutePlanLocal,
  postToBackendAsync,
  isTrialExhaustedResponseError,
  handleCloudTrialExhausted,
  refreshAuthToken,
  fnShortcutState,
  clearFnHoldTimer,
  clearPendingVoiceActionStart,
  showMainWidgetErrorBanner,
  waitForSpeculativeBatchFallbackAudio,
  runWithTimeout,
  proSttModel: PRO_STT_MODEL,
  proSttLanguage: PRO_STT_LANGUAGE,
  dictationCapturedFallbackTimeoutMs: DICTATION_CAPTURED_FALLBACK_TIMEOUT_MS,
  getDictationFailureBannerMessage,
  emitVoiceActionStatus,
  teardownSpeculativeSession,
  disarmDictationCapture,
  encodeAudioForCloudUpload,
  onDictationOutcome: (outcome) => {
    void dictationHistoryRecorder.record(outcome);
  },
  logger: console,
});
const {
  runStreamingDictationPipeline,
  runVoiceActionPipeline,
  transcribeAudioPathWithRouting,
} = voiceActionPipelineController;

// --- Companion CLI & AI Chat Integrations ---
const companionCliServerController = createCompanionCliServerController({
  fs,
  path,
  crypto,
  notesData,
  recordingsData,
  chatsData,
  compressChatHistory,
  localSearchSpace,
});
const {
  cleanupCompanionCliServer,
  getCompanionCliServerSocketPath,
  initializeCompanionCliServer,
  isCompanionCliServerRunning,
} = companionCliServerController;

function applyCompanionServerState(enabled) {
  if (enabled) {
    initializeCompanionCliServer();
  } else {
    cleanupCompanionCliServer();
  }
}

const BOOTSTRAP_IPC_CHANNELS = [
  'pro:get-model-options',
  'get-stt-routing-preview',
  'get-llm-routing-preview',
  'runtime:local-stt-status',
  'runtime:warm-local-stt',
  'recordings:get-all',
  'get-notes-data',
  'get-chats-data',
];

function clearBootstrapIpcHandlers() {
  BOOTSTRAP_IPC_CHANNELS.forEach((channel) => {
    try {
      ipcMain.removeHandler(channel);
    } catch (_error) {
      // Missing bootstrap handlers are fine; the full registration owns the final handlers.
    }
  });
}

function registerBootstrapIpcHandlers() {
  clearBootstrapIpcHandlers();
  ipcMain.handle('pro:get-model-options', () => getProModelOptions({
    providerId: PRO_LLM_PROVIDER_ID,
    defaultModelAlias: PRO_DEFAULT_LLM_MODEL_ALIAS,
    models: PRO_BRANDED_LLM_MODELS,
  }));
  ipcMain.handle('get-stt-routing-preview', (_event, options = {}) => getSttRoutingPreview(options));
  ipcMain.handle('get-llm-routing-preview', (_event, options = {}) => getLlmRoutingPreview(options));
  ipcMain.handle('runtime:local-stt-status', async () => getLocalSttStatus({
    refreshLocalSttRuntimeStatus,
    getLocalSttRuntimeStatus,
  }));
  ipcMain.handle('runtime:warm-local-stt', async () => warmLocalStt({
    warmLocalSttRuntimeIfNeeded,
    getLocalSttRuntimeStatus,
  }));
  ipcMain.handle('recordings:get-all', () => getAllRecordings({
    getSortedRecordings,
    hasStoredAuthJwt,
  }));
  ipcMain.handle('get-notes-data', () => ({
    ...notesData,
    isAuthenticated: hasStoredAuthJwt(),
  }));
  ipcMain.handle('get-chats-data', () => chatsData);
}

app.whenReady().then(async () => {
  installApplicationMenu({
    app,
    Menu,
    sendDashboardMenuCommand,
  });
  if (app.isPackaged) {
    backendPort = await findFreePort(8000);
    console.log(`[backend] Dynamically allocated port: ${backendPort}`);
  } else {
    backendPort = 8000;
  }
  startPythonBackend();
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }
  console.log(`[escribolt-main-startup] marker=import-audio-ipc-v1 file=public/electron.js pid=${process.pid} time=${new Date().toISOString()}`);
  if (!ensureLocalStateDbAvailableOrExit()) {
    return;
  }
  if (settings.mcpServerEnabled !== false) {
    initializeCompanionCliServer();
  }
  installAgentSkillsFromModule({
    fs,
    path,
    appDir: PUBLIC_DIR,
    resourcesPath: process.resourcesPath,
    isDev,
  });
  registerAppProtocolClient(app);
  initializeDisplayMediaLoopbackHandler();
  registerBootstrapIpcHandlers();
  createWindow({
    BrowserWindow,
    width: MAIN_WIDGET_WIDTH,
    height: MAIN_WIDGET_HEIGHT,
    selectedTheme,
    isDev,
    startUrl: isDev
      ? 'http://localhost:3000'
      : `file://${BUILD_INDEX_PATH}`,
    positionMainWidget: (win) => positionMainWidget(win),
    setMainWindow: (win) => {
      mainWindow = win;
    },
  });
  if (settings && settings.onboardingCompleted) {
    applyMeetingPromptWatcherState();
    applyVoiceShortcutsWithRollback({ persistRollback: true });
  }
  createTray();
  app.setLoginItemSettings({ openAtLogin: !!settings.launchAtLogin });

  initializeAutoUpdates();
  cleanupLegacyConversationsData();
  await verifyStoredAccountIdentity();
  consumePendingAuthDeepLink();
  handleStartupDeepLink(process.argv);
  configureSyncInterval();
  scheduleSyncRun(2000);

  // Sync saved settings and prepare local speech without blocking app launch.
  // The local LLM stays unloaded until an AI action actually needs it.
  setTimeout(() => {
    prewarmLocalSttForStartup(settings.onboardingCompleted ? 'startup' : 'first-open-onboarding')
      .catch((error) => {
        console.warn('[runtime-prewarm] unexpected failure:', error.message);
      });
  }, 2000);
  registerDictationHistoryIpc({
    ipcMain,
    historyStore: dictationHistoryStore,
    retryAudioStore: dictationRetryAudioStore,
    transcribeAudioPath: (audioPath) => transcribeAudioPathWithRouting(audioPath, {
      logContext: 'dictation-retry',
      includeRoute: true,
    }),
    finalizeTranscript: (text) => sanitizeVoiceActionTranscript(text, { context: 'history' }),
    onEntryRemoved: (entry) => {
      if (entry.text && entry.text === dictationPasteController.getLastDictationTranscript()) {
        dictationPasteController.setLastDictationTranscript('');
      }
    },
    onCleared: () => dictationPasteController.setLastDictationTranscript(''),
  });
  registerMainIpcHandlers({
    ipcMain,
    postToBackendAsync,
    userSettingsStore,
    notesData,
    recordingsData,
    chatsData,
    flushLiveMeetingTranscripts,
    compressChatHistory,
    localSearchSpace,
    getByokApiKey,
    readAuthJwtWithAutoRefresh,
    getDeviceIdHash,
    backendBaseUrl: BACKEND_BASE_URL,
    proLlmProviderId: PRO_LLM_PROVIDER_ID,
    llmRouter,
    byokController,
    ensureBackendReady,
    getBackendAuthToken: () => backendAuthToken,
    backendHost: BACKEND_HOST,
    getBackendPort: () => backendPort,
    httpModule: http,
    postToBackendVoid,
    setIsRecording: (nextIsRecording) => { isRecording = nextIsRecording; },
    setDictationLifecycleState,
    idleLifecycleState: DICTATION_LIFECYCLE_STATES.IDLE,
    fnShortcutState,
    clearFnHoldTimer,
    clearPendingVoiceActionStart,
    teardownSpeculativeSession,
    setActiveVoiceActionContext,
    setActiveSessionId: (sessionId) => { activeSessionId = sessionId; },
    sendReset: () => { mainWindow.webContents.send('reset'); },
    platform: process.platform,
    systemPreferences,
    shell,
    runNativeFnKeyHelperAvailabilityProbe,
    runNativeFnKeyHelperPermissionCommand,
    inputMonitoringMonitor,
    resolveNativeMacLoopbackHelperPath,
    runNativeMacSystemAudioPermissionPreflight,
    runNativeMacSystemAudioPermissionProbe,
    getNativeMacSystemAudioPermissionStatus,
    experimentalElectronLoopbackEnabled: ENABLE_EXPERIMENTAL_ELECTRON_MAC_LOOPBACK,
    getScreenCapturePermissionStatus,
    desktopCapturer,
    requestMeetingPromptPermissions,
    syncMeetingPromptWidget,
    dismissMeetingPrompt,
    startRecordingFromMeetingPrompt,
    app,
    BrowserWindow,
    createDashboardWindow,
    getMainWindow: () => mainWindow,
    getDashboardWindow: () => dashboardWindow,
    getDashboardWindowState,
    normalizeDashboardNavigationDestination,
    getPendingDashboardNavigation,
    setPendingDashboardNavigation,
    getPendingDashboardMenuCommands,
    setPendingDashboardMenuCommands,
    clampMainWidgetBoundsToVisibleWorkArea,
    getStickyNoteIdForWindow,
    clampStickyBoundsToDisplayLayout,
    rememberStickyWindowBounds,
    setPromoBannerPending,
    setPromoBannerRenderedState,
    getUpdateStateSnapshot,
    checkForUpdates,
    downloadAvailableUpdate,
    installDownloadedUpdate,
    proRequestWithAutoRefresh,
    requestJson,
    getAuthState,
    fetchCurrentUsageSummary,
    refreshSubscriptionState,
    clearAuthJwt: logoutAuthSession,
    switchToLocalProcessingAfterAuthLoss,
    broadcastAuthState,
    beginDesktopLogin: () => desktopAuthFlow.beginLogin(),
    nativeTheme,
    getSettings: () => settings,
    getUiSettings,
    themes: THEMES,
    setSelectedTheme: (theme) => { selectedTheme = theme; },
    sendMainWindowTheme: (theme) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('set-theme', theme);
      }
    },
    setLoginItemSettings: ({ openAtLogin }) => {
      app.setLoginItemSettings({ openAtLogin });
    },
    applyCompanionServerState,
    isCompanionCliServerRunning,
    getCompanionCliServerSocketPath,
    appDir: PUBLIC_DIR,
    resourcesPath: process.resourcesPath,
    isDev,
    applyMeetingPromptWatcherState: (options = {}) => {
      if (options.detectionDisabled === false) {
        setMeetingPromptDetectionDisabled(false);
      }
      applyMeetingPromptWatcherState();
    },
    stickyNoteDefaultPlacementSet: STICKY_NOTE_DEFAULT_PLACEMENT_SET,
    stickyNoteColorIdSet: STICKY_NOTE_COLOR_ID_SET,
    clearLastStickyWindowBounds,
    applyVoiceShortcutsWithRollback,
    defaultSettings: DEFAULT_SETTINGS,
    sidebarWidthMin: SIDEBAR_WIDTH_MIN,
    sidebarWidthMax: SIDEBAR_WIDTH_MAX,
    persistSidebarPinnedItems,
    syncIntervalMinMs: SYNC_INTERVAL_MIN_MS,
    syncIntervalMaxMs: SYNC_INTERVAL_MAX_MS,
    configureSyncInterval,
    scheduleSyncRun,
    models: MODELS,
    setSelectedModel: (model) => { selectedModel = model; },
    postToBackendVoid,
    resolveDefaultNova3Language,
    shouldRunSync,
    broadcastUiSettingsUpdated: (latestUiSettings) => {
      if (dashboardWindow && !dashboardWindow.isDestroyed()) {
        dashboardWindow.webContents.send('ui-settings-updated', latestUiSettings);
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('ui-settings-updated', latestUiSettings);
      }
    },
    getRecordModeProcessingWidgetState,
    hasCloudProcessingCredential,
    warmLocalSttRuntimeIfNeeded,
    normalizeAiEngineRoutingSettings,
    listByokKeyStatus,
    persistSettings,
    sendDashboardUiSettingsUpdated: (latestUiSettings) => {
      if (dashboardWindow && !dashboardWindow.isDestroyed()) {
        dashboardWindow.webContents.send('ui-settings-updated', latestUiSettings);
      }
    },
    syncRecordModeWidget,
    getTrayRecordModeStatus,
    isCurrentSttRouteLocal,
    getShortcutsRuntimePayload,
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
    getSettings: () => settings,
    syncByokKeyMetadataIntoSettings,
    normalizeAiEngineRoutingSettings,
    persistSettings,
    resetSyncBackoff: () => { setSyncBackoffUntil(0); },
    scheduleSyncRun,
    getPendingSyncConflicts,
    upsertPendingSyncConflict,
    resolveSyncConflict,
    removePendingSyncConflict,
    emitSyncStatus,
    cloudSyncStore,
    runLocalStateTransaction,
    fetchProTemporaryDeepgramCredential,
    isDictationBusy,
    showDictationConflictBanner,
    setRecordModeStartPending,
    enableExperimentalElectronMacLoopback: ENABLE_EXPERIMENTAL_ELECTRON_MAC_LOOPBACK,
    createNativeRecordModeSession,
    createElectronRecordModeSession,
    appendRecordModeChunk,
    stopRecordModeSession,
    abortRecordModeSession,
    getRecordModeRuntimeDiagnostics,
    isRecordModeBusy,
    showRecordModeBusyBanner,
    disarmDictationCapture,
    getScreenCapturePermissionStatus,
    getNativeMacSystemAudioPermissionStatus,
    getRecordingsParentWindow: () => ((dashboardWindow && !dashboardWindow.isDestroyed()) ? dashboardWindow : null),
    setDashboardRecordModeCommandReady,
    flushPendingDashboardRecordModeCommand,
    getPendingDashboardRecordModeCommand,
    setPendingDashboardRecordModeCommand,
    clearPendingDashboardRecordModeCommandTimer,
    syncRecordModeWidget,
    syncRecordModeWidgetAudio,
    syncRecordProcessingWidget,
    getTrayRecordModeStatus,
    showMainWidgetErrorBanner,
    sendRecordModeCommandToDashboard,
    dialog,
    hasStoredAuthJwt,
    getActiveAccountId,
    transcribeImportedAudioFile,
    retryRecordingTranscription,
    hasRecordingRetryAudio,
    discardRecordingRetryAudio,
    probeAudioDurationMs,
    getFfmpegBinaryPath: () => ffmpegBinaryPath,
    addRecordingEntry,
    updateRecordingMetadata,
    updateRecordingTranscript,
    createLinkedNoteFromRecording,
    linkRecordingToNote,
    unlinkRecordingFromNote,
    deleteRecording,
    getRecordingById: (recordingId) => recordingsData.recordings.find((entry) => entry.id === recordingId),
    executeRecordingSummary,
    updateRecordingSummary,
    sendSummaryChunk: ({ recordingId, chunk }) => {
      if (dashboardWindow && !dashboardWindow.isDestroyed()) {
        dashboardWindow.webContents.send('recordings:summary-chunk', {
          recordingId,
          chunk,
        });
      }
    },
    sendSummaryProgress: (progress) => {
      if (dashboardWindow && !dashboardWindow.isDestroyed()) {
        dashboardWindow.webContents.send('recordings:summary-progress', progress);
      }
    },
    normalizeGlobalAskHistoryMessages,
    normalizeGlobalAskModelSelection,
    normalizeGlobalAskContextSelection,
    resolveGlobalAskRoute,
    resolveFeatureRoute,
    resolveGlobalAskContextCharLimit,
    buildGlobalAskContextBundle,
    getSortedRecordings,
    executeGlobalAsk,
    defaultModelAlias: PRO_DEFAULT_LLM_MODEL_ALIAS,
    proModels: PRO_BRANDED_LLM_MODELS,
    getSttRoutingPreview,
    getLlmRoutingPreview,
    refreshLocalSttRuntimeStatus,
    warmLocalSttRuntimeIfNeeded,
    getLocalSttRuntimeStatus,
    isCurrentSummaryRouteLocal,
    getLocalLlmRuntimeStatus,
    buildLocalAiRuntimePayload,
    refreshLocalLlmRuntimeStatus,
    updateLocalLlmRuntimeStatus,
    normalizeChatEntry,
    normalizeNoteFolderId,
    addPendingDelete,
    persistChatsData,
    normalizeFolderEntry,
    normalizeNoteEntry,
    normalizeRecordingEntry,
    normalizeChatEntry,
    hasNoteMutableFieldChanges,
    isStrictPrivacyModeEnabled,
    persistNotesData,
    persistRecordingsData,
    persistDomainBatch,
    closeStickyWindow: (noteId) => {
      const win = stickyWindows.get(noteId);
      if (win && !win.isDestroyed()) win.close();
    },
    notifyStickyNoteSaved: ({ event, noteDataInput, didMutate, updatedNote }) => {
      const noteId = noteDataInput && typeof noteDataInput.id === 'string' ? noteDataInput.id : '';
      const win = noteId ? stickyWindows.get(noteId) : null;
      if (didMutate && win && !win.isDestroyed() && event.sender.id !== win.webContents.id) {
        win.webContents.send('load-note', updatedNote);
      }
    },
    stickyWindows,
    createStickyWindow,
    getActiveNoteId,
    setActiveNoteId,
    execFileSync,
    fs,
    path,
    exportNoteMarkdown,
    exportNoteHtml,
    exportNotePdf,
    exportNoteAppleNotes,
    exportRecordingMarkdown,
    exportRecordingAppleNotes,
  });

  createDashboardWindow();

});

app.on('will-quit', () => {
  stopPythonBackend();
  clearSyncTimers();
  clearUpdatesCheckInterval();
  stopMeetingPromptWatcher({ hidePrompt: false });
  abortAllRecordModeSessions();
  cleanupCompanionCliServer();
  stopFnKeyHelper();
  inputMonitoringMonitor.dispose();
  resetFnShortcutState();
  globalShortcut.unregisterAll();
});

app.on('activate', () => {
  revealDashboardWindow({ focus: true });
});

app.on('browser-window-focus', () => {
  // Coming back from System Settings is the moment Input Monitoring usually changes.
  void inputMonitoringMonitor.recheckIfMissing();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
