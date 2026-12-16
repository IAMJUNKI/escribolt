const assert = require('node:assert/strict');
const test = require('node:test');

const { updateUiSettings } = require('./settingsIpc');
const { LOCAL_STT_MODELS } = require('../ai/localModelCatalog');

function run(patch, { localBefore = true, localAfter = localBefore, settings = {} } = {}) {
  const state = { localSttModel: LOCAL_STT_MODELS[0].id, layout: {}, aiEngine: {}, ...settings };
  let calls = 0;
  const warms = [];
  updateUiSettings({
    patch,
    getSettings: () => state,
    defaultSettings: { layout: {} },
    sidebarWidthMin: 100,
    sidebarWidthMax: 600,
    postToBackendVoid: () => {},
    listByokKeyStatus: () => ({}),
    resolveDefaultNova3Language: () => 'en',
    normalizeAiEngineRoutingSettings: (aiEngine) => aiEngine,
    shouldRunSync: () => false,
    configureSyncInterval: () => {},
    scheduleSyncRun: () => {},
    persistSettings: () => {},
    syncRecordModeWidget: () => {},
    getTrayRecordModeStatus: () => ({}),
    getUiSettings: () => state,
    broadcastUiSettingsUpdated: () => {},
    // The first call reads the route before the change, the later ones after it.
    isCurrentSttRouteLocal: () => (calls++ === 0 ? localBefore : localAfter),
    warmLocalSttRuntimeIfNeeded: (reason) => warms.push(reason),
  });
  return warms;
}

test('an unrelated settings change does not reload the local speech model', () => {
  assert.deepEqual(run({ layout: { sidebarWidth: 280 } }), []);
});

test('picking another local speech model warms it', () => {
  assert.deepEqual(run({ localSttModel: LOCAL_STT_MODELS[1].id }), ['settings-update']);
});

test('moving speech to this Mac warms the model', () => {
  assert.deepEqual(run({ layout: { sidebarWidth: 280 } }, { localBefore: false, localAfter: true }), ['settings-update']);
});
