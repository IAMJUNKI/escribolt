const test = require('node:test');
const assert = require('node:assert/strict');
const {
  appNameFromExecutablePath,
  createInputMonitoringMonitor,
  resolveResponsibleAppName,
} = require('./inputMonitoringMonitor');
const { getShortcutsRuntimePayload } = require('../shortcuts/voiceShortcuts');

const quietLogger = { warn() {} };

function createFakeTimers() {
  const pending = [];
  let clock = 0;
  return {
    now: () => clock,
    setTimeoutFn: (fn, ms) => {
      const timer = { fn, at: clock + ms };
      pending.push(timer);
      return timer;
    },
    clearTimeoutFn: (timer) => {
      const index = pending.indexOf(timer);
      if (index >= 0) pending.splice(index, 1);
    },
    async advance(ms) {
      clock += ms;
      const due = pending.filter((timer) => timer.at <= clock);
      for (const timer of due) {
        pending.splice(pending.indexOf(timer), 1);
        await timer.fn();
      }
    },
    pendingCount: () => pending.length,
  };
}

test('appNameFromExecutablePath uses the outermost app bundle', () => {
  assert.equal(
    appNameFromExecutablePath('/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper'),
    'Visual Studio Code',
  );
  assert.equal(appNameFromExecutablePath('/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal'), 'Terminal');
  assert.equal(appNameFromExecutablePath('/bin/zsh'), '');
});

test('resolveResponsibleAppName walks up to the app that launched the dev build', () => {
  const ps = [
    '  1     0 /sbin/launchd',
    '635     1 /Applications/Visual Studio Code.app/Contents/MacOS/Electron',
    '1361  635 /Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)',
    '1368 1361 /bin/zsh',
    '25580 1368 npm',
    '25797 25580 node',
    '25798 25797 /Users/me/escribolt-app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron',
  ].join('\n');
  const name = resolveResponsibleAppName({
    pid: 25798,
    execPath: '/Users/me/escribolt-app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron',
    execFileSync: () => ps,
  });
  assert.equal(name, 'Visual Studio Code');
});

test('resolveResponsibleAppName returns empty when ps fails', () => {
  assert.equal(resolveResponsibleAppName({ execFileSync: () => { throw new Error('nope'); } }), '');
});

test('a denied check notifies once and names the app that needs the permission', async () => {
  const changes = [];
  const monitor = createInputMonitoringMonitor({
    platform: 'darwin',
    isPackaged: false,
    runPreflight: async () => ({ status: 'denied' }),
    resolveHostApp: () => 'Visual Studio Code',
    onChange: (state) => changes.push(state),
    logger: quietLogger,
  });
  await monitor.check();
  await monitor.check();
  assert.equal(changes.length, 1);
  assert.equal(changes[0].status, 'denied');
  assert.equal(changes[0].hostApp, 'Visual Studio Code');
  assert.equal(changes[0].isDevelopment, true);
});

test('packaged builds always ask for Escribolt itself', async () => {
  let resolved = false;
  const monitor = createInputMonitoringMonitor({
    platform: 'darwin',
    isPackaged: true,
    runPreflight: async () => ({ status: 'denied' }),
    resolveHostApp: () => { resolved = true; return 'Terminal'; },
    logger: quietLogger,
  });
  const state = await monitor.check();
  assert.equal(state.hostApp, 'Escribolt');
  assert.equal(state.isDevelopment, false);
  assert.equal(resolved, false);
});

test('watch polls until access is granted, then restarts the helper once', async () => {
  const timers = createFakeTimers();
  const statuses = ['denied', 'denied', 'denied', 'granted'];
  let granted = 0;
  const monitor = createInputMonitoringMonitor({
    platform: 'darwin',
    isPackaged: true,
    runPreflight: async () => ({ status: statuses.shift() || 'granted' }),
    onGranted: () => { granted += 1; },
    pollIntervalMs: 2000,
    logger: quietLogger,
    ...timers,
  });
  await monitor.check();
  await monitor.watch();
  assert.equal(monitor.getState().status, 'denied');
  await timers.advance(2000);
  assert.equal(monitor.getState().status, 'denied');
  await timers.advance(2000);
  assert.equal(monitor.getState().status, 'granted');
  assert.equal(granted, 1);
  assert.equal(timers.pendingCount(), 0);
});

