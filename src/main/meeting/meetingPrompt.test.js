const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  MeetingPromptStateMachine,
  detectMeetingFromMicState,
} = require('../../../public/meetingDetection');
const {
  createMeetingPromptController,
  requestMeetingPromptPermissions,
} = require('./meetingPrompt');
const {
  createMicActivityWatcher,
  parseMicActivityLine,
  probeMicActivityHelper,
} = require('./micActivityHelper');

const quietLogger = { warn() {}, log() {} };
const ZOOM = { pid: 10, bundleId: 'us.zoom.xos', appPid: 10, appName: 'zoom.us', appBundleId: 'us.zoom.xos' };

function micLine(...processes) {
  return `${JSON.stringify({ type: 'mic', active: processes.length > 0, processes })}\n`;
}

function createFakeSpawn() {
  const children = [];
  const spawn = (command, args) => {
    const child = new EventEmitter();
    child.command = command;
    child.args = args;
    child.stdout = new EventEmitter();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
    };
    children.push(child);
    return child;
  };
  return { spawn, children };
}

function createFakeClock() {
  let clock = 0;
  let nextId = 1;
  const timers = new Map();
  const add = (fn, ms, repeat) => {
    const id = nextId;
    nextId += 1;
    timers.set(id, { fn, ms, repeat, at: clock + ms });
    return id;
  };
  return {
    now: () => clock,
    setTimeoutFn: (fn, ms) => add(fn, ms, false),
    setIntervalFn: (fn, ms) => add(fn, ms, true),
    clearFn: (id) => {
      timers.delete(id);
    },
    activeTimers: () => timers.size,
    advance(ms) {
      const end = clock + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, timer] = due;
        clock = timer.at;
        if (timer.repeat) {
          timer.at += timer.ms;
        } else {
          timers.delete(id);
        }
        timer.fn();
      }
      clock = end;
    },
  };
}

test('parseMicActivityLine reads status and mic events and ignores junk', () => {
  assert.deepEqual(parseMicActivityLine('{"type":"status","status":"ready"}'), {
    type: 'status',
    status: 'ready',
    message: '',
  });
  const mic = parseMicActivityLine(micLine(ZOOM));
  assert.equal(mic.active, true);
  assert.deepEqual(mic.processes, [ZOOM]);
  assert.equal(parseMicActivityLine('not json'), null);
  assert.equal(parseMicActivityLine('{"type":"other"}'), null);
  assert.equal(parseMicActivityLine(''), null);
});

test('watcher passes the app pid to ignore and reports state across chunk boundaries', () => {
  const { spawn, children } = createFakeSpawn();
  const states = [];
  const watcher = createMicActivityWatcher({
    platform: 'darwin',
    resolveHelperPath: () => '/helper',
    spawn,
    ignorePid: 4242,
    onState: (state) => states.push(state),
    logger: quietLogger,
  });
  watcher.start();
  assert.deepEqual(children[0].args, ['--ignore-pid', '4242']);

  const line = micLine(ZOOM);
  children[0].stdout.emit('data', line.slice(0, 20));
  assert.equal(states.length, 0);
  children[0].stdout.emit('data', line.slice(20));
  assert.equal(states.length, 1);
  assert.equal(states[0].active, true);

  watcher.stop();
  assert.equal(children[0].killed, true);
  assert.equal(watcher.getState().active, false);
});

test('watcher restarts a crashed helper, clears stale state, then gives up', () => {
  const { spawn, children } = createFakeSpawn();
  const clock = createFakeClock();
  const states = [];
  const unavailable = [];
  const watcher = createMicActivityWatcher({
    platform: 'darwin',
    resolveHelperPath: () => '/helper',
    spawn,
    onState: (state) => states.push(state),
    onUnavailable: (info) => unavailable.push(info),
    logger: quietLogger,
    restartDelayMs: 2000,
    maxRestarts: 2,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearFn,
  });
  watcher.start();
  children[0].stdout.emit('data', micLine(ZOOM));
  children[0].emit('exit', 1);
  assert.equal(states[states.length - 1].active, false);

  clock.advance(2000);
  assert.equal(children.length, 2);
  children[1].emit('exit', 1);
  clock.advance(2000);
  assert.equal(children.length, 3);
  children[2].emit('exit', 1);
  clock.advance(2000);
  assert.equal(children.length, 3);
  assert.equal(unavailable.length, 1);
  assert.equal(watcher.isRunning(), false);
});

test('watcher reports a missing helper binary and an unsupported macOS', () => {
  const missing = [];
  createMicActivityWatcher({
    platform: 'darwin',
    resolveHelperPath: () => '',
    onUnavailable: (info) => missing.push(info),
    logger: quietLogger,
  }).start();
  assert.equal(missing[0].reason, 'missing');

  const { spawn, children } = createFakeSpawn();
  const unsupported = [];
  createMicActivityWatcher({
    platform: 'darwin',
    resolveHelperPath: () => '/helper',
    spawn,
    onUnavailable: (info) => unsupported.push(info),
    logger: quietLogger,
  }).start();
  children[0].stdout.emit('data', '{"type":"status","status":"unsupported","message":"needs macOS 14"}\n');
  assert.deepEqual(unsupported, [{ reason: 'unsupported', message: 'needs macOS 14' }]);
});

