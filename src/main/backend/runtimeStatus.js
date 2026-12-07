const LOCAL_STT_FAST_POLL_STAGES = new Set(['starting', 'downloading-model']);
const LOCAL_STT_FAST_POLL_MS = 1000;

function normalizeDownloadProgress(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const downloadedBytes = Number(raw.downloadedBytes);
  const totalBytes = Number(raw.totalBytes);
  if (!Number.isFinite(downloadedBytes) || downloadedBytes < 0) return null;
  return {
    downloadedBytes,
    totalBytes: Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null,
  };
}

function localSttPollDelay(status = {}, pollMs = 5000) {
  return LOCAL_STT_FAST_POLL_STAGES.has(status.stage) ? LOCAL_STT_FAST_POLL_MS : pollMs;
}

const LOCAL_STT_PREPARING_MESSAGE = 'Local speech is warming up the local model for this app session. Installed models usually need 10-40 seconds; first setup can take longer.';

function normalizeLocalSttRuntimeStatus(raw = {}) {
  const status = typeof raw.status === 'string' && raw.status.trim()
    ? raw.status.trim()
    : 'unknown';
  const warming = raw.warming === true || status === 'warming';
  const available = raw.available === true || status === 'ready';
  return {
    status,
    available,
    warming,
    message: typeof raw.message === 'string' && raw.message.trim()
      ? raw.message.trim()
      : (warming ? LOCAL_STT_PREPARING_MESSAGE : 'Local speech runtime status is unknown.'),
    engine: typeof raw.engine === 'string' && raw.engine.trim()
      ? raw.engine.trim()
      : 'mlx-audio-plus',
    model: typeof raw.model === 'string' ? raw.model : null,
    stage: typeof raw.stage === 'string' ? raw.stage : null,
    warmupRan: raw.warmupRan === true || raw.warmup_ran === true,
    runtimeImported: raw.runtimeImported === true,
    modelLoaded: raw.modelLoaded === true,
    startedAt: raw.startedAt || null,
    completedAt: raw.completedAt || null,
    durationMs: Number.isFinite(Number(raw.durationMs)) ? Number(raw.durationMs) : null,
    progress: normalizeDownloadProgress(raw.progress),
  };
}

function getLocalSttUnavailableMessage(status = {}) {
  if (!status || status.status === 'unknown' || status.status === 'idle') {
    return LOCAL_STT_PREPARING_MESSAGE;
  }
  if (status && status.warming) {
    return status.message || LOCAL_STT_PREPARING_MESSAGE;
  }
  if (status && status.status === 'error' && status.message) {
    return status.message;
  }
  if (status && status.message) {
    return status.message;
  }
  return 'Local speech is not ready yet. Keep Escribolt open while it finishes preparing.';
}

function getOptimisticLocalSttWarmupStatus(status = {}) {
  const previousStage = typeof status.stage === 'string' ? status.stage.trim() : '';
  const stage = previousStage && previousStage !== 'unknown' && previousStage !== 'idle'
    ? previousStage
    : 'starting';
  return {
    ...status,
    status: 'warming',
    available: false,
    warming: true,
    message: LOCAL_STT_PREPARING_MESSAGE,
    stage,
  };
}

function shouldBlockVoiceActionForLocalSttStatus(status = {}) {
  if (!status || status.available === true || status.status === 'ready') {
    return false;
  }
  return true;
}

function isSttSessionPlanLocalRoute(sttSessionPlan = {}) {
  const route = sttSessionPlan && sttSessionPlan.route ? sttSessionPlan.route : null;
  return !!(route && (route.mode === 'local' || route.provider === 'local'));
}

function getLocalSpeechRuntimePayload(status = {}, { isLocalRoute = false } = {}) {
  return {
    isLocalRoute,
    status: status.status,
    available: status.available === true,
    warming: status.warming === true,
    message: status.available === true
      ? (status.message || 'Local speech is ready.')
      : getLocalSttUnavailableMessage(status),
    stage: status.stage || null,
    model: status.model || null,
    durationMs: Number.isFinite(Number(status.durationMs)) ? Number(status.durationMs) : null,
    progress: status.available === true ? null : normalizeDownloadProgress(status.progress),
  };
}

