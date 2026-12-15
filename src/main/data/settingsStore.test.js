const assert = require('node:assert/strict');
const test = require('node:test');

const { createDefaultSettings, mergeSettings } = require('./settingsStore');

function mergeOptions(defaultSettings) {
  return {
    defaultSettings,
    stickyNoteDefaultPlacementSet: new Set(['top-left', 'top-right', 'bottom-left', 'bottom-right']),
    stickyNoteColorIdSet: new Set(['yellow', 'blue', 'green', 'pink']),
    llmProviderEnum: ['openai'],
    proLlmProviderId: 'openai',
    normalizeAiEngineRoutingSettings: (aiEngine) => aiEngine,
  };
}

test('new settings default to device-only storage, local processing, and no recording consent', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const merged = mergeSettings({}, mergeOptions(defaults));
  assert.equal(merged.syncSettings.strictPrivacyMode, true);
  assert.equal('cloudProcessingOptIns' in merged.syncSettings, false);
  assert.deepEqual(merged.processingModes, {
    dictation: 'local',
    meetingTranscription: 'local',
    aiActions: 'local',
    summaries: 'local',
  });
  assert.equal(merged.recordingConsentGranted, false);
});

test('an existing explicit cloud-storage preference remains unchanged', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const merged = mergeSettings({
    syncSettings: { strictPrivacyMode: false },
    processingModes: {
      dictation: 'cloud',
      meetingTranscription: 'cloud',
      aiActions: 'local',
      summaries: 'cloud',
    },
  }, mergeOptions(defaults));
  assert.equal(merged.syncSettings.strictPrivacyMode, false);
  assert.equal(merged.processingModes.dictation, 'cloud');
  assert.equal(merged.processingModes.meetingTranscription, 'cloud');
  assert.equal(merged.processingModes.summaries, 'cloud');
});


test('a fixed on-device language migrates once into the shared speech language', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const migrated = mergeSettings({
    aiEngine: {
      sttStreamingProfile: 'nova3-multilingual',
      localSttLanguageMode: 'fixed',
      localSttLanguage: 'de',
    },
  }, mergeOptions(defaults));
  assert.equal(migrated.aiEngine.sttStreamingProfile, 'nova3-monolingual');
  assert.equal(migrated.aiEngine.sttNova3Language, 'de');
  assert.equal(migrated.aiEngine.sttSpeechSettingsVersion, 2);
  assert.equal(migrated.aiEngine.meetingLanguageMode, 'shared');

  // After migration the user's later choice of "detect automatically" sticks.
  const later = mergeSettings({
    aiEngine: {
      ...migrated.aiEngine,
      sttStreamingProfile: 'nova3-multilingual',
    },
  }, mergeOptions(defaults));
  assert.equal(later.aiEngine.sttStreamingProfile, 'nova3-multilingual');
});

test('a cloud single-language choice wins over the old on-device language', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const merged = mergeSettings({
    aiEngine: {
      sttStreamingProfile: 'nova3-monolingual',
      sttNova3Language: 'es',
      localSttLanguageMode: 'fixed',
      localSttLanguage: 'de',
    },
  }, mergeOptions(defaults));
  assert.equal(merged.aiEngine.sttNova3Language, 'es');
});

test('the old key-term list migrates into the dictionary once', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const migrated = mergeSettings({
    aiEngine: { sttKeyterms: ['Acme'], sttFluxKeyterms: ['Zed'] },
  }, mergeOptions(defaults));
  assert.deepEqual(migrated.aiEngine.sttDictionary, [
    { term: 'Acme', addedAt: null },
    { term: 'Zed', addedAt: null },
  ]);
  assert.deepEqual(migrated.aiEngine.sttKeyterms, ['Acme', 'Zed']);
  assert.deepEqual(migrated.aiEngine.sttFluxKeyterms, []);

  // Deleting a word later must not bring it back from the old lists.
  const later = mergeSettings({
    aiEngine: { ...migrated.aiEngine, sttDictionary: [{ term: 'Acme', addedAt: null }] },
  }, mergeOptions(defaults));
  assert.deepEqual(later.aiEngine.sttKeyterms, ['Acme']);
});

test('switching to PRO and back restores the own-key agent, summary and speech choices', () => {
  const { normalizeAiEngineRoutingSettings, applyAiEngineModeSelection } = require('./settingsStore');
  const keyMeta = {
    anthropic: { present: true, last4: '1111' },
    openai: { present: true, last4: '2222' },
    deepgram: { present: true, last4: '3333' },
  };
  const byok = normalizeAiEngineRoutingSettings({
    llmProvider: 'anthropic',
    llmModel: 'claude-sonnet-4-5',
    summaryProvider: 'openai',
    summaryModel: 'gpt-5-mini',
    sttProvider: 'openai',
    sttModel: 'whisper-1',
    sttTranscriptionMode: 'prerecorded',
  }, 'byok', keyMeta);

  const pro = normalizeAiEngineRoutingSettings(applyAiEngineModeSelection(byok, 'pro'), 'pro', keyMeta);
  assert.equal(pro.llmModel, 'hercules');
  assert.equal(pro.sttProvider, 'deepgram');

  // A PRO model picked while in PRO is remembered too.
  const proWithAtlas = normalizeAiEngineRoutingSettings({ ...pro, llmModel: 'atlas' }, 'pro', keyMeta);
  const back = normalizeAiEngineRoutingSettings(applyAiEngineModeSelection(proWithAtlas, 'byok'), 'byok', keyMeta);
  assert.equal(back.llmProvider, 'anthropic');
  assert.equal(back.llmModel, 'claude-sonnet-4-5');
  assert.equal(back.summaryProvider, 'openai');
  assert.equal(back.summaryModel, 'gpt-5-mini');
  assert.equal(back.sttProvider, 'openai');
  assert.equal(back.sttModel, 'whisper-1');

  const proAgain = normalizeAiEngineRoutingSettings(applyAiEngineModeSelection(back, 'pro'), 'pro', keyMeta);
  assert.equal(proAgain.llmModel, 'atlas');
});

