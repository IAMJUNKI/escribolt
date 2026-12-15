const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const {
  ALL_LOCAL_MODELS,
  DEFAULT_LOCAL_STT_MODEL_ID,
  LOCAL_LLM_MODELS,
  getLocalSttModel,
  isLanguageUnsupportedBySttModel,
} = require('./localModelCatalog');

test('every install starts on Whisper, and Gemma is no longer offered', () => {
  assert.equal(DEFAULT_LOCAL_STT_MODEL_ID, 'whisper-turbo');
  assert.equal(getLocalSttModel('nope').id, 'whisper-turbo');
  assert.deepEqual(LOCAL_LLM_MODELS.map((model) => model.id), ['qwen35', 'qwen']);
});

test('only Parakeet flags languages it cannot transcribe', () => {
  assert.equal(isLanguageUnsupportedBySttModel('parakeet-v3', 'ja'), true);
  assert.equal(isLanguageUnsupportedBySttModel('parakeet-v3', 'es'), false);
  assert.equal(isLanguageUnsupportedBySttModel('parakeet-v3', 'auto'), false);
  assert.equal(isLanguageUnsupportedBySttModel('whisper-turbo', 'ja'), false);
});

test('every catalog model is one the backend may download and remove', () => {
  const backendSource = fs.readFileSync(path.join(__dirname, '../../../backend/local_models.py'), 'utf8');
  for (const model of ALL_LOCAL_MODELS) {
    assert.match(backendSource, new RegExp(`"${model.id}": \\{"kind": "${model.kind}", "repo": "${model.path.replace(/[.]/g, '\\.')}"`), model.id);
  }
});
