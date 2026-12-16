const BACKEND_CONNECTION_ERROR_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE']);
const http = require('http');

function isBackendConnectionError(error) {
  return !!(error && BACKEND_CONNECTION_ERROR_CODES.has(error.code));
}

function resolveBackendHealthRedirectPath(location, {
  backendHost = '127.0.0.1',
  backendPort = 8000,
  backendHealthPath = '/runtime/health',
} = {}) {
  const rawLocation = typeof location === 'string' ? location.trim() : '';
  if (!rawLocation) {
    return '';
  }
  try {
    const parsed = new URL(rawLocation, `http://${backendHost}:${backendPort}${backendHealthPath}`);
    const allowedHosts = new Set([backendHost, 'localhost']);
    if (!allowedHosts.has(parsed.hostname) || String(parsed.port || '80') !== String(backendPort)) {
      return '';
    }
    return `${parsed.pathname || '/'}${parsed.search || ''}`;
  } catch (_error) {
    return rawLocation.startsWith('/') ? rawLocation : '';
  }
}

function requestBackendHealth({
  httpModule = http,
  backendHost = '127.0.0.1',
  backendPort = 8000,
  backendAuthToken = '',
  backendHealthPath = '/runtime/health',
  maxRedirects = 3,
  requestPath = backendHealthPath,
  redirectCount = 0,
} = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (backendAuthToken) {
      headers['X-Escribolt-Token'] = backendAuthToken;
    }
    const req = httpModule.request({
      hostname: backendHost,
      port: backendPort,
      path: requestPath,
      method: 'GET',
      timeout: 1500,
      headers,
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        const statusCode = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(statusCode)) {
          const redirectPath = resolveBackendHealthRedirectPath(res.headers && res.headers.location, {
            backendHost,
            backendPort,
            backendHealthPath,
          });
          if (redirectPath && redirectCount < maxRedirects) {
            resolve(requestBackendHealth({
              httpModule,
              backendHost,
              backendPort,
              backendAuthToken,
              backendHealthPath,
              maxRedirects,
              requestPath: redirectPath,
              redirectCount: redirectCount + 1,
            }));
            return;
          }
          reject(new Error(`Backend health returned HTTP ${statusCode}`));
          return;
        }
        if (statusCode < 200 || statusCode >= 300) {
          reject(new Error(`Backend health returned HTTP ${statusCode}`));
          return;
        }
        try {
          resolve(JSON.parse(raw || '{}'));
        } catch (_error) {
          resolve({ status: 'ok' });
        }
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('Backend health check timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function waitForBackendHealth({
  requestBackendHealth: requestBackendHealthFn = requestBackendHealth,
  waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  backendHost = '127.0.0.1',
  backendPort = 8000,
  timeoutMs = 30000,
  pollMs = 500,
} = {}) {
  const startedAt = Date.now();
  let lastError = null;

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const health = await requestBackendHealthFn();
      if (health && (health.ok === true || health.status === 'ok')) {
        return health;
      }
      lastError = new Error('Backend health response was not ok');
    } catch (error) {
      lastError = error;
    }
    await waitMs(pollMs);
  }

  const suffix = lastError && lastError.message ? `: ${lastError.message}` : '';
  throw new Error(`Local backend did not become ready on ${backendHost}:${backendPort}${suffix}`);
}

function requestBackendPostRaw(urlPath, body, {
  httpModule = http,
  backendHost = '127.0.0.1',
  backendPort = 8000,
  backendAuthToken = '',
} = {}) {
  const bodyStr = JSON.stringify(body || {});
  return new Promise((resolve, reject) => {
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyStr),
    };
    if (backendAuthToken) {
      headers['X-Escribolt-Token'] = backendAuthToken;
    }
    const req = httpModule.request({
      hostname: backendHost,
      port: backendPort,
      path: urlPath,
      method: 'POST',
      headers,
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.write(bodyStr);
    req.end();
  });
}

