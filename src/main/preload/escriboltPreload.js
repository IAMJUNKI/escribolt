const { contextBridge, ipcRenderer } = require('electron');

const SURFACE_ARGUMENT_PREFIX = '--escribolt-surface=';
const surfaceArguments = (process.argv || []).filter((arg) => (
  typeof arg === 'string' && arg.startsWith(SURFACE_ARGUMENT_PREFIX)
));
// BrowserWindow.additionalArguments are appended to the renderer arguments.
// Prefer the last matching value so a process-level command-line argument
// cannot broaden a window's role.
const surfaceArgument = surfaceArguments[surfaceArguments.length - 1];
const surface = surfaceArgument ? surfaceArgument.slice(SURFACE_ARGUMENT_PREFIX.length) : '';

const dashboardPolicy = {
  invoke: [
    'accessibility:get-access-status', 'accessibility:open-settings', 'accessibility:request-access',
    'auth:start-login',
    'billing:get-subscription', 'billing:open-checkout', 'billing:open-portal',
    'byok:add-custom-model', 'byok:clear-key', 'byok:discover-models', 'byok:get-provider-catalog', 'byok:get-secure-storage-status',
    'byok:prime-secure-storage', 'byok:remove-custom-provider', 'byok:set-custom-provider', 'byok:set-key', 'chat:generate-title',
    'chat:v2:acknowledge', 'chat:v2:active', 'chat:v2:cancel', 'chat:v2:list-runs', 'chat:v2:start',
    'chats:update-metadata',
    'dashboard:consume-pending-menu-commands', 'dashboard:consume-pending-navigation',
    'dashboard:consume-pending-note-navigation', 'dashboard:get-window-state',
    'dictation-history:clear', 'dictation-history:delete', 'dictation-history:get', 'dictation-history:retry', 'dictation-history:set-retention',
    'export-note-html', 'export-note-markdown', 'export-note-pdf',
    'fetch-pro-temp-deepgram-key', 'fetch-usage-summary', 'fn-listener:get-access-status',
    'get-auth-state', 'get-chats-data', 'get-llm-routing-preview', 'get-notes-data',
    'get-stt-routing-preview', 'get-ui-settings', 'input-monitoring:get-state', 'input-monitoring:open-settings',
    'input-monitoring:recheck', 'input-monitoring:request-access',
    'local-models:cancel', 'local-models:delete', 'local-models:download', 'local-models:list', 'logout',
    'mcp:connect-client', 'mcp:disconnect-client', 'mcp:get-status',
    'meeting-prompt:request-permissions', 'microphone:get-access-status',
    'microphone:open-settings', 'microphone:request-access', 'permissions:get-host-app', 'pro:get-model-options',
    'record-mode:abort-session', 'record-mode:can-start', 'record-mode:consume-pending-command',
    'record-mode:get-capture-prereq', 'record-mode:start-session', 'record-mode:stop-session',
    'recordings:create-linked-note', 'recordings:delete', 'recordings:generate-summary',
    'recordings:retry-audio-status', 'recordings:retry-transcription',
    'recordings:get-all', 'recordings:import-audio-file', 'recordings:link-note',
    'recordings:unlink-note', 'recordings:update-metadata', 'recordings:update-transcript',
    'routing:v2:resolve',
    'runtime:local-stt-status', 'runtime:model-memory', 'runtime:unload-models', 'runtime:warm-local-stt',
    'screen:get-access-status',
    'screen:open-settings', 'screen:request-access', 'shortcuts:get-runtime',
    'sync:get-conflicts', 'sync:get-review', 'sync:review-legacy', 'sync:resolve-conflict', 'sync:run-now',
    'sync:v2:duplicate-to-current-account', 'sync:v2:set-cloud-policy', 'sync:delete-remote-copy', 'update-ui-settings',
    'updates:download', 'updates:get-state', 'updates:install',
  ],
  send: [
    'blur-note', 'chat:send', 'create-folder', 'live-meeting:chat-mirror', 'live-meeting:credits-choice', 'live-meeting:rename-speaker', 'delete-chat', 'delete-folder', 'delete-note',
    'focus-note', 'open-login-flow', 'open-sticky-note', 'record-mode:append-chunk',
    'record-mode:command-listener-ready', 'record-widget:show-speech-error-banner',
    'record-widget:sync-audio', 'record-widget:sync-status', 'rename-folder', 'save-chat', 'save-note',
  ],
  receive: [
    'auth-state-updated', 'chat:chunk', 'chat:done', 'chat:error', 'chat:progress', 'chat:v2:event',
    'chats-updated', 'cloud-trial-exhausted', 'dashboard:menu-command', 'dashboard:navigate',
    'dashboard:open-note', 'dashboard:window-state', 'dictation-history:updated', 'input-monitoring:status-changed', 'notes-updated',
    'record-mode:capture-notice', 'record-mode:command-from-tray', 'record-mode:live-transcript', 'recordings-updated', 'recordings:summary-chunk', 'recordings:summary-progress',
    'runtime:local-stt-status-changed', 'sync:conflict', 'sync:conflicts-updated',
    'sync:status', 'ui-settings-updated', 'updates:state', 'voice-action:status',
  ],
  externalLinks: true,
};

