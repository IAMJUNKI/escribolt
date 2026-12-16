const assert = require('node:assert/strict');
const test = require('node:test');

const { generateRecordingSummary } = require('./recordingsIpc');

test('a streamed summary forwards the local model loading progress for that recording', async () => {
  const sent = [];
  const result = await generateRecordingSummary({ id: 'rec-1', stream: true }, {
    getRecordingById: () => ({ id: 'rec-1', transcript: 'We agreed to ship on Friday.' }),
    executeRecordingSummary: async ({ onChunk, onProgress }) => {
      onProgress({ step: 'model-setup', stage: 'loading-model', message: 'Loading', estimatedMs: 4000 });
      onChunk('Ship Friday.');
      return 'Ship Friday.';
    },
    updateRecordingSummary: (id, summary) => ({ id, summary }),
    sendSummaryChunk: () => {},
    sendSummaryProgress: (progress) => sent.push(progress),
  });
  assert.equal(result.status, 'success');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].recordingId, 'rec-1');
  assert.equal(sent[0].stage, 'loading-model');
  assert.equal(sent[0].estimatedMs, 4000);
  assert.ok(Number.isFinite(sent[0].startedAt));
});