async function postToBackendRawWithRecovery(urlPath, body, options = {}, {
  requestBackendPostRaw: requestRaw = requestBackendPostRaw,
  ensureBackendReady,
  isPackaged = false,
  readyTimeoutMs = 30000,
  restartReadyTimeoutMs = 60000,
  // A restarted backend starts on its default models; this sends the saved ones again.
  afterRestart = async () => {},
  logger = console,
} = {}) {
  const shouldEnsureReady = options.ensureReady !== false;
  if (shouldEnsureReady) {
    await ensureBackendReady({ timeoutMs: options.readyTimeoutMs || readyTimeoutMs });
  }

  try {
    return await requestRaw(urlPath, body);
  } catch (error) {
    if (isBackendConnectionError(error) && options.restartOnConnectionError !== false) {
      logger.warn(`Backend ${urlPath} ${error.code}; restarting local backend and retrying once...`);
      await ensureBackendReady({
        restart: isPackaged,
        timeoutMs: restartReadyTimeoutMs,
      });
      try {
        await afterRestart();
      } catch (syncError) {
        logger.warn('Could not restore model choices after the backend restarted:', syncError.message);
      }
      return await requestRaw(urlPath, body);
    }
    throw error;
  }
}

function postToBackend(urlPath, body, callback, options = {}, {
  postToBackendRawWithRecovery: postRawWithRecovery,
  logger = console,
} = {}) {
  postRawWithRecovery(urlPath, body, options)
    .then((raw) => {
      if (callback) callback(null, raw);
    })
    .catch((error) => {
      logger.error(`Backend ${urlPath} error:`, error.message);
      if (callback) callback(error);
    });
}

function postToBackendAsync(urlPath, body = {}, {
  postToBackend: postBackend,
} = {}) {
  return new Promise((resolve, reject) => {
    postBackend(urlPath, body, (error, raw) => {
      if (error) {
        reject(error);
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(raw || '{}');
      } catch (e) {
        reject(new Error(`Invalid backend JSON for ${urlPath}`));
        return;
      }
      resolve(parsed);
    });
  });
}

function postToBackendVoid(urlPath, body, {
  postToBackend: postBackend,
} = {}) {
  postBackend(urlPath, body, null);
}

async function runLocalStreamingPromptCompletion({
  prompt,
  selectedText = null,
  onChunk = null,
  onProgress = null,
  ensureBackendReady,
  httpModule = http,
  backendHost = '127.0.0.1',
  backendPort = 8000,
  backendAuthToken = '',
  logger = console,
} = {}) {
  if (typeof ensureBackendReady === 'function') {
    await ensureBackendReady();
  }
  return new Promise((resolve, reject) => {
    const bodyStr = JSON.stringify({
      prompt,
      selected_text: selectedText || null,
    });

    const streamSummaryHeaders = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyStr),
    };
    if (backendAuthToken) {
      streamSummaryHeaders['X-Escribolt-Token'] = backendAuthToken;
    }
    const req = httpModule.request({
      hostname: backendHost,
      port: backendPort,
      path: '/stream_summary',
      method: 'POST',
      headers: streamSummaryHeaders,
    }, (res) => {
      let buffer = '';
      let fullText = '';
      res.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const payload = JSON.parse(line.slice(6));
              if (payload.event === 'chunk') {
                fullText += payload.text;
                if (onChunk) onChunk(payload.text);
              } else if (payload.event === 'progress' && onProgress) {
                // The local model is loading (after an idle unload); estimatedMs drives a countdown.
                onProgress({
                  step: payload.step || 'model-setup',
                  stage: payload.stage || '',
                  message: payload.message || '',
                  ...(Number(payload.estimatedMs) > 0 ? { estimatedMs: Number(payload.estimatedMs) } : {}),
                });
              }
            } catch (_error) {
              // Ignore malformed stream lines.
            }
          }
        }
      });
      res.on('end', () => {
        resolve(fullText);
      });
    });

    req.on('error', (error) => {
      logger.error('Backend /stream_summary error:', error.message);
      reject(error);
    });
    req.write(bodyStr);
    req.end();
  });
}

