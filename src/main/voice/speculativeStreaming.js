const {
  BACKEND_BASE_URL,
} = require('../app/config');
const {
  STT_STREAMING_PROFILE_MONOLINGUAL,
  STT_STREAMING_PROFILE_MULTILINGUAL,
} = require('./sttConfig');
const { createStreamUsageReporter } = require('./streamUsageReporter');
const { countDeepgramLanguages } = require('./detectedLanguage');

function getCachedProStreamingToken(cachedToken, nowMs = Date.now()) {
  if (!cachedToken || !cachedToken.key || nowMs >= Number(cachedToken.expiresAt || 0)) {
    return null;
  }
  return {
    key: cachedToken.key,
    authType: cachedToken.authType,
  };
}

function normalizeProStreamingTokenCacheEntry({ key, authType, expiresAt } = {}, nowMs = Date.now()) {
  const parsedExpiresAt = Number(expiresAt);
  const normalizedExpiresAt = Number.isFinite(parsedExpiresAt)
    ? (parsedExpiresAt > 1_000_000_000_000 ? parsedExpiresAt : parsedExpiresAt * 1000)
    : null;
  const reuseUntil = normalizedExpiresAt
    ? Math.max(nowMs, normalizedExpiresAt - 5000)
    : nowMs + 15 * 1000;
  return {
    key,
    authType,
    expiresAt: reuseUntil,
  };
}

function buildProStreamingTokenUrl({
  backendBaseUrl = BACKEND_BASE_URL,
  streamingConfig = {},
  multilingualProfile = STT_STREAMING_PROFILE_MULTILINGUAL,
  monolingualProfile = STT_STREAMING_PROFILE_MONOLINGUAL,
} = {}) {
  const target = new URL(`${backendBaseUrl}/api/stt/ws-token`);
  target.searchParams.set('streamingProfile', streamingConfig.streamingProfile || multilingualProfile);
  if (streamingConfig.streamingProfile === monolingualProfile && streamingConfig.language) {
    target.searchParams.set('language', streamingConfig.language);
  }
  return target.toString();
}

function checkAndStartPacing(session, {
  getActiveSessionId = () => null,
  logger = console,
} = {}) {
  if (session.pacedDraining || session.pacedSwitchedToBatch) return;
  if (!session.wsConnection) return;

  if (session.wsConnection.getState() !== 1) {
    return;
  }

  session.pacedDraining = true;
  logger.log(`[dictation][pacing] starting drain, backlog=${session.pacedQueue.length * 90}ms`);

  const FRAME_MS = 20;
  const SPEED = 1.2;
  const CHUNK_MS = 90;
  const MAX_BACKLOG_MS = 2000;
  let budget = 0;

  session.pacingInterval = setInterval(() => {
    if (session.sessionId !== getActiveSessionId()) {
      clearInterval(session.pacingInterval);
      session.pacingInterval = null;
      return;
    }

    const backlogMs = session.pacedQueue.length * CHUNK_MS;
    if (backlogMs > MAX_BACKLOG_MS) {
      logger.warn(`[dictation][pacing] backlog overflow (${backlogMs}ms > ${MAX_BACKLOG_MS}ms), switching to batch`);
      session.pacedSwitchedToBatch = true;
      clearInterval(session.pacingInterval);
      session.pacingInterval = null;
      if (session.wsConnection && typeof session.wsConnection.close === 'function') {
        session.wsConnection.close();
      }
      return;
    }

    if (session.pacedQueue.length === 0) {
      budget = 0;
      if (session.captureCompleted) {
        clearInterval(session.pacingInterval);
        session.pacingInterval = null;
        session.isDrained = true;
        logger.log('[dictation][pacing] pacing interval finished cleanly, queue empty and capture complete');
        if (session.onDrainedResolve) {
          session.onDrainedResolve();
        }
      }
      return;
    }

    budget += FRAME_MS * SPEED;
    while (budget >= CHUNK_MS && session.pacedQueue.length > 0) {
      const entry = session.pacedQueue.shift();
      if (session.wsConnection) {
        session.wsConnection.send(entry.chunk);
      }
      budget -= CHUNK_MS;
    }
  }, FRAME_MS);
}