test('leaving PRO without a remembered own-key choice does not keep a PRO alias as the model', () => {
  const { normalizeAiEngineRoutingSettings } = require('./settingsStore');
  const keyMeta = { openai: { present: true, last4: '2222' } };
  const legacyPro = { llmProvider: 'escribolt', llmModel: 'hercules', summaryProvider: 'escribolt', summaryModel: 'hercules' };
  const byok = normalizeAiEngineRoutingSettings(legacyPro, 'byok', keyMeta);
  assert.notEqual(byok.llmModel, 'hercules');
  assert.notEqual(byok.summaryModel, 'hercules');
});

test('old "Local" mode keeps what Cloud workflows really did: PRO when signed in, own keys when saved, else On this Mac', () => {
  const { migrateLocalModeCloudWorkflows } = require('./settingsStore');
  const base = () => ({
    mode: 'local',
    processingModes: { dictation: 'cloud', meetingTranscription: 'local', aiActions: 'cloud', summaries: 'local' },
    aiEngine: { llmProvider: 'openai', llmModel: 'gpt-5-mini', summaryProvider: 'openai', summaryModel: 'gpt-5-mini', apiKeys: {} },
  });

  const signedIn = base();
  assert.equal(migrateLocalModeCloudWorkflows(signedIn, { isSignedIn: true }), true);
  assert.equal(signedIn.mode, 'pro');
  assert.equal(signedIn.processingModes.dictation, 'cloud');
  assert.equal(signedIn.aiEngine.byokSelection.llmModel, 'gpt-5-mini');

  const withKey = base();
  withKey.aiEngine.apiKeys = { deepgram: { present: true, last4: '1234' } };
  assert.equal(migrateLocalModeCloudWorkflows(withKey, { isSignedIn: false }), true);
  assert.equal(withKey.mode, 'byok');
  assert.equal(withKey.processingModes.aiActions, 'cloud');

  const nothing = base();
  assert.equal(migrateLocalModeCloudWorkflows(nothing, { isSignedIn: false }), true);
  assert.equal(nothing.mode, 'local');
  assert.deepEqual(nothing.processingModes, { dictation: 'local', meetingTranscription: 'local', aiActions: 'local', summaries: 'local' });

  const allLocal = { ...base(), processingModes: { dictation: 'local', meetingTranscription: 'local', aiActions: 'local', summaries: 'local' } };
  assert.equal(migrateLocalModeCloudWorkflows(allLocal, { isSignedIn: true }), false);
  assert.equal(allLocal.mode, 'local');
});

test('once, device-only storage stops holding Cloud workflows back: those that never opted in become On this Mac', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const legacy = {
    processingModes: { dictation: 'cloud', meetingTranscription: 'cloud', aiActions: 'cloud', summaries: 'local' },
    syncSettings: { strictPrivacyMode: true, cloudProcessingOptIns: { dictation: true, meetingTranscription: false, aiActions: false } },
  };
  const merged = mergeSettings(legacy, mergeOptions(defaults));
  // What actually ran before is kept: only dictation had opted into the cloud.
  assert.deepEqual(merged.processingModes, { dictation: 'cloud', meetingTranscription: 'local', aiActions: 'local', summaries: 'local' });
  assert.equal('cloudProcessingOptIns' in merged.syncSettings, false);

  // Afterwards a Cloud choice sticks, even with device-only storage.
  const later = mergeSettings({ ...merged, processingModes: { ...merged.processingModes, aiActions: 'cloud' } }, mergeOptions(defaults));
  assert.equal(later.processingModes.aiActions, 'cloud');

  // With cloud storage, the old opt-ins never mattered, so nothing changes.
  const cloudStorage = mergeSettings({ ...legacy, syncSettings: { strictPrivacyMode: false, cloudProcessingOptIns: {} } }, mergeOptions(defaults));
  assert.equal(cloudStorage.processingModes.aiActions, 'cloud');
});

test('a new install starts on Qwen 3.5 and Whisper', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const merged = mergeSettings({}, mergeOptions(defaults));
  assert.equal(merged.model, 'qwen35');
  assert.equal(merged.localSttModel, 'whisper-turbo');
});

test('an existing install keeps Qwen 2.5, already on the Mac', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const merged = mergeSettings({ model: 'qwen', onboardingCompleted: true }, mergeOptions(defaults));
  assert.equal(merged.model, 'qwen');
  assert.equal(merged.localSttModel, 'whisper-turbo');
});

test('a saved Gemma choice moves to Qwen 3.5, since Gemma is no longer offered', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const merged = mergeSettings({ model: 'gemma', onboardingCompleted: true }, mergeOptions(defaults));
  assert.equal(merged.model, 'qwen35');
});

test('a saved model choice survives later merges, and an unknown one is repaired', () => {
  const defaults = createDefaultSettings({ openAiAgentModel: 'gpt-5-nano', defaultSyncIntervalMs: 300000 });
  const options = mergeOptions(defaults);
  const chosen = mergeSettings({ model: 'qwen35', localSttModel: 'parakeet-v3' }, options);
  assert.equal(chosen.model, 'qwen35');
  assert.equal(chosen.localSttModel, 'parakeet-v3');
  assert.equal(mergeSettings(chosen, options).localSttModel, 'parakeet-v3');
  const repaired = mergeSettings({ model: 'llama', localSttModel: 'nope' }, options);
  assert.equal(repaired.model, 'qwen');
  assert.equal(repaired.localSttModel, 'whisper-turbo');
});
