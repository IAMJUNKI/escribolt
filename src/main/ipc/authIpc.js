const { BILLING_CHECKOUT_URL, BILLING_PORTAL_URL } = require('../app/config');
const { buildBillingReturnUrl, buildLoginUrl } = require('../app/protocol');

function openLoginFlow({ shell, getDeviceIdHash }) {
  shell.openExternal(buildLoginUrl(getDeviceIdHash()));
}

async function openBillingCheckout({
  payload = {},
  proRequestWithAutoRefresh,
  requestJson,
  shell,
}) {
  try {
    const tier = String(payload.tier || 'pro').trim().toLowerCase() === 'standard' ? 'standard' : 'pro';
    const plan = String(payload.plan || 'annual').trim().toLowerCase() === 'monthly' ? 'monthly' : 'annual';
    const currency = 'eur';

    const checkoutResult = await proRequestWithAutoRefresh((jwt) => requestJson({
      targetUrl: BILLING_CHECKOUT_URL,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
      body: {
        tier,
        plan,
        currency,
        successRedirect: buildBillingReturnUrl('/billing/success', { tier, plan, currency }),
        cancelRedirect: buildBillingReturnUrl('/billing/cancel', { tier, plan, currency }),
      },
    }));

    if (checkoutResult.statusCode < 200 || checkoutResult.statusCode >= 300) {
      return {
        status: 'error',
        message: checkoutResult.payload && checkoutResult.payload.error
          ? checkoutResult.payload.error
          : `Checkout request failed with status ${checkoutResult.statusCode}`,
      };
    }

    const checkoutUrl = checkoutResult.payload && typeof checkoutResult.payload.url === 'string'
      ? checkoutResult.payload.url
      : '';
    if (!checkoutUrl) {
      return {
        status: 'error',
        message: 'Checkout response did not include URL.',
      };
    }

    await shell.openExternal(checkoutUrl);
    return { status: 'success', url: checkoutUrl };
  } catch (error) {
    return {
      status: 'error',
      message: error && error.message ? error.message : 'Unable to open checkout',
    };
  }
}

async function openBillingPortal({
  payload = {},
  proRequestWithAutoRefresh,
  requestJson,
  shell,
  getDeviceIdHash,
}) {
  try {
    const returnUrl = typeof payload.returnUrl === 'string' && payload.returnUrl.trim()
      ? payload.returnUrl.trim()
      : buildLoginUrl(getDeviceIdHash());
    const portalResult = await proRequestWithAutoRefresh((jwt) => requestJson({
      targetUrl: BILLING_PORTAL_URL,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
      body: {
        returnUrl,
      },
    }));

    if (portalResult.statusCode < 200 || portalResult.statusCode >= 300) {
      return {
        status: 'error',
        message: portalResult.payload && portalResult.payload.error
          ? portalResult.payload.error
          : `Billing portal request failed with status ${portalResult.statusCode}`,
      };
    }

    const portalUrl = portalResult.payload && typeof portalResult.payload.url === 'string'
      ? portalResult.payload.url
      : '';
    if (!portalUrl) {
      return {
        status: 'error',
        message: 'Billing portal response did not include URL.',
      };
    }

    await shell.openExternal(portalUrl);
    return { status: 'success', url: portalUrl };
  } catch (error) {
    return {
      status: 'error',
      message: error && error.message ? error.message : 'Unable to open billing portal',
    };
  }
}

function registerAuthIpc({
  ipcMain,
  shell,
  getDeviceIdHash,
  proRequestWithAutoRefresh,
  requestJson,
  getAuthState,
  fetchCurrentUsageSummary,
  clearAuthJwt,
  switchToLocalProcessingAfterAuthLoss,
  broadcastAuthState,
}) {
  ipcMain.on('open-login-flow', () => {
    openLoginFlow({ shell, getDeviceIdHash });
  });

  ipcMain.handle('billing:open-checkout', async (_event, payload = {}) => openBillingCheckout({
    payload,
    proRequestWithAutoRefresh,
    requestJson,
    shell,
  }));

  ipcMain.handle('billing:open-portal', async (_event, payload = {}) => openBillingPortal({
    payload,
    proRequestWithAutoRefresh,
    requestJson,
    shell,
    getDeviceIdHash,
  }));

  ipcMain.handle('get-auth-state', () => getAuthState());

  ipcMain.handle('fetch-usage-summary', async () => {
    try {
      return await fetchCurrentUsageSummary();
    } catch (e) {
      return { error: e.message || 'Usage request failed' };
    }
  });

  ipcMain.handle('logout', () => {
    clearAuthJwt();
    switchToLocalProcessingAfterAuthLoss('logout');
    broadcastAuthState();
    return getAuthState();
  });
}

module.exports = {
  openBillingCheckout,
  openBillingPortal,
  openLoginFlow,
  registerAuthIpc,
};