function flushSpeculativePacingQueue(session, {
  logger = console,
} = {}) {
  if (!session || !session.wsConnection || !Array.isArray(session.pacedQueue)) return;
  if (session.wsConnection.getState && session.wsConnection.getState() !== 1) return;

  if (session.pacingInterval) {
    clearInterval(session.pacingInterval);
    session.pacingInterval = null;
  }

  const flushedCount = session.pacedQueue.length;
  while (session.pacedQueue.length > 0) {
    const entry = session.pacedQueue.shift();
    if (entry && entry.chunk) {
      session.wsConnection.send(entry.chunk);
    }
  }

  session.isDrained = true;
  if (flushedCount > 0) {
    logger.log(`[dictation][pacing] flushed ${flushedCount} queued chunks after stop (${flushedCount * 90}ms audio)`);
  }
  if (session.onDrainedResolve) {
    const resolve = session.onDrainedResolve;
    session.onDrainedResolve = null;
    resolve();
  }
}

async function waitForSpeculativeBatchFallbackAudio(session, {
  logger = console,
} = {}) {
  if (!session || !session.capturePromise) {
    return { audioPath: '', captureCompleted: false };
  }

  session.pacedSwitchedToBatch = true;
  if (session.pacingInterval) {
    clearInterval(session.pacingInterval);
    session.pacingInterval = null;
  }
  if (session.wsConnection && typeof session.wsConnection.close === 'function') {
    Promise.resolve(session.wsConnection.close()).catch((error) => {
      logger.warn('[dictation][speculative] error closing realtime transport for batch fallback:', error.message);
    });
    session.wsConnection = null;
  }

  try {
    const captureResult = await session.capturePromise;
    session.captureCompleted = true;
    return {
      audioPath: typeof captureResult?.audioPath === 'string' ? captureResult.audioPath.trim() : '',
      captureCompleted: true,
    };
  } catch (error) {
    logger.warn('[dictation][speculative] capture failed while waiting for batch fallback:', error.message);
    session.captureCompleted = true;
    return { audioPath: '', captureCompleted: true };
  }
}

function teardownSpeculativeSession(sessionOverride = null, {
  getSpeculativeStreamingSession = () => null,
  setSpeculativeStreamingSession = () => {},
  postToBackendVoid = () => {},
  disarmDictationCapture = () => {},
  logger = console,
} = {}) {
  const currentSession = getSpeculativeStreamingSession();
  const session = sessionOverride || currentSession;
  if (session) {
    if (currentSession === session) {
      setSpeculativeStreamingSession(null);
    }

    if (session.pacingInterval) {
      clearInterval(session.pacingInterval);
      session.pacingInterval = null;
    }

    if (session.wsConnection) {
      try {
        if (typeof session.wsConnection.close === 'function') {
          session.wsConnection.close();
        }
      } catch (e) {
        logger.warn('[dictation][speculative] error closing speculative WS:', e.message);
      }
      session.wsConnection = null;
    }

    postToBackendVoid('/stop_recording', {});
    if (session.capturePromise && typeof session.capturePromise.finally === 'function') {
      session.capturePromise
        .catch(() => undefined)
        .finally(() => disarmDictationCapture());
    }
    return true;
  }
  return false;
}