function normalizeLocalLlmRuntimeStatus(raw = {}) {
  const status = typeof raw.status === 'string' && raw.status.trim()
    ? raw.status.trim()
    : 'unknown';
  const available = raw.available === true || status === 'ready';
  const warming = raw.warming === true || status === 'warming';
  return {
    status,
    available,
    warming,
    message: typeof raw.message === 'string' && raw.message.trim()
      ? raw.message.trim()
      : (warming ? 'Local AI model is preparing.' : 'Local AI model status is unknown.'),
    stage: typeof raw.stage === 'string' ? raw.stage : null,
    model: typeof raw.model === 'string' ? raw.model : null,
    runtimeImported: raw.runtimeImported === true,
    modelLoaded: raw.modelLoaded === true,
    durationMs: Number.isFinite(Number(raw.durationMs)) ? Number(raw.durationMs) : null,
  };
}

function getLocalAiRuntimePayload(status = {}, { isLocalRoute = false } = {}) {
  return {
    isLocalRoute,
    status: status.status,
    available: status.available === true,
    warming: status.warming === true,
    message: status.available === true
      ? (status.message || 'Local AI model is ready.')
      : (status.message || 'Local AI model is preparing.'),
    stage: status.stage || null,
    model: status.model || null,
    durationMs: Number.isFinite(Number(status.durationMs)) ? Number(status.durationMs) : null,
  };
}

function updateLocalSttRuntimeStatus(raw = {}, {
  setLocalSttRuntimeStatus = () => {},
  emitLocalSttRuntimeStatus = () => {},
  scheduleLocalSttStatusPoll = () => {},
  pollMs = 5000,
} = {}) {
  const status = normalizeLocalSttRuntimeStatus(raw);
  setLocalSttRuntimeStatus(status);
  emitLocalSttRuntimeStatus();
  if (status.warming) {
    scheduleLocalSttStatusPoll(localSttPollDelay(status, pollMs));
  }
  return status;
}

function updateLocalLlmRuntimeStatus(raw = {}, {
  setLocalLlmRuntimeStatus = () => {},
} = {}) {
  const status = normalizeLocalLlmRuntimeStatus(raw);
  setLocalLlmRuntimeStatus(status);
  return status;
}

function shouldStartLocalSttWarmupForStatus(status = {}, {
  isCurrentSttRouteLocal = () => false,
} = {}) {
  return isCurrentSttRouteLocal()
    && status.available !== true
    && status.warming !== true
    && status.status !== 'ready'
    && status.status !== 'error';
}

function isCurrentAiActionRouteLocal({
  resolveByokLlmSelection = () => ({ provider: null }),
  getLlmRoutingPreview = () => null,
  isRoutePlanLocal = () => false,
  settings = null,
} = {}) {
  try {
    const byokSelection = resolveByokLlmSelection('ask');
    const plan = getLlmRoutingPreview({
      intent: 'ask',
      providerOverride: byokSelection.provider,
    });
    return isRoutePlanLocal(plan);
  } catch (_error) {
    return settings && settings.mode === 'local';
  }
}

function shouldWarmLocalLlmRuntime({
  isCurrentSummaryRouteLocal = () => false,
  isCurrentAiActionRouteLocal = () => false,
} = {}) {
  return isCurrentSummaryRouteLocal() || isCurrentAiActionRouteLocal();
}

async function refreshLocalLlmRuntimeStatus({
  startWarmup = false,
  background = true,
  postToBackendAsync,
  updateLocalLlmRuntimeStatus: updateStatus,
} = {}) {
  const result = startWarmup
    ? await postToBackendAsync('/runtime/local-llm/warm', { background })
    : await postToBackendAsync('/runtime/local-llm/status', {});
  return updateStatus(result && result.localLlm ? result.localLlm : result);
}

