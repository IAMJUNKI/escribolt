async function getLocalSttStatus({
  refreshLocalSttRuntimeStatus,
  getLocalSttRuntimeStatus,
} = {}) {
  try {
    const status = await refreshLocalSttRuntimeStatus({ warmIfIdle: true });
    return { status: 'success', localStt: status };
  } catch (error) {
    return {
      status: 'error',
      localStt: getLocalSttRuntimeStatus(),
      message: error && error.message ? error.message : 'Local speech status is unavailable.',
    };
  }
}

async function warmLocalStt({
  warmLocalSttRuntimeIfNeeded,
  getLocalSttRuntimeStatus,
} = {}) {
  const status = await warmLocalSttRuntimeIfNeeded('renderer-request');
  return { status: status ? 'success' : 'skipped', localStt: status || getLocalSttRuntimeStatus() };
}

async function getLocalLlmStatus(options = {}, {
  isCurrentSummaryRouteLocal,
  getLocalLlmRuntimeStatus,
  buildLocalAiRuntimePayload,
  refreshLocalLlmRuntimeStatus,
  updateLocalLlmRuntimeStatus,
} = {}) {
  if (!isCurrentSummaryRouteLocal()) {
    const localLlmRuntimeStatus = getLocalLlmRuntimeStatus();
    return {
      status: 'skipped',
      localLlm: localLlmRuntimeStatus,
      localAi: buildLocalAiRuntimePayload(localLlmRuntimeStatus, { isLocalRoute: isCurrentSummaryRouteLocal() }),
    };
  }
  try {
    const status = await refreshLocalLlmRuntimeStatus({
      startWarmup: options && options.warm === true,
      background: true,
    });
    return {
      status: 'success',
      localLlm: status,
      localAi: buildLocalAiRuntimePayload(status, { isLocalRoute: isCurrentSummaryRouteLocal() }),
    };
  } catch (error) {
    const fallback = updateLocalLlmRuntimeStatus({
      status: 'error',
      available: false,
      warming: false,
      message: error && error.message ? error.message : 'Local AI model status is unavailable.',
    });
    return {
      status: 'error',
      message: fallback.message,
      localLlm: fallback,
      localAi: buildLocalAiRuntimePayload(fallback, { isLocalRoute: isCurrentSummaryRouteLocal() }),
    };
  }
}

async function warmLocalLlm({
  isCurrentSummaryRouteLocal,
  getLocalLlmRuntimeStatus,
  buildLocalAiRuntimePayload,
  refreshLocalLlmRuntimeStatus,
  updateLocalLlmRuntimeStatus,
} = {}) {
  if (!isCurrentSummaryRouteLocal()) {
    const localLlmRuntimeStatus = getLocalLlmRuntimeStatus();
    return {
      status: 'skipped',
      localLlm: localLlmRuntimeStatus,
      localAi: buildLocalAiRuntimePayload(localLlmRuntimeStatus, { isLocalRoute: isCurrentSummaryRouteLocal() }),
    };
  }
  try {
    const status = await refreshLocalLlmRuntimeStatus({ startWarmup: true, background: true });
    return {
      status: 'success',
      localLlm: status,
      localAi: buildLocalAiRuntimePayload(status, { isLocalRoute: isCurrentSummaryRouteLocal() }),
    };
  } catch (error) {
    const fallback = updateLocalLlmRuntimeStatus({
      status: 'error',
      available: false,
      warming: false,
      message: error && error.message ? error.message : 'Local AI model status is unavailable.',
    });
    return {
      status: 'error',
      message: fallback.message,
      localLlm: fallback,
      localAi: buildLocalAiRuntimePayload(fallback, { isLocalRoute: isCurrentSummaryRouteLocal() }),
    };
  }
}

const MODEL_MEMORY_UNAVAILABLE = 'Model memory is unavailable while the local AI service is starting.';

async function getModelMemory({ postToBackendAsync } = {}) {
  try {
    const result = await postToBackendAsync('/runtime/models/memory', {});
    return { status: 'success', memory: result && result.memory ? result.memory : null };
  } catch (error) {
    return { status: 'error', memory: null, message: MODEL_MEMORY_UNAVAILABLE };
  }
}

// models: 'speech' and/or 'llm'. The backend refuses while a model is in use.
async function unloadModels(models, { postToBackendAsync } = {}) {
  const wanted = (Array.isArray(models) ? models : [])
    .filter((name) => name === 'speech' || name === 'llm');
  try {
    const result = await postToBackendAsync('/runtime/release_models', { models: wanted });
    if (result && result.status === 'busy') {
      return { status: 'busy', message: result.message, memory: null };
    }
    return {
      status: 'success',
      released: result && result.released ? result.released : {},
      memory: result && result.memory ? result.memory : null,
    };
  } catch (error) {
    return { status: 'error', memory: null, message: MODEL_MEMORY_UNAVAILABLE };
  }
}

function registerRuntimeIpc({
  ipcMain,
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
  postToBackendAsync,
} = {}) {
  ipcMain.removeHandler('runtime:model-memory');
  ipcMain.handle('runtime:model-memory', async () => getModelMemory({ postToBackendAsync }));
  ipcMain.removeHandler('runtime:unload-models');
  ipcMain.handle('runtime:unload-models', async (_event, models) => unloadModels(models, { postToBackendAsync }));
  ipcMain.removeHandler('get-stt-routing-preview');
  ipcMain.handle('get-stt-routing-preview', (_event, options = {}) => getSttRoutingPreview(options));
  ipcMain.removeHandler('runtime:local-stt-status');
  ipcMain.handle('runtime:local-stt-status', async () => getLocalSttStatus({
    refreshLocalSttRuntimeStatus,
    getLocalSttRuntimeStatus,
  }));
  ipcMain.removeHandler('runtime:warm-local-stt');
  ipcMain.handle('runtime:warm-local-stt', async () => warmLocalStt({
    warmLocalSttRuntimeIfNeeded,
    getLocalSttRuntimeStatus,
  }));
  ipcMain.handle('runtime:local-llm-status', async (_event, options = {}) => getLocalLlmStatus(options, {
    isCurrentSummaryRouteLocal,
    getLocalLlmRuntimeStatus,
    buildLocalAiRuntimePayload,
    refreshLocalLlmRuntimeStatus,
    updateLocalLlmRuntimeStatus,
  }));
  ipcMain.handle('runtime:warm-local-llm', async () => warmLocalLlm({
    isCurrentSummaryRouteLocal,
    getLocalLlmRuntimeStatus,
    buildLocalAiRuntimePayload,
    refreshLocalLlmRuntimeStatus,
    updateLocalLlmRuntimeStatus,
  }));
  ipcMain.removeHandler('get-llm-routing-preview');
  ipcMain.handle('get-llm-routing-preview', (_event, options = {}) => getLlmRoutingPreview(options));
}

module.exports = {
  getLocalLlmStatus,
  getModelMemory,
  unloadModels,
  getLocalSttStatus,
  registerRuntimeIpc,
  warmLocalLlm,
  warmLocalStt,
};
