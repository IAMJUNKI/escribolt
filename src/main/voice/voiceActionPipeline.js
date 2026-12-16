const { createStreamUsageReporter } = require('./streamUsageReporter');
const { buildUtterancesFromWhisperSegments } = require('../recordMode/speakerLabels');
const { countDeepgramLanguages, dominantLanguage } = require('./detectedLanguage');
const {
  DEEPGRAM_BATCH_MODEL_NOVA3,
  resolveSpeechPlanForSettings,
} = require('./sttConfig');

/**
 * Encode audio for a cloud upload (Opus is ~8x smaller than 16 kHz PCM WAV).
 * Falls back to the original file if encoding is unavailable or fails.
 */
async function prepareCloudUploadAudio(audioPath, encodeAudioForCloudUpload, logger = console) {
  if (typeof encodeAudioForCloudUpload !== 'function') {
    return { path: audioPath, cleanup: async () => {} };
  }
  try {
    const encoded = await encodeAudioForCloudUpload(audioPath);
    if (encoded && encoded.path) {
      return {
        path: encoded.path,
        cleanup: typeof encoded.cleanup === 'function' ? encoded.cleanup : async () => {},
      };
    }
  } catch (error) {
    logger.warn('[stt-router] Cloud upload encoding failed; sending original audio:', error && error.message ? error.message : error);
  }
  return { path: audioPath, cleanup: async () => {} };
}

/** Send to the dictation widget, if its window still exists (it may have crashed or closed). */
function sendToWidget(mainWindow, channel, ...args) {
  if (!mainWindow || (typeof mainWindow.isDestroyed === 'function' && mainWindow.isDestroyed())) return false;
  if (!mainWindow.webContents) return false;
  mainWindow.webContents.send(channel, ...args);
  return true;
}

function createExpectedDictationCancelError(message, code = 'DICTATION_EXPECTED_CANCEL') {
  const error = new Error(message || 'Dictation was cancelled intentionally.');
  error.code = code;
  error.dictationExpectedCancel = true;
  return error;
}

function isExpectedDictationCancelError(error) {
  return !!(error && error.dictationExpectedCancel === true);
}

const NO_AUDIO_RECORDING_ERROR_CODES = new Set([
  'no_speech_recorded',
  'no_speech_timeout',
  'speech_too_short',
  'recording_stopped',
]);

function isNoAudioRecordingErrorCode(code) {
  return NO_AUDIO_RECORDING_ERROR_CODES.has(String(code || '').trim());
}

function createNoAudioDictationCancelError(message, code) {
  const normalizedCode = String(code || '').trim();
  const cancelCode = normalizedCode === 'speech_too_short'
    ? 'DICTATION_AUDIO_TOO_SHORT'
    : 'DICTATION_NO_AUDIO';
  return createExpectedDictationCancelError(
    String(message || '').trim() || 'No audio was captured.',
    cancelCode,
  );
}

function logNoAudioCapture(logger = console, code, message) {
  const normalizedCode = String(code || '').trim() || 'recording_failed';
  const normalizedMessage = String(message || '').trim() || 'No audio was captured.';
  logger.log(`[dictation] No audio captured: ${normalizedCode} - ${normalizedMessage}`);
}

function getDictationFailureBannerMessage(error, fallbackMessage = 'Something went wrong while transcribing. Please try again.') {
  const message = String(error && error.message ? error.message : '').trim();
  if (!message) {
    return fallbackMessage;
  }

  if (error && error.code === 'DICTATION_MAX_DURATION_EXCEEDED') {
    return message;
  }

  if (error && (error.code === 'DICTATION_OPERATION_TIMEOUT' || error.code === 'STT_FETCH_TIMEOUT')) {
    return fallbackMessage;
  }

  if (/Nova-3|Deepgram|websocket|WebSocket|STT|batch transcription|captured-audio|transcription returned empty|Adapter transcription/i.test(message)) {
    return fallbackMessage;
  }

  return message;
}