async function refreshLocalSttRuntimeStatus({
  startWarmup = false,
  background = true,
  warmIfIdle = false,
  postToBackendAsync,
  updateLocalSttRuntimeStatus: updateStatus,
  shouldStartLocalSttWarmupForStatus: shouldWarm,
} = {}) {
  const result = startWarmup
    ? await postToBackendAsync('/runtime/local-stt/warm', { background })
    : await postToBackendAsync('/runtime/local-stt/status', {});
  let status = updateStatus(result && result.localStt ? result.localStt : result);
  if (warmIfIdle && shouldWarm(status)) {
    const warmResult = await postToBackendAsync('/runtime/local-stt/warm', { background: true });
    status = updateStatus(warmResult && warmResult.localStt ? warmResult.localStt : warmResult);
  }
  return status;
}

function scheduleLocalSttStatusPoll(delayMs = 5000, {
  getLocalSttStatusPollTimer = () => null,
  setLocalSttStatusPollTimer = () => {},
  refreshLocalSttRuntimeStatus: refreshStatus,
  logger = console,
  defaultPollMs = 5000,
} = {}) {
  if (getLocalSttStatusPollTimer()) {
    return;
  }
  const timer = setTimeout(() => {
    setLocalSttStatusPollTimer(null);
    refreshStatus()
      .then((status) => {
        if (status && status.warming) {
          scheduleLocalSttStatusPoll(localSttPollDelay(status, defaultPollMs), {
            getLocalSttStatusPollTimer,
            setLocalSttStatusPollTimer,
            refreshLocalSttRuntimeStatus: refreshStatus,
            logger,
            defaultPollMs,
          });
        } else if (status && status.status === 'ready') {
          logger.log('[runtime-local-stt] status=ready');
        } else if (status && status.status === 'error') {
          logger.warn('[runtime-local-stt] status=error:', status.message);
        }
      })
      .catch((error) => {
        logger.warn('[runtime-local-stt] status poll failed:', error.message);
      });
  }, delayMs);
  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }
  setLocalSttStatusPollTimer(timer);
}

function warmLocalSttRuntimeIfNeeded(reason = 'startup', options = {}, {
  isCurrentSttRouteLocal = () => false,
  refreshLocalSttRuntimeStatus: refreshStatus,
  logger = console,
} = {}) {
  const force = options && options.force === true;
  if (!force && !isCurrentSttRouteLocal()) {
    return null;
  }
  logger.log(`[runtime-local-stt] warmup requested (${reason})`);
  return refreshStatus({ startWarmup: true, background: true })
    .then((status) => {
      const suffix = status && status.message ? ` message=${status.message}` : '';
      logger.log(`[runtime-local-stt] status=${status ? status.status : 'unknown'}${suffix}`);
      return status;
    })
    .catch((error) => {
      logger.warn('[runtime-local-stt] warmup request failed:', error.message);
      return null;
    });
}

function warmLocalLlmRuntimeIfNeeded(reason = 'startup', options = {}, {
  shouldWarmLocalLlmRuntime = () => false,
  refreshLocalLlmRuntimeStatus: refreshStatus,
  logger = console,
} = {}) {
  const force = options && options.force === true;
  if (!force && !shouldWarmLocalLlmRuntime()) {
    return null;
  }
  logger.log(`[runtime-local-llm] warmup requested (${reason})`);
  return refreshStatus({ startWarmup: true, background: true })
    .then((status) => {
      const suffix = status && status.message ? ` message=${status.message}` : '';
      logger.log(`[runtime-local-llm] status=${status ? status.status : 'unknown'}${suffix}`);
      return status;
    })
    .catch((error) => {
      logger.warn('[runtime-local-llm] warmup request failed:', error.message);
      return null;
    });
}

async function prewarmLocalSttForStartup(reason = 'startup', {
  syncSettingsToBackend,
  warmLocalSttRuntimeIfNeeded,
} = {}) {
  await syncSettingsToBackend();
  const warmup = warmLocalSttRuntimeIfNeeded(reason, { force: true });
  if (warmup) {
    await Promise.allSettled([warmup]);
  }
}

