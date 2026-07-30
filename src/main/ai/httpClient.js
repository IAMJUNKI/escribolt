const http = require('http');
const https = require('https');

function createJsonRequester({
  getDeviceIdHash = () => '',
  onTrialExhausted = () => {},
} = {}) {
  return function requestJson({ targetUrl, method = 'GET', headers = {}, body = null }) {
    return new Promise((resolve, reject) => {
      let parsed;
      try {
        parsed = new URL(targetUrl);
      } catch (e) {
        reject(new Error(`Invalid URL: ${targetUrl}`));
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
          resolve({
            statusCode: res.statusCode || 0,
            payload,
            headers: res.headers || {},
          });

          if ((res.statusCode || 0) === 403 && payload && payload.code === 'TRIAL_EXHAUSTED') {
            onTrialExhausted(payload);
          }
        });
      });

      req.on('error', (err) => reject(err));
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