test('watch stops polling after its window even if never granted', async () => {
  const timers = createFakeTimers();
  let checks = 0;
  const monitor = createInputMonitoringMonitor({
    platform: 'darwin',
    runPreflight: async () => { checks += 1; return { status: 'denied' }; },
    pollIntervalMs: 1000,
    pollWindowMs: 3000,
    logger: quietLogger,
    ...timers,
  });
  await monitor.watch();
  for (let i = 0; i < 6; i += 1) await timers.advance(1000);
  assert.equal(timers.pendingCount(), 0);
  assert.ok(checks <= 5, `expected polling to stop, ran ${checks} checks`);
});

test('recheckIfMissing only spawns a check while access is missing', async () => {
  let checks = 0;
  let status = 'granted';
  const monitor = createInputMonitoringMonitor({
    platform: 'darwin',
    runPreflight: async () => { checks += 1; return { status }; },
    logger: quietLogger,
  });
  await monitor.check();
  await monitor.recheckIfMissing();
  assert.equal(checks, 1);
  status = 'denied';
  await monitor.check();
  await monitor.recheckIfMissing();
  assert.equal(checks, 3);
});

test('Accessibility alone is enough, even when Input Monitoring is off', async () => {
  let preflights = 0;
  let trusted = true;
  const changes = [];
  const monitor = createInputMonitoringMonitor({
    platform: 'darwin',
    isAccessibilityTrusted: () => trusted,
    runPreflight: async () => { preflights += 1; return { status: 'denied' }; },
    onChange: (state) => changes.push(state.status),
    logger: quietLogger,
  });
  assert.equal((await monitor.check()).status, 'granted');
  assert.equal(preflights, 0);
  trusted = false;
  assert.equal((await monitor.check()).status, 'denied');
  assert.deepEqual(changes, ['granted', 'denied']);
});

test('a failed preflight is unknown, not denied', async () => {
  const monitor = createInputMonitoringMonitor({
    platform: 'darwin',
    runPreflight: async () => { throw new Error('helper missing'); },
    logger: quietLogger,
  });
  assert.equal((await monitor.check()).status, 'unknown');
});

test('other platforms never need Input Monitoring', async () => {
  let checks = 0;
  const monitor = createInputMonitoringMonitor({
    platform: 'win32',
    runPreflight: async () => { checks += 1; return { status: 'denied' }; },
  });
  assert.equal((await monitor.check()).status, 'granted');
  assert.equal(checks, 0);
});

test('the shortcut status stops saying enabled when Input Monitoring is missing', () => {
  const shortcuts = { dictationHoldPreset: 'fn_hold' };
  const denied = getShortcutsRuntimePayload({
    platform: 'darwin',
    shortcuts,
    fnKeyHelperAvailable: true,
    inputMonitoring: { status: 'denied', hostApp: 'Visual Studio Code', isDevelopment: true },
  });
  assert.equal(denied.capability.fnListenerAvailable, false);
  assert.equal(denied.capability.fnListenerReason, 'Needs Accessibility permission for Visual Studio Code.');
  assert.equal(denied.capability.inputMonitoring.status, 'denied');

  const granted = getShortcutsRuntimePayload({
    platform: 'darwin',
    shortcuts,
    fnKeyHelperAvailable: true,
    inputMonitoring: { status: 'granted', hostApp: 'Escribolt' },
  });
  assert.equal(granted.capability.fnListenerAvailable, true);

  const notUsingFn = getShortcutsRuntimePayload({
    platform: 'darwin',
    shortcuts: { dictationHoldPreset: 'right_option_hold' },
    fnKeyHelperAvailable: false,
    inputMonitoring: { status: 'denied' },
  });
  assert.equal(notUsingFn.capability.fnListenerReason, 'Disabled for current preset.');
});