test('probe maps helper output to ready, unsupported, missing and error', async () => {
  const run = (output) => {
    const { spawn, children } = createFakeSpawn();
    const promise = probeMicActivityHelper({ platform: 'darwin', resolveHelperPath: () => '/helper', spawn });
    children[0].stdout.emit('data', output);
    children[0].emit('exit', 0);
    return promise;
  };
  assert.equal((await run('{"type":"status","status":"ready"}\n')).status, 'ready');
  assert.equal((await run('{"type":"status","status":"unsupported","message":"old"}\n')).status, 'unsupported');
  assert.equal((await run('')).status, 'error');
  assert.equal((await probeMicActivityHelper({ platform: 'darwin', resolveHelperPath: () => '' })).status, 'missing');
  assert.equal((await probeMicActivityHelper({ platform: 'win32' })).status, 'unsupported');
});

test('requestMeetingPromptPermissions enables only when the helper is ready', async () => {
  const disabledCalls = [];
  const ok = await requestMeetingPromptPermissions({
    platform: 'darwin',
    probeMicActivityHelper: async () => ({ status: 'ready', message: '' }),
    setDetectionDisabled: (value) => disabledCalls.push(value),
  });
  assert.equal(ok.canEnable, true);
  assert.equal(ok.status, 'success');
  assert.deepEqual(disabledCalls, [false]);

  const old = await requestMeetingPromptPermissions({
    platform: 'darwin',
    probeMicActivityHelper: async () => ({ status: 'unsupported', message: 'needs macOS 14' }),
  });
  assert.deepEqual([old.canEnable, old.status, old.message], [false, 'unsupported-platform', 'needs macOS 14']);

  const other = await requestMeetingPromptPermissions({ platform: 'win32' });
  assert.equal(other.canEnable, false);
});

function createHarness({ settings: initialSettings } = {}) {
  const clock = createFakeClock();
  const sent = [];
  const harness = {
    clock,
    sent,
    settings: initialSettings || { meetingPromptEnabled: true, meetingPromptConsentGranted: true },
    recording: false,
    dictating: false,
    recordStarts: 0,
    shown: 0,
    watcher: null,
  };
  const mainWindow = {
    isDestroyed: () => false,
    showInactive: () => {
      harness.shown += 1;
    },
    webContents: { send: (channel, payload) => sent.push({ channel, payload }) },
  };
  harness.controller = createMeetingPromptController({
    platform: 'darwin',
    getSettings: () => harness.settings,
    getMainWindow: () => mainWindow,
    isRecordModeBusy: () => harness.recording,
    isDictationBusy: () => harness.dictating,
    detectMeetingFromMicState,
    meetingPromptState: new MeetingPromptStateMachine({ stabilityMs: 5000, vanishMs: 6000, rearmMs: 60000 }),
    startRecordModeFromTray: () => {
      harness.recordStarts += 1;
    },
    createMicActivityWatcher: (options) => {
      harness.watcher = { options, started: 0, stopped: 0 };
      return {
        start: () => {
          harness.watcher.started += 1;
        },
        stop: () => {
          harness.watcher.stopped += 1;
        },
      };
    },
    displayMs: 12000,
    logger: quietLogger,
    now: clock.now,
    setIntervalFn: clock.setIntervalFn,
    clearIntervalFn: clock.clearFn,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearFn,
  });
  harness.mic = (...processes) => harness.watcher.options.onState({ active: processes.length > 0, processes });
  harness.lastPayload = () => sent[sent.length - 1].payload;
  return harness;
}

test('controller shows the prompt after a call app holds the mic for five seconds', () => {
  const h = createHarness();
  h.controller.applyMeetingPromptWatcherState();
  assert.equal(h.watcher.started, 1);
  assert.equal(h.clock.activeTimers(), 0);

  h.mic(ZOOM);
  h.clock.advance(4000);
  assert.equal(h.controller.getMeetingPromptVisible(), false);
  h.clock.advance(1000);
  assert.equal(h.controller.getMeetingPromptVisible(), true);
  assert.equal(h.shown, 1);
  assert.equal(h.lastPayload().visible, true);
  assert.equal(h.lastPayload().meeting.provider, 'zoom');
  assert.equal(h.lastPayload().durationMs, 12000);
});

test('controller ignores short mic use and stops ticking when idle', () => {
  const h = createHarness();
  h.controller.applyMeetingPromptWatcherState();
  h.mic(ZOOM);
  h.clock.advance(3000);
  h.mic();
  assert.equal(h.clock.activeTimers(), 0);
  h.clock.advance(60000);
  assert.equal(h.controller.getMeetingPromptVisible(), false);
  assert.equal(h.sent.length, 0);
});

