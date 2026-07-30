async function fetchProTemporaryDeepgramCredential({
  purpose = 'transcription',
  forceRefresh = false,
} = {}, {
  tempDeepgramKeyUrl,
  getCachedCredential = () => null,
  setCachedCredential = () => {},
  isCachedDeepgramCredentialValid = () => false,
  normalizeTempDeepgramResponse = (payload) => payload,
  proRequestWithAutoRefresh,
  requestJson,
} = {}) {
  const cachedCredential = getCachedCredential();
  if (!forceRefresh && isCachedDeepgramCredentialValid(cachedCredential)) {
    return cachedCredential;
  }

  const target = new URL(tempDeepgramKeyUrl);
  target.searchParams.set('purpose', purpose);

  const result = await proRequestWithAutoRefresh((jwt) => requestJson({
    targetUrl: target.toString(),
    method: 'GET',
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
  }));

  if (result.statusCode < 200 || result.statusCode >= 300) {
    throw new Error(`Token endpoint failed with status ${result.statusCode}`);
  }

  const normalized = normalizeTempDeepgramResponse(result.payload);
  setCachedCredential(normalized);
  return normalized;
}

function createProDeepgramCredentialController({
  tempDeepgramKeyUrl,
  isCachedDeepgramCredentialValid = () => false,
  normalizeTempDeepgramResponse = (payload) => payload,
  proRequestWithAutoRefresh,
  requestJson,
} = {}) {
  let cachedProDeepgramCredential = null;

  function clearCachedProDeepgramCredential() {
    cachedProDeepgramCredential = null;
  }

  async function controllerFetchProTemporaryDeepgramCredential({ purpose = 'transcription', forceRefresh = false } = {}) {
    return fetchProTemporaryDeepgramCredential({ purpose, forceRefresh }, {
      tempDeepgramKeyUrl,
      getCachedCredential: () => cachedProDeepgramCredential,
      setCachedCredential: (credential) => {
        cachedProDeepgramCredential = credential;
      },
      isCachedDeepgramCredentialValid,
      normalizeTempDeepgramResponse,
      proRequestWithAutoRefresh,
      requestJson,
    });
  }

  return {
    clearCachedProDeepgramCredential,
    fetchProTemporaryDeepgramCredential: controllerFetchProTemporaryDeepgramCredential,
    getCachedProDeepgramCredential: () => cachedProDeepgramCredential,
  };
}

module.exports = {
  createProDeepgramCredentialController,
  fetchProTemporaryDeepgramCredential,
};