function getFinalStreamingTranscript(turnTranscripts = new Map(), fallbackTranscripts = [], provisionalTranscript = '') {
  const orderedTurnTexts = Array.from(turnTranscripts.entries())
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map((entry) => String(entry[1] || '').trim())
    .filter(Boolean);
  const fallbackTexts = Array.isArray(fallbackTranscripts)
    ? fallbackTranscripts
      .map((entry) => String(entry || '').trim())
      .filter(Boolean)
    : [];
  const source = fallbackTexts.length ? fallbackTexts.slice() : orderedTurnTexts.slice();
  orderedTurnTexts.forEach((turnText) => {
    if (!source.includes(turnText)) {
      source.push(turnText);
    }
  });
  const finalText = source
    .map((entry) => String(entry || '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (finalText) {
    return finalText;
  }
  return String(provisionalTranscript || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function createDictationPasteController({
  sanitizeVoiceActionTranscript = (text) => ({ text: String(text || '').trim() }),
  postToBackendAsync = async () => ({ status: 'success' }),
  showMainWidgetErrorBanner = () => {},
  // macOS drops synthetic Cmd+V without reporting it when Accessibility is off,
  // so the backend would answer "success" while nothing reaches the focused app.
  isAccessibilityTrusted = () => true,
  logger = console,
} = {}) {
  let lastDictationTranscript = '';

  async function pasteDictationTranscript(text, { remember = true } = {}) {
    const sanitized = sanitizeVoiceActionTranscript(text, { context: 'paste' });
    const cleanText = sanitized.text;
    if (!cleanText) {
      return {
        status: 'error',
        message: sanitized.message || 'Transcription is empty.',
      };
    }
    if (remember) {
      lastDictationTranscript = cleanText;
    }
    let trusted = true;
    try {
      trusted = isAccessibilityTrusted() !== false;
    } catch (error) {
      logger.warn('[dictation] Accessibility check failed:', error.message);
    }
    if (!trusted) {
      return {
        status: 'error',
        code: 'ACCESSIBILITY_DENIED',
        message: 'Escribolt needs Accessibility access to paste. Turn it on in System Settings → Privacy & Security → Accessibility.',
        text: cleanText,
      };
    }
    return postToBackendAsync('/paste_text', { text: cleanText });
  }

  function reportDictationPasteFailure(pasteResult, context = 'dictation') {
    if (!pasteResult || pasteResult.status === 'success') {
      return;
    }
    const logPrefix = String(context || '').startsWith('[')
      ? String(context)
      : `[${context || 'dictation'}]`;
    logger.warn(`${logPrefix} Paste endpoint returned non-success:`, pasteResult.message || 'unknown error');
    showMainWidgetErrorBanner(
      (pasteResult && pasteResult.message) || 'Transcribed, but paste failed. Use Paste Last Transcription.',
      { dismissPill: false },
    );
  }

  function pasteLastDictationTranscript() {
    if (!lastDictationTranscript) {
      showMainWidgetErrorBanner('No saved transcription is available yet.', { dismissPill: false });
      return;
    }
    pasteDictationTranscript(lastDictationTranscript, { remember: false }).then((result) => {
      if (!result || result.status !== 'success') {
        showMainWidgetErrorBanner(
          (result && result.message) || 'The saved transcription could not be pasted.',
          { dismissPill: false },
        );
      }
    }).catch((error) => {
      logger.warn('[dictation] Failed to paste saved transcription:', error.message);
      showMainWidgetErrorBanner('The saved transcription could not be pasted.', { dismissPill: false });
    });
  }

  return {
    getLastDictationTranscript: () => lastDictationTranscript,
    // Seeded from dictation history at startup, cleared when the user
    // deletes that entry or clears history.
    setLastDictationTranscript: (text) => {
      lastDictationTranscript = typeof text === 'string' ? text : '';
    },
    pasteDictationTranscript,
    pasteLastDictationTranscript,
    reportDictationPasteFailure,
  };
}

async function transcribeAudioPathWithRouting(audioPath, {
  proModel,
  proLanguage = null,
  byokDeepgramModel,
  byokDeepgramLanguage = null,
  intent = 'transcription',
  logContext = 'ask-listen',
  includeRoute = false,
  allowLocalFallback = null,
  diarize = false,
} = {}, {
  getSttRoutingPreview,
  resolveDeepgramBatchLanguage,
  resolveLocalWhisperLanguageForSettings,
  getSettings = () => ({}),
  resolveDefaultNova3Language,
  sttRouter,
  shouldAllowLocalSttFallback,
  isRoutePlanLocal,
  postToBackendAsync,
  readAuthJwtWithAutoRefresh,
  getDeviceIdHash,
  backendBaseUrl,
  isTrialExhaustedResponseError,
  handleCloudTrialExhausted,
  refreshAuthToken,
  getByokApiKey,
  encodeAudioForCloudUpload = null,
  logger = console,
} = {}) {
  if (!audioPath || typeof audioPath !== 'string') {
    throw new Error('Audio path is missing');
  }

  const batchPlan = getSttRoutingPreview({
    intent,
    preferBatch: true,
  });
  const settings = getSettings() || {};
  const configuredByokSttModel = String(settings?.aiEngine?.sttModel || '').trim();
  const selectedByokSttModel = configuredByokSttModel || byokDeepgramModel;
  // One shared language + vocabulary plan for dictation and meetings.
  const speechPlan = resolveSpeechPlanForSettings(settings.aiEngine || {}, {
    intent,
    defaultLanguage: resolveDefaultNova3Language(),
  });
  const planLanguageForModel = (model) => (
    String(model || '').trim().toLowerCase() === DEEPGRAM_BATCH_MODEL_NOVA3 ? speechPlan.cloudLanguage : null
  );
  const resolvedProLanguage = resolveDeepgramBatchLanguage(proModel, proLanguage || planLanguageForModel(proModel));
  const resolvedByokDeepgramLanguage = resolveDeepgramBatchLanguage(
    selectedByokSttModel,
    byokDeepgramLanguage || planLanguageForModel(selectedByokSttModel)
  );
  const localWhisperLanguage = resolveLocalWhisperLanguageForSettings(
    settings.aiEngine || {},
    resolveDefaultNova3Language(),
    { intent }
  );
  const buildLocalTranscribePayload = () => ({
    audio_path: audioPath,
    ...(localWhisperLanguage ? { language: localWhisperLanguage } : {}),
    // Whisper uses the vocabulary as a short glossary prompt.
    ...(speechPlan.vocabulary.length ? { vocabulary: speechPlan.vocabulary } : {}),
    // Meetings with speaker labels: timed segments let the app find "You".
    ...(diarize === true ? { timestamps: true } : {}),
  });
  const adapter = sttRouter.getAdapterForRoute(batchPlan.route);
  const canFallBackToLocal = shouldAllowLocalSttFallback({ intent, allowLocalFallback });
  // The user's key terms and preferred languages apply to batch audio too
  // (meetings benefit most from names and jargon).
  const cloudKeyterms = speechPlan.cloudKeyterms;
  const cloudLanguageHints = speechPlan.languageHints;
  const returnTranscript = (text, route, utterances = []) => {
    const cleanText = String(text || '').trim();
    return includeRoute
      ? { text: cleanText, route, utterances: Array.isArray(utterances) ? utterances : [] }
      : cleanText;
  };
  // The local backend also reports the language Whisper used (detected
  // when none was set).
  const returnLocalTranscript = (localResult = {}) => returnTranscript(localResult.text, {
    provider: 'local',
    mode: 'local',
    transport: 'local',
    language: localWhisperLanguage || 'auto',
    detectedLanguage: typeof localResult.language === 'string' ? localResult.language : '',
  }, buildUtterancesFromWhisperSegments(localResult.segments || []));
  logger.log(`[stt-router][${logContext}] adapter=${batchPlan.adapter.id}, transport=${batchPlan.route.transport}, mode=${batchPlan.route.mode}, provider=${batchPlan.route.provider}`);

  if (isRoutePlanLocal(batchPlan)) {
    const localResult = await postToBackendAsync('/transcribe_file', buildLocalTranscribePayload());
    if (localResult.status !== 'success') {
      throw new Error(localResult.message || 'Local transcription failed');
    }
    return returnLocalTranscript(localResult);
  }

  if (batchPlan.route.mode === 'pro') {
    const jwt = await readAuthJwtWithAutoRefresh();
    const deviceIdHash = getDeviceIdHash();
    if (!jwt) {
      throw new Error('PRO authentication is required for speech transcription');
    }

    const cloudUpload = await prepareCloudUploadAudio(audioPath, encodeAudioForCloudUpload, logger);
    const proFeatureOptions = {
      diarize: diarize === true,
      keyterms: cloudKeyterms,
      languageHints: cloudLanguageHints,
    };
    let result;
    try {
      result = await adapter.transcribeBatch(cloudUpload.path, {
        jwt,
        model: proModel,
        language: resolvedProLanguage,
        serverUrl: backendBaseUrl,
        deviceIdHash,
        ...proFeatureOptions,
      });
    } catch (proSttError) {
      if (isTrialExhaustedResponseError(proSttError)) {
        handleCloudTrialExhausted({
          service: 'stt',
          code: 'TRIAL_EXHAUSTED',
          // Meetings tell the user in the live window / widget instead.
          intent,
        });
        if (!canFallBackToLocal) {
          throw proSttError;
        }
        const localFallback = await postToBackendAsync('/transcribe_file', buildLocalTranscribePayload());
        if (localFallback.status !== 'success') {
          throw proSttError;
        }
        return returnLocalTranscript(localFallback);
      }
      if (proSttError.message && proSttError.message.includes('TOKEN_EXPIRED')) {
        logger.log(`[stt-router][${logContext}] TOKEN_EXPIRED during adapter call — refreshing and retrying`);
        const refreshedJwt = await refreshAuthToken();
        if (!refreshedJwt) {
          throw proSttError;
        }
        try {
          result = await adapter.transcribeBatch(cloudUpload.path, {
            jwt: refreshedJwt,
            model: proModel,
            language: resolvedProLanguage,
            serverUrl: backendBaseUrl,
            deviceIdHash,
            ...proFeatureOptions,
          });
        } catch (retryError) {
          if (!canFallBackToLocal) {
            logger.warn(`[stt-router][${logContext}] PRO STT retry failed; local fallback disabled for intent=${intent}:`, retryError.message);
            throw retryError;
          }
          logger.warn(`[stt-router][${logContext}] PRO STT retry failed, falling back to local transcribe:`, retryError.message);
          const localFallback = await postToBackendAsync('/transcribe_file', buildLocalTranscribePayload());
          if (localFallback.status !== 'success') {
            throw retryError;
          }
          return returnLocalTranscript(localFallback);
        }
      } else {
        if (!canFallBackToLocal) {
          logger.warn(`[stt-router][${logContext}] PRO STT failed; local fallback disabled for intent=${intent}:`, proSttError.message);
          throw proSttError;
        }
        logger.warn(`[stt-router][${logContext}] PRO STT failed, falling back to local transcribe:`, proSttError.message);
        const localFallback = await postToBackendAsync('/transcribe_file', buildLocalTranscribePayload());
        if (localFallback.status !== 'success') {
          throw proSttError;
        }
        return returnLocalTranscript(localFallback);
      }
    } finally {
      await cloudUpload.cleanup();
    }

    return returnTranscript(result && result.text, {
      provider: 'deepgram',
      mode: 'pro',
      transport: 'https-relay',
      model: (result && result.model) || proModel,
      language: (result && result.language) || resolvedProLanguage,
      detectedLanguage: (result && result.detectedLanguage) || '',
      diarized: diarize === true,
    }, result && result.utterances);
  }

  const provider = batchPlan.route.provider === 'groq'
    ? 'groq'
    : batchPlan.route.provider === 'openai'
      ? 'openai'
      : 'deepgram';
  const apiKey = getByokApiKey(provider);
  if (!apiKey) {
    throw new Error(`Missing BYOK API key for ${provider}`);
  }

  let result;
  if (provider === 'deepgram') {
    const cloudUpload = await prepareCloudUploadAudio(audioPath, encodeAudioForCloudUpload, logger);
    try {
      result = await adapter.transcribeBatch(cloudUpload.path, {
        apiKey,
        model: selectedByokSttModel,
        language: resolvedByokDeepgramLanguage,
        diarize: diarize === true,
        keyterms: cloudKeyterms,
        languageHints: cloudLanguageHints,
      });
    } finally {
      await cloudUpload.cleanup();
    }
  } else {
    result = await adapter.transcribeBatch(audioPath, { apiKey, model: selectedByokSttModel });
  }

  return returnTranscript(result && result.text, {
    provider,
    mode: 'byok',
    transport: provider === 'deepgram' ? 'https-pre-recorded' : batchPlan.route.transport,
    model: (result && result.model) || selectedByokSttModel,
    language: provider === 'deepgram' ? ((result && result.language) || resolvedByokDeepgramLanguage) : undefined,
    detectedLanguage: (result && result.detectedLanguage) || '',
    diarized: provider === 'deepgram' && diarize === true,
  }, result && result.utterances);
}

async function runStreamingDictationPipeline({ sessionId, actionMode, dashboardWasFocused, plan } = {}, {
  getActiveSessionId = () => null,
  getActiveVoiceActionContext = () => null,
  sttRouter,
  getSettings = () => ({}),
  resolveNova3StreamingConfigForSettings,
  resolveDefaultNova3Language,
  getCachedProStreamingToken = () => null,
  readAuthJwtWithAutoRefresh,
  getDeviceIdHash = () => '',
  backendBaseUrl,
  sttStreamingProfileMonolingual,
  cacheProStreamingToken = () => {},
  getByokApiKey,
  resolveKeytermsForStreaming,
  postToBackendVoid,
  checkAndStartPacing,
  getIsRecording = () => false,
  getDictationLifecycleState = () => 'idle',
  dictationLifecycleStates = {},
  deepgramStreamingTargetChunkBytes,
  streamRecordingAsync,
  flushSpeculativePacingQueue,
  setIsRecording = () => {},
  setDictationLifecycleState = () => {},
  getMainWindow = () => null,
  getFinalStreamingTranscript: getFinalTranscript = getFinalStreamingTranscript,
  createExpectedDictationCancelError: createCancelError = createExpectedDictationCancelError,
  handleQuickNoteCompletion = () => {},
  pasteDictationTranscript,
  reportDictationPasteFailure = () => {},
  hideMainWidgetWindowIfUnused = () => {},
  onDictationOutcome = () => {},
  logger = console,
} = {}) {
  if (!sessionId) {
    sessionId = getActiveSessionId();
  }
  const isQuickNoteAction = actionMode === 'quick-note';
  const adapter = sttRouter.getAdapterForRoute(plan.route);

  const activeVoiceActionContext = getActiveVoiceActionContext();
  let adoptedSession = null;
  if (activeVoiceActionContext && activeVoiceActionContext.speculativeSession && activeVoiceActionContext.speculativeSession.sessionId === sessionId) {
    adoptedSession = activeVoiceActionContext.speculativeSession;
  }

  let wsConnection = null;
  let wsError = null;
  const turnTranscripts = adoptedSession ? adoptedSession.turnTranscripts : new Map();
  const fallbackFinalTranscripts = adoptedSession ? adoptedSession.fallbackFinalTranscripts : [];
  let lastFallbackFinal = adoptedSession ? adoptedSession.lastFallbackFinal : '';
  let latestProvisionalTranscript = adoptedSession ? (adoptedSession.latestProvisionalTranscript || '') : '';
  // Languages Deepgram heard, and the language the stream asked for.
  const languageCounts = adoptedSession
    ? (adoptedSession.languageCounts || (adoptedSession.languageCounts = new Map()))
    : new Map();
  let requestedLanguage = adoptedSession && adoptedSession.streamingConfig
    ? adoptedSession.streamingConfig.language
    : '';
  let recordedAudioPath = '';
  let captureErrorCode = '';
  let captureErrorMessage = '';
  let captureCompleted = false;
  let maxDurationTimer = null;
  let maxDurationReached = false;

  if (adoptedSession) {
    logger.log('[dictation][speculative] adopting speculative capture and WS session');
    if (!adoptedSession.wsConnection && adoptedSession.apiKeyPromise) {
      await adoptedSession.apiKeyPromise;
      if (sessionId !== getActiveSessionId()) return;
    }
    wsConnection = adoptedSession.wsConnection;
  } else {
    const settings = getSettings() || {};
    let streamingConfig = resolveNova3StreamingConfigForSettings(settings?.aiEngine || {}, resolveDefaultNova3Language());
    let apiKey = '';
    let wsAuthType = 'token';
    if (plan.route.mode === 'pro') {
      const reusableToken = getCachedProStreamingToken();
      if (reusableToken) {
        logger.log('[stt-router][dictation] Reusing cached PRO STT token');
        apiKey = reusableToken.key;
        wsAuthType = reusableToken.authType;
      } else {
        const jwt = await readAuthJwtWithAutoRefresh();
        if (sessionId !== getActiveSessionId()) return;
        if (!jwt) throw new Error('PRO authentication is required for streaming dictation');
        const deviceIdHash = getDeviceIdHash();
        const proAdapter = sttRouter.proAdapter;
        if (!proAdapter || typeof proAdapter.getWsToken !== 'function') {
          throw new Error('PRO STT adapter is unavailable for streaming dictation');
        }
        const tokenInfo = await proAdapter.getWsToken({
          jwt,
          serverUrl: backendBaseUrl,
          deviceIdHash,
          streamingProfile: streamingConfig.streamingProfile,
          language: streamingConfig.streamingProfile === sttStreamingProfileMonolingual
            ? streamingConfig.language
            : '',
        });
        if (sessionId !== getActiveSessionId()) return;
        if (!tokenInfo || !tokenInfo.key) {
          throw new Error('Failed to generate temporary PRO STT WebSocket token');
        }
        apiKey = tokenInfo.key;
        wsAuthType = tokenInfo.authType === 'bearer' ? 'bearer' : 'token';
        streamingConfig = {
          ...streamingConfig,
          model: tokenInfo.model || streamingConfig.model,
          language: tokenInfo.language || streamingConfig.language,
          endpoint: tokenInfo.endpoint || streamingConfig.endpoint,
          streamingProfile: tokenInfo.streamingProfile || streamingConfig.streamingProfile,
        };
        cacheProStreamingToken({
          key: apiKey,
          authType: wsAuthType,
          expiresAt: tokenInfo.expiresAt,
        });
      }
    } else {
      apiKey = getByokApiKey('deepgram');
      if (!apiKey) throw new Error('Missing BYOK API key for deepgram');
      wsAuthType = 'token';
    }

    requestedLanguage = streamingConfig.language;
    const latestSettings = getSettings() || {};
    const streamingKeyterms = resolveKeytermsForStreaming(latestSettings?.aiEngine || {});
    logger.log(`[stt-router][dictation-streaming] Nova-3 profile=${streamingConfig.streamingProfile} language=${streamingConfig.language}`);

    wsConnection = adapter.connectRealtime({
      apiKey,
      authType: wsAuthType,
      model: streamingConfig.model,
      endpoint: streamingConfig.endpoint,
      language: streamingConfig.language,
      languageHints: streamingConfig.languageHints || [],
      keyterms: streamingKeyterms,
      onUsage: plan.route.mode === 'pro'
        ? (usage) => {
          void createStreamUsageReporter({
            sttRouter,
            readAuthJwtWithAutoRefresh,
            getDeviceIdHash,
            backendBaseUrl,
            logger,
          })(usage);
        }
        : undefined,
      onTurnInfo: ({ text, eventType, turnIndex }) => {
        if (sessionId !== getActiveSessionId()) return;
        const clean = String(text || '').trim();
        if (!clean) return;
        if (Number.isInteger(turnIndex)) {
          turnTranscripts.set(turnIndex, clean);
        } else if (clean !== lastFallbackFinal) {
          fallbackFinalTranscripts.push(clean);
          lastFallbackFinal = clean;
        }
      },
      onTranscript: ({ text, isFinal, eventType, raw }) => {
        if (sessionId !== getActiveSessionId()) return;
        const clean = String(text || '').trim();
        if (!clean) return;
        latestProvisionalTranscript = clean;
        if (!isFinal) return;
        countDeepgramLanguages(raw, languageCounts);
        if (clean !== lastFallbackFinal) {
          fallbackFinalTranscripts.push(clean);
          lastFallbackFinal = clean;
        }
      },
      onError: (err) => {
        if (sessionId !== getActiveSessionId()) return;
        wsError = err instanceof Error ? err : new Error(String(err || 'Deepgram Nova-3 websocket error'));
        logger.error('[stt-router][dictation-streaming] WebSocket error', wsError.message);
      },
      onClose: (code, reasonText, meta = {}) => {
        if (sessionId !== getActiveSessionId()) return;
        const expectedClose = !!(meta && meta.expectedClose === true);
        if (!expectedClose && !captureCompleted) {
          const suffix = typeof reasonText === 'string' && reasonText.trim() ? `: ${reasonText.trim()}` : '';
          if (!wsError) {
            wsError = new Error(`Nova-3 websocket closed before recording completed (code ${code}${suffix})`);
          }
          logger.warn(`[stt-router][dictation-streaming] WebSocket closed before recording completed (code ${code}${suffix})`);
          return;
        }
        logger.log(`[stt-router][dictation-streaming] WebSocket closed (code=${code}, expected=${expectedClose ? 'yes' : 'no'})`);
      },
    });
  }

  if (wsConnection && typeof wsConnection.waitForReady === 'function') {
    await wsConnection.waitForReady();
    if (sessionId !== getActiveSessionId()) {
      if (wsConnection && typeof wsConnection.close === 'function') {
        wsConnection.close();
      }
      return;
    }
    maxDurationTimer = setTimeout(() => {
      logger.warn('[dictation-streaming] Maximum dictation duration reached (5 minutes), stopping stream');
      maxDurationReached = true;
      postToBackendVoid('/stop_recording', {});
    }, 300000);
    if (adoptedSession) {
      checkAndStartPacing(adoptedSession);
    }
  }

  const wsReadyState = wsConnection ? wsConnection.getState() : 0;
  if (wsReadyState !== 1 || (adoptedSession && adoptedSession.pacedSwitchedToBatch)) {
    logger.log('[stt-router][dictation] WS not ready at stop or pacing overflow, using batch fallback');
    if (wsConnection && typeof wsConnection.close === 'function') {
      wsConnection.close();
    }
    let fallbackPath = '';
    if (adoptedSession) {
      postToBackendVoid('/stop_recording', {});
      try {
        adoptedSession.captureCompleted = true;
        const captureResult = await adoptedSession.capturePromise;
        fallbackPath = typeof captureResult?.audioPath === 'string'
          ? captureResult.audioPath.trim()
          : '';
      } catch (e) {
        logger.warn('[dictation][speculative] capture failed during batch fallback setup:', e.message);
      }
    }
    const wsNotReadyError = new Error('WS connection not ready at stop');
    wsNotReadyError.fallbackAudioPath = fallbackPath;
    throw wsNotReadyError;
  }

  const lifecycleState = getDictationLifecycleState();
  if (!getIsRecording() || lifecycleState === dictationLifecycleStates.STOPPING || lifecycleState === dictationLifecycleStates.IDLE) {
    if (wsConnection && typeof wsConnection.close === 'function') {
      wsConnection.close();
    }

    let fallbackPath = '';
    if (adoptedSession) {
      postToBackendVoid('/stop_recording', {});
      try {
        adoptedSession.captureCompleted = true;
        const captureResult = await adoptedSession.capturePromise;
        fallbackPath = typeof captureResult?.audioPath === 'string'
          ? captureResult.audioPath.trim()
          : '';
      } catch (e) {
        logger.warn('[dictation][speculative] capture failed during connection interrupt fallback:', e.message);
      }
    }

    if (fallbackPath) {
      const connInterruptError = new Error('Recording was stopped while waiting for streaming connection');
      connInterruptError.fallbackAudioPath = fallbackPath;
      throw connInterruptError;
    }

    throw createCancelError(
      'Recording was stopped while waiting for streaming connection',
      'DICTATION_STREAMING_STOPPED_BEFORE_CONNECT'
    );
  }

  const STREAMING_TARGET_CHUNK_BYTES = deepgramStreamingTargetChunkBytes;
  let pendingPcmBytes = Buffer.alloc(0);

  try {
    if (adoptedSession) {
      const captureResult = await adoptedSession.capturePromise;
      if (sessionId !== getActiveSessionId()) return;
      recordedAudioPath = typeof captureResult?.audioPath === 'string'
        ? captureResult.audioPath.trim()
        : '';
      captureErrorCode = typeof captureResult?.errorCode === 'string'
        ? captureResult.errorCode.trim()
        : '';
      captureErrorMessage = typeof captureResult?.message === 'string'
        ? captureResult.message.trim()
        : '';
      adoptedSession.captureCompleted = true;
      flushSpeculativePacingQueue(adoptedSession);

      if (adoptedSession.pacingInterval && !adoptedSession.isDrained) {
        await new Promise((resolve) => {
          adoptedSession.onDrainedResolve = resolve;
        });
      }
      wsError = wsError || adoptedSession.wsError;
    } else {
      const captureResult = await streamRecordingAsync({
        sessionId,
        onAudioChunk: (buffer) => {
          if (sessionId !== getActiveSessionId()) return;
          if (!wsConnection || !buffer || !Buffer.isBuffer(buffer)) {
            return;
          }
          pendingPcmBytes = pendingPcmBytes.length
            ? Buffer.concat([pendingPcmBytes, buffer])
            : buffer;

          while (pendingPcmBytes.length >= STREAMING_TARGET_CHUNK_BYTES) {
            const nextChunk = pendingPcmBytes.subarray(0, STREAMING_TARGET_CHUNK_BYTES);
            pendingPcmBytes = pendingPcmBytes.subarray(STREAMING_TARGET_CHUNK_BYTES);
            wsConnection.send(nextChunk);
          }
        },
      });
      if (sessionId !== getActiveSessionId()) return;
      recordedAudioPath = typeof captureResult?.audioPath === 'string'
        ? captureResult.audioPath.trim()
        : '';
      captureErrorCode = typeof captureResult?.errorCode === 'string'
        ? captureResult.errorCode.trim()
        : '';
      captureErrorMessage = typeof captureResult?.message === 'string'
        ? captureResult.message.trim()
        : '';
    }
  } finally {
    if (maxDurationTimer) {
      clearTimeout(maxDurationTimer);
      maxDurationTimer = null;
    }
    if (sessionId === getActiveSessionId()) {
      captureCompleted = true;
      setIsRecording(false);
      setDictationLifecycleState(dictationLifecycleStates.PROCESSING, 'streaming recording finished');
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        sendToWidget(mainWindow, 'processing', actionMode);
      }
    }
  }

  if (wsConnection) {
    if (adoptedSession) {
      if (adoptedSession.pendingPcmBytes.length > 0) {
        wsConnection.send(adoptedSession.pendingPcmBytes);
        adoptedSession.pendingPcmBytes = Buffer.alloc(0);
      }
    } else if (pendingPcmBytes.length > 0) {
      wsConnection.send(pendingPcmBytes);
      pendingPcmBytes = Buffer.alloc(0);
    }
    if (typeof wsConnection.close === 'function') {
      await wsConnection.close();
    } else if (typeof wsConnection.waitForClose === 'function') {
      await wsConnection.waitForClose();
    }
  }
  if (sessionId !== getActiveSessionId()) return;

  if (wsError) {
    wsError.fallbackAudioPath = recordedAudioPath;
    throw wsError;
  }

  if (adoptedSession && adoptedSession.latestProvisionalTranscript) {
    latestProvisionalTranscript = adoptedSession.latestProvisionalTranscript;
  }
  if (!recordedAudioPath && (captureErrorCode || captureErrorMessage)) {
    logNoAudioCapture(logger, captureErrorCode, captureErrorMessage);
    throw createNoAudioDictationCancelError(captureErrorMessage, captureErrorCode);
  }
  const finalTranscript = getFinalTranscript(turnTranscripts, fallbackFinalTranscripts, latestProvisionalTranscript);
  if (!finalTranscript) {
    const latestLifecycleState = getDictationLifecycleState();
    if (!recordedAudioPath
      && (!getIsRecording()
        || latestLifecycleState === dictationLifecycleStates.STOPPING
        || latestLifecycleState === dictationLifecycleStates.IDLE)) {
      const noAudioMessage = 'Streaming transcription ended before audio was captured.';
      logNoAudioCapture(logger, 'no_audio_captured', noAudioMessage);
      throw createCancelError(noAudioMessage, 'DICTATION_STREAMING_STOPPED_WITHOUT_AUDIO');
    }
    const emptyResultError = new Error('Nova-3 streaming transcription returned empty result');
    emptyResultError.fallbackAudioPath = recordedAudioPath;
    throw emptyResultError;
  }

  const mainWindow = getMainWindow();
  const streamedRoute = {
    ...plan.route,
    language: requestedLanguage || plan.route.language,
    detectedLanguage: dominantLanguage(languageCounts),
  };
  if (isQuickNoteAction) {
    handleQuickNoteCompletion(finalTranscript);
    onDictationOutcome({
      sessionId, actionMode, status: 'completed', rawText: finalTranscript, route: streamedRoute, streaming: true,
    });
  } else {
    const pastePromise = pasteDictationTranscript(finalTranscript);
    if (mainWindow && !mainWindow.isDestroyed()) {
      sendToWidget(mainWindow, 'reset');
    }
    const pasteResult = await pastePromise;
    onDictationOutcome({
      sessionId, actionMode, status: 'completed', rawText: finalTranscript, route: streamedRoute, streaming: true, deliveryResult: pasteResult,
    });
    if (sessionId !== getActiveSessionId()) return;
    reportDictationPasteFailure(pasteResult, '[dictation][streaming]');
  }

  hideMainWidgetWindowIfUnused();
  if (isQuickNoteAction && mainWindow && !mainWindow.isDestroyed()) {
    sendToWidget(mainWindow, 'reset');
  }

  if (maxDurationReached) {
    const limitError = new Error("You have exceeded the maximum time for dictation (5 minutes). Start a new Stream.");
    limitError.code = 'DICTATION_MAX_DURATION_EXCEEDED';
    throw limitError;
  }
}

async function runVoiceActionPipeline({ sessionId, actionMode, dashboardWasFocused } = {}, {
  getActiveSessionId = () => null,
  getActiveVoiceActionContext = () => null,
  setActiveVoiceActionContext = () => {},
  getIsRecording = () => false,
  setIsRecording = () => {},
  getDictationLifecycleState = () => 'idle',
  dictationLifecycleStates = {},
  createExpectedDictationCancelError: createCancelError = createExpectedDictationCancelError,
  getSttRoutingPreview,
  runStreamingDictationPipeline,
  setDictationLifecycleState = () => {},
  fnShortcutState = {},
  clearFnHoldTimer = () => {},
  clearPendingVoiceActionStart = () => {},
  getMainWindow = () => null,
  hideMainWidgetWindowIfUnused = () => {},
  showMainWidgetErrorBanner = () => {},
  isExpectedDictationCancelError: isExpectedCancelError = isExpectedDictationCancelError,
  waitForSpeculativeBatchFallbackAudio,
  runWithTimeout,
  transcribeAudioPathWithRouting,
  proSttModel,
  proSttLanguage,
  dictationCapturedFallbackTimeoutMs = 120000,
  handleQuickNoteCompletion = () => {},
  pasteDictationTranscript,
  reportDictationPasteFailure = () => {},
  isRoutePlanLocal = () => false,
  postToBackendAsync,
  getDictationFailureBannerMessage: getFailureBannerMessage = getDictationFailureBannerMessage,
  emitVoiceActionStatus = () => {},
  teardownSpeculativeSession = () => false,
  disarmDictationCapture = () => {},
  onDictationOutcome = () => {},
  logger = console,
} = {}) {
  if (!sessionId) {
    sessionId = getActiveSessionId();
  }
  try {
    const activeVoiceActionContext = getActiveVoiceActionContext();
    const captureArmPromise = activeVoiceActionContext
      && activeVoiceActionContext.sessionId === sessionId
      ? activeVoiceActionContext.captureArmPromise
      : null;
    if (captureArmPromise) {
      await captureArmPromise;
      if (sessionId !== getActiveSessionId()) return;
    }
    const latestContext = getActiveVoiceActionContext();
    const speculativeStartPromise = latestContext
      && latestContext.sessionId === sessionId
      ? latestContext.speculativeStartPromise
      : null;
    if (speculativeStartPromise) {
      await speculativeStartPromise;
      if (sessionId !== getActiveSessionId()) return;
    }
    const lifecycleState = getDictationLifecycleState();
    if (!getIsRecording()
      || lifecycleState === dictationLifecycleStates.STOPPING
      || lifecycleState === dictationLifecycleStates.IDLE) {
      throw createCancelError(
        'Recording was stopped before the dictation pipeline started',
        'DICTATION_STOPPED_BEFORE_PIPELINE'
      );
    }

    const isQuickNoteAction = actionMode === 'quick-note';
    const plan = getSttRoutingPreview({
      intent: 'transcription',
      preferBatch: null,
    });

    if (plan.route.prefersBatch === false) {
      try {
        logger.log(`[stt-router][dictation] Using streaming pipeline via ${plan.route.provider}`);
        await runStreamingDictationPipeline({ sessionId, actionMode, dashboardWasFocused, plan });
        if (sessionId !== getActiveSessionId()) return;
        setDictationLifecycleState(dictationLifecycleStates.IDLE, 'streaming dictation complete');
        fnShortcutState.toggleActive = false;
        fnShortcutState.holdStarted = false;
        clearFnHoldTimer();
        clearPendingVoiceActionStart();
        setActiveVoiceActionContext(null);
        return;
      } catch (streamError) {
        if (sessionId !== getActiveSessionId()) return;
        const mainWindow = getMainWindow();
        if (streamError && streamError.code === 'DICTATION_MAX_DURATION_EXCEEDED') {
          logger.warn(`[stt-router][dictation] Maximum dictation duration exceeded: ${streamError.message}`);
          setIsRecording(false);
          showMainWidgetErrorBanner(streamError.message);
          setDictationLifecycleState(dictationLifecycleStates.IDLE, 'streaming max duration limit reached');
          fnShortcutState.toggleActive = false;
          fnShortcutState.holdStarted = false;
          clearFnHoldTimer();
          clearPendingVoiceActionStart();
          setActiveVoiceActionContext(null);
          sendToWidget(mainWindow, 'reset');
          hideMainWidgetWindowIfUnused();
          return;
        }
        if (isExpectedCancelError(streamError)) {
          logger.log(`[stt-router][dictation] Streaming cancelled intentionally: ${streamError.code || streamError.message}`);
          onDictationOutcome({ sessionId, actionMode, status: 'cancelled' });
          setIsRecording(false);
          setDictationLifecycleState(dictationLifecycleStates.IDLE, 'streaming expected cancel');
          fnShortcutState.toggleActive = false;
          fnShortcutState.holdStarted = false;
          clearFnHoldTimer();
          clearPendingVoiceActionStart();
          setActiveVoiceActionContext(null);
          sendToWidget(mainWindow, 'reset');
          hideMainWidgetWindowIfUnused();
          return;
        }

        let fallbackAudioPath = typeof streamError?.fallbackAudioPath === 'string'
          ? streamError.fallbackAudioPath.trim()
          : '';
        const currentContext = getActiveVoiceActionContext();
        const speculativeSession = currentContext
          && currentContext.sessionId === sessionId
          ? currentContext.speculativeSession
          : null;

        if (!fallbackAudioPath && speculativeSession && speculativeSession.capturePromise) {
          logger.warn(`[stt-router][dictation] Streaming setup failed; continuing the existing microphone capture for batch fallback: ${streamError.message}`);
          const capturedFallback = await waitForSpeculativeBatchFallbackAudio(speculativeSession);
          if (sessionId !== getActiveSessionId()) return;
          fallbackAudioPath = capturedFallback.audioPath;
          if (capturedFallback.captureCompleted) {
            setIsRecording(false);
            setDictationLifecycleState(dictationLifecycleStates.PROCESSING, 'speculative capture ready for batch fallback');
            sendToWidget(mainWindow, 'processing', actionMode);
          }
        }

        const currentLifecycleState = getDictationLifecycleState();
        if (!fallbackAudioPath
          && (!getIsRecording()
            || currentLifecycleState === dictationLifecycleStates.STOPPING
            || currentLifecycleState === dictationLifecycleStates.IDLE)) {
          logger.log('[stt-router][dictation] Streaming failed or aborted before captured audio was available. Skipping batch fallback.');
          throw streamError;
        }

        let capturedAudioFallbackError = null;
        if (fallbackAudioPath) {
          try {
            logger.warn(`[stt-router][dictation] Streaming failed, retrying with batch transcription on captured stream audio: ${streamError.message}`);
            const fallbackTranscript = await runWithTimeout(
              // Language comes from the shared speech settings (same as
              // the stream that just failed).
              () => transcribeAudioPathWithRouting(fallbackAudioPath, {
                proModel: proSttModel,
                byokDeepgramModel: proSttModel,
                includeRoute: true,
              }),
              {
                timeoutMs: dictationCapturedFallbackTimeoutMs,
                label: 'Captured-audio batch transcription fallback',
              }
            );
            if (sessionId !== getActiveSessionId()) return;
            const fallbackText = fallbackTranscript && typeof fallbackTranscript === 'object'
              ? fallbackTranscript.text
              : fallbackTranscript;
            const fallbackRoute = fallbackTranscript && typeof fallbackTranscript === 'object'
              ? fallbackTranscript.route
              : null;
            const cleanedFallbackTranscript = String(fallbackText || '').trim();
            if (cleanedFallbackTranscript) {
              let didResetPillForPaste = false;
              if (isQuickNoteAction) {
                handleQuickNoteCompletion(cleanedFallbackTranscript);
                onDictationOutcome({
                  sessionId, actionMode, status: 'completed', rawText: cleanedFallbackTranscript, route: fallbackRoute,
                });
              } else {
                const pastePromise = pasteDictationTranscript(cleanedFallbackTranscript);
                sendToWidget(mainWindow, 'reset');
                didResetPillForPaste = true;
                const pasteResult = await pastePromise;
                onDictationOutcome({
                  sessionId, actionMode, status: 'completed', rawText: cleanedFallbackTranscript, route: fallbackRoute, deliveryResult: pasteResult,
                });
                if (sessionId !== getActiveSessionId()) return;
                reportDictationPasteFailure(pasteResult, '[dictation][streaming-fallback]');
              }
              hideMainWidgetWindowIfUnused();
              if (!didResetPillForPaste) {
                sendToWidget(mainWindow, 'reset');
              }
              setDictationLifecycleState(dictationLifecycleStates.IDLE, 'streaming fallback batch complete');
              fnShortcutState.toggleActive = false;
              fnShortcutState.holdStarted = false;
              clearFnHoldTimer();
              clearPendingVoiceActionStart();
              setActiveVoiceActionContext(null);
              return;
            }
            throw new Error('Batch transcription from captured stream audio returned empty result');
          } catch (fallbackError) {
            if (sessionId !== getActiveSessionId()) return;
            capturedAudioFallbackError = fallbackError instanceof Error
              ? fallbackError
              : new Error(String(fallbackError || 'Captured-audio fallback failed'));
            logger.warn(`[stt-router][dictation] Captured-audio fallback failed: ${capturedAudioFallbackError.message}`);
          }
        }

        const nextLifecycleState = getDictationLifecycleState();
        if (!getIsRecording()
          || nextLifecycleState === dictationLifecycleStates.STOPPING
          || nextLifecycleState === dictationLifecycleStates.IDLE
          || nextLifecycleState === dictationLifecycleStates.PROCESSING) {
          const bannerSourceError = capturedAudioFallbackError || streamError;
          const fallbackFailureSuffix = capturedAudioFallbackError ? `; captured fallback=${capturedAudioFallbackError.message}` : '';
          logger.warn(`[stt-router][dictation] Streaming and captured fallbacks failed, and no live capture is possible (user already released key). Aborting cleanly: ${streamError.message}${fallbackFailureSuffix}`);
          setIsRecording(false);
          showMainWidgetErrorBanner(getFailureBannerMessage(bannerSourceError));
          onDictationOutcome({
            sessionId,
            actionMode,
            status: 'failed',
            route: plan.route,
            streaming: true,
            error: getFailureBannerMessage(bannerSourceError),
            // The words are still in this recording: kept so they can be transcribed again.
            audioPath: fallbackAudioPath,
          });
          setDictationLifecycleState(dictationLifecycleStates.IDLE, 'streaming failed clean abort');
          fnShortcutState.toggleActive = false;
          fnShortcutState.holdStarted = false;
          clearFnHoldTimer();
          clearPendingVoiceActionStart();
          setActiveVoiceActionContext(null);
          sendToWidget(mainWindow, 'reset');
          hideMainWidgetWindowIfUnused();
          return;
        }

        logger.warn(`[stt-router][dictation] Streaming failed, falling back to batch: ${streamError.message}`);
        setDictationLifecycleState(dictationLifecycleStates.RECORDING, 'streaming fallback to batch');
        setIsRecording(true);
      }
    }

    const beforeBatchState = getDictationLifecycleState();
    if (!getIsRecording() || beforeBatchState === dictationLifecycleStates.STOPPING || beforeBatchState === dictationLifecycleStates.IDLE) {
      throw createCancelError(
        'Recording was stopped before batch recording started',
        'DICTATION_BATCH_STOPPED_BEFORE_START'
      );
    }
    const recordingStart = await postToBackendAsync('/start_recording', {
      selected_text: null,
      requested_mode: 'transcription',
      // The backend unloads an idle speech model; this reloads it while the user speaks.
      preload_local_stt: isRoutePlanLocal(plan),
    });
    if (sessionId !== getActiveSessionId()) return;

    if (recordingStart.status !== 'success') {
      const errorCode = recordingStart.error_code || recordingStart.errorCode || '';
      const message = recordingStart.message || 'Recording failed';
      if (isNoAudioRecordingErrorCode(errorCode)) {
        logNoAudioCapture(logger, errorCode, message);
        throw createNoAudioDictationCancelError(message, errorCode);
      }
      throw new Error(recordingStart.message || 'Recording failed');
    }

    const audioPath = typeof recordingStart.audio_file === 'string'
      ? recordingStart.audio_file.trim()
      : '';

    setIsRecording(false);
    setDictationLifecycleState(dictationLifecycleStates.PROCESSING, 'batch recording finished');
    sendToWidget(getMainWindow(), 'processing', actionMode);

    let transcribeResult = null;

    try {
      if (!audioPath) {
        const message = 'Recording endpoint did not provide an audio file path';
        logNoAudioCapture(logger, 'missing_audio_path', message);
        throw createNoAudioDictationCancelError(message, 'missing_audio_path');
      }

      const transcription = await transcribeAudioPathWithRouting(audioPath, {
        logContext: 'dictation',
        includeRoute: true,
      });
      if (sessionId !== getActiveSessionId()) return;
      transcribeResult = {
        status: 'success',
        text: transcription.text,
        route: transcription.route,
      };

      if (!transcribeResult || transcribeResult.status !== 'success' || !String(transcribeResult.text || '').trim()) {
        throw new Error('Adapter transcription returned empty result');
      }
    } catch (sttError) {
      if (sessionId !== getActiveSessionId()) return;
      logger.warn('[stt-router][dictation] Adapter transcription failed:', sttError.message);
      if (sttError && typeof sttError === 'object' && audioPath) sttError.dictationAudioPath = audioPath;
      throw sttError;
    }

    if (transcribeResult.status !== 'success') {
      throw new Error(transcribeResult.message || 'Transcription failed');
    }

    const mainWindow = getMainWindow();
    let didResetPillForPaste = false;
    if (!isQuickNoteAction) {
      const transcribedText = String(transcribeResult.text || '').trim();
      if (transcribedText) {
        const pastePromise = pasteDictationTranscript(transcribedText);
        sendToWidget(mainWindow, 'reset');
        didResetPillForPaste = true;
        const pasteResult = await pastePromise;
        onDictationOutcome({
          sessionId, actionMode, status: 'completed', rawText: transcribedText, route: transcribeResult.route, deliveryResult: pasteResult,
        });
        if (sessionId !== getActiveSessionId()) return;
        reportDictationPasteFailure(pasteResult, 'dictation');
      }
    }

    hideMainWidgetWindowIfUnused();
    if (!didResetPillForPaste) {
      sendToWidget(mainWindow, 'reset');
    }

    if (isQuickNoteAction && transcribeResult.text) {
      const transcribedText = String(transcribeResult.text || '').trim();
      handleQuickNoteCompletion(transcribedText);
      onDictationOutcome({
        sessionId, actionMode, status: 'completed', rawText: transcribedText, route: transcribeResult.route,
      });
    }
    setDictationLifecycleState(dictationLifecycleStates.IDLE, 'batch dictation complete');
    fnShortcutState.toggleActive = false;
    fnShortcutState.holdStarted = false;
    clearFnHoldTimer();
    clearPendingVoiceActionStart();
    setActiveVoiceActionContext(null);
  } catch (error) {
    if (sessionId !== getActiveSessionId()) {
      return;
    }
    const activeVoiceActionContext = getActiveVoiceActionContext();
    if (isExpectedCancelError(error)) {
      logger.log(`[dictation] pipeline cancelled intentionally: ${error.code || error.message}`);
      onDictationOutcome({ sessionId, actionMode, status: 'cancelled' });
    } else {
      logger.error('Voice action pipeline failed:', error.message);
      const bannerMessage = getFailureBannerMessage(error);
      onDictationOutcome({
        sessionId,
        actionMode,
        status: 'failed',
        error: bannerMessage,
        audioPath: error && typeof error.dictationAudioPath === 'string' ? error.dictationAudioPath : '',
      });
      emitVoiceActionStatus(actionMode, 'error', {
        source: activeVoiceActionContext && activeVoiceActionContext.activationSource,
        message: bannerMessage,
      });
      showMainWidgetErrorBanner(bannerMessage);
    }
    setIsRecording(false);
    setDictationLifecycleState(dictationLifecycleStates.IDLE, isExpectedCancelError(error) ? 'pipeline expected cancel' : 'pipeline failure');
    fnShortcutState.toggleActive = false;
    fnShortcutState.holdStarted = false;
    clearFnHoldTimer();
    clearPendingVoiceActionStart();
    const stoppedSpeculativeCapture = teardownSpeculativeSession(activeVoiceActionContext && activeVoiceActionContext.speculativeSession);
    setActiveVoiceActionContext(null);
    if (!stoppedSpeculativeCapture) {
      disarmDictationCapture();
    }
    sendToWidget(getMainWindow(), 'reset');
  }
}

function createVoiceActionPipelineController({
  getActiveSessionId = () => null,
  getActiveVoiceActionContext = () => null,
  setActiveVoiceActionContext = () => {},
  getIsRecording = () => false,
  setIsRecording = () => {},
  getDictationLifecycleState = () => 'idle',
  dictationLifecycleStates = {},
  getSttRouter = () => null,
  getSettings = () => ({}),
  resolveNova3StreamingConfigForSettings,
  resolveDefaultNova3Language,
  getCachedProStreamingToken = () => '',
  readAuthJwtWithAutoRefresh,
  getDeviceIdHash,
  backendBaseUrl = '',
  sttStreamingProfileMonolingual,
  cacheProStreamingToken = () => {},
  getByokApiKey,
  resolveKeytermsForStreaming,
  postToBackendVoid = () => {},
  checkAndStartPacing,
  deepgramStreamingTargetChunkBytes,
  streamRecordingAsync,
  flushSpeculativePacingQueue = () => {},
  setDictationLifecycleState = () => {},
  getMainWindow = () => null,
  handleQuickNoteCompletion = () => {},
  pasteDictationTranscript,
  reportDictationPasteFailure = () => {},
  hideMainWidgetWindowIfUnused = () => {},
  getSttRoutingPreview,
  resolveDeepgramBatchLanguage,
  resolveLocalWhisperLanguageForSettings,
  shouldAllowLocalSttFallback,
  isRoutePlanLocal,
  postToBackendAsync,
  isTrialExhaustedResponseError,
  handleCloudTrialExhausted,
  refreshAuthToken,
  fnShortcutState = {},
  clearFnHoldTimer = () => {},
  clearPendingVoiceActionStart = () => {},
  showMainWidgetErrorBanner = () => {},
  waitForSpeculativeBatchFallbackAudio,
  runWithTimeout,
  proSttModel,
  proSttLanguage,
  dictationCapturedFallbackTimeoutMs = 120000,
  getDictationFailureBannerMessage: getFailureBannerMessage = getDictationFailureBannerMessage,
  emitVoiceActionStatus = () => {},
  teardownSpeculativeSession = () => false,
  disarmDictationCapture = () => {},
  encodeAudioForCloudUpload = null,
  onDictationOutcome = () => {},
  logger = console,
} = {}) {
  function controllerRunStreamingDictationPipeline({ sessionId, actionMode, dashboardWasFocused, plan } = {}) {
    return runStreamingDictationPipeline({ sessionId, actionMode, dashboardWasFocused, plan }, {
      getActiveSessionId,
      getActiveVoiceActionContext,
      sttRouter: getSttRouter(),
      getSettings,
      resolveNova3StreamingConfigForSettings,
      resolveDefaultNova3Language,
      getCachedProStreamingToken,
      readAuthJwtWithAutoRefresh,
      getDeviceIdHash,
      backendBaseUrl,
      sttStreamingProfileMonolingual,
      cacheProStreamingToken,
      getByokApiKey,
      resolveKeytermsForStreaming,
      postToBackendVoid,
      checkAndStartPacing,
      getIsRecording,
      getDictationLifecycleState,
      dictationLifecycleStates,
      deepgramStreamingTargetChunkBytes,
      streamRecordingAsync,
      flushSpeculativePacingQueue,
      setIsRecording,
      setDictationLifecycleState,
      getMainWindow,
      getFinalStreamingTranscript,
      createExpectedDictationCancelError,
      handleQuickNoteCompletion,
      pasteDictationTranscript,
      reportDictationPasteFailure,
      hideMainWidgetWindowIfUnused,
      onDictationOutcome,
      logger,
    });
  }

  function controllerTranscribeAudioPathWithRouting(audioPath, {
    proModel = proSttModel,
    proLanguage = null,
    byokDeepgramModel = proSttModel,
    byokDeepgramLanguage = null,
    intent = 'transcription',
    logContext = 'ask-listen',
    includeRoute = false,
    allowLocalFallback = null,
    diarize = false,
  } = {}) {
    return transcribeAudioPathWithRouting(audioPath, {
      proModel,
      proLanguage,
      byokDeepgramModel,
      byokDeepgramLanguage,
      intent,
      logContext,
      includeRoute,
      allowLocalFallback,
      diarize,
    }, {
      encodeAudioForCloudUpload,
      getSttRoutingPreview,
      resolveDeepgramBatchLanguage,
      resolveLocalWhisperLanguageForSettings,
      getSettings,
      resolveDefaultNova3Language,
      sttRouter: getSttRouter(),
      shouldAllowLocalSttFallback,
      isRoutePlanLocal,
      postToBackendAsync,
      readAuthJwtWithAutoRefresh,
      getDeviceIdHash,
      backendBaseUrl,
      isTrialExhaustedResponseError,
      handleCloudTrialExhausted,
      refreshAuthToken,
      getByokApiKey,
      logger,
    });
  }

  function controllerRunVoiceActionPipeline({ sessionId, actionMode, dashboardWasFocused } = {}) {
    return runVoiceActionPipeline({ sessionId, actionMode, dashboardWasFocused }, {
      getActiveSessionId,
      getActiveVoiceActionContext,
      setActiveVoiceActionContext,
      getIsRecording,
      setIsRecording,
      getDictationLifecycleState,
      dictationLifecycleStates,
      createExpectedDictationCancelError,
      getSttRoutingPreview,
      runStreamingDictationPipeline: controllerRunStreamingDictationPipeline,
      setDictationLifecycleState,
      fnShortcutState,
      clearFnHoldTimer,
      clearPendingVoiceActionStart,
      getMainWindow,
      hideMainWidgetWindowIfUnused,
      showMainWidgetErrorBanner,
      isExpectedDictationCancelError,
      waitForSpeculativeBatchFallbackAudio,
      runWithTimeout,
      transcribeAudioPathWithRouting: controllerTranscribeAudioPathWithRouting,
      proSttModel,
      proSttLanguage,
      dictationCapturedFallbackTimeoutMs,
      handleQuickNoteCompletion,
      pasteDictationTranscript,
      reportDictationPasteFailure,
      isRoutePlanLocal,
      postToBackendAsync,
      getDictationFailureBannerMessage: getFailureBannerMessage,
      emitVoiceActionStatus,
      teardownSpeculativeSession,
      disarmDictationCapture,
      onDictationOutcome,
      logger,
    });
  }

  return {
    runStreamingDictationPipeline: controllerRunStreamingDictationPipeline,
    runVoiceActionPipeline: controllerRunVoiceActionPipeline,
    transcribeAudioPathWithRouting: controllerTranscribeAudioPathWithRouting,
  };
}

module.exports = {
  createVoiceActionPipelineController,
  createDictationPasteController,
  createExpectedDictationCancelError,
  getDictationFailureBannerMessage,
  getFinalStreamingTranscript,
  isExpectedDictationCancelError,
  isNoAudioRecordingErrorCode,
  runStreamingDictationPipeline,
  runVoiceActionPipeline,
  transcribeAudioPathWithRouting,
};