test('controller auto-dismisses, stays quiet for the rest of the call, and re-arms for the next one', () => {
  const h = createHarness();
  h.controller.applyMeetingPromptWatcherState();
  h.mic(ZOOM);
  h.clock.advance(5000);
  assert.equal(h.controller.getMeetingPromptVisible(), true);
  h.clock.advance(12000);
  assert.equal(h.controller.getMeetingPromptVisible(), false);
  h.clock.advance(600000);
  assert.equal(h.controller.getMeetingPromptVisible(), false);

  h.mic();
  h.clock.advance(90000);
  h.mic(ZOOM);
  h.clock.advance(5000);
  assert.equal(h.controller.getMeetingPromptVisible(), true);
});

test('controller dismiss and start-recording both hide the prompt', () => {
  const h = createHarness();
  h.controller.applyMeetingPromptWatcherState();
  h.mic(ZOOM);
  h.clock.advance(5000);
  h.controller.dismissMeetingPrompt('');
  assert.equal(h.controller.getMeetingPromptVisible(), false);
  assert.equal(h.lastPayload().visible, false);

  h.mic();
  h.clock.advance(90000);
  h.mic(ZOOM);
  h.clock.advance(5000);
  assert.equal(h.controller.getMeetingPromptVisible(), true);
  h.controller.startRecordingFromMeetingPrompt('');
  assert.equal(h.recordStarts, 1);
  assert.equal(h.controller.getMeetingPromptVisible(), false);
  h.clock.advance(30000);
  assert.equal(h.controller.getMeetingPromptVisible(), false);
});

test('controller does not prompt while recording or dictating', () => {
  const h = createHarness();
  h.controller.applyMeetingPromptWatcherState();
  h.recording = true;
  h.mic(ZOOM);
  h.clock.advance(20000);
  assert.equal(h.controller.getMeetingPromptVisible(), false);
  h.recording = false;
  h.clock.advance(20000);
  assert.equal(h.controller.getMeetingPromptVisible(), false);

  const d = createHarness();
  d.controller.applyMeetingPromptWatcherState();
  d.dictating = true;
  d.mic(ZOOM);
  d.clock.advance(20000);
  assert.equal(d.controller.getMeetingPromptVisible(), false);
  d.dictating = false;
  // The stability window starts on the first check after dictation ends.
  d.clock.advance(6000);
  assert.equal(d.controller.getMeetingPromptVisible(), true);
});

test('controller hides the prompt when the call ends before the user reacts', () => {
  const h = createHarness();
  h.controller.applyMeetingPromptWatcherState();
  h.mic(ZOOM);
  h.clock.advance(5000);
  h.mic();
  h.clock.advance(5000);
  assert.equal(h.controller.getMeetingPromptVisible(), true);
  h.clock.advance(1000);
  assert.equal(h.controller.getMeetingPromptVisible(), false);
  assert.equal(h.clock.activeTimers(), 0);
});

test('controller stays off when the setting is disabled and stops when it is turned off', () => {
  const h = createHarness({ settings: { meetingPromptEnabled: false, meetingPromptConsentGranted: false } });
  h.controller.applyMeetingPromptWatcherState();
  assert.equal(h.watcher, null);

  h.settings = { meetingPromptEnabled: true, meetingPromptConsentGranted: true };
  h.controller.applyMeetingPromptWatcherState();
  h.mic(ZOOM);
  h.clock.advance(5000);
  assert.equal(h.controller.getMeetingPromptVisible(), true);

  h.settings = { meetingPromptEnabled: false, meetingPromptConsentGranted: false };
  h.controller.applyMeetingPromptWatcherState();
  assert.equal(h.watcher.stopped, 1);
  assert.equal(h.controller.getMeetingPromptVisible(), false);
  assert.equal(h.clock.activeTimers(), 0);
});

test('controller disables detection when the helper is unavailable', () => {
  const h = createHarness();
  h.controller.applyMeetingPromptWatcherState();
  h.watcher.options.onUnavailable({ reason: 'missing', message: 'not found' });
  assert.equal(h.controller.getMeetingPromptDetectionDisabled(), true);
  assert.equal(h.controller.isMeetingPromptSettingEnabled(), false);
});

test('controller moves the widget to the active display before showing the prompt', () => {
  const order = [];
  const clock = createFakeClock();
  let watcherOptions = null;
  const controller = createMeetingPromptController({
    platform: 'darwin',
    getSettings: () => ({ meetingPromptEnabled: true, meetingPromptConsentGranted: true }),
    getMainWindow: () => ({
      isDestroyed: () => false,
      showInactive: () => order.push('show'),
      webContents: { send: () => {} },
    }),
    moveMainWidgetToActiveDisplay: () => order.push('move'),
    detectMeetingFromMicState,
    meetingPromptState: new MeetingPromptStateMachine({ stabilityMs: 2500 }),
    createMicActivityWatcher: (options) => {
      watcherOptions = options;
      return { start() {}, stop() {} };
    },
    logger: quietLogger,
    now: clock.now,
    setIntervalFn: clock.setIntervalFn,
    clearIntervalFn: clock.clearFn,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearFn,
  });
  controller.applyMeetingPromptWatcherState();
  watcherOptions.onState({ active: true, processes: [ZOOM] });
  clock.advance(2500);
  assert.deepEqual(order, ['move', 'show']);
});