function startSpeculativeSession(sessionId, {
  teardownSpeculativeSession = () => {},
  getSttRoutingPreview,
  getSettings = () => ({}),
  resolveNova3StreamingConfigForSettings,
  resolveDefaultNova3Language,
  setSpeculativeStreamingSession = () => {},
  deepgramStreamingTargetChunkBytes,
  getCachedProStreamingToken = () => null,
  readAuthJwtWithAutoRefresh,
  getActiveSessionId = () => null,
  getDeviceIdHash = () => '',
  proRequestWithAutoRefresh,
  requestJson,
  buildProStreamingTokenUrl,
  cacheProStreamingToken,
  getByokApiKey,
  resolveKeytermsForStreaming,
  sttRouter,
  checkAndStartPacing,
  streamRecordingAsync,
  logger = console,
} = {}) {
  teardownSpeculativeSession();

  const plan = getSttRoutingPreview({
    intent: 'transcription',
    preferBatch: false,
  });
  const settings = getSettings() || {};
  const streamingConfig = resolveNova3StreamingConfigForSettings(settings?.aiEngine || {}, resolveDefaultNova3Language());

  const session = {
    sessionId,
    plan,
    wsConnection: null,
    apiKeyPromise: null,
    capturePromise: null,
    pacedQueue: [],
    pacedDraining: false,
    pacedSwitchedToBatch: false,
    pacingInterval: null,
    pendingPcmBytes: Buffer.alloc(0),
    isDrained: false,
    captureCompleted: false,
    turnTranscripts: new Map(),
    fallbackFinalTranscripts: [],
    lastFallbackFinal: '',
    latestProvisionalTranscript: '',
    languageCounts: new Map(),
    onDrainedResolve: null,
    streamingConfig,
  };

  setSpeculativeStreamingSession(session);

  if (plan.route.prefersBatch === true) {
    return;
  }

  const STREAMING_TARGET_CHUNK_BYTES = deepgramStreamingTargetChunkBytes;

  if (plan.route.mode === 'pro') {
    session.apiKeyPromise = (async () => {
      const reusableToken = getCachedProStreamingToken();
      if (reusableToken) {
        logger.log('[dictation][speculative] Reusing cached PRO STT token');
        return {
          ...reusableToken,
          streamingConfig,
        };
      }
      const jwt = await readAuthJwtWithAutoRefresh();
      if (sessionId !== getActiveSessionId()) return null;
      if (!jwt) throw new Error('PRO authentication is required for streaming dictation');
      const deviceIdHash = getDeviceIdHash();
      const tokenInfo = await proRequestWithAutoRefresh(async (validJwt) => {
        const headers = { Authorization: `Bearer ${validJwt}` };
        if (deviceIdHash) {
          headers['X-Device-Id-Hash'] = deviceIdHash;
        }
        return await requestJson({
          targetUrl: buildProStreamingTokenUrl(streamingConfig),
          method: 'GET',
          headers,
        });
      });
      if (sessionId !== getActiveSessionId()) return null;
      if (tokenInfo.statusCode !== 200 || !tokenInfo.payload || !tokenInfo.payload.key) {
        throw new Error(`Failed to generate temporary PRO key: ${tokenInfo.statusCode}`);
      }

      const key = tokenInfo.payload.key;
      const authType = tokenInfo.payload.authType === 'bearer' ? 'bearer' : 'token';
      const resolvedStreamingConfig = {
        ...streamingConfig,
        model: tokenInfo.payload.model || streamingConfig.model,
        language: tokenInfo.payload.language || streamingConfig.language,
        endpoint: tokenInfo.payload.endpoint || streamingConfig.endpoint,
        streamingProfile: tokenInfo.payload.streamingProfile || streamingConfig.streamingProfile,
      };
      cacheProStreamingToken({
        key,
        authType,
        expiresAt: tokenInfo.payload.expiresAt,
      });

      return { key, authType, streamingConfig: resolvedStreamingConfig };
    })();
  } else {
    const apiKey = getByokApiKey('deepgram');
    if (apiKey) {
      session.apiKeyPromise = Promise.resolve({ key: apiKey, authType: 'token', streamingConfig });
    }
  }

  if (session.apiKeyPromise) {
    session.apiKeyPromise.then((authInfo) => {
      if (sessionId !== getActiveSessionId() || !authInfo) return;
      const resolvedStreamingConfig = authInfo.streamingConfig || streamingConfig;
      session.streamingConfig = resolvedStreamingConfig;
      const latestSettings = getSettings() || {};
      const streamingKeyterms = resolveKeytermsForStreaming(latestSettings?.aiEngine || {});

      const adapter = sttRouter.getAdapterForRoute(plan.route);
      session.wsConnection = adapter.connectRealtime({
        apiKey: authInfo.key,
        authType: authInfo.authType,
        model: resolvedStreamingConfig.model,
        endpoint: resolvedStreamingConfig.endpoint,
        language: resolvedStreamingConfig.language,
        languageHints: resolvedStreamingConfig.languageHints || [],
        keyterms: streamingKeyterms,
        // Speculative sockets bill Deepgram even when the dictation is
        // cancelled, so report usage whenever the socket closes.
        onUsage: plan.route.mode === 'pro'
          ? (usage) => {
            void createStreamUsageReporter({
              sttRouter,
              readAuthJwtWithAutoRefresh,
              getDeviceIdHash,
              backendBaseUrl: BACKEND_BASE_URL,
              logger,
            })(usage);
          }
          : undefined,
        onTurnInfo: ({ text, eventType, turnIndex }) => {
          if (sessionId !== getActiveSessionId()) return;
          const clean = String(text || '').trim();
          if (!clean) return;
          if (Number.isInteger(turnIndex)) {
            session.turnTranscripts.set(turnIndex, clean);
          } else if (clean !== session.lastFallbackFinal) {
            session.fallbackFinalTranscripts.push(clean);
            session.lastFallbackFinal = clean;
          }
        },
        onTranscript: ({ text, isFinal, eventType, raw }) => {
          if (sessionId !== getActiveSessionId()) return;
          const clean = String(text || '').trim();
          if (!clean) return;
          session.latestProvisionalTranscript = clean;
          if (!isFinal) return;
          countDeepgramLanguages(raw, session.languageCounts);
          if (clean !== session.lastFallbackFinal) {
            session.fallbackFinalTranscripts.push(clean);
            session.lastFallbackFinal = clean;
          }
        },
        onError: (err) => {
          if (sessionId !== getActiveSessionId()) return;
          session.wsError = err instanceof Error ? err : new Error(String(err || 'Deepgram Nova-3 websocket error'));
          logger.error('[stt-router][dictation-streaming] WebSocket error', session.wsError.message);
        },
        onClose: (code, reasonText, meta = {}) => {
          if (sessionId !== getActiveSessionId()) return;
          const expectedClose = !!(meta && meta.expectedClose === true);
          if (!expectedClose && !session.captureCompleted) {
            const suffix = typeof reasonText === 'string' && reasonText.trim() ? `: ${reasonText.trim()}` : '';
            if (!session.wsError) {
              session.wsError = new Error(`Nova-3 websocket closed before recording completed (code ${code}${suffix})`);
            }
            logger.warn(`[stt-router][dictation-streaming] WebSocket closed before recording completed (code ${code}${suffix})`);
            return;
          }
          logger.log(`[stt-router][dictation-streaming] WebSocket closed (code=${code}, expected=${expectedClose ? 'yes' : 'no'})`);
        },
      });

      if (session.wsConnection && typeof session.wsConnection.waitForReady === 'function') {
        session.wsConnection.waitForReady().then(() => {
          if (sessionId !== getActiveSessionId()) return;
          checkAndStartPacing(session);
        }).catch((e) => {
          logger.warn('[dictation][speculative] speculative WS ready error:', e.message);
        });
      }
    }).catch((e) => {
      logger.error('[dictation][speculative] speculative WS connection error:', e.message);
    });
  }

  session.capturePromise = streamRecordingAsync({
    sessionId,
    onAudioChunk: (buffer) => {
      if (sessionId !== getActiveSessionId()) return;
      if (!buffer || !Buffer.isBuffer(buffer)) return;

      session.pendingPcmBytes = session.pendingPcmBytes.length
        ? Buffer.concat([session.pendingPcmBytes, buffer])
        : buffer;

      while (session.pendingPcmBytes.length >= STREAMING_TARGET_CHUNK_BYTES) {
        const nextChunk = session.pendingPcmBytes.subarray(0, STREAMING_TARGET_CHUNK_BYTES);
        session.pendingPcmBytes = session.pendingPcmBytes.subarray(STREAMING_TARGET_CHUNK_BYTES);

        session.pacedQueue.push({
          chunk: nextChunk,
          receivedAtMs: Date.now(),
        });
        checkAndStartPacing(session);
      }
    },
  });
  session.capturePromise.catch(() => undefined);
}

