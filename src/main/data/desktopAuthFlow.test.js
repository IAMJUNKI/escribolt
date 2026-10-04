const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createDesktopAuthFlow,
  parseDesktopAuthCallback,
} = require('./desktopAuthFlow');

function createStore(initial = {}) {
  let value = { ...initial };
  return {
    get: (key) => value[key],
    set: (patch) => { value = { ...value, ...patch }; },
    snapshot: () => value,
  };
}

function createFlow(overrides = {}) {
  const store = overrides.store || createStore();
  const committed = [];
  const requests = [];
  const flow = createDesktopAuthFlow({
    store,
    encryptSecretForStore: (value) => `encrypted:${value}`,
    decryptSecretFromStore: (value) => value.replace(/^encrypted:/, ''),
    requestJson: async (request) => {
      requests.push(request);
      return {
        statusCode: 200,
        payload: {
          accessToken: 'access',
          refreshToken: 'refresh',
          accountId: 'account-1',
          user: { id: 'account-1', email: 'person@example.com', plan: 'pro' },
        },
      };
    },
    backendBaseUrl: 'https://api.escribolt.test',
    redirectUri: 'escribolt://auth/callback',
    getDeviceIdHash: () => 'a'.repeat(64),
    commitSession: (session, source) => committed.push({ session, source }),
    logger: { warn() {}, error() {} },
    ...overrides,
  });
  return { flow, store, committed, requests };
}

test('desktop auth callback parser accepts only the exact code and state contract', () => {
  assert.deepEqual(
    parseDesktopAuthCallback('escribolt://auth/callback?code=abc&state=xyz'),
    { code: 'abc', state: 'xyz' },
  );
  for (const value of [
    'escribolt://auth?code=abc&state=xyz',
    'escribolt://auth/callback?token=abc&state=xyz',
    'escribolt://auth/callback?code=abc&state=xyz&extra=1',
    'escribolt://auth:123/callback?code=abc&state=xyz',
    'escribolt://auth/callback?code=abc&state=xyz#fragment',
    'https://auth/callback?code=abc&state=xyz',
  ]) {
    assert.equal(parseDesktopAuthCallback(value), null, value);
  }
});

test('desktop login creates state and PKCE but never places verifier in the URL', () => {
  const { flow, store } = createFlow();
  const login = flow.beginLogin();
  const parsed = new URL(login.url);
  const transaction = store.snapshot().pendingDesktopLogin;
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(parsed.searchParams.get('client_auth_flow'), 'pkce_v2');
  assert.ok(parsed.searchParams.get('state'));
  assert.ok(parsed.searchParams.get('code_challenge'));
  assert.equal(parsed.searchParams.has('code_verifier'), false);
  assert.ok(transaction.encryptedVerifier.startsWith('encrypted:'));
  assert.equal(transaction.stateHash.length, 64);
});

test('valid callback exchanges once and commits the server-verified account', async () => {
  const { flow, committed, requests, store } = createFlow();
  const login = flow.beginLogin();
  const state = new URL(login.url).searchParams.get('state');
  assert.equal(await flow.handleCallback(`escribolt://auth/callback?code=one-time&state=${state}`), true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.codeVerifier.length >= 43, true);
  assert.equal(committed.length, 1);
  assert.equal(committed[0].session.accountId, 'account-1');
  assert.equal(store.snapshot().pendingDesktopLogin, null);
  assert.equal(await flow.handleCallback(`escribolt://auth/callback?code=one-time&state=${state}`), false);
  assert.equal(requests.length, 1);
});

test('wrong-state and expired callbacks cannot mutate the session', async () => {
  let clock = 1_000;
  const { flow, committed, requests } = createFlow({ now: () => clock });
  const login = flow.beginLogin();
  const state = new URL(login.url).searchParams.get('state');
  assert.equal(await flow.handleCallback('escribolt://auth/callback?code=bad&state=wrong'), false);
  assert.equal(requests.length, 0);
  clock = login.expiresAt + 1;
  assert.equal(await flow.handleCallback(`escribolt://auth/callback?code=late&state=${state}`), false);
  assert.equal(requests.length, 0);
  assert.equal(committed.length, 0);
});

test('logout invalidates an in-flight exchange so a late response cannot restore auth', async () => {
  let resolveExchange;
  const requestPromise = new Promise((resolve) => { resolveExchange = resolve; });
  const { flow, committed } = createFlow({
    requestJson: () => requestPromise,
  });
  const login = flow.beginLogin();
  const state = new URL(login.url).searchParams.get('state');
  const callback = flow.handleCallback(`escribolt://auth/callback?code=late&state=${state}`);
  flow.clearPendingLogin();
  resolveExchange({
    statusCode: 200,
    payload: {
      accessToken: 'late-access',
      accountId: 'account-late',
      user: { id: 'account-late' },
    },
  });
  assert.equal(await callback, false);
  assert.equal(committed.length, 0);
});

test('an old exchange cannot clear or replace a newer login transaction', async () => {
  let resolveFirst;
  const firstRequest = new Promise((resolve) => { resolveFirst = resolve; });
  let requestCount = 0;
  const { flow, store, committed } = createFlow({
    requestJson: () => {
      requestCount += 1;
      return requestCount === 1 ? firstRequest : Promise.resolve({ statusCode: 500, payload: {} });
    },
  });
  const first = flow.beginLogin();
  const firstState = new URL(first.url).searchParams.get('state');
  const callback = flow.handleCallback(`escribolt://auth/callback?code=first&state=${firstState}`);
  const second = flow.beginLogin();
  resolveFirst({
    statusCode: 200,
    payload: { accessToken: 'stale', accountId: 'stale', user: { id: 'stale' } },
  });
  assert.equal(await callback, false);
  assert.equal(committed.length, 0);
  assert.equal(store.snapshot().pendingDesktopLogin.transactionId, second.transactionId);
  assert.equal(store.snapshot().pendingDesktopLogin.status, 'pending');
});