async function runLocalPromptCompletion(options = {}) {
  const result = await runLocalStreamingPromptCompletion({
    ...options,
    onChunk: null,
  });
  return String(result || '').trim();
}

async function streamRecordingAsync({
  onAudioChunk,
  sessionId,
} = {}, {
  ensureBackendReady,
  httpModule = http,
  backendHost = '127.0.0.1',
  backendPort = 8000,
  backendAuthToken = '',
  getActiveSessionId = () => null,
  logger = console,
} = {}) {
  if (typeof ensureBackendReady === 'function') {
    await ensureBackendReady();
  }
  return new Promise((resolve, reject) => {
    const streamHeaders = { 'Content-Length': '0' };
    if (backendAuthToken) {
      streamHeaders['X-Escribolt-Token'] = backendAuthToken;
    }
    const req = httpModule.request({
      hostname: backendHost,
      port: backendPort,
      path: '/start_recording_stream',
      method: 'POST',
      headers: streamHeaders,
    }, (res) => {
      let buffer = '';
      let recordedFile = null;
      let recordingDoneError = null;
      let streamError = null;

      res.on('data', (chunk) => {
        if (sessionId && sessionId !== getActiveSessionId()) {
          req.destroy();
          return;
        }
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const payload = JSON.parse(line.slice(6));
            if (payload.event === 'error') {
              streamError = new Error(payload.message || 'Streaming error');
            } else if (payload.event === 'audio_chunk' && onAudioChunk) {
              onAudioChunk(Buffer.from(payload.chunk, 'base64'));
            } else if (payload.event === 'recording_done') {
              recordedFile = typeof payload.audio_file === 'string' ? payload.audio_file : null;
              if (!recordedFile && (payload.error_code || payload.message)) {
                recordingDoneError = {
                  code: payload.error_code || 'recording_failed',
                  message: payload.message || 'Recording failed or no speech detected',
                };
              }
            }
          } catch (error) {
            logger.error('Failed to parse SSE line from /start_recording_stream:', error.message);
          }
        }
      });
      res.on('end', () => {
        if (sessionId && sessionId !== getActiveSessionId()) {
          return;
        }
        if (streamError) reject(streamError);
        else resolve({
          audioPath: recordedFile,
          errorCode: recordingDoneError && recordingDoneError.code,
          message: recordingDoneError && recordingDoneError.message,
        });
      });
    });

    req.on('error', (error) => {
      if (sessionId && sessionId !== getActiveSessionId()) {
        return;
      }
      logger.error('Backend /start_recording_stream error:', error.message);
      reject(error);
    });
    req.end();
  });
}

function enqueueDictationCaptureRequest(urlPath, { throwOnError = false } = {}, {
  getQueue = () => Promise.resolve(),
  setQueue = () => {},
  postToBackendAsync: postBackendAsync,
  logger = console,
} = {}) {
  const currentQueue = getQueue() || Promise.resolve();
  const nextQueue = currentQueue
    .catch(() => undefined)
    .then(() => postBackendAsync(urlPath, {}))
    .then((result) => {
      if (result && result.status === 'error') {
        const message = result.message || 'unknown error';
        logger.warn(`[dictation][capture] ${urlPath} failed: ${message}`);
        if (throwOnError) {
          throw new Error(message);
        }
      }
      return result;
    })
    .catch((error) => {
      logger.warn(`[dictation][capture] ${urlPath} unavailable: ${error.message}`);
      if (throwOnError) {
        throw error;
      }
      return undefined;
    });
  setQueue(nextQueue);
  return nextQueue;
}

function armDictationCapture({
  enqueueDictationCaptureRequest: enqueueCaptureRequest,
} = {}) {
  return enqueueCaptureRequest('/arm_recording', { throwOnError: true });
}

