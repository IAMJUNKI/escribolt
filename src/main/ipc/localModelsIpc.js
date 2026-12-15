const {
  ALL_LOCAL_MODELS,
  LOCAL_LLM_MODELS,
  LOCAL_STT_MODELS,
  RETIRED_LOCAL_MODELS,
  findLocalModel,
  findRetiredLocalModel,
  isLanguageUnsupportedBySttModel,
} = require('../ai/localModelCatalog');
const { resolveLocalWhisperLanguageForSettings } = require('../voice/sttConfig');

/** The language picked for on-device speech, or null when it is detected. */
function resolvePickedSpeechLanguage(settings = {}) {
  try {
    return resolveLocalWhisperLanguageForSettings(settings.aiEngine || {}) || null;
  } catch (_error) {
    return null;
  }
}

/** Catalog entries (labels, sizes, trade-offs) joined with what the backend sees on disk. */
function buildLocalModelsPayload({ settings = {}, backendModels = null, backendError = null } = {}) {
  const byId = new Map((backendModels || []).map((entry) => [entry.id, entry]));
  const pickedLanguage = resolvePickedSpeechLanguage(settings);
  const decorate = (model) => {
    const disk = byId.get(model.id) || null;
    return {
      ...model,
      // The language picked in Settings, when this speech model cannot transcribe it.
      unsupportedLanguage: model.kind === 'stt' && isLanguageUnsupportedBySttModel(model.id, pickedLanguage)
        ? pickedLanguage
        : null,
      selected: model.kind === 'llm' ? settings.model === model.id : settings.localSttModel === model.id,
      // null: unknown, because the local backend could not be reached.
      downloaded: disk ? disk.downloaded === true : null,
      sizeOnDiskBytes: disk && Number.isFinite(disk.sizeOnDiskBytes) ? disk.sizeOnDiskBytes : 0,
      download: disk && disk.download ? disk.download : null,
    };
  };
  // Retired models still taking space, so Settings can offer to remove them.
  const leftovers = RETIRED_LOCAL_MODELS
    .map((model) => ({ model, disk: byId.get(model.id) }))
    .filter(({ disk }) => disk && Number(disk.sizeOnDiskBytes) > 0)
    .map(({ model, disk }) => ({ ...model, sizeOnDiskBytes: Number(disk.sizeOnDiskBytes) }));
  return {
    status: backendError ? 'error' : 'success',
    message: backendError || undefined,
    stt: LOCAL_STT_MODELS.map(decorate),
    llm: LOCAL_LLM_MODELS.map(decorate),
    leftovers,
  };
}

async function listLocalModels({ getSettings, postToBackendAsync, logger = console } = {}) {
  let backendModels = null;
  let backendError = null;
  try {
    const response = await postToBackendAsync('/runtime/local-models', {});
    backendModels = Array.isArray(response && response.models) ? response.models : null;
    if (!backendModels) backendError = 'Could not read the models on this Mac.';
  } catch (error) {
    logger.warn('[local-models] list failed:', error && error.message);
    backendError = 'The on-device engine is not running, so download status is unavailable.';
  }
  return buildLocalModelsPayload({ settings: getSettings(), backendModels, backendError });
}

async function downloadLocalModel(payload = {}, { postToBackendAsync } = {}) {
  const model = findLocalModel(String(payload.id || ''));
  if (!model) return { status: 'error', message: 'Unknown model.' };
  try {
    const response = await postToBackendAsync('/runtime/local-models/download', { id: model.id });
    if (!response || response.status !== 'ok') {
      return { status: 'error', message: (response && response.message) || 'Could not start the download.' };
    }
    return { status: 'success', download: response.download || null };
  } catch (error) {
    return { status: 'error', message: 'The on-device engine is not running. Try again in a moment.' };
  }
}

async function cancelLocalModelDownload(payload = {}, { postToBackendAsync } = {}) {
  const model = findLocalModel(String(payload.id || ''));
  if (!model) return { status: 'error', message: 'Unknown model.' };
  try {
    const response = await postToBackendAsync('/runtime/local-models/cancel', { id: model.id });
    if (!response || response.status !== 'ok') {
      return { status: 'error', message: (response && response.message) || 'Could not stop the download.' };
    }
    return { status: 'success', cancelled: response.cancelled === true, freedBytes: Number(response.freedBytes) || 0 };
  } catch (error) {
    return { status: 'error', message: 'The on-device engine is not running. Try again in a moment.' };
  }
}

async function deleteLocalModel(payload = {}, { getSettings, postToBackendAsync } = {}) {
  const id = String(payload.id || '');
  const model = findLocalModel(id) || findRetiredLocalModel(id);
  if (!model) return { status: 'error', message: 'Unknown model.' };
  const settings = getSettings() || {};
  const selectedId = model.kind === 'llm' ? settings.model : settings.localSttModel;
  if (selectedId === model.id) {
    return { status: 'error', message: `${model.shortLabel} is in use. Choose another model before removing it.` };
  }
  try {
    const response = await postToBackendAsync('/runtime/local-models/delete', { id: model.id });
    if (!response || response.status !== 'ok') {
      return { status: 'error', message: (response && response.message) || 'Could not remove the model.' };
    }
    return { status: 'success', freedBytes: Number(response.freedBytes) || 0 };
  } catch (error) {
    return { status: 'error', message: 'The on-device engine is not running. Try again in a moment.' };
  }
}

function registerLocalModelsIpc({ ipcMain, getSettings, postToBackendAsync, logger = console } = {}) {
  const deps = { getSettings, postToBackendAsync, logger };
  ipcMain.removeHandler('local-models:list');
  ipcMain.handle('local-models:list', () => listLocalModels(deps));
  ipcMain.removeHandler('local-models:download');
  ipcMain.handle('local-models:download', (_event, payload = {}) => downloadLocalModel(payload, deps));
  ipcMain.removeHandler('local-models:cancel');
  ipcMain.handle('local-models:cancel', (_event, payload = {}) => cancelLocalModelDownload(payload, deps));
  ipcMain.removeHandler('local-models:delete');
  ipcMain.handle('local-models:delete', (_event, payload = {}) => deleteLocalModel(payload, deps));
}

module.exports = {
  ALL_LOCAL_MODELS,
  buildLocalModelsPayload,
  cancelLocalModelDownload,
  deleteLocalModel,
  downloadLocalModel,
  listLocalModels,
  registerLocalModelsIpc,
};
