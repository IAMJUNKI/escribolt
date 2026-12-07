const assert = require('node:assert/strict');
const test = require('node:test');

const { createAuthRefreshController, proRequestWithAutoRefresh } = require('./authAndBilling');

function deferred() {
  let resolve;
  const promise = new Promise((nextResolve) => { resolve = nextResolve; });
  return { promise, resolve };
}

function createHarness() {
  let refreshToken = 'refresh-a';
  let profile = { accountId: 'account-a', email: 'a@example.com', plan: 'pro' };
  let accessToken = 'access-a';
  const response = deferred();
  const writes = [];
  let requestCount = 0;
  const controller = createAuthRefreshController({
    backendBaseUrl: 'https://api.escribolt.test',
    requestJson: async () => {
      requestCount += 1;
      return response.promise;
    },
    getDeviceIdHash: () => '',
    readStoredRefreshToken: () => refreshToken,
    getStoredAuthProfile: () => ({ ...profile, refreshToken }),
    writeAuthSession: (session) => {
      writes.push(session);
      accessToken = session.accessToken;
      refreshToken = session.refreshToken;
      profile = { ...profile, ...session };
    },
    writeAuthJwt: () => {},
    writeAuthProfile: () => {},
    broadcastAuthState: () => {},
    readAuthJwt: () => accessToken,
    isJwtExpiringSoon: () => true,
    clearAuthJwt: () => {
      accessToken = '';
      refreshToken = '';
      profile = { accountId: '' };
    },
    switchToLocalProcessingAfterAuthLoss: () => {},
    logger: { log() {}, warn() {}, error() {} },
  });
  return {
    controller,
    replaceSession({ accountId, accessToken: nextAccessToken, refreshToken: nextRefreshToken }) {
      controller.invalidateAuthSession();
      profile = { accountId };
      accessToken = nextAccessToken;
      refreshToken = nextRefreshToken;
    },
    snapshot() {
      return { accessToken, refreshToken, profile: { ...profile } };
    },
    get requestCount() { return requestCount; },
    response,
    writes,
  };
}

test('same-epoch refresh callers share one request', async () => {
  const harness = createHarness();
  const first = harness.controller.refreshAuthToken();
  const second = harness.controller.refreshAuthToken();
  assert.equal(harness.requestCount, 1);
  harness.response.resolve({
    statusCode: 200,
    payload: {
      accessToken: 'access-new',
      refreshToken: 'refresh-new',
      accountId: 'account-a',
      user: { id: 'account-a', email: 'a@example.com', plan: 'pro' },
    },
  });
  assert.equal(await first, 'access-new');
  assert.equal(await second, 'access-new');
  assert.equal(harness.writes.length, 1);
});

test('logout invalidates a late refresh response', async () => {
  const harness = createHarness();
  const refresh = harness.controller.refreshAuthToken();
  harness.controller.clearAuthSession();
  harness.response.resolve({
    statusCode: 200,
    payload: {
      accessToken: 'must-not-commit',
      refreshToken: 'must-not-commit',
      accountId: 'account-a',
      user: { id: 'account-a' },
    },
  });
  assert.equal(await refresh, null);
  assert.equal(harness.writes.length, 0);
});

test('a stale read wrapper cannot clear a replacement account after refresh abort', async () => {
  const harness = createHarness();
  const read = harness.controller.readAuthJwtWithAutoRefresh();
  harness.replaceSession({
    accountId: 'account-b',
    accessToken: 'access-b',
    refreshToken: 'refresh-b',
  });
  harness.response.resolve({
    statusCode: 200,
    payload: {
      accessToken: 'stale-access-a',
      refreshToken: 'stale-refresh-a',
      accountId: 'account-a',
      user: { id: 'account-a' },
    },
  });
  assert.equal(await read, null);
  assert.deepEqual(harness.snapshot(), {
    accessToken: 'access-b',
    refreshToken: 'refresh-b',
    profile: { accountId: 'account-b' },
  });
});

test('a late response from account A cannot clear or retry with account B', async () => {
  const response = deferred();
  const started = deferred();
  let current = { epoch: 1, accountId: 'account-a', token: 'access-a' };
  let clearCount = 0;
  let callCount = 0;
  const request = proRequestWithAutoRefresh({
    callFn: async () => {
      callCount += 1;
      started.resolve();
      return response.promise;
    },
    readAuthJwtWithAutoRefresh: async () => current.token,
    refreshAuthToken: async () => current.token,
    clearAuthJwt: () => { clearCount += 1; },
    broadcastAuthState: () => {},
    switchToLocalProcessingAfterAuthLoss: () => {},
    handleCloudTrialExhausted: () => {},
    captureAuthContext: () => ({ ...current }),
    isAuthContextCurrent: (captured) => captured
      && captured.epoch === current.epoch
      && captured.accountId === current.accountId
      && captured.token === current.token,
  });
  await started.promise;
  current = { epoch: 2, accountId: 'account-b', token: 'access-b' };
  response.resolve({ statusCode: 401, payload: { code: 'TOKEN_EXPIRED' } });
  await assert.rejects(request, { code: 'AUTH_SESSION_CHANGED' });
  assert.equal(clearCount, 0);
  assert.equal(callCount, 1);
});

test('credits running out in a meeting skips the generic "Recording warning" (the meeting explains it)', () => {
  const { handleCloudTrialExhausted } = require('./authAndBilling');
  const sent = [];
  const shown = [];
  class FakeNotification {
    static isSupported() { return true; }
    constructor(options) { this.options = options; }
    show() { shown.push(this.options.body); }
  }
  const deps = {
    settings: { mode: 'pro', syncSettings: { strictPrivacyMode: false }, processingModes: { dictation: 'cloud', meetingTranscription: 'cloud', aiActions: 'cloud', summaries: 'cloud' } },
    persistSettings: () => {},
    notificationClass: FakeNotification,
    getLastNoticeAt: () => 0,
    setLastNoticeAt: () => {},
    sendDashboardCloudTrialExhausted: (payload) => sent.push(payload),
  };
  handleCloudTrialExhausted({ ...deps, detail: { service: 'stt', code: 'TRIAL_EXHAUSTED', intent: 'record' } });
  assert.deepEqual(sent, []);
  assert.deepEqual(shown, []);
  assert.deepEqual(deps.settings.processingModes, { dictation: 'local', meetingTranscription: 'local', aiActions: 'local', summaries: 'local' }, 'still switches to local processing');
  assert.equal(deps.settings.syncSettings.strictPrivacyMode, false, 'storage is left alone');
  // Dictation and AI actions still get the notice.
  handleCloudTrialExhausted({ ...deps, detail: { service: 'stt', code: 'TRIAL_EXHAUSTED', intent: 'dictation' } });
  assert.equal(sent.length, 1);
  assert.equal(shown.length, 1);
});