function disarmDictationCapture({
  enqueueDictationCaptureRequest: enqueueCaptureRequest,
} = {}) {
  return enqueueCaptureRequest('/disarm_recording');
}

function syncSettingsToBackend({
  models = [],
  selectedModel,
  sttModelPath = null,
  postToBackendAsync: postBackendAsync,
  logger = console,
} = {}) {
  const post = (urlPath, body) => postBackendAsync(urlPath, body).catch((error) => {
    logger.error(`Backend ${urlPath} error:`, error.message);
    return null;
  });
  const model = models.find((candidate) => candidate.id === selectedModel);
  const requests = [];
  if (model) requests.push(post('/set_model', { model_path: model.path }));
  if (sttModelPath) requests.push(post('/set_stt_model', { model_path: sttModelPath }));
  if (!requests.length) return Promise.resolve(null);
  return Promise.all(requests).then((results) => results[0]);
}

function createBackendClientController({
  httpModule = http,
  backendHost = '127.0.0.1',
  getBackendPort = () => 8000,
  getBackendAuthToken = () => '',
  backendHealthPath = '/runtime/health',
  backendHealthMaxRedirects = 3,
  backendReadyTimeoutMs = 30000,
  backendRestartReadyTimeoutMs = 60000,
  backendReadyPollMs = 500,
  ensureBackendReady,
  isPackaged = false,
  waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  getModels = () => [],
  getSelectedModel = () => null,
  getSelectedSttModelPath = () => null,
  getActiveSessionId = () => null,
  logger = console,
} = {}) {
  let dictationCaptureRequestQueue = Promise.resolve();

  function controllerRequestBackendPostRaw(urlPath, body) {
    return requestBackendPostRaw(urlPath, body, {
      httpModule,
      backendHost,
      backendPort: getBackendPort(),
      backendAuthToken: getBackendAuthToken(),
    });
  }

  function controllerRequestBackendHealth(requestPath = backendHealthPath, redirectCount = 0) {
    return requestBackendHealth({
      httpModule,
      backendHost,
      backendPort: getBackendPort(),
      backendAuthToken: getBackendAuthToken(),
      backendHealthPath,
      maxRedirects: backendHealthMaxRedirects,
      requestPath,
      redirectCount,
    });
  }

  async function controllerWaitForBackendHealth(timeoutMs = backendReadyTimeoutMs) {
    return waitForBackendHealth({
      requestBackendHealth: controllerRequestBackendHealth,
      waitMs,
      backendHost,
      backendPort: getBackendPort(),
      timeoutMs,
      pollMs: backendReadyPollMs,
    });
  }

  async function controllerPostToBackendRawWithRecovery(urlPath, body, options = {}) {
    return postToBackendRawWithRecovery(urlPath, body, options, {
      requestBackendPostRaw: controllerRequestBackendPostRaw,
      ensureBackendReady,
      isPackaged,
      readyTimeoutMs: backendReadyTimeoutMs,
      restartReadyTimeoutMs: backendRestartReadyTimeoutMs,
      // Straight requests, without recovery, so a failing restart can't loop.
      afterRestart: () => syncSettingsToBackend({
        models: getModels(),
        selectedModel: getSelectedModel(),
        sttModelPath: getSelectedSttModelPath(),
        postToBackendAsync: controllerRequestBackendPostRaw,
        logger,
      }),
      logger,
    });
  }

  function controllerPostToBackend(urlPath, body, callback, options = {}) {
    postToBackend(urlPath, body, callback, options, {
      postToBackendRawWithRecovery: controllerPostToBackendRawWithRecovery,
      logger,
    });
  }

  function controllerPostToBackendAsync(urlPath, body = {}) {
    return postToBackendAsync(urlPath, body, {
      postToBackend: controllerPostToBackend,
    });
  }

  function controllerPostToBackendVoid(urlPath, body) {
    postToBackendVoid(urlPath, body, {
      postToBackend: controllerPostToBackend,
    });
  }

  function controllerEnqueueDictationCaptureRequest(urlPath, { throwOnError = false } = {}) {
    return enqueueDictationCaptureRequest(urlPath, { throwOnError }, {
      getQueue: () => dictationCaptureRequestQueue,
      setQueue: (nextQueue) => {
        dictationCaptureRequestQueue = nextQueue;
      },
      postToBackendAsync: controllerPostToBackendAsync,
      logger,
    });
  }

  function controllerArmDictationCapture() {
    return armDictationCapture({
      enqueueDictationCaptureRequest: controllerEnqueueDictationCaptureRequest,
    });
  }

  function controllerDisarmDictationCapture() {
    return disarmDictationCapture({
      enqueueDictationCaptureRequest: controllerEnqueueDictationCaptureRequest,
    });
  }

  function controllerSyncSettingsToBackend() {
    return syncSettingsToBackend({
      models: getModels(),
      selectedModel: getSelectedModel(),
      sttModelPath: getSelectedSttModelPath(),
      postToBackendAsync: controllerPostToBackendAsync,
      logger,
    });
  }

  function controllerRunLocalStreamingPromptCompletion({
    prompt,
    selectedText = null,
    onChunk = null,
    onProgress = null,
  } = {}) {
    return runLocalStreamingPromptCompletion({
      prompt,
      selectedText,
      onChunk,
      onProgress,
      ensureBackendReady,
      httpModule,
      backendHost,
      backendPort: getBackendPort(),
      backendAuthToken: getBackendAuthToken(),
      logger,
    });
  }

  function controllerRunLocalPromptCompletion({
    prompt,
    selectedText = null,
  } = {}) {
    return runLocalPromptCompletion({
      prompt,
      selectedText,
      ensureBackendReady,
      httpModule,
      backendHost,
      backendPort: getBackendPort(),
      backendAuthToken: getBackendAuthToken(),
      logger,
    });
  }

  function controllerStreamRecordingAsync({
    onAudioChunk,
    sessionId,
  } = {}) {
    return streamRecordingAsync({ onAudioChunk, sessionId }, {
      ensureBackendReady,
      httpModule,
      backendHost,
      backendPort: getBackendPort(),
      backendAuthToken: getBackendAuthToken(),
      getActiveSessionId,
      logger,
    });
  }

  return {
    armDictationCapture: controllerArmDictationCapture,
    disarmDictationCapture: controllerDisarmDictationCapture,
    enqueueDictationCaptureRequest: controllerEnqueueDictationCaptureRequest,
    postToBackend: controllerPostToBackend,
    postToBackendAsync: controllerPostToBackendAsync,
    postToBackendRawWithRecovery: controllerPostToBackendRawWithRecovery,
    postToBackendVoid: controllerPostToBackendVoid,
    requestBackendHealth: controllerRequestBackendHealth,
    requestBackendPostRaw: controllerRequestBackendPostRaw,
    runLocalPromptCompletion: controllerRunLocalPromptCompletion,
    runLocalStreamingPromptCompletion: controllerRunLocalStreamingPromptCompletion,
    streamRecordingAsync: controllerStreamRecordingAsync,
    syncSettingsToBackend: controllerSyncSettingsToBackend,
    waitForBackendHealth: controllerWaitForBackendHealth,
  };
}

module.exports = {
  armDictationCapture,
  createBackendClientController,
  disarmDictationCapture,
  enqueueDictationCaptureRequest,
  isBackendConnectionError,
  postToBackend,
  postToBackendAsync,
  postToBackendRawWithRecovery,
  postToBackendVoid,
  requestBackendHealth,
  requestBackendPostRaw,
  resolveBackendHealthRedirectPath,
  runLocalPromptCompletion,
  runLocalStreamingPromptCompletion,
  streamRecordingAsync,
  syncSettingsToBackend,
  waitForBackendHealth,
};
