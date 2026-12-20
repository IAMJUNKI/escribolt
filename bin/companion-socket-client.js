const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const readline = require('readline');

const MAX_RESPONSE_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 5_000;

function resolveCompanionHome(customHome) {
  return path.resolve(customHome || process.env.ESCRIBOLT_COMPANION_HOME || path.join(os.homedir(), '.escribolt'));
}

function sendCompanionRequest(command, payload = {}, {
  companionHome,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  return new Promise((resolve) => {
    const homeDir = resolveCompanionHome(companionHome);
    const socketPath = path.join(homeDir, 'escribolt-companion-cli.sock');
    const tokenPath = path.join(homeDir, 'companion-cli.token');

    if (!fs.existsSync(tokenPath)) {
      resolve({ error: 'no_token', message: 'Auth token file not found. Is Escribolt running?' });
      return;
    }
    if (!fs.existsSync(socketPath)) {
      resolve({ error: 'no_socket', message: 'Unix socket not found. Is Escribolt running?' });
      return;
    }

    let token = '';
    try {
      token = fs.readFileSync(tokenPath, 'utf8').trim();
    } catch (error) {
      resolve({ error: 'no_token', message: `Unable to read auth token: ${error.message}` });
      return;
    }
    if (!token) {
      resolve({ error: 'no_token', message: 'Auth token file is empty. Restart Escribolt.' });
      return;
    }

    const requestId = crypto.randomUUID();
    let settled = false;
    let authenticated = false;

    const client = net.createConnection(socketPath);
    const rl = readline.createInterface({ input: client, terminal: false });
    rl.on('error', () => {});

    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { rl.close(); } catch (_error) {}
      try { client.end(); } catch (_error) {}
      resolve(result);
    };

    client.setTimeout(timeoutMs, () => {
      try { client.destroy(); } catch (_error) {}
      finish({ error: 'timeout', message: 'Companion request timed out' });
    });

    client.on('connect', () => {
      client.write(`${JSON.stringify({
        token,
        requestId,
        protocolVersions: [2, 1],
        clientVersion: '2',
      })}\n`);
    });

    rl.on('line', (line) => {
      if (settled) return;
      if (Buffer.byteLength(line, 'utf8') > MAX_RESPONSE_BYTES) {
        try { client.destroy(); } catch (_error) {}
        finish({ error: 'response_too_large', message: 'Companion response exceeds the 1 MiB limit' });
        return;
      }
      let response;
      try {
        response = JSON.parse(line.trim());
      } catch (_error) {
        try { client.destroy(); } catch (_err) {}
        finish({ error: 'parse_error', message: 'Failed to parse companion response' });
        return;
      }
      if (!authenticated) {
        if (response.status !== 'authenticated') {
          finish({ error: 'auth_failed', message: response.message || 'Authentication failed' });
          return;
        }
        authenticated = true;
        client.write(`${JSON.stringify({ command, payload, requestId, protocolVersion: 2 })}\n`);
        return;
      }
      if (response.requestId && response.requestId !== requestId) return;
      finish(response);
    });

    client.on('error', (error) => {
      finish({ error: 'socket_error', message: error.message });
    });

    client.on('close', () => {
      if (!settled) {
        finish({ error: 'socket_closed', message: 'Companion connection closed before a response was received' });
      }
    });
  });
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  MAX_RESPONSE_BYTES,
  resolveCompanionHome,
  sendCompanionRequest,
};
