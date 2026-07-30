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
} = {}) {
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
  getLocalSttStatus,
  registerRuntimeIpc,
  warmLocalLlm,
  warmLocalStt,
};
