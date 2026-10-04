#!/usr/bin/env node

const crypto = require('crypto');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');

const companionHome = path.resolve(process.env.ESCRIBOLT_COMPANION_HOME || path.join(os.homedir(), '.escribolt'));
const socketPath = path.join(companionHome, 'escribolt-companion-cli.sock');
const tokenPath = path.join(companionHome, 'companion-cli.token');
const args = process.argv.slice(2);
const MAX_RESPONSE_BYTES = 1024 * 1024;

function fail(error, message, extra = {}) {
  console.error(JSON.stringify({ error, message, ...extra }));
  process.exit(1);
}

function option(name, { required = false } = {}) {
  const index = args.indexOf(name);
  const value = index >= 0 ? args[index + 1] : '';
  if (required && (!value || value.startsWith('--'))) fail('invalid_args', `Missing ${name} value`);
  return value || '';
}

function parseLimit() {
  const value = option('--limit');
  if (!value) return 100;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 500) {
    fail('invalid_args', '--limit must be between 1 and 500');
  }
  return parsed;
}

function printHelp() {
  console.log(`Escribolt Companion CLI

Usage:
  escribolt-companion-cli status
  escribolt-companion-cli notes list [--limit <1-500>]
  escribolt-companion-cli notes get --id <uuid>
  escribolt-companion-cli recordings list [--limit <1-500>]
  escribolt-companion-cli recordings get --id <uuid>
  escribolt-companion-cli recordings transcript --id <uuid>
  escribolt-companion-cli chats list [--limit <1-500>]
  escribolt-companion-cli chats get --id <uuid> [--full]
  escribolt-companion-cli spaces search --id <folder-id> --query <text>

The deprecated "notes transcript get" alias remains available for compatibility.`);
}

function parseRequest() {
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(0);
  }
  const [group, action, third] = args;
  if (group === 'status' && !action) return { command: 'status', payload: {} };
  if (group === 'notes' && action === 'list') return { command: 'notes.list', payload: { limit: parseLimit() } };
  if (group === 'notes' && action === 'get') return { command: 'notes.get', payload: { id: option('--id', { required: true }) } };
  if (group === 'notes' && action === 'transcript' && third === 'get') {
    return { command: 'notes.transcript.get', payload: { id: option('--id', { required: true }) } };
  }
  if (group === 'recordings' && action === 'list') {
    return { command: 'recordings.list', payload: { limit: parseLimit() } };
  }
  if (group === 'recordings' && action === 'get') {
    return { command: 'recordings.get', payload: { id: option('--id', { required: true }) } };
  }
  if (group === 'recordings' && action === 'transcript') {
    return { command: 'recordings.transcript', payload: { id: option('--id', { required: true }) } };
  }
  if (group === 'chats' && action === 'list') return { command: 'chats.list', payload: { limit: parseLimit() } };
  if (group === 'chats' && action === 'get') {
    return {
      command: 'chats.get',
      payload: { id: option('--id', { required: true }), full: args.includes('--full') },
    };
  }
  if ((group === 'spaces' || group === 'space') && action === 'search') {
    return {
      command: 'space.search',
      payload: {
        folderId: option('--id', { required: true }),
        query: option('--query', { required: true }),
      },
    };
  }
  fail('invalid_args', `Unknown command: ${args.join(' ')}`);
}

const { command, payload } = parseRequest();
if (!fs.existsSync(tokenPath)) fail('no_token', 'Auth token file not found. Is Escribolt running?');
if (!fs.existsSync(socketPath)) fail('no_socket', 'Unix socket not found. Is Escribolt running?');
const token = fs.readFileSync(tokenPath, 'utf8').trim();
if (!token) fail('no_token', 'Auth token file is empty. Restart Escribolt.');

const requestId = crypto.randomUUID();
const client = net.createConnection(socketPath);
client.setTimeout(5_000, () => client.destroy(new Error('Companion request timed out')));
client.on('connect', () => {
  client.write(`${JSON.stringify({
    token,
    requestId,
    protocolVersions: [2, 1],
    clientVersion: '2',
  })}\n`);
});

let authenticated = false;
const rl = readline.createInterface({ input: client, terminal: false });
rl.on('line', (line) => {
  if (Buffer.byteLength(line, 'utf8') > MAX_RESPONSE_BYTES) {
    client.destroy();
    fail('response_too_large', 'Companion response exceeds the 1 MiB limit');
  }
  let response;
  try {
    response = JSON.parse(line.trim());
  } catch (_error) {
    client.destroy();
    fail('parse_error', 'Failed to parse companion response');
  }
  if (!authenticated) {
    if (response.status !== 'authenticated') {
      client.end();
      fail('auth_failed', response.message || 'Authentication failed');
    }
    authenticated = true;
    client.write(`${JSON.stringify({ command, payload, requestId, protocolVersion: 2 })}\n`);
    return;
  }
  if (response.requestId && response.requestId !== requestId) return;
  const isError = !!response.error || (response.status && !['ok', 'success'].includes(response.status));
  const output = JSON.stringify(response, null, 2);
  if (isError) console.error(output); else console.log(output);
  client.end();
  process.exit(isError ? 1 : 0);
});

client.on('error', (error) => fail('socket_error', error.message));
