const assert = require('node:assert/strict');
const test = require('node:test');

const {
  buildBillingReturnUrl,
  isBillingReturnDeepLink,
  normalizeExternalUrl,
  registerExternalNavigationHandler,
  registerExternalUrlIpc,
} = require('./protocol');

test('billing return deep link accepts only the exact token-free callback', () => {
  assert.equal(isBillingReturnDeepLink('escribolt://billing/return'), true);
  for (const unsafe of [
    'escribolt://billing/return?state=1',
    'escribolt://billing/return#fragment',
    'escribolt://billing/return/extra',
    'escribolt://billing:443/return',
    'escribolt://billing/user:pass@/return',
    'escribolt://auth/callback?code=abc&state=def',
  ]) {
    assert.equal(isBillingReturnDeepLink(unsafe), false, unsafe);
  }
  assert.equal(buildBillingReturnUrl('/billing/return', { includeSelection: false }), 'https://api.escribolt.com/billing/return');
});

function createNavigationHarness(options = {}) {
  const appHandlers = new Map();
  const contentHandlers = new Map();
  let windowOpenHandler = null;
  const app = {
    on(eventName, handler) {
      appHandlers.set(eventName, handler);
    },
  };
  const contents = {
    on(eventName, handler) {
      contentHandlers.set(eventName, handler);
    },
    setWindowOpenHandler(handler) {
      windowOpenHandler = handler;
    },
  };
  registerExternalNavigationHandler(app, {
    logger: { warn() {} },
    ...options,
  });
  appHandlers.get('web-contents-created')({}, contents);
  return {
    contentHandlers,
    getWindowOpenHandler: () => windowOpenHandler,
  };
}

test('normalizes only credential-free HTTP(S) external URLs', () => {
  assert.equal(normalizeExternalUrl('HTTPS://Example.com/docs?q=1'), 'https://example.com/docs?q=1');
  assert.equal(normalizeExternalUrl('http://example.com/'), '');
  assert.equal(normalizeExternalUrl('http://localhost:3000/', { isDev: true }), 'http://localhost:3000/');
  for (const unsafe of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///tmp/payload.html',
    'escribolt://auth?token=bad',
    'https://user:password@example.com/',
    '\u0000https://example.com/',
    '//example.com/path',
  ]) {
    assert.equal(normalizeExternalUrl(unsafe), '', unsafe);
  }
});

test('blocks navigations, redirects, and child windows without opening them externally', () => {
  const harness = createNavigationHarness();
  let preventedNavigation = false;
  harness.contentHandlers.get('will-navigate')({ preventDefault: () => { preventedNavigation = true; } }, 'javascript:alert(1)');
  assert.equal(preventedNavigation, true);

  let preventedRedirect = false;
  harness.contentHandlers.get('will-redirect')({ preventDefault: () => { preventedRedirect = true; } }, 'https://example.com/');
  assert.equal(preventedRedirect, true);
  assert.deepEqual(harness.getWindowOpenHandler()({ url: 'https://example.com/' }), { action: 'deny' });
});

test('allows navigation within the exact development application origin', () => {
  const harness = createNavigationHarness();
  let prevented = false;
  harness.contentHandlers.get('will-navigate')(
    { preventDefault: () => { prevented = true; } },
    'http://localhost:3000/#dashboard'
  );
  assert.equal(prevented, true, 'the default harness has no trusted application origin');

  const trustedHarness = createNavigationHarness({ allowedOrigins: ['http://localhost:3000'] });
  let trustedPrevented = false;
  trustedHarness.contentHandlers.get('will-navigate')(
    { preventDefault: () => { trustedPrevented = true; } },
    'http://localhost:3000/#dashboard'
  );
  assert.equal(trustedPrevented, false);
});

test('external URL IPC validates before delegating to the operating system', async () => {
  let ipcHandler = null;
  const opened = [];
  registerExternalUrlIpc({
    handle(channel, handler) {
      assert.equal(channel, 'shell:open-external');
      ipcHandler = handler;
    },
  }, {
    shell: { openExternal: async (url) => opened.push(url) },
    logger: { error() {} },
  });

  assert.deepEqual(await ipcHandler({}, 'javascript:alert(1)'), {
    status: 'error',
    message: 'Only valid HTTP(S) links can be opened.',
  });
  assert.deepEqual(opened, []);
  assert.deepEqual(await ipcHandler({}, 'https://example.com/path'), { status: 'success' });
  assert.deepEqual(opened, ['https://example.com/path']);
});

test('external URL IPC rejects untrusted renderer senders', async () => {
  let ipcHandler = null;
  registerExternalUrlIpc({ handle(_channel, handler) { ipcHandler = handler; } }, {
    shell: { openExternal: async () => { throw new Error('must not open'); } },
    isTrustedSender: () => false,
  });
  assert.equal((await ipcHandler({}, 'https://example.com')).status, 'error');
});
