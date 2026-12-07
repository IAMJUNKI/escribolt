const assert = require('node:assert/strict');
const test = require('node:test');
const {
  MeetingPromptStateMachine,
  classifyMicProcess,
  detectMeetingFromMicState,
} = require('./meetingDetection');

function micState(...processes) {
  return { active: processes.length > 0, processes };
}

const ZOOM = { pid: 10, bundleId: 'us.zoom.xos', appPid: 10, appName: 'zoom.us', appBundleId: 'us.zoom.xos' };
const CHROME = {
  pid: 21,
  bundleId: 'com.google.Chrome.helper',
  appPid: 20,
  appName: 'Google Chrome',
  appBundleId: 'com.google.Chrome',
};

test('classifies dedicated call apps by bundle id', () => {
  assert.deepEqual(classifyMicProcess(ZOOM), {
    kind: 'app',
    provider: 'zoom',
    providerLabel: 'Zoom',
    bundleId: 'us.zoom.xos',
  });
  assert.equal(classifyMicProcess({ appBundleId: 'com.microsoft.teams2' }).provider, 'teams');
  assert.equal(classifyMicProcess({ appBundleId: 'com.tinyspeck.slackmacgap' }).providerLabel, 'Slack');
});

test('classifies browsers and names the browser app', () => {
  const match = classifyMicProcess(CHROME);
  assert.equal(match.kind, 'browser');
  assert.equal(match.provider, 'browser');
  assert.equal(match.providerLabel, 'Google Chrome');
});

test('falls back to the helper process bundle id when the owning app is unknown', () => {
  const match = classifyMicProcess({ pid: 5, bundleId: 'com.google.Chrome.helper', appBundleId: '', appName: '' });
  assert.equal(match.kind, 'browser');
  assert.equal(match.providerLabel, 'Google Chrome');
});

test('ignores apps that are not call apps or browsers', () => {
  assert.equal(classifyMicProcess({ appBundleId: 'com.apple.VoiceMemos' }), null);
  assert.equal(classifyMicProcess({ appBundleId: 'com.microsoft.teamsfoo' }), null);
  assert.equal(classifyMicProcess({}), null);
});

test('detects no meeting when the microphone is idle or used by other apps', () => {
  assert.equal(detectMeetingFromMicState(micState()), null);
  assert.equal(detectMeetingFromMicState(micState({ appBundleId: 'com.apple.VoiceMemos' })), null);
  assert.equal(detectMeetingFromMicState(undefined), null);
});

test('prefers a call app over a browser and builds a stable key', () => {
  const meeting = detectMeetingFromMicState(micState(CHROME, ZOOM));
  assert.equal(meeting.provider, 'zoom');
  assert.equal(meeting.key, 'zoom:us-zoom-xos');
  assert.equal(meeting.source, 'microphone');

  const browserMeeting = detectMeetingFromMicState(micState(CHROME));
  assert.equal(browserMeeting.key, 'browser:com-google-chrome');
  assert.equal(browserMeeting.providerLabel, 'Google Chrome');
});

function createMachine() {
  return new MeetingPromptStateMachine({ stabilityMs: 5000, vanishMs: 6000, rearmMs: 60000 });
}

const MEETING = { key: 'zoom:us-zoom-xos', provider: 'zoom', providerLabel: 'Zoom' };

test('shows the prompt only after the meeting is stable', () => {
  const machine = createMachine();
  assert.equal(machine.update({ meeting: MEETING, nowMs: 0 }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 4000 }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 5000 }).visible, true);
});

test('short microphone use never prompts', () => {
  const machine = createMachine();
  machine.update({ meeting: MEETING, nowMs: 0 });
  machine.update({ meeting: null, nowMs: 3000 });
  assert.equal(machine.update({ meeting: MEETING, nowMs: 4000 }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 8000 }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 9000 }).visible, true);
});

test('hides the prompt once the meeting has been gone for the vanish window', () => {
  const machine = createMachine();
  machine.update({ meeting: MEETING, nowMs: 0 });
  machine.update({ meeting: MEETING, nowMs: 5000 });
  assert.equal(machine.update({ meeting: null, nowMs: 8000 }).visible, true);
  assert.equal(machine.update({ meeting: null, nowMs: 11000 }).visible, false);
});

test('a dismissed meeting stays quiet for the rest of the call', () => {
  const machine = createMachine();
  machine.update({ meeting: MEETING, nowMs: 0 });
  machine.update({ meeting: MEETING, nowMs: 5000 });
  assert.equal(machine.dismiss(MEETING.key, 6000).visible, false);
  for (let now = 7000; now <= 200000; now += 1000) {
    assert.equal(machine.update({ meeting: MEETING, nowMs: now }).visible, false);
  }
});

test('a dismissed meeting can prompt again after the app was off the microphone long enough', () => {
  const machine = createMachine();
  machine.update({ meeting: MEETING, nowMs: 0 });
  machine.update({ meeting: MEETING, nowMs: 5000 });
  machine.dismiss(MEETING.key, 6000);
  machine.update({ meeting: MEETING, nowMs: 10000 });

  // Back after 30 seconds: still the same call.
  machine.update({ meeting: null, nowMs: 11000 });
  assert.equal(machine.update({ meeting: MEETING, nowMs: 40000 }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 46000 }).visible, false);

  // Back after more than a minute: a new call.
  machine.update({ meeting: null, nowMs: 47000 });
  assert.equal(machine.update({ meeting: MEETING, nowMs: 110000 }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 115000 }).visible, true);
});

test('busy hides the prompt without dismissing the meeting', () => {
  const machine = createMachine();
  machine.update({ meeting: MEETING, nowMs: 0 });
  machine.update({ meeting: MEETING, nowMs: 5000 });
  assert.equal(machine.update({ meeting: MEETING, nowMs: 6000, busy: true }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 7000 }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 12000 }).visible, true);
});

test('a call that was being recorded does not prompt when recording stops', () => {
  const machine = createMachine();
  machine.update({ meeting: MEETING, nowMs: 0, busy: true, recording: true });
  machine.update({ meeting: MEETING, nowMs: 30000, busy: true, recording: true });
  assert.equal(machine.update({ meeting: MEETING, nowMs: 31000 }).visible, false);
  assert.equal(machine.update({ meeting: MEETING, nowMs: 40000 }).visible, false);
});

test('disabling hides the prompt', () => {
  const machine = createMachine();
  machine.update({ meeting: MEETING, nowMs: 0 });
  machine.update({ meeting: MEETING, nowMs: 5000 });
  assert.equal(machine.update({ meeting: MEETING, nowMs: 6000, enabled: false }).visible, false);
});

test('suppress without a key is a no-op and hide clears the prompt', () => {
  const machine = createMachine();
  machine.update({ meeting: MEETING, nowMs: 0 });
  machine.update({ meeting: MEETING, nowMs: 5000 });
  assert.equal(machine.suppress('').visible, true);
  machine.hide();
  assert.equal(machine.snapshot().visible, false);
});
