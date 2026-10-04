const { BILLING_CHECKOUT_URL, BILLING_PORTAL_URL } = require('../app/config');
const {
  buildBillingReturnUrl,
  buildLoginUrl,
  normalizeExternalUrl,
} = require('../app/protocol');

async function openLoginFlow({ shell, getDeviceIdHash, beginDesktopLogin }) {
  const login = typeof beginDesktopLogin === 'function'
    ? beginDesktopLogin()
    : { url: buildLoginUrl(getDeviceIdHash()) };
  await shell.openExternal(login.url);
  return {
    status: 'success',
    transactionId: login.transactionId,
    expiresAt: login.expiresAt,
  };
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
        successRedirect: buildBillingReturnUrl('/billing/return', { includeSelection: false }),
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

    const safeCheckoutUrl = normalizeExternalUrl(checkoutUrl);
    if (!safeCheckoutUrl) {
      return {
        status: 'error',
        message: 'Checkout returned an invalid URL.',
      };
    }

    await shell.openExternal(safeCheckoutUrl);
    return { status: 'success', url: safeCheckoutUrl };
  } catch (error) {
    return {
      status: 'error',
      message: error && error.message ? error.message : 'Unable to open checkout',
    };
  }
}

async function openBillingPortal({
  proRequestWithAutoRefresh,
  requestJson,
  shell,
}) {
  try {
    // The server owns the hosted return page. Never allow a renderer-provided
    // destination to be sent to Stripe.
    const returnUrl = buildBillingReturnUrl('/billing/return', { includeSelection: false });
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
    const safePortalUrl = normalizeExternalUrl(portalUrl);
    if (!safePortalUrl) {
      return {
        status: 'error',
        message: 'Billing portal returned an invalid URL.',
      };
    }

    await shell.openExternal(safePortalUrl);
    return { status: 'success', url: safePortalUrl };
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
  refreshSubscriptionState,
  clearAuthJwt,
  switchToLocalProcessingAfterAuthLoss,
  broadcastAuthState,
  beginDesktopLogin,
}) {
  ipcMain.on('open-login-flow', () => {
    openLoginFlow({ shell, getDeviceIdHash, beginDesktopLogin }).catch((error) => {
      console.error('[auth] Failed to open login flow:', error.message);
    });
  });

  ipcMain.handle('auth:start-login', async () => openLoginFlow({
    shell,
    getDeviceIdHash,
    beginDesktopLogin,
  }));

  ipcMain.handle('billing:open-checkout', async (_event, payload = {}) => openBillingCheckout({
    payload,
    proRequestWithAutoRefresh,
    requestJson,
    shell,
  }));

  ipcMain.handle('billing:open-portal', async () => openBillingPortal({
    proRequestWithAutoRefresh,
    requestJson,
    shell,
  }));

  ipcMain.handle('billing:get-subscription', async () => {
    try {
      return await refreshSubscriptionState();
    } catch (e) {
      return { error: e.message || 'Subscription request failed' };
    }
  });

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
