const http = require('http');
const https = require('https');

function createJsonRequester({
  getDeviceIdHash = () => '',
  onTrialExhausted = () => {},
} = {}) {
  return function requestJson({ targetUrl, method = 'GET', headers = {}, body = null, signal = null, timeoutMs = 30_000 }) {
    return new Promise((resolve, reject) => {
      let parsed;
      try {
        parsed = new URL(targetUrl);
      } catch (e) {
        reject(new Error(`Invalid URL: ${targetUrl}`));
        return;
      }

      if (!['https:', 'http:'].includes(parsed.protocol)) {
        reject(new Error(`Unsupported URL protocol: ${parsed.protocol}`));
        return;
      }
      if (signal && signal.aborted) {
        const error = new Error('Request aborted');
        error.name = 'AbortError';
        reject(error);
        return;
      }
      const transport = parsed.protocol === 'https:' ? https : http;
      const hasBody = body !== null && body !== undefined;
      let requestBody = null;
      let inferredJsonBody = false;
      if (hasBody) {
        if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
          requestBody = Buffer.from(body);
        } else if (typeof body === 'string') {
          requestBody = Buffer.from(body);
        } else {
          requestBody = Buffer.from(JSON.stringify(body));
          inferredJsonBody = true;
        }
      }

      const normalizedHeaders = {
        ...headers,
      };
      const deviceIdHash = getDeviceIdHash();
      if (deviceIdHash && !normalizedHeaders['X-Device-Id-Hash'] && !normalizedHeaders['x-device-id-hash']) {
        normalizedHeaders['X-Device-Id-Hash'] = deviceIdHash;
      }

      let settled = false;
      let abortListener = null;
      const finishResolve = (value) => {
        if (settled) return;
        settled = true;
        if (signal && abortListener) signal.removeEventListener('abort', abortListener);
        resolve(value);
      };
      const finishReject = (error) => {
        if (settled) return;
        settled = true;
        if (signal && abortListener) signal.removeEventListener('abort', abortListener);
        reject(error);
      };

      const req = transport.request({
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: {
          Accept: 'application/json',
          ...((requestBody && inferredJsonBody && !normalizedHeaders['Content-Type']) ? { 'Content-Type': 'application/json' } : {}),
          ...(requestBody ? { 'Content-Length': Buffer.byteLength(requestBody) } : {}),
          ...normalizedHeaders,
        },
      }, (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          let payload = null;
          if (raw) {
            try {
              payload = JSON.parse(raw);
            } catch (e) {
              payload = { raw };
            }
          }
          finishResolve({
            statusCode: res.statusCode || 0,
            payload,
            headers: res.headers || {},
          });

          if ((res.statusCode || 0) === 403 && payload && payload.code === 'TRIAL_EXHAUSTED') {
            onTrialExhausted(payload);
          }
        });
      });

      req.setTimeout(Math.max(1_000, Number(timeoutMs) || 30_000), () => {
        const error = new Error('Request timed out');
        error.code = 'ETIMEDOUT';
        req.destroy(error);
      });
      abortListener = () => {
        const error = new Error('Request aborted');
        error.name = 'AbortError';
        req.destroy(error);
      };
      if (signal) signal.addEventListener('abort', abortListener, { once: true });
      req.on('error', finishReject);
      if (requestBody) req.write(requestBody);
      req.end();
    });
  };
}

function extractMessageContent(payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  if (typeof payload.text === 'string' && payload.text.trim()) {
    return payload.text.trim();
  }
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }

  if (Array.isArray(payload.choices) && payload.choices.length > 0) {
    const content = payload.choices[0]
      && payload.choices[0].message
      && payload.choices[0].message.content;

    if (typeof content === 'string') {
      return content.trim();
    }
    if (Array.isArray(content)) {
      const joined = content
        .map((item) => (item && typeof item.text === 'string' ? item.text : ''))
        .join('\n')
        .trim();
      if (joined) return joined;
    }
  }

  if (Array.isArray(payload.output)) {
    const outputText = payload.output
      .flatMap((entry) => (entry && Array.isArray(entry.content) ? entry.content : []))
      .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
    if (outputText) return outputText;
  }

  return null;
}

function extractApiErrorMessage(payload) {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  const fromFields = [payload.error, payload.message, payload.code]
    .find((value) => typeof value === 'string' && value.trim());
  return fromFields ? fromFields.trim() : '';
}

module.exports = {
  createJsonRequester,
  extractApiErrorMessage,
  extractMessageContent,
};
