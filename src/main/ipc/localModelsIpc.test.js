const assert = require('node:assert/strict');
const test = require('node:test');

const { cancelLocalModelDownload, deleteLocalModel, downloadLocalModel, listLocalModels } = require('./localModelsIpc');

const settings = { model: 'qwen35', localSttModel: 'parakeet-v3' };

test('the list joins catalog trade-offs with what is on disk and what is selected', async () => {
  const payload = await listLocalModels({
    getSettings: () => settings,
    postToBackendAsync: async (urlPath) => {
      assert.equal(urlPath, '/runtime/local-models');
      return {
        status: 'ok',
        models: [
          { id: 'parakeet-v3', downloaded: false, sizeOnDiskBytes: 1000, download: { status: 'downloading', downloadedBytes: 1000, totalBytes: 2509044141 } },
          { id: 'whisper-turbo', downloaded: true, sizeOnDiskBytes: 464282421, download: null },
        ],
      };
    },
  });
  assert.equal(payload.status, 'success');
  const parakeet = payload.stt.find((model) => model.id === 'parakeet-v3');
  const whisper = payload.stt.find((model) => model.id === 'whisper-turbo');
  assert.equal(parakeet.selected, true);
  assert.equal(parakeet.downloaded, false);
  assert.equal(parakeet.download.status, 'downloading');
  assert.equal(whisper.selected, false);
  assert.equal(whisper.downloaded, true);
  assert.ok(parakeet.stats.some((stat) => stat.label === 'Languages'));
  assert.equal(payload.llm.find((model) => model.id === 'qwen35').selected, true);
});

test('when the engine is down, the list still shows the catalog with unknown disk state', async () => {
  const payload = await listLocalModels({
    getSettings: () => settings,
    postToBackendAsync: async () => { throw new Error('ECONNREFUSED'); },
    logger: { warn() {} },
  });
  assert.equal(payload.status, 'error');
  assert.equal(payload.stt.length, 2);
  assert.equal(payload.stt[0].downloaded, null);
});

test('the model in use cannot be removed', async () => {
  let called = false;
  const result = await deleteLocalModel({ id: 'parakeet-v3' }, {
    getSettings: () => settings,
    postToBackendAsync: async () => { called = true; return { status: 'ok' }; },
  });
  assert.equal(result.status, 'error');
  assert.match(result.message, /in use/);
  assert.equal(called, false);
});

test('a model not in use is removed and the freed space reported', async () => {
  const result = await deleteLocalModel({ id: 'whisper-turbo' }, {
    getSettings: () => settings,
    postToBackendAsync: async (urlPath, body) => {
      assert.equal(urlPath, '/runtime/local-models/delete');
      assert.deepEqual(body, { id: 'whisper-turbo' });
      return { status: 'ok', freedBytes: 464282421 };
    },
  });
  assert.deepEqual(result, { status: 'success', freedBytes: 464282421 });
});

test('unknown ids never reach the backend', async () => {
  const postToBackendAsync = async () => { throw new Error('should not be called'); };
  assert.equal((await downloadLocalModel({ id: '../etc' }, { postToBackendAsync })).status, 'error');
  assert.equal((await deleteLocalModel({ id: '../etc' }, { getSettings: () => settings, postToBackendAsync })).status, 'error');
});

test('Parakeet is flagged when the picked speech language is one it cannot transcribe', async () => {
  const japanese = { ...settings, aiEngine: { sttStreamingProfile: 'nova3-monolingual', sttNova3Language: 'ja' } };
  const payload = await listLocalModels({
    getSettings: () => japanese,
    postToBackendAsync: async () => ({ status: 'ok', models: [] }),
  });
  assert.equal(payload.stt.find((model) => model.id === 'parakeet-v3').unsupportedLanguage, 'ja');
  assert.equal(payload.stt.find((model) => model.id === 'whisper-turbo').unsupportedLanguage, null);
});

test('a retired model still on disk is listed as a leftover that can be removed, never offered', async () => {
  const payload = await listLocalModels({
    getSettings: () => settings,
    postToBackendAsync: async () => ({
      status: 'ok',
      models: [{ id: 'gemma', downloaded: true, sizeOnDiskBytes: 8068027339, retired: true }],
    }),
  });
  assert.deepEqual(payload.llm.map((model) => model.id), ['qwen35', 'qwen']);
  assert.deepEqual(payload.leftovers.map((model) => [model.id, model.sizeOnDiskBytes]), [['gemma', 8068027339]]);

  const calls = [];
  const removed = await deleteLocalModel({ id: 'gemma' }, {
    getSettings: () => settings,
    postToBackendAsync: async (urlPath, body) => { calls.push([urlPath, body]); return { status: 'ok', freedBytes: 8068027339 }; },
  });
  assert.equal(removed.status, 'success');
  assert.deepEqual(calls, [['/runtime/local-models/delete', { id: 'gemma' }]]);
  assert.equal((await downloadLocalModel({ id: 'gemma' }, { postToBackendAsync: async () => ({ status: 'ok' }) })).status, 'error');
});

test('stopping a download asks the backend to cancel it and reports the space freed', async () => {
  const posts = [];
  const postToBackendAsync = async (path, body) => {
    posts.push([path, body]);
    return { status: 'ok', cancelled: true, freedBytes: 1200 };
  };
  const result = await cancelLocalModelDownload({ id: 'qwen35' }, { postToBackendAsync });
  assert.deepEqual(posts, [['/runtime/local-models/cancel', { id: 'qwen35' }]]);
  assert.deepEqual(result, { status: 'success', cancelled: true, freedBytes: 1200 });

  const unknown = await cancelLocalModelDownload({ id: 'gemma' }, { postToBackendAsync });
  assert.equal(unknown.status, 'error');
  assert.equal(posts.length, 1);
});
