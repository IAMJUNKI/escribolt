const assert = require('node:assert/strict');
const test = require('node:test');

const { openBillingCheckout, openBillingPortal, registerAuthIpc } = require('./authIpc');

test('checkout uses the fixed hosted billing return page', async () => {
  let request = null;
  const result = await openBillingCheckout({
    payload: { tier: 'pro', plan: 'annual' },
    proRequestWithAutoRefresh: async (call) => call('jwt-test'),
    requestJson: async (nextRequest) => {
      request = nextRequest;
      return { statusCode: 200, payload: { url: 'https://checkout.stripe.com/c/pay/test' } };
    },
    shell: { openExternal: async () => {} },
  });
  assert.equal(result.status, 'success');
  assert.equal(request.body.successRedirect, 'https://api.escribolt.com/billing/return');
});

test('checkout refuses a non-HTTPS URL returned by the server', async () => {
  const opened = [];
  const result = await openBillingCheckout({
    payload: { tier: 'pro', plan: 'annual' },
    proRequestWithAutoRefresh: async (call) => call('jwt-test'),
    requestJson: async () => ({ statusCode: 200, payload: { url: 'javascript:alert(1)' } }),
    shell: { openExternal: async (url) => opened.push(url) },
  });
  assert.equal(result.status, 'error');
  assert.deepEqual(opened, []);
});

test('billing portal ignores renderer return destinations and opens only HTTPS URLs', async () => {
  const requests = [];
  const opened = [];
  const result = await openBillingPortal({
    proRequestWithAutoRefresh: async (call) => call('jwt-test'),
    requestJson: async (request) => {
      requests.push(request);
      return {
        statusCode: 200,
        payload: { url: 'https://billing.stripe.com/p/session/test' },
      };
    },
    shell: { openExternal: async (url) => opened.push(url) },
  });

  assert.equal(result.status, 'success');
  assert.deepEqual(opened, ['https://billing.stripe.com/p/session/test']);
  assert.equal(requests[0].body.returnUrl, 'https://api.escribolt.com/billing/return');
  assert.equal(requests[0].body.returnUrl.includes('login'), false);
});

test('billing portal rejects non-HTTPS URLs returned by the server', async () => {
  const opened = [];
  const result = await openBillingPortal({
    proRequestWithAutoRefresh: async (call) => call('jwt-test'),
    requestJson: async () => ({ statusCode: 200, payload: { url: 'javascript:alert(1)' } }),
    shell: { openExternal: async (url) => opened.push(url) },
  });
  assert.equal(result.status, 'error');
  assert.deepEqual(opened, []);
});

test('billing subscription IPC refreshes through the authenticated controller', async () => {
  const handlers = new Map();
  let refreshCalls = 0;
  registerAuthIpc({
    ipcMain: {
      on() {},
      handle(channel, handler) { handlers.set(channel, handler); },
    },
    shell: { openExternal: async () => {} },
    getDeviceIdHash: () => 'device',
    proRequestWithAutoRefresh: async () => ({ statusCode: 200, payload: {} }),
    requestJson: async () => ({ statusCode: 200, payload: {} }),
    getAuthState: () => ({ isLoggedIn: true }),
    fetchCurrentUsageSummary: async () => ({}),
    refreshSubscriptionState: async () => {
      refreshCalls += 1;
      return { status: 'success', subscription: { isPro: true, status: 'active' } };
    },
    clearAuthJwt() {},
    switchToLocalProcessingAfterAuthLoss() {},
    broadcastAuthState() {},
    beginDesktopLogin: () => ({ url: 'https://api.escribolt.com/login' }),
  });

  assert.deepEqual(await handlers.get('billing:get-subscription')(), {
    status: 'success',
    subscription: { isPro: true, status: 'active' },
  });
  assert.equal(refreshCalls, 1);
});