function createSpeculativeStreamingController({
  teardownPostToBackendVoid = () => {},
  disarmDictationCapture = () => {},
  getSttRoutingPreview,
  getSettings = () => ({}),
  resolveNova3StreamingConfigForSettings,
  resolveDefaultNova3Language,
  deepgramStreamingTargetChunkBytes,
  readAuthJwtWithAutoRefresh,
  getActiveSessionId = () => null,
  getDeviceIdHash = () => '',
  proRequestWithAutoRefresh,
  requestJson,
  backendBaseUrl = BACKEND_BASE_URL,
  multilingualProfile = STT_STREAMING_PROFILE_MULTILINGUAL,
  monolingualProfile = STT_STREAMING_PROFILE_MONOLINGUAL,
  getByokApiKey,
  resolveKeytermsForStreaming,
  sttRouter,
  streamRecordingAsync,
  logger = console,
} = {}) {
  let speculativeStreamingSession = null;
  let cachedProToken = null;

  function controllerGetCachedProStreamingToken() {
    return getCachedProStreamingToken(cachedProToken);
  }

  function controllerCacheProStreamingToken({ key, authType, expiresAt }) {
    cachedProToken = normalizeProStreamingTokenCacheEntry({
      key,
      authType,
      expiresAt,
    });
  }

  function controllerBuildProStreamingTokenUrl(streamingConfig = {}) {
    return buildProStreamingTokenUrl({
      backendBaseUrl,
      streamingConfig,
      multilingualProfile,
      monolingualProfile,
    });
  }

  function controllerCheckAndStartPacing(session) {
    checkAndStartPacing(session, {
      getActiveSessionId,
      logger,
    });
  }

  function controllerFlushSpeculativePacingQueue(session) {
    flushSpeculativePacingQueue(session, { logger });
  }

  async function controllerWaitForSpeculativeBatchFallbackAudio(session) {
    return waitForSpeculativeBatchFallbackAudio(session, { logger });
  }

  function controllerTeardownSpeculativeSession(sessionOverride = null) {
    return teardownSpeculativeSession(sessionOverride, {
      getSpeculativeStreamingSession: () => speculativeStreamingSession,
      setSpeculativeStreamingSession: (session) => {
        speculativeStreamingSession = session;
      },
      postToBackendVoid: teardownPostToBackendVoid,
      disarmDictationCapture,
      logger,
    });
  }

  function controllerStartSpeculativeSession(sessionId) {
    startSpeculativeSession(sessionId, {
      teardownSpeculativeSession: controllerTeardownSpeculativeSession,
      getSttRoutingPreview,
      getSettings,
      resolveNova3StreamingConfigForSettings,
      resolveDefaultNova3Language,
      setSpeculativeStreamingSession: (session) => {
        speculativeStreamingSession = session;
      },
      deepgramStreamingTargetChunkBytes,
      getCachedProStreamingToken: controllerGetCachedProStreamingToken,
      readAuthJwtWithAutoRefresh,
      getActiveSessionId,
      getDeviceIdHash,
      proRequestWithAutoRefresh,
      requestJson,
      buildProStreamingTokenUrl: controllerBuildProStreamingTokenUrl,
      cacheProStreamingToken: controllerCacheProStreamingToken,
      getByokApiKey,
      resolveKeytermsForStreaming,
      sttRouter,
      checkAndStartPacing: controllerCheckAndStartPacing,
      streamRecordingAsync,
      logger,
    });
  }

  return {
    buildProStreamingTokenUrl: controllerBuildProStreamingTokenUrl,
    cacheProStreamingToken: controllerCacheProStreamingToken,
    checkAndStartPacing: controllerCheckAndStartPacing,
    flushSpeculativePacingQueue: controllerFlushSpeculativePacingQueue,
    getCachedProStreamingToken: controllerGetCachedProStreamingToken,
    getSpeculativeStreamingSession: () => speculativeStreamingSession,
    setSpeculativeStreamingSession: (session) => {
      speculativeStreamingSession = session;
    },
    startSpeculativeSession: controllerStartSpeculativeSession,
    teardownSpeculativeSession: controllerTeardownSpeculativeSession,
    waitForSpeculativeBatchFallbackAudio: controllerWaitForSpeculativeBatchFallbackAudio,
  };
}

module.exports = {
  buildProStreamingTokenUrl,
  checkAndStartPacing,
  createSpeculativeStreamingController,
  flushSpeculativePacingQueue,
  getCachedProStreamingToken,
  normalizeProStreamingTokenCacheEntry,
  startSpeculativeSession,
  teardownSpeculativeSession,
  waitForSpeculativeBatchFallbackAudio,
};