const widgetPolicy = {
  invoke: ['get-ui-settings', 'processing-mode:set-feature'],
  send: [
    'live-meeting:open-window', 'meeting-prompt:dismiss', 'meeting-prompt:ready', 'meeting-prompt:start-recording',
    'promo-banner:intent', 'promo-banner:rendered-state', 'record-processing-widget:ready',
    'live-meeting:credits-choice', 'record-widget:idle-keep', 'record-widget:idle-stop', 'record-widget:resize', 'record-widget:set-ignore-mouse-events', 'record-widget:stop-recording',
    'window-move',
  ],
  receive: [
    'live-meeting:availability', 'record-mode:credits-prompt', 'record-mode:idle-prompt', 'meeting-prompt:state', 'processing', 'record-mode:show-error-banner', 'record-mode:status',
    'record-mode:system-audio', 'record-processing-widget:state', 'reset', 'set-theme',
    'start-listening', 'transcription-result', 'ui-settings-updated',
  ],
  externalLinks: false,
};

const stickyPolicy = {
  invoke: [],
  send: [
    'blur-note', 'close-note', 'focus-note', 'save-note', 'sticky-ready',
    'sticky:save-now-complete', 'window-move',
  ],
  receive: ['append-text', 'load-note', 'sticky:save-now'],
  externalLinks: true,
};

// The live meeting window: transcript updates in, Stop and "open in Escribolt" out.
const meetingPolicy = {
  invoke: ['get-ui-settings', 'live-meeting:get-state'],
  send: ['live-meeting:ask', 'live-meeting:credits-choice', 'live-meeting:open-in-dashboard', 'live-meeting:rename-speaker', 'live-meeting:resume', 'record-widget:stop-recording'],
  receive: ['live-meeting:state', 'record-mode:live-transcript', 'ui-settings-updated'],
  externalLinks: false,
};

const policies = {
  dashboard: dashboardPolicy,
  widget: widgetPolicy,
  sticky: stickyPolicy,
  meeting: meetingPolicy,
};
const policy = Object.prototype.hasOwnProperty.call(policies, surface) ? policies[surface] : null;

if (!policy) {
  throw new Error(`Unknown Escribolt renderer surface: ${surface || '<missing>'}`);
}

const invokeChannels = new Set(policy.invoke);
const sendChannels = new Set(policy.send);
const receiveChannels = new Set(policy.receive);

function assertAllowed(channel, allowedChannels, operation) {
  if (typeof channel !== 'string' || !allowedChannels.has(channel)) {
    throw new Error(`IPC ${operation} is not allowed on ${surface}: ${String(channel)}`);
  }
}

const bridge = {
  // Expose only the platform value needed for renderer layout. Never expose
  // the Node `process` object or other Node primitives to the renderer.
  platform: process.platform,

  request(channel, ...args) {
    assertAllowed(channel, invokeChannels, 'request');
    return ipcRenderer.invoke(channel, ...args);
  },

  command(channel, ...args) {
    assertAllowed(channel, sendChannels, 'command');
    ipcRenderer.send(channel, ...args);
  },

  subscribe(channel, listener) {
    assertAllowed(channel, receiveChannels, 'subscription');
    if (typeof listener !== 'function') throw new TypeError('IPC listener must be a function');
    const wrappedListener = (_event, ...args) => listener(...args);
    ipcRenderer.on(channel, wrappedListener);
    return () => ipcRenderer.removeListener(channel, wrappedListener);
  },

  openExternal(url) {
    if (!policy.externalLinks) {
      return Promise.resolve({ status: 'error', message: `External links are not allowed on ${surface}` });
    }
    return ipcRenderer.invoke('shell:open-external', url);
  },
};

contextBridge.exposeInMainWorld('escribolt', Object.freeze(bridge));
