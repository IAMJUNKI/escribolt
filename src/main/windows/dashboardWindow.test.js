const assert = require('node:assert/strict');
const test = require('node:test');

const {
  buildDashboardWindowOptions,
  createDashboardBrowserWindow,
} = require('./dashboardWindow');

test('uses an isolated sandboxed preload for the dashboard renderer', () => {
  const options = buildDashboardWindowOptions({ isDev: false, preloadPath: '/tmp/dashboard-preload.js' });
  assert.equal(options.webPreferences.preload, '/tmp/dashboard-preload.js');
  assert.equal(options.webPreferences.nodeIntegration, false);
  assert.equal(options.webPreferences.contextIsolation, true);
  assert.equal(options.webPreferences.sandbox, true);
  assert.equal(options.webPreferences.webSecurity, true);
  assert.equal(options.webPreferences.devTools, false);
  assert.deepEqual(options.webPreferences.additionalArguments, ['--escribolt-surface=dashboard']);
});

test('stores dashboard window before starting dashboard navigation', () => {
  let storedWindow = null;
  let loadUrlSawStoredWindow = false;
  let readyValue = null;
  let didFlushPendingCommand = false;
  const webContentsHandlers = new Map();

  class FakeBrowserWindow {
    constructor() {
      this.webContents = {
        on: (eventName, handler) => {
          webContentsHandlers.set(eventName, handler);
        },
        send: () => {},
      };
    }

    setMaximizable() {}

    setFullScreenable() {}

    setAlwaysOnTop() {}

    setVisibleOnAllWorkspaces() {}

    on() {}

    loadURL() {
      loadUrlSawStoredWindow = storedWindow === this;
      webContentsHandlers.get('did-finish-load')();
    }
  }

  const win = createDashboardBrowserWindow({
    BrowserWindow: FakeBrowserWindow,
    app: {},
    isDev: true,
    showWindow: false,
    setDashboardWindow: (nextWindow) => {
      storedWindow = nextWindow;
    },
    setRecordModeCommandReady: (ready) => {
      readyValue = ready;
    },
    flushPendingDashboardRecordModeCommand: () => {
      didFlushPendingCommand = true;
    },
    buildIndexPath: () => '/tmp/index.html',
  });

  assert.equal(storedWindow, win);
  assert.equal(loadUrlSawStoredWindow, true);
  assert.equal(readyValue, true);
  assert.equal(didFlushPendingCommand, true);
});
