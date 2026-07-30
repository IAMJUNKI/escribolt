const assert = require('node:assert/strict');
const test = require('node:test');

const {
  consumePendingDashboardRecordModeCommand,
} = require('./recordModeIpc');

test('dashboard can consume a pending record mode command', () => {
  const dashboardWebContents = {};
  const command = { action: 'start', preapproved: true };
  let pendingCommand = command;
  let ready = false;
  let clearedTimer = false;

  const result = consumePendingDashboardRecordModeCommand(
    { sender: dashboardWebContents },
    {
      getDashboardWindow: () => ({
        isDestroyed: () => false,
        webContents: dashboardWebContents,
      }),
      setDashboardRecordModeCommandReady: (nextReady) => {
        ready = nextReady;
      },
      getPendingDashboardRecordModeCommand: () => pendingCommand,
      setPendingDashboardRecordModeCommand: (nextCommand) => {
        pendingCommand = nextCommand;
      },
      clearPendingDashboardRecordModeCommandTimer: () => {
        clearedTimer = true;
      },
    },
  );

  assert.deepEqual(result, {
    status: 'success',
    command,
  });
  assert.equal(ready, true);
  assert.equal(pendingCommand, null);
  assert.equal(clearedTimer, true);
});

test('non-dashboard sender cannot consume a pending record mode command', () => {
  const dashboardWebContents = {};
  const command = { action: 'start', preapproved: true };
  let pendingCommand = command;

  const result = consumePendingDashboardRecordModeCommand(
    { sender: {} },
    {
      getDashboardWindow: () => ({
        isDestroyed: () => false,
        webContents: dashboardWebContents,
      }),
      getPendingDashboardRecordModeCommand: () => pendingCommand,
      setPendingDashboardRecordModeCommand: (nextCommand) => {
        pendingCommand = nextCommand;
      },
    },
  );

  assert.deepEqual(result, {
    status: 'ignored',
    command: null,
  });
  assert.equal(pendingCommand, command);
});

