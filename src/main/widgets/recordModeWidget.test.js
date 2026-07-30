const assert = require('node:assert/strict');
const test = require('node:test');

const {
  flushPendingDashboardRecordModeCommand,
  sendRecordModeCommandToDashboard,
} = require('./recordModeWidget');

function createLoadingDashboardWindow() {
  const sent = [];
  return {
    sent,
    isDestroyed: () => false,
    webContents: {
      isLoading: () => true,
      send: (channel, payload) => {
        sent.push({ channel, payload });
      },
    },
  };
}

function createLoadedDashboardWindow() {
  const sent = [];
  return {
    sent,
    isDestroyed: () => false,
    webContents: {
      isLoading: () => false,
      send: (channel, payload) => {
        sent.push({ channel, payload });
      },
    },
  };
}

test('flushes pending record mode command once dashboard listener is ready even if webContents still reports loading', () => {
  const dashboardWindow = createLoadingDashboardWindow();
  let pendingCommand = { action: 'start', preapproved: true };
  let clearedTimer = false;

  const didFlush = flushPendingDashboardRecordModeCommand({
    getPendingDashboardRecordModeCommand: () => pendingCommand,
    setPendingDashboardRecordModeCommand: (command) => {
      pendingCommand = command;
    },
    getDashboardWindow: () => dashboardWindow,
    getDashboardRecordModeCommandReady: () => true,
    clearPendingDashboardRecordModeCommandTimer: () => {
      clearedTimer = true;
    },
    dispatchRecordModeCommandToDashboard: (payload) => {
      dashboardWindow.webContents.send('record-mode:command-from-tray', payload);
      return true;
    },
  });

  assert.equal(didFlush, true);
  assert.equal(pendingCommand, null);
  assert.equal(clearedTimer, true);
  assert.deepEqual(dashboardWindow.sent, [
    {
      channel: 'record-mode:command-from-tray',
      payload: { action: 'start', preapproved: true },
    },
  ]);
});

test('sends record mode command when dashboard is loaded even if listener-ready IPC was missed', () => {
  const dashboardWindow = createLoadedDashboardWindow();
  let queuedPayload = null;

  const didSend = sendRecordModeCommandToDashboard(
    { action: 'start', preapproved: true },
    {
      getDashboardWindow: () => dashboardWindow,
      getDashboardRecordModeCommandReady: () => false,
      dispatchRecordModeCommandToDashboard: (payload) => {
        dashboardWindow.webContents.send('record-mode:command-from-tray', payload);
        return true;
      },
      queueRecordModeCommandForDashboard: (payload) => {
        queuedPayload = payload;
      },
    },
  );

  assert.equal(didSend, true);
  assert.equal(queuedPayload, null);
  assert.deepEqual(dashboardWindow.sent, [
    {
      channel: 'record-mode:command-from-tray',
      payload: { action: 'start', preapproved: true },
    },
  ]);
});

test('sends record mode command immediately when dashboard listener is ready even if webContents still reports loading', () => {
  const dashboardWindow = createLoadingDashboardWindow();
  let queuedPayload = null;

  const didSend = sendRecordModeCommandToDashboard(
    { action: 'start', preapproved: true },
    {
      getDashboardWindow: () => dashboardWindow,
      getDashboardRecordModeCommandReady: () => true,
      dispatchRecordModeCommandToDashboard: (payload) => {
        dashboardWindow.webContents.send('record-mode:command-from-tray', payload);
        return true;
      },
      queueRecordModeCommandForDashboard: (payload) => {
        queuedPayload = payload;
      },
    },
  );

  assert.equal(didSend, true);
  assert.equal(queuedPayload, null);
  assert.deepEqual(dashboardWindow.sent, [
    {
      channel: 'record-mode:command-from-tray',
      payload: { action: 'start', preapproved: true },
    },
  ]);
});
