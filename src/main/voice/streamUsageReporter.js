/**
 * Reports finished PRO streaming dictation sessions to the Escribolt server so
 * they are metered in seconds (cloud starter credits and the dictation
 * fair-use pool). The Deepgram WebSocket is opened directly from the app with a
 * short-lived key, so the server only learns about the session from this call.
 */

const REPORT_RETRY_DELAY_MS = 2000;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldReportStreamUsage(usage) {
  return !!(
    usage
    && typeof usage.requestId === 'string'
    && usage.requestId.trim()
    && Number(usage.durationSeconds) > 0
  );
}

/**
 * @param {object} deps
 * @param {object} deps.sttRouter - provides `proAdapter.reportStreamUsage`
 * @param {Function} deps.readAuthJwtWithAutoRefresh
 * @param {Function} [deps.getDeviceIdHash]
 * @param {string} [deps.backendBaseUrl]
 * @param {number} [deps.retryDelayMs]
 * @param {object} [deps.logger]
 * @returns {(usage: {requestId: string, durationSeconds: number}) => Promise<boolean>}
 */
function createStreamUsageReporter({
  sttRouter,
  readAuthJwtWithAutoRefresh,
  getDeviceIdHash = () => '',
  backendBaseUrl,
  retryDelayMs = REPORT_RETRY_DELAY_MS,
  logger = console,
} = {}) {
  return async function reportStreamUsage(usage) {
    if (!shouldReportStreamUsage(usage)) {
      return false;
    }
    const proAdapter = sttRouter && sttRouter.proAdapter;
    if (!proAdapter || typeof proAdapter.reportStreamUsage !== 'function') {
      return false;
    }

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const jwt = await readAuthJwtWithAutoRefresh();
        if (!jwt) {
          return false;
        }
        await proAdapter.reportStreamUsage({
          jwt,
          serverUrl: backendBaseUrl,
          deviceIdHash: getDeviceIdHash(),
          requestId: usage.requestId.trim(),
          durationSeconds: Number(usage.durationSeconds),
          // Meeting streams spend meeting hours; dictation streams use their fair-use pool.
          ...(usage.purpose === 'meeting' ? { purpose: 'meeting', diarized: usage.diarized === true } : {}),
        });
        return true;
      } catch (error) {
        const message = error && error.message ? error.message : String(error || 'unknown error');
        logger.warn(`[stt-usage] Stream usage report failed (attempt ${attempt}): ${message}`);
        if (attempt < 2) {
          await wait(retryDelayMs);
        }
      }
    }
    return false;
  };
}

module.exports = {
  createStreamUsageReporter,
  shouldReportStreamUsage,
};
