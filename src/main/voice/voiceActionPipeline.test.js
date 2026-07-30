const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getFinalStreamingTranscript,
} = require('./voiceActionPipeline');

test('streaming transcript keeps fallback finals when indexed turns are also present', () => {
  const turnTranscripts = new Map([
    [2, 'this is the later minute'],
  ]);
  const fallbackTranscripts = [
    'this is the first minute',
    'this is the later minute',
  ];

  assert.equal(
    getFinalStreamingTranscript(turnTranscripts, fallbackTranscripts),
    'this is the first minute this is the later minute',
  );
});

test('streaming transcript appends missing indexed turns without duplicating fallback finals', () => {
  const turnTranscripts = new Map([
    [0, 'first indexed turn'],
    [1, 'second indexed turn'],
  ]);
  const fallbackTranscripts = [
    'first indexed turn',
  ];

  assert.equal(
    getFinalStreamingTranscript(turnTranscripts, fallbackTranscripts),
    'first indexed turn second indexed turn',
  );
});

test('streaming transcript still falls back to provisional text when no finals exist', () => {
  assert.equal(
    getFinalStreamingTranscript(new Map(), [], 'partial live text'),
    'partial live text',
  );
});