function createRuntimeStatusController({
  postToBackendAsync,
  waitMs,
  isCurrentSttRouteLocal = () => false,
  shouldWarmLocalLlmRuntime = () => false,
  getSttRoutingPreview = () => ({}),
  isSttSessionPlanLocalRoute: isLocalSttPlan = isSttSessionPlanLocalRoute,
  normalizeVoiceActionMode = (mode) => (mode === 'quick-note' ? 'quick-note' : 'transcription'),
  showMainWidgetErrorBanner = () => {},
  getRuntimeWindows = () => [],
  syncSettingsToBackend = async () => {},
  pollMs = 5000,
} = {}) {
  let localSttRuntimeStatus = {
    status: 'unknown',
    available: false,
    warming: false,
    message: 'Local speech runtime status is unknown.',
    engine: 'mlx-audio-plus',
    model: null,
    warmupRan: false,
    runtimeImported: false,
    modelLoaded: false,
  };
  let localSttStatusPollTimer = null;
  let localLlmRuntimeStatus = {
    status: 'unknown',
    available: false,
    warming: false,
    message: 'Local AI model status is unknown.',
    stage: 'unknown',
    model: null,
    runtimeImported: false,
    modelLoaded: false,
  };

  function getLocalSttRuntimeStatus() {
    return localSttRuntimeStatus;
  }

  function getLocalLlmRuntimeStatus() {
    return localLlmRuntimeStatus;
  }

  function emitLocalSttRuntimeStatus() {
    const payload = {
      localStt: localSttRuntimeStatus,
      localSpeech: getLocalSpeechRuntimePayload(localSttRuntimeStatus, { isLocalRoute: isCurrentSttRouteLocal() }),
    };
    getRuntimeWindows().forEach((win) => {
      if (!win || win.isDestroyed()) {
        return;
      }
      try {
        win.webContents.send('runtime:local-stt-status-changed', payload);
      } catch (_error) {
        // Renderer windows may close while the background warm-up reports progress.
      }
    });
  }

  function controllerScheduleLocalSttStatusPoll(delayMs = pollMs) {
    scheduleLocalSttStatusPollFromController(delayMs);
  }

  function updateLocalSttRuntimeStatusFromController(raw = {}) {
    return updateLocalSttRuntimeStatus(raw, {
      setLocalSttRuntimeStatus: (status) => {
        localSttRuntimeStatus = status;
      },
      emitLocalSttRuntimeStatus,
      scheduleLocalSttStatusPoll: controllerScheduleLocalSttStatusPoll,
      pollMs,
    });
  }

  function updateLocalLlmRuntimeStatusFromController(raw = {}) {
    return updateLocalLlmRuntimeStatus(raw, {
      setLocalLlmRuntimeStatus: (status) => {
        localLlmRuntimeStatus = status;
      },
    });
  }

  function shouldStartLocalSttWarmupForStatusFromController(status = localSttRuntimeStatus) {
    return shouldStartLocalSttWarmupForStatus(status, {
      isCurrentSttRouteLocal,
    });
  }

  async function refreshLocalLlmRuntimeStatusFromController({ startWarmup = false, background = true } = {}) {
    return refreshLocalLlmRuntimeStatus({
      startWarmup,
      background,
      postToBackendAsync,
      updateLocalLlmRuntimeStatus: updateLocalLlmRuntimeStatusFromController,
    });
  }

  async function refreshLocalSttRuntimeStatusFromController({ startWarmup = false, background = true, warmIfIdle = false } = {}) {
    return refreshLocalSttRuntimeStatus({
      startWarmup,
      background,
      warmIfIdle,
      postToBackendAsync,
      updateLocalSttRuntimeStatus: updateLocalSttRuntimeStatusFromController,
      shouldStartLocalSttWarmupForStatus: shouldStartLocalSttWarmupForStatusFromController,
    });
  }

  function scheduleLocalSttStatusPollFromController(delayMs = pollMs) {
    scheduleLocalSttStatusPoll(delayMs, {
      getLocalSttStatusPollTimer: () => localSttStatusPollTimer,
      setLocalSttStatusPollTimer: (timer) => {
        localSttStatusPollTimer = timer;
      },
      refreshLocalSttRuntimeStatus: refreshLocalSttRuntimeStatusFromController,
      defaultPollMs: pollMs,
    });
  }

  function warmLocalSttRuntimeIfNeededFromController(reason = 'startup', options = {}) {
    return warmLocalSttRuntimeIfNeeded(reason, options, {
      isCurrentSttRouteLocal,
      refreshLocalSttRuntimeStatus: refreshLocalSttRuntimeStatusFromController,
    });
  }

  function warmLocalLlmRuntimeIfNeededFromController(reason = 'startup', options = {}) {
    return warmLocalLlmRuntimeIfNeeded(reason, options, {
      shouldWarmLocalLlmRuntime,
      refreshLocalLlmRuntimeStatus: refreshLocalLlmRuntimeStatusFromController,
    });
  }

  async function prewarmLocalSttForStartupFromController(reason = 'startup') {
    return prewarmLocalSttForStartup(reason, {
      syncSettingsToBackend,
      warmLocalSttRuntimeIfNeeded: warmLocalSttRuntimeIfNeededFromController,
    });
  }

  function checkLocalSttBlockForVoiceAction(actionMode = 'transcription', options = {}) {
    const sttSessionPlan = options.sttSessionPlan || getSttRoutingPreview({
      intent: 'transcription',
      preferBatch: null,
    });
    if (!isLocalSttPlan(sttSessionPlan) || localSttRuntimeStatus.available === true) {
      return false;
    }

    const source = typeof options.source === 'string' && options.source.trim()
      ? options.source.trim()
      : normalizeVoiceActionMode(actionMode);
    if (localSttRuntimeStatus.status !== 'error') {
      if (localSttRuntimeStatus.warming !== true) {
        updateLocalSttRuntimeStatusFromController(getOptimisticLocalSttWarmupStatus(localSttRuntimeStatus));
      }
      warmLocalSttRuntimeIfNeededFromController(`${source}-local-stt-blocked`);
    }

    if (!shouldBlockVoiceActionForLocalSttStatus(localSttRuntimeStatus)) {
      return false;
    }

    if (options.showBanner !== false) {
      showMainWidgetErrorBanner(getLocalSttUnavailableMessage(localSttRuntimeStatus), { dismissPill: false });
    }
    return true;
  }

  function buildLocalSpeechRuntimePayloadForCurrentRoute() {
    return getLocalSpeechRuntimePayload(localSttRuntimeStatus, { isLocalRoute: isCurrentSttRouteLocal() });
  }

  return {
    buildLocalSpeechRuntimePayloadForCurrentRoute,
    checkLocalSttBlockForVoiceAction,
    getLocalLlmRuntimeStatus,
    getLocalSttRuntimeStatus,
    prewarmLocalSttForStartup: prewarmLocalSttForStartupFromController,
    refreshLocalLlmRuntimeStatus: refreshLocalLlmRuntimeStatusFromController,
    refreshLocalSttRuntimeStatus: refreshLocalSttRuntimeStatusFromController,
    scheduleLocalSttStatusPoll: controllerScheduleLocalSttStatusPoll,
    shouldStartLocalSttWarmupForStatus: shouldStartLocalSttWarmupForStatusFromController,
    updateLocalLlmRuntimeStatus: updateLocalLlmRuntimeStatusFromController,
    updateLocalSttRuntimeStatus: updateLocalSttRuntimeStatusFromController,
    warmLocalLlmRuntimeIfNeeded: warmLocalLlmRuntimeIfNeededFromController,
    warmLocalSttRuntimeIfNeeded: warmLocalSttRuntimeIfNeededFromController,
  };
}

module.exports = {
  LOCAL_STT_PREPARING_MESSAGE,
  createRuntimeStatusController,
  getLocalAiRuntimePayload,
  getLocalSpeechRuntimePayload,
  getLocalSttUnavailableMessage,
  getOptimisticLocalSttWarmupStatus,
  isCurrentAiActionRouteLocal,
  isSttSessionPlanLocalRoute,
  normalizeLocalLlmRuntimeStatus,
  normalizeLocalSttRuntimeStatus,
  refreshLocalLlmRuntimeStatus,
  refreshLocalSttRuntimeStatus,
  scheduleLocalSttStatusPoll,
  shouldBlockVoiceActionForLocalSttStatus,
  shouldStartLocalSttWarmupForStatus,
  shouldWarmLocalLlmRuntime,
  updateLocalLlmRuntimeStatus,
  updateLocalSttRuntimeStatus,
  prewarmLocalSttForStartup,
  warmLocalLlmRuntimeIfNeeded,
  warmLocalSttRuntimeIfNeeded,
};
