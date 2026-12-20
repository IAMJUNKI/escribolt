const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const preloadSource = fs.readFileSync(path.join(__dirname, 'escriboltPreload.js'), 'utf8');

function loadPreload(surface, { precedingSurface = '' } = {}) {
  let exposedBridge = null;
  const invocations = [];
  const commands = [];
  const listeners = new Map();
  const electron = {
    contextBridge: {
      exposeInMainWorld(name, bridge) {
        assert.equal(name, 'escribolt');
        exposedBridge = bridge;
      },
    },
    ipcRenderer: {
      invoke(channel, ...args) {
        invocations.push([channel, ...args]);
        return Promise.resolve({ status: 'success' });
      },
      send(channel, ...args) {
        commands.push([channel, ...args]);
      },
      on(channel, listener) {
        listeners.set(channel, listener);
      },
      removeListener(channel, listener) {
        if (listeners.get(channel) === listener) listeners.delete(channel);
      },
    },
  };
  const argv = ['electron', 'app'];
  if (precedingSurface) argv.push(`--escribolt-surface=${precedingSurface}`);
  argv.push(`--escribolt-surface=${surface}`);

  vm.runInNewContext(preloadSource, {
    Error,
    Object,
    Set,
    String,
    TypeError,
    process: { argv },
    require(moduleName) {
      if (moduleName === 'electron') return electron;
      throw new Error(`Unexpected preload dependency: ${moduleName}`);
    },
  });

  return { bridge: exposedBridge, commands, invocations, listeners };
}

test('dashboard exposes only its approved IPC capabilities', async () => {
  const { bridge, invocations } = loadPreload('dashboard');
  await bridge.request('auth:start-login');
  await bridge.request('routing:v2:resolve', { capability: 'chat' });
  await bridge.request('billing:open-portal');
  await bridge.request('billing:get-subscription');
  await bridge.request('chat:v2:active');
  await bridge.request('sync:v2:set-cloud-policy', { entityType: 'note', id: 'note-1' });
  await bridge.request('sync:delete-remote-copy', { entityType: 'notes', localId: 'note-1' });
  await bridge.request('sync:v2:duplicate-to-current-account', { entityType: 'note', id: 'note-1' });
  await bridge.request('sync:review-legacy', { action: 'acknowledge' });
  await bridge.request('mcp:get-status');
  await bridge.request('mcp:connect-client', { clientId: 'claude-desktop' });
  await bridge.request('mcp:disconnect-client', { clientId: 'claude-desktop' });
  assert.deepEqual(invocations.map(([channel]) => channel), [
    'auth:start-login',
    'routing:v2:resolve',
    'billing:open-portal',
    'billing:get-subscription',
    'chat:v2:active',
    'sync:v2:set-cloud-policy',
    'sync:delete-remote-copy',
    'sync:v2:duplicate-to-current-account',
    'sync:review-legacy',
    'mcp:get-status',
    'mcp:connect-client',
    'mcp:disconnect-client',
  ]);
  assert.throws(() => bridge.command('window-move', { x: 1, y: 2 }), /not allowed on dashboard/);
});

test('the appended BrowserWindow role wins over a preceding process argument', () => {
  const { bridge } = loadPreload('widget', { precedingSurface: 'dashboard' });
  assert.throws(() => bridge.request('get-auth-state'), /not allowed on widget/);
  assert.doesNotThrow(() => bridge.request('get-ui-settings'));
});

test('subscriptions never expose the Electron event object', () => {
  const { bridge, listeners } = loadPreload('sticky');
  const received = [];
  const unsubscribe = bridge.subscribe('load-note', (...args) => received.push(args));
  listeners.get('load-note')({ sender: 'must-not-cross-the-bridge' }, { id: 'note-1' });
  assert.deepEqual(received, [[{ id: 'note-1' }]]);
  unsubscribe();
  assert.equal(listeners.has('load-note'), false);
});

test('external links are available only on surfaces that render links', async () => {
  const dashboard = loadPreload('dashboard');
  const sticky = loadPreload('sticky');
  const widget = loadPreload('widget');

  await dashboard.bridge.openExternal('https://example.com/');
  await sticky.bridge.openExternal('https://example.com/');
  assert.deepEqual(dashboard.invocations, [['shell:open-external', 'https://example.com/']]);
  assert.deepEqual(sticky.invocations, [['shell:open-external', 'https://example.com/']]);
  const widgetResult = await widget.bridge.openExternal('https://example.com/');
  assert.equal(widgetResult.status, 'error');
  assert.equal(widgetResult.message, 'External links are not allowed on widget');
  assert.deepEqual(widget.invocations, []);
});

test('dashboard allows the permission prompt channels', async () => {
  const { bridge, invocations, listeners } = loadPreload('dashboard');
  // Without these the toast hook's subscription throws and the dashboard renders blank.
  for (const channel of [
    'permissions:get-host-app',
    'input-monitoring:get-state',
    'input-monitoring:recheck',
    'input-monitoring:open-settings',
    'screen:get-access-status',
    'screen:open-settings',
  ]) {
    await bridge.request(channel);
  }
  assert.equal(invocations.length, 6);
  bridge.subscribe('input-monitoring:status-changed', () => {});
  assert.ok(listeners.has('input-monitoring:status-changed'));
  bridge.subscribe('record-mode:live-transcript', () => {});
  assert.ok(listeners.has('record-mode:live-transcript'), 'live meeting transcript updates reach the dashboard');
});

test('the live meeting window can only read its meeting and stop the recording', async () => {
  const { bridge, invocations, commands, listeners } = loadPreload('meeting');
  await bridge.request('live-meeting:get-state');
  bridge.command('record-widget:stop-recording');
  bridge.command('live-meeting:open-in-dashboard');
  bridge.subscribe('record-mode:live-transcript', () => {});
  bridge.subscribe('live-meeting:state', () => {});
  assert.equal(invocations.length, 1);
  assert.ok(listeners.has('record-mode:live-transcript'));
  bridge.command('live-meeting:ask', { prompt: 'What did I miss?' });
  bridge.command('live-meeting:resume');
  assert.equal(commands.length, 4);
  assert.throws(() => bridge.request('get-notes-data'), /not allowed/);
  assert.throws(() => bridge.request('recordings:delete'), /not allowed/);
});

test('the widget can reopen the live meeting window', () => {
  const { bridge, commands, listeners } = loadPreload('widget');
  bridge.command('live-meeting:open-window');
  bridge.subscribe('live-meeting:availability', () => {});
  assert.deepEqual(commands[0], ['live-meeting:open-window']);
  assert.ok(listeners.has('live-meeting:availability'));
});

test('the dashboard can mirror the meeting chat to the live meeting window', () => {
  const { bridge, commands } = loadPreload('dashboard');
  bridge.command('live-meeting:chat-mirror', { recordingId: 'r1', messages: [] });
  assert.equal(commands[0][0], 'live-meeting:chat-mirror');
});
