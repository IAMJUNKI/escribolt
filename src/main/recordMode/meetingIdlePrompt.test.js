const test = require('node:test');
const assert = require('node:assert/strict');
const { IDLE_PROMPT_EVENT, createMeetingIdlePrompt } = require('./meetingIdlePrompt');

function setup() {
  const sent = [];
  const stopped = [];
  const timers = [];
  const prompt = createMeetingIdlePrompt({
    sendToWidget: (channel, payload) => sent.push([channel, payload]),
    stopMeeting: (info) => stopped.push(info),
    now: () => 1000,
    setTimeoutFn: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimeoutFn: (timer) => { if (timer) timer.cleared = true; },
    logger: { log() {}, warn() {} },
  });
  return { prompt, sent, stopped, timers };
}

test('a long silence asks in the widget and stops the meeting after 2 minutes without an answer', () => {
  const { prompt, sent, stopped, timers } = setup();
  prompt.show({ recordingId: 'r1', silentSeconds: 600 });
  assert.deepEqual(sent[0], [IDLE_PROMPT_EVENT, { visible: true, recordingId: 'r1', silentSeconds: 600, stopsAt: 121000 }]);
  assert.equal(timers[0].ms, 120000);
  timers[0].fn();
  assert.deepEqual(stopped, [{ recordingId: 'r1', reason: 'idle' }]);
  assert.deepEqual(sent[1], [IDLE_PROMPT_EVENT, { visible: false }]);
});

test('"Keep recording" hides it, re-arms the silence check, and nothing is stopped', () => {
  const { prompt, stopped, timers } = setup();
  let rearmed = 0;
  prompt.show({ recordingId: 'r1', silentSeconds: 600, onKeep: () => { rearmed += 1; } });
  prompt.keep();
  assert.equal(rearmed, 1);
  assert.equal(timers[0].cleared, true);
  assert.equal(prompt.isVisible(), false);
  assert.deepEqual(stopped, []);
});

test('sound coming back hides the question', () => {
  const { prompt, timers, stopped } = setup();
  prompt.show({ recordingId: 'r1', silentSeconds: 600 });
  prompt.hide();
  timers[0].fn();
  assert.deepEqual(stopped, [], 'a cleared countdown never stops the meeting');
});
